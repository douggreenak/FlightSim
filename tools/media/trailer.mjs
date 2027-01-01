/**
 * The film renderer: draws a film frame by frame, so a slow computer cannot make it stutter, and lets ffmpeg make the video.
 *
 *   npm run media -- --only showreel --quality draft --limit 3
 *
 * For every frame of every segment the renderer gives the simulator an exact description of the moment (tools/media/path.mjs turns
 * the keyframes and camera moves of tools/media/trailers/NAME.json into one, src/cine.ts draws it), waits until the scenery has
 * arrived, and takes a picture. With motion blur (--blur N) each film frame is N pictures taken a little apart inside a 180-degree
 * shutter, blended by ffmpeg. The frames of one segment go to media/tmp/NAME/ and, when the segment is done, are encoded into a
 * near-lossless clip of their own and deleted (so the disk holds one segment of pictures at a time, and an interrupted film carries
 * on at the segment it stopped in: run the same command again). Then tools/media/look.mjs joins the clips with the film's
 * transitions, grade, vignette, grain, captions and fades, and ffmpeg encodes the film.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fontFile } from './font.mjs';
import { CODECS, ambientGraph, buildGraph } from './look.mjs';
import { OUT, PRESETS, ROOT, TMP, openSession } from './lib.mjs';
import { prepareTrailer } from './moves.mjs';
import { frameSpec, timeline, validateTrailer } from './path.mjs';

const WARM_DT = 0.5;
/** The film's clock starts here, so that nothing sees a negative time. */
const CLOCK0 = 100;
/** The shutter is open for this fraction of a frame (180 degrees). */
export const SHUTTER = 0.5;

export const loadTrailer = name => JSON.parse(readFileSync(join(ROOT, 'tools/media/trailers', `${name}.json`), 'utf8'));
export const trailerNames = () => readdirSync(join(ROOT, 'tools/media/trailers')).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, '')).sort();

const even = x => Math.round(x / 2) * 2;

/** Size, frame rate, blur, codec and the rest of how a film is made, from the film, the quality preset and the command line. Pure. */
export function resolveSettings(trailer, opts = {}) {
  const preset = PRESETS[opts.quality ?? 'final'].film;
  const width = opts.width ?? preset.width;
  // A film with an `aspect` (2.39 for cinemascope) is drawn at that shape: the same width, less height, and no pixels wasted on bars.
  const height = trailer.aspect ? even(width / trailer.aspect) : (opts.height ?? even((width * 9) / 16));
  return {
    preset, width, height,
    fps: opts.fps ?? trailer.fps ?? preset.fps,
    blur: opts.blur ?? preset.blur ?? 1,
    bits: opts.bits ?? preset.bits ?? 8,
    codec: opts.codec ?? 'h264',
    tier: opts.tier ?? preset.tier ?? trailer.tier ?? 'high',
    dsf: opts.dsf ?? 1,
    ext: preset.frameFormat === 'jpeg' ? 'jpg' : 'png',
  };
}

/** The moments of the shutter inside one film frame, in seconds from the frame's own time: N of them, centred on it, spread over SHUTTER of a frame. */
export function subframeOffsets(blur, fps) {
  if (blur <= 1) return [0];
  return Array.from({ length: blur }, (_, k) => ((k + 0.5) / blur - 0.5) * (SHUTTER / fps));
}

/** What makes a segment's clip the same as one drawn earlier (so that a resumed run reuses it, and a changed film redraws it). */
const signature = (segment, settings, frames) => createHash('sha1').update(JSON.stringify([segment, settings.width, settings.height, settings.fps, settings.blur, settings.tier, settings.dsf, settings.ext, frames])).digest('hex').slice(0, 16);

const run = (args, what) => {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`ffmpeg failed (${what})`);
};

/** Blends the sub-frames of one segment and writes its clip (RGB, H.264 at a quality that cannot be told from lossless). */
export function clipArgs({ pattern, fps, blur, out }) {
  const chain = blur > 1 ? [`tmix=frames=${blur}`, `select='eq(mod(n,${blur}),${blur - 1})'`, `setpts=N/(${fps}*TB)`] : [];
  return [
    '-framerate', String(fps * blur), '-i', pattern,
    ...(chain.length ? ['-vf', chain.join(',')] : []),
    '-r', String(fps), '-c:v', 'libx264rgb', '-crf', '6', '-preset', 'veryfast', '-pix_fmt', 'rgb24', out,
  ];
}

