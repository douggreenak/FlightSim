/**
 * The trailer renderer: draws a film frame by frame, so a slow computer cannot make it stutter, and lets ffmpeg make the video.
 *
 *   npm run media -- --only alaska --quality draft --limit 3
 *
 * For every frame of the film the renderer gives the simulator an exact description of the moment (tools/media/path.mjs turns the
 * keyframes of tools/media/trailers/NAME.json into one, src/cine.ts draws it), waits until the scenery has arrived, and takes a
 * picture. Frames go to media/tmp/NAME/ (so that an interrupted film can carry on: run the same command again) and are deleted
 * after the encode, or stream straight into ffmpeg with --pipe. Title cards and captions are drawn by ffmpeg's drawtext in the
 * shipped B612 font (SIL OFL), with a dip to black at the ends of each segment.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fontFile } from './font.mjs';
import { OUT, PRESETS, ROOT, TMP, openSession } from './lib.mjs';
import { frameSpec, timeline, validateTrailer } from './path.mjs';

const WARM_DT = 0.5;
/** The film's clock starts here, so that nothing sees a negative time. */
const CLOCK0 = 100;

export const loadTrailer = name => JSON.parse(readFileSync(join(ROOT, 'tools/media/trailers', `${name}.json`), 'utf8'));

const CODECS = {
  h264: (crf, preset) => ({ ext: 'mp4', args: ['-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart'] }),
  h265: (crf, preset) => ({ ext: 'mp4', args: ['-c:v', 'libx265', '-preset', preset, '-crf', String(crf + 4), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-movflags', '+faststart'] }),
  vp9: crf => ({ ext: 'webm', args: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf + 14), '-row-mt', '1', '-pix_fmt', 'yuv420p'] }),
};

/** Where a caption sits, as drawtext x and y, for a picture h pixels high. */
const PLACES = {
  center: { x: '(w-text_w)/2', y: h => `(h-text_h)/2-${Math.round(h * 0.02)}` },
  'lower-left': { x: 'w*0.06', y: h => `h*0.80` },
  'lower-center': { x: '(w-text_w)/2', y: () => 'h*0.82' },
};

/**
 * The ffmpeg video filters: colour tagging, a dip to black at each segment's ends, and the text overlays.
 * Pure (it only builds strings), so the tests can look at it.
 */
export function filterChain(trailer, plan, { width, height, fontPath, textDir, frames }) {
  const fps = plan.fps, filters = [`scale=${width}:${height}:out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int`];
  const dip = trailer.fade ?? 0.4;
  const last = Math.min(plan.frames, frames ?? plan.frames);
  if (dip > 0) {
    for (const { segment, start, frames: n } of plan.segments) {
      if (start >= last) break;
      const from = start / fps, to = Math.min(start + n, last) / fps, d = Math.min(dip, (to - from) / 2);
      if (segment.fadeIn !== false) filters.push(`fade=t=in:st=${from.toFixed(3)}:d=${d.toFixed(3)}:enable='between(t,${from.toFixed(3)},${(from + d).toFixed(3)})'`);
      if (segment.fadeOut !== false) filters.push(`fade=t=out:st=${(to - d).toFixed(3)}:d=${d.toFixed(3)}:enable='between(t,${(to - d).toFixed(3)},${to.toFixed(3)})'`);
    }
  }
  (trailer.overlays ?? []).forEach((o, i) => {
    const place = PLACES[o.at ?? 'center'];
    if (!place) throw new Error(`overlay "${o.text}": at must be ${Object.keys(PLACES).join(', ')}`);
    const fade = Math.min(o.fade ?? 0.6, (o.to - o.from) / 2);
    const alpha = `if(lt(t,${o.from}+${fade}),(t-${o.from})/${fade},if(gt(t,${o.to}-${fade}),(${o.to}-t)/${fade},1))`;
    const draw = (text, size, y, tag) => {
      const file = join(textDir, `overlay-${i}${tag}.txt`);
      writeFileSync(file, text);
      return `drawtext=fontfile='${fontPath}':textfile='${file}':expansion=none:fontcolor=white:fontsize=${Math.round((size * height) / 1080)}:x=${place.x}:y=${y}:shadowcolor=black@0.55:shadowx=2:shadowy=2:alpha='${alpha}':enable='between(t,${o.from},${o.to})'`;
    };
    const size = o.size ?? 64, y = place.y(height);
    filters.push(draw(o.text, size, y, 'a'));
    if (o.sub) filters.push(draw(o.sub, Math.round(size * 0.45), `${y}+${Math.round(((size * 1.25) * height) / 1080)}`, 'b'));
  });
  filters.push('format=yuv420p');
  return filters.join(',');
}

function ffmpegArgs({ trailer, plan, input, width, height, codec, crf, preset, out, music, fontPath, textDir, frames }) {
  const c = CODECS[codec](crf, preset);
  const file = `${out}.${c.ext}`;
  const seconds = Math.min(plan.frames, frames ?? plan.frames) / plan.fps;
  const args = ['-y', '-hide_banner', '-loglevel', 'error', ...input];
  if (music) args.push('-i', music);
  args.push('-vf', filterChain(trailer, plan, { width, height, fontPath, textDir, frames }));
  if (music) args.push('-af', `afade=t=out:st=${Math.max(0, seconds - 2).toFixed(2)}:d=2`, '-c:a', 'aac', '-b:a', '192k', '-shortest');
  args.push('-r', String(plan.fps), ...c.args, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-t', seconds.toFixed(3), file);
  return { args, file };
}

/** `opts`: { quality, width, height, fps, tier, codec, music, limit (seconds), pipe, keepFrames, dsf } */
export async function renderTrailer(name, opts = {}) {
  let trailer = loadTrailer(name);
  // --segment: only some segments (their captions and dips are kept out, the film is a test clip).
  if (opts.segments) {
    const unknown = opts.segments.filter(n => !trailer.segments.some(s => s.name === n));
    if (unknown.length) throw new Error(`No segment ${unknown.join(', ')} in ${name}. It has: ${trailer.segments.map(s => s.name).join(', ')}`);
    trailer = { ...trailer, segments: trailer.segments.filter(s => opts.segments.includes(s.name)), overlays: [] };
  }
  const preset = PRESETS[opts.quality ?? 'final'].film;
  const problems = validateTrailer(trailer);
  if (problems.length) throw new Error(`Trailer ${name}:\n  ${problems.join('\n  ')}`);
  const fps = opts.fps ?? preset.fps ?? trailer.fps ?? 60;
  const [width, height] = opts.width ? [opts.width, opts.height ?? Math.round(opts.width * 9 / 16)] : (trailer.size && opts.quality !== 'draft' ? trailer.size : [preset.width, preset.height]);
  const plan = timeline(trailer, fps);
  const total = opts.limit ? Math.min(plan.frames, Math.round(opts.limit * fps)) : plan.frames;
  const dir = join(TMP, opts.segments ? `${name}-${opts.segments.join('+')}` : name), ext = preset.frameFormat === 'jpeg' ? 'jpg' : 'png';
  const outDir = join(OUT, 'trailers');
  mkdirSync(outDir, { recursive: true });
  if (!opts.pipe) mkdirSync(dir, { recursive: true });
  const textDir = join(TMP, `${name}-text`);
  mkdirSync(textDir, { recursive: true });
  const fontPath = fontFile(join(ROOT, 'public/fonts/B612-Bold.woff2'), join(TMP, 'B612-Bold.ttf'));
  const codec = opts.codec ?? 'h264';
  const music = opts.music ?? (trailer.music ? join(ROOT, trailer.music) : null);
  const base = join(outDir, `${name}${opts.segments ? `-${opts.segments.join('+')}` : ''}${opts.quality === 'draft' ? '-draft' : ''}`);
  const common = { trailer, plan, width, height, codec, crf: preset.crf, preset: preset.preset, out: base, music, fontPath, textDir, frames: total };
  console.log(`${name}: ${total} frames at ${fps} fps (${(total / fps).toFixed(1)} s), ${width}x${height}, ${opts.pipe ? 'streaming to ffmpeg' : `frames in ${dir}`}`);

  let encoder = null, encoded;
  if (opts.pipe) {
    const { args, file } = ffmpegArgs({ ...common, input: ['-f', 'image2pipe', '-framerate', String(fps), '-c:v', ext === 'jpg' ? 'mjpeg' : 'png', '-i', '-'] });
    encoder = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] });
    encoded = new Promise(ok => encoder.on('close', ok));
    encoder.file = file;
  }

  const began = Date.now();
  const tier = opts.tier ?? preset.tier ?? trailer.tier ?? 'high';
  const perSegment = [];
  let done = 0, slowest = 0;
  let session = null;
  try {
    for (const { segment, start, frames } of plan.segments) {
      if (start >= total) break;
      const mine = Math.min(frames, total - start);
      const path = i => join(dir, `f${String(start + i).padStart(6, '0')}.${ext}`);
      // An interrupted film carries on where it stopped.
      let from = 0;
      if (!opts.pipe) while (from < mine && existsSync(path(from)) && statSync(path(from)).size > 0) from++;
      if (from >= mine) { done += mine; console.log(`  ${segment.name}: already drawn`); continue; }
      // A fresh browser for each segment: one that has drawn many places grows large, and the guard stops a browser when memory runs low.
      session?.close();
      session = await openSession({ width, height, dsf: opts.dsf ?? 1 });
      const opened = await session.open(`${segment.link}&quality=${tier}`);
      const t0 = Date.now();
      // Warm-up pictures at the first frame's pose, for the eye's adjustment to the light.
      const first = frameSpec(segment, from / fps, CLOCK0 + (start + from) / fps, WARM_DT);
      for (let j = preset.warm; j > 0; j--) await session.frame({ ...first, t: CLOCK0 + (start + from) / fps - j * WARM_DT, quick: true });
      let waited = 0, unsettled = 0;
      for (let i = from; i < mine; i++) {
        const spec = frameSpec(segment, i / fps, CLOCK0 + (start + i) / fps, 1 / fps);
        const r = await session.frame({ ...spec, limitMs: 120_000 });
        waited += r.waitedMs;
        if (!r.ok) unsettled++;
        const picture = await session.picture(ext === 'jpg' ? { format: 'jpeg', quality: 92 } : { format: 'png', fast: true });
        if (encoder) await new Promise(ok => (encoder.stdin.write(picture) ? ok() : encoder.stdin.once('drain', ok)));
        else writeFileSync(path(i), picture);
        done++;
        slowest = Math.max(slowest, r.waitedMs);
        if ((i - from) % 30 === 0 || i === mine - 1) {
          const rate = (Date.now() - began) / 1000 / Math.max(1, done);
          console.log(`  ${segment.name} ${i + 1}/${mine}  ${(rate).toFixed(2)} s per frame, about ${(((total - done) * rate) / 60).toFixed(1)} min to go${unsettled ? ` (${unsettled} frames taken before the scenery had settled)` : ''}`);
        }
      }
      perSegment.push({ name: segment.name, frames: mine - from, openSeconds: +(opened / 1000).toFixed(1), seconds: +((Date.now() - t0) / 1000).toFixed(1), unsettled, meanWaitMs: Math.round(waited / Math.max(1, mine - from)) });
    }
  } finally {
    if (session?.problems.length) console.log('page errors:', [...new Set(session.problems)].slice(0, 5).join(' | '));
    session?.close();
  }
  const drawSeconds = (Date.now() - began) / 1000;

  let file;
  const e0 = Date.now();
  if (encoder) {
    encoder.stdin.end();
    if ((await encoded) !== 0) throw new Error('ffmpeg failed');
    file = encoder.file;
  } else {
    const made = ffmpegArgs({ ...common, input: ['-framerate', String(fps), '-i', join(dir, `f%06d.${ext}`)] });
    const r = spawnSync('ffmpeg', made.args, { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('ffmpeg failed');
    file = made.file;
    if (!opts.keepFrames) rmSync(dir, { recursive: true, force: true });
  }
  rmSync(textDir, { recursive: true, force: true });
  const report = { name, frames: total, fps, width, height, tier, codec, drawSeconds: +drawSeconds.toFixed(0), secondsPerFrame: +(drawSeconds / Math.max(1, done)).toFixed(2), encodeSeconds: +((Date.now() - e0) / 1000).toFixed(1), bytes: statSync(file).size, segments: perSegment, slowestFrameMs: Math.round(slowest) };
  writeFileSync(`${base}.timings.json`, JSON.stringify(report, null, 1));
  console.log(`${file}: ${(report.bytes / 1e6).toFixed(1)} MB; drawing ${report.drawSeconds} s (${report.secondsPerFrame} s per frame), encoding ${report.encodeSeconds} s`);
  const { contactSheet } = await import('./capture.mjs');
  contactSheet();
  return report;
}

if (process.argv[1]?.endsWith('trailer.mjs')) {
  const { parseArgs } = await import('./args.mjs');
  const o = parseArgs(process.argv.slice(3));
  await renderTrailer(process.argv[2], o);
  process.exit(0);
}
