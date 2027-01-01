/**
 * How a film looks and how it is put together by ffmpeg: the filter graph (transitions, colour grade, vignette, grain, captions),
 * the codecs and the optional synthesised ambient sound. Everything here only builds strings, so that tests/media.test.ts can
 * check it without running ffmpeg; tools/media/trailer.mjs runs it.
 *
 * Every segment is first drawn (by the renderer) into its own near-lossless clip at the film's frame rate, with the motion-blur
 * sub-frames already blended. This file joins the clips: pairs of clips are crossfaded, swiped or cut according to the timeline of
 * tools/media/path.mjs, then the whole film gets the grade, the vignette, the grain, the captions and the fades in and out.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OVERLAPPING, filmOverlays } from './path.mjs';

/** The film look. Each part can be switched off or scaled in a film's `look` ({ "grade": 1, "vignette": 1, "grain": 1 }; 0 is off). */
export const LOOK = { grade: 1, vignette: 1, grain: 1 };

/**
 * A cinematic colour grade: a gentle S-curve for contrast, cool (teal) shadows and warm highlights, saturation held just
 * above neutral so that the snow and the water do not glow. `g` scales the whole effect (1 is the default, 0 is none).
 */
export function gradeFilters(g = 1) {
  if (!(g > 0)) return [];
  const f = x => (x * g).toFixed(4);
  const lift = 0.035 * g, s = (y, x) => `${x}/${y}`;
  // Mid-grey stays where it is; shadows sink a little and highlights lift a little.
  const curve = [[0, 0], [0.25, 0.25 - lift], [0.5, 0.5], [0.75, 0.75 + lift * 0.8], [1, 1]].map(([x, y]) => s(y.toFixed(4), x)).join(' ');
  return [
    `curves=all='${curve}'`,
    `colorbalance=rs=${f(-0.025)}:gs=${f(0.006)}:bs=${f(0.045)}:rh=${f(0.04)}:gh=${f(0.012)}:bh=${f(-0.035)}`,
    `eq=saturation=${(1 + 0.05 * g).toFixed(3)}`,
  ];
}

/** A soft vignette (the corners about a stop darker at 1). `seed`-free: the same every time. */
export const vignetteFilter = v => (v > 0 ? `vignette=angle=${(Math.PI / (3 + 2 * v)).toFixed(4)}:mode=forward` : null);
/** Very light film grain: temporal noise with a fixed seed, so that rendering twice gives the same film. */
export const grainFilter = v => (v > 0 ? `noise=alls=${Math.max(1, Math.round(3 * v))}:allf=t:all_seed=2391` : null);

/** Where a caption sits, as drawtext x and y, for a picture h pixels high. */
const PLACES = {
  center: { x: '(w-text_w)/2', y: h => `(h-text_h)/2-${Math.round(h * 0.02)}` },
  'lower-left': { x: 'w*0.06', y: () => 'h*0.80' },
  'lower-center': { x: '(w-text_w)/2', y: () => 'h*0.82' },
};

/** The drawtext filters of the captions and title cards, in B612 Bold (SIL OFL). The words go in files, so no character can break the filter. */
export function captionFilters(overlays, { height, fontPath, textDir }) {
  const out = [];
  overlays.forEach((o, i) => {
    const place = PLACES[o.at ?? 'center'];
    if (!place) throw new Error(`overlay "${o.text}": at must be ${Object.keys(PLACES).join(', ')}`);
    const fin = Math.min(o.fade ?? 0.6, (o.to - o.from) / 2), fout = Math.min(o.fadeOut ?? o.fade ?? 0.6, (o.to - o.from) / 2);
    const fadeIn = fin > 0 ? `(t-${o.from})/${fin}` : '1', fadeOut = fout > 0 ? `(${o.to}-t)/${fout}` : '1';
    const alpha = `if(lt(t,${o.from}+${fin}),${fadeIn},if(gt(t,${o.to}-${fout}),${fadeOut},1))`;
    const draw = (text, size, y, tag) => {
      const file = join(textDir, `overlay-${i}${tag}.txt`);
      writeFileSync(file, text);
      return `drawtext=fontfile='${fontPath}':textfile='${file}':expansion=none:fontcolor=white:fontsize=${Math.round((size * height) / 1080)}:x=${place.x}:y=${y}:shadowcolor=black@0.55:shadowx=2:shadowy=2:alpha='${alpha}':enable='between(t,${o.from},${o.to})'`;
    };
    const size = o.size ?? 64, y = place.y(height);
    out.push(draw(o.text, size, y, 'a'));
    if (o.sub) out.push(draw(o.sub, Math.round(size * 0.45), `${y}+${Math.round((size * 1.25 * height) / 1080)}`, 'b'));
  });
  return out;
}

const XFADE = { dissolve: 'fade', whip: 'slideleft', zoom: 'zoomin' };
const t3 = x => x.toFixed(3);

/**
 * The ffmpeg `-filter_complex` that joins the segment clips (inputs 0 to n-1, in plan order) into the film. Returns { graph, label, seconds }:
 * the graph writes the film to the output pad `[label]` and it lasts `seconds`.
 * `rendered` gives the frames each clip really holds (fewer than planned for a test clip made with --limit).
 */