/** The whole ffmpeg command that joins the clips. Pure, for the tests. */
export function assembleArgs({ trailer, plan, rendered, clips, settings, textDir, fontPath, music, ambient, out, frames }) {
  const c = CODECS[settings.codec](settings.preset.crf, settings.preset.preset, settings.bits);
  const wide = trailer.bars && trailer.aspect;
  const { graph, label, seconds } = buildGraph(trailer, plan, rendered, { width: settings.width, height: settings.height, pixFmt: c.pixFmt, fontPath, textDir, bars: !!wide, frames });
  const args = ['-y', '-hide_banner', '-loglevel', 'error'];
  for (const clip of clips) args.push('-i', clip);
  if (music) args.push('-i', music);
  let complex = graph;
  if (ambient && !music) complex += `;\n${ambientGraph(seconds)}`;
  args.push('-filter_complex', complex, '-map', `[${label}]`);
  if (music) args.push('-map', `${clips.length}:a`, '-af', `afade=t=out:st=${Math.max(0, seconds - 2).toFixed(2)}:d=2`, '-c:a', 'aac', '-b:a', '192k', '-shortest');
  else if (ambient) args.push('-map', '[aud]', '-c:a', 'aac', '-b:a', '160k');
  args.push('-r', String(plan.fps), ...c.args, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-t', seconds.toFixed(3));
  return { args, ext: c.ext, seconds };
}

/** `opts`: { quality, width, height, fps, blur, bits, tier, codec, music, ambient, noLook, limit (seconds), keepFrames, dsf, segments } */
export async function renderTrailer(name, opts = {}) {
  let film = prepareTrailer(loadTrailer(name));
  // --segment: only some segments, cut together (no captions, fades or transitions: a test clip).
  if (opts.segments) {
    const unknown = opts.segments.filter(n => !film.segments.some(s => s.name === n));
    if (unknown.length) throw new Error(`No segment ${unknown.join(', ')} in ${name}. It has: ${film.segments.map(s => s.name).join(', ')}`);
    film = { ...film, segments: film.segments.filter(s => opts.segments.includes(s.name)).map(s => ({ ...s, in: 'cut', captions: [] })), overlays: [], transition: 'cut', fadeIn: 0, fadeOut: 0 };
  }
  if (opts.noLook) film = { ...film, look: { grade: 0, vignette: 0, grain: 0 } };
  const problems = validateTrailer(film);
  if (problems.length) throw new Error(`Trailer ${name}:\n  ${problems.join('\n  ')}`);
  const settings = resolveSettings(film, opts);
  const { fps, width, height, blur, codec, tier, ext } = settings;
  const plan = timeline(film, fps);
  const total = opts.limit ? Math.min(plan.frames, Math.round(opts.limit * fps)) : plan.frames;
  const tag = `${opts.segments ? `-${opts.segments.join('+')}` : ''}${opts.quality === 'draft' ? '-draft' : ''}`;
  const dir = join(TMP, `${name}${tag}`), outDir = join(OUT, 'trailers'), textDir = join(TMP, `${name}-text`);
  for (const d of [dir, outDir, textDir]) mkdirSync(d, { recursive: true });
  const fontPath = fontFile(join(ROOT, 'public/fonts/B612-Bold.woff2'), join(TMP, 'B612-Bold.ttf'));
  const music = opts.music ?? (film.music ? join(ROOT, film.music) : null);
  const base = join(outDir, `${name}${tag}`);
  const offsets = subframeOffsets(blur, fps);
  console.log(`${name}: ${total} frames at ${fps} fps (${(total / fps).toFixed(1)} s), ${width}x${height}, ${plan.segments.length} segments, ${blur > 1 ? `motion blur ${blur} pictures a frame` : 'no motion blur'}, frames in ${dir}`);

  const began = Date.now();
  const perSegment = [];
  const rendered = [], clips = [];
  let done = 0, slowest = 0, drawn = 0, session = null;
  try {
    for (const entry of plan.segments) {
      const { segment, start } = entry;
      if (start >= total) break;
      const mine = Math.min(entry.frames, total - start), sig = signature(segment, settings, mine);
      const clip = join(dir, `clip-${String(entry.index).padStart(2, '0')}.mkv`), stamp = `${clip}.json`;
      rendered.push(mine);
      clips.push(clip);
      if (existsSync(clip) && existsSync(stamp) && JSON.parse(readFileSync(stamp, 'utf8')).sig === sig && statSync(clip).size > 0) {
        done += mine;
        console.log(`  ${segment.name}: already drawn`);
        continue;
      }
      const frameDir = join(dir, `frames-${String(entry.index).padStart(2, '0')}`), frameStamp = join(frameDir, 'signature.json');
      if (existsSync(frameStamp) && JSON.parse(readFileSync(frameStamp, 'utf8')).sig !== sig) rmSync(frameDir, { recursive: true, force: true });
      mkdirSync(frameDir, { recursive: true });
      writeFileSync(frameStamp, JSON.stringify({ sig }));
      const path = n => join(frameDir, `f${String(n).padStart(7, '0')}.${ext}`);
      // An interrupted segment carries on at the first picture that is missing.
      const pictures = mine * blur;
      let from = 0;
      while (from < pictures && existsSync(path(from)) && statSync(path(from)).size > 0) from++;
      from -= from % blur;
      const began0 = Date.now();
      let opened = 0, waited = 0, unsettled = 0, firstFrame = Math.floor(from / blur);
      if (from < pictures) {
        // A fresh browser for each segment: one that has drawn many places grows large, and the guard stops a browser when memory runs low.
        session?.close();
        session = await openSession({ width, height, dsf: settings.dsf });
        opened = await session.open(`${segment.link}&quality=${tier}`);
        // Warm-up pictures at the first frame's pose, for the eye's adjustment to the light.
        const clock = i => CLOCK0 + (start + i) / fps;
        const first = frameSpec(segment, Math.max(0, firstFrame / fps + offsets[0]), clock(firstFrame) + offsets[0], WARM_DT);
        for (let j = settings.preset.warm; j > 0; j--) await session.frame({ ...first, t: clock(firstFrame) - j * WARM_DT, quick: true });
        for (let i = firstFrame; i < mine; i++) {
          for (let k = 0; k < blur; k++) {
            const spec = frameSpec(segment, Math.max(0, i / fps + offsets[k]), clock(i) + offsets[k], 1 / fps / blur);
            // The first picture of a frame waits for the scenery; the others only move the shutter a little on.
            const r = await session.frame(k === 0 ? { ...spec, limitMs: 120_000 } : { ...spec, quick: true });
            waited += r.waitedMs;
            if (!r.ok) unsettled++;
            writeFileSync(path(i * blur + k), await session.picture(ext === 'jpg' ? { format: 'jpeg', quality: 92 } : { format: 'png', fast: true }));
            slowest = Math.max(slowest, r.waitedMs);
          }
          done++;
          drawn++;
          if ((i - firstFrame) % 30 === 0 || i === mine - 1) {
            const rate = (Date.now() - began) / 1000 / Math.max(1, drawn);
            console.log(`  ${segment.name} ${i + 1}/${mine}  ${rate.toFixed(2)} s per frame, about ${(((total - done) * rate) / 60).toFixed(1)} min to go${unsettled ? ` (${unsettled} pictures taken before the scenery had settled)` : ''}`);
          }
        }
        session.close();
        session = null;
      }
      const drawSeconds = (Date.now() - began0) / 1000;
      run(clipArgs({ pattern: join(frameDir, `f%07d.${ext}`), fps, blur, out: clip }), `clip of ${segment.name}`);
      writeFileSync(stamp, JSON.stringify({ sig }));
      if (!opts.keepFrames) rmSync(frameDir, { recursive: true, force: true });
      perSegment.push({ name: segment.name, frames: mine - firstFrame, openSeconds: +(opened / 1000).toFixed(1), seconds: +drawSeconds.toFixed(1), unsettled, meanWaitMs: Math.round(waited / Math.max(1, (mine - firstFrame) * blur)) });
    }
  } finally {
    if (session?.problems.length) console.log('page errors:', [...new Set(session.problems)].slice(0, 5).join(' | '));
    session?.close();
  }
  const drawSeconds = (Date.now() - began) / 1000;

  const e0 = Date.now();
  const made = assembleArgs({ trailer: film, plan, rendered, clips, settings: { ...settings, preset: settings.preset }, textDir, fontPath, music, ambient: opts.ambient, out: base, frames: total });
  const file = `${base}.${made.ext}`;
  run([...made.args, file], 'the film');
  const poster = `${base}.jpg`;
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(Math.min(3, made.seconds / 3)), '-i', file, '-frames:v', '1', '-q:v', '3', '-vf', 'scale=960:-2', poster], { stdio: 'ignore' });
  if (!opts.keepFrames) { rmSync(dir, { recursive: true, force: true }); rmSync(textDir, { recursive: true, force: true }); }
  const framesDrawn = Math.max(1, drawn);
  const report = {
    name, frames: total, seconds: +made.seconds.toFixed(2), fps, width, height, blur, bits: settings.bits, tier, codec,
    drawSeconds: +drawSeconds.toFixed(0), framesDrawn: drawn, secondsPerFrame: +(perSegment.reduce((a, s) => a + s.seconds - s.openSeconds, 0) / framesDrawn).toFixed(2),
    encodeSeconds: +((Date.now() - e0) / 1000).toFixed(1), bytes: statSync(file).size, segments: perSegment, slowestFrameMs: Math.round(slowest),
  };
  writeFileSync(`${base}.timings.json`, JSON.stringify(report, null, 1));
  console.log(`${file}: ${(report.bytes / 1e6).toFixed(1)} MB, ${report.seconds} s; drawing ${report.drawSeconds} s (${report.secondsPerFrame} s per film frame), encoding ${report.encodeSeconds} s`);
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