export function buildGraph(trailer, plan, rendered, { width, height, pixFmt = 'yuv420p', fontPath, textDir, bars = false, frames }) {
  const fps = plan.fps, parts = [], look = { ...LOOK, ...(trailer.look ?? {}) };
  const count = plan.segments.length;
  const secs = i => rendered[i] / fps;
  // Each clip: the same timing and format, and a dip at its ends where a dip transition is asked for.
  plan.segments.forEach((entry, i) => {
    const chain = [`setpts=PTS-STARTPTS`, `fps=${fps}`, 'setsar=1', 'format=gbrp'];
    const into = entry.transition, next = plan.segments[i + 1]?.transition;
    const dip = (tr, where) => {
      if (!tr || (tr.type !== 'dip' && tr.type !== 'dipwhite')) return;
      const half = Math.min(tr.d / 2, secs(i) / 2), colour = tr.type === 'dipwhite' ? ':color=white' : '';
      if (where === 'in') chain.push(`fade=t=in:st=0:d=${t3(half)}${colour}`);
      else chain.push(`fade=t=out:st=${t3(Math.max(0, secs(i) - half))}:d=${t3(half)}${colour}`);
    };
    dip(into, 'in');
    dip(next, 'out');
    parts.push(`[${i}:v]${chain.join(',')}[c${i}]`);
  });
  // Join them one after the other.
  let acc = 'c0', accFrames = rendered[0];
  const blurAt = [];
  for (let i = 1; i < count; i++) {
    const entry = plan.segments[i], tr = entry.transition, out = `j${i}`;
    if (tr && OVERLAPPING.has(tr.type) && entry.overlap > 0) {
      const overlap = Math.min(entry.overlap, rendered[i], accFrames);
      const offset = (accFrames - overlap) / fps;
      parts.push(`[${acc}][c${i}]xfade=transition=${XFADE[tr.type]}:duration=${t3(overlap / fps)}:offset=${t3(offset)}[${out}]`);
      if (tr.type === 'whip') blurAt.push([offset + (overlap / fps) * 0.2, offset + (overlap / fps) * 0.8]);
      accFrames += rendered[i] - overlap;
    } else {
      parts.push(`[${acc}][c${i}]concat=n=2:v=1:a=0,settb=1/${fps},setpts=N/(${fps}*TB)[${out}]`);
      accFrames += rendered[i];
    }
    acc = out;
  }
  const seconds = Math.min(accFrames, frames ?? accFrames) / fps;
  // The look, the captions and the fades of the whole film.
  const post = [];
  // A whip is a fast swipe: blur it sideways while it crosses.
  for (const [a, b] of blurAt) post.push(`gblur=sigma=${Math.max(4, Math.round(width / 70))}:sigmaV=0:steps=2:enable='between(t,${t3(a)},${t3(b)})'`);
  post.push(...gradeFilters(look.grade));
  for (const f of [vignetteFilter(look.vignette), grainFilter(look.grain)]) if (f) post.push(f);
  const fadeIn = trailer.fadeIn ?? 0, fadeOut = trailer.fadeOut ?? 0;
  if (fadeIn > 0) post.push(`fade=t=in:st=0:d=${t3(fadeIn)}`);
  if (fadeOut > 0) post.push(`fade=t=out:st=${t3(Math.max(0, seconds - fadeOut))}:d=${t3(fadeOut)}`);
  const overlays = filmOverlays(trailer, plan);
  if (overlays.length) post.push(...captionFilters(overlays, { height, fontPath, textDir }));
  if (bars) post.push(`pad=${width}:${Math.round((width * 9) / 16 / 2) * 2}:0:(oh-ih)/2:black`);
  post.push(`scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int`, `format=${pixFmt}`);
  parts.push(`[${acc}]${post.join(',')}[film]`);
  return { graph: parts.join(';\n'), label: 'film', seconds };
}

/**
 * An ambient bed made only from ffmpeg's own generators (sine tones and filtered noise; no recorded sound, so nothing to license):
 * a slowly swelling open chord, a little wind and a soft echo, faded in and out. Opt-in (--ambient); it is a quiet pad, not a score.
 */
export function ambientGraph(seconds, label = 'aud') {
  const d = seconds.toFixed(2), fade = Math.min(3, seconds / 3).toFixed(2), out = Math.max(0, seconds - Number(fade)).toFixed(2);
  const tone = (f, a, trem, n) => `sine=f=${f}:r=48000:d=${d},volume=${a},tremolo=f=${trem}:d=0.55[t${n}]`;
  return [
    tone(55, 0.30, 0.07, 0), tone(110.5, 0.22, 0.11, 1), tone(164.8, 0.16, 0.05, 2), tone(220.4, 0.13, 0.09, 3), tone(329.6, 0.06, 0.13, 4),
    `anoisesrc=c=brown:r=48000:a=0.5:d=${d},highpass=f=90,lowpass=f=700,tremolo=f=0.11:d=0.6,volume=0.5[wind]`,
    `[t0][t1][t2][t3][t4][wind]amix=inputs=6:normalize=0,aecho=0.8:0.6:70|190:0.35|0.25,lowpass=f=5000,volume=0.55,afade=t=in:st=0:d=${fade},afade=t=out:st=${out}:d=${fade},alimiter=limit=0.8[${label}]`,
  ].join(';\n');
}

/** Encoders. `bits` 10 gives 10-bit colour (yuv420p10le; H.264 High 10 does not play in most browsers, so H.265 is the codec for it). */
export const CODECS = {
  h264: (crf, preset, bits) => ({ ext: 'mp4', pixFmt: bits === 10 ? 'yuv420p10le' : 'yuv420p', args: ['-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-movflags', '+faststart'] }),
  h265: (crf, preset, bits) => ({ ext: 'mp4', pixFmt: bits === 10 ? 'yuv420p10le' : 'yuv420p', args: ['-c:v', 'libx265', '-preset', preset, '-crf', String(crf + 4), '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-movflags', '+faststart'] }),
  vp9: crf => ({ ext: 'webm', pixFmt: 'yuv420p', args: ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf + 14), '-row-mt', '1'] }),
};
