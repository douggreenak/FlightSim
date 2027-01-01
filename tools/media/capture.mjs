/**
 * The hero screenshots. For each shot of tools/media/shots.json: opens its link in the simulator (paused, with the film hook),
 * lets the scenery finish arriving, lets the eye settle on the light, and takes a lossless PNG master. Then ffmpeg makes the
 * web copies (WebP and JPEG), and index.html, the contact sheet, lists everything.
 *
 *   npm run media -- --only shots            (or node tools/media/run.mjs ...)
 *
 * Output: media/out/shots/NAME.png, media/out/web/NAME.webp and .jpg, media/out/index.html, media/out/timings.json.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT, PRESETS, openSession, parseResolution, readShots } from './lib.mjs';

const WARM_DT = 0.5;
/** The film's clock starts here, so that nothing sees time 0 or below. */
const CLOCK0 = 100;

/** `opts`: { quality, only: string[]|null, width, height, dsf, tier, warm, out } */
export async function captureShots(opts = {}) {
  const preset = PRESETS[opts.quality ?? 'final'].shot;
  const out = opts.out ?? OUT;
  const { shots } = readShots();
  let wanted = opts.only?.length ? shots.filter(s => opts.only.includes(s.name)) : shots;
  if (opts.skipExisting) wanted = wanted.filter(s => !existsSync(join(out, 'shots', `${s.name}.png`)));
  if (!wanted.length) { contactSheet(out); return []; }
  for (const d of ['shots', 'web']) mkdirSync(join(out, d), { recursive: true });
  const sizeOf = s => (opts.width ? [opts.width, opts.height ?? Math.round(opts.width * 9 / 16)] : (parseResolution(s.resolution) ?? [preset.width, preset.height]));
  // One browser per picture size.
  const bySize = new Map();
  for (const s of wanted) {
    const key = sizeOf(s).join('x');
    bySize.set(key, [...(bySize.get(key) ?? []), s]);
  }
  const timings = [];
  // Written after every shot, so that an interrupted run keeps what it has measured.
  const saveTimings = () => {
    const previous = existsSync(join(out, 'timings.json')) ? JSON.parse(readFileSync(join(out, 'timings.json'), 'utf8')) : [];
    writeFileSync(join(out, 'timings.json'), JSON.stringify([...previous.filter(p => !timings.some(t => t.name === p.name)), ...timings], null, 1));
  };
  // A fresh browser every few shots: one that has drawn many places grows large, and the guard stops a browser when memory runs low.
  const SHOTS_PER_BROWSER = 4;
  for (const [key, all] of bySize) {
    const [width, height] = key.split('x').map(Number), dsf = opts.dsf ?? 1;
    for (let from = 0; from < all.length; from += SHOTS_PER_BROWSER) {
      const list = all.slice(from, from + SHOTS_PER_BROWSER);
      const session = await openSession({ width, height, dsf });
      try {
        for (const s of list) {
          const began = Date.now();
          const tier = opts.tier ?? preset.tier ?? s.tier ?? 'high';
          const opened = await session.open(`${s.query}&quality=${tier}`);
          const settled = Date.now();
          // Warm-up pictures: the eye takes a few seconds to adjust to the light, and time-driven things (sky bake, grass) catch up.
          const warm = opts.warm ?? preset.warm;
          for (let i = 0; i < warm; i++) await session.frame({ t: CLOCK0 + i * WARM_DT, dt: WARM_DT, quick: true });
          const warmed = Date.now();
          const result = await session.frame({ t: CLOCK0 + warm * WARM_DT, dt: WARM_DT, limitMs: 90_000 });
          const png = await session.picture({ format: 'png' });
          const file = join(out, 'shots', `${s.name}.png`);
          writeFileSync(file, png);
          const seconds = (Date.now() - began) / 1000;
          const note = result.ok ? '' : ` (scenery still loading, busy ${result.busy}: picture taken anyway)`;
          console.log(`${s.name}  ${width}x${height}x${dsf} ${tier}  ${seconds.toFixed(1)} s (start ${(opened / 1000).toFixed(1)}, warm-up ${((warmed - settled) / 1000).toFixed(1)}, scenery ${((Date.now() - warmed) / 1000).toFixed(1)})  ${(png.length / 1e6).toFixed(1)} MB${note}`);
          timings.push({ name: s.name, width, height, dsf, tier, seconds: +seconds.toFixed(1), startSeconds: +(opened / 1000).toFixed(1), ok: result.ok, bytes: png.length });
          web(file, join(out, 'web', s.name), preset);
          saveTimings();
        }
      } finally {
        if (session.problems.length) console.log('page errors:', [...new Set(session.problems)].slice(0, 5).join(' | '));
        session.close();
      }
    }
  }
  saveTimings();
  contactSheet(out);
  return timings;
}

/** The web copies of a master: lossy WebP and JPEG at high quality (about a tenth of the PNG's size). */
function web(png, base, preset) {
  const run = args => {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr || r.error}`);
  };
  run(['-c:v', 'libwebp', '-quality', String(preset.webp), '-compression_level', '6', '-frames:v', '1', `${base}.webp`]);
  // mjpeg's -q:v 2 is about quality 95; yuvj420p is what every browser shows.
  run(['-q:v', String(preset.jpeg >= 95 ? 2 : 4), '-pix_fmt', 'yuvj420p', '-frames:v', '1', `${base}.jpg`]);
}

const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** media/out/index.html: every picture and film with its caption, for looking through them all at once. */
export function contactSheet(out = OUT) {
  const { shots } = readShots();
  const timings = existsSync(join(out, 'timings.json')) ? JSON.parse(readFileSync(join(out, 'timings.json'), 'utf8')) : [];
  const groups = new Map();
  for (const s of shots) {
    if (!existsSync(join(out, 'shots', `${s.name}.png`))) continue;
    groups.set(s.group ?? 'other', [...(groups.get(s.group ?? 'other') ?? []), s]);
  }
  const cards = [...groups].map(([group, list]) => `<h2>${escape(group)}</h2><div class="grid">${list.map(s => {
    const t = timings.find(x => x.name === s.name);
    const size = statSync(join(out, 'shots', `${s.name}.png`)).size;
    return `<figure><a href="shots/${s.name}.png"><img loading="lazy" src="web/${s.name}.webp" alt="${escape(s.caption)}"></a>
<figcaption><b>${escape(s.name)}</b><br>${escape(s.caption)}<br><small>${t ? `${t.width}x${t.height}, ${t.tier} graphics, ${t.seconds} s to make; ` : ''}master PNG ${(size / 1e6).toFixed(1)} MB
 · <a href="web/${s.name}.jpg">JPEG</a> · <a href="web/${s.name}.webp">WebP</a></small><br><code>?${escape(s.query)}</code></figcaption></figure>`;
  }).join('\n')}</div>`).join('\n');
  const films = existsSync(join(out, 'trailers')) ? readdirSync(join(out, 'trailers')).filter(f => f.endsWith('.mp4') || f.endsWith('.webm')) : [];
  const videos = films.length ? `<h2>Films</h2><div class="grid films">${films.map(f => {
    const base = f.replace(/\.[a-z0-9]+$/, ''), tf = join(out, 'trailers', `${base}.timings.json`);
    const t = existsSync(tf) ? JSON.parse(readFileSync(tf, 'utf8')) : null, poster = existsSync(join(out, 'trailers', `${base}.jpg`)) ? ` poster="trailers/${base}.jpg"` : '';
    const info = t ? `${t.seconds} s, ${t.width}x${t.height} at ${t.fps} fps${t.blur > 1 ? `, motion blur ${t.blur}` : ''}, made in ${Math.round(t.drawSeconds / 60)} min` : '';
    return `<figure><video controls preload="metadata"${poster} src="trailers/${f}"></video><figcaption><b>${escape(base)}</b> <small>${info}${info ? ', ' : ''}${(statSync(join(out, 'trailers', f)).size / 1e6).toFixed(1)} MB</small></figcaption></figure>`;
  }).join('\n')}</div>` : '';
  writeFileSync(join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>FlightSim media</title>
<style>body{font:15px system-ui,sans-serif;background:#10141a;color:#dde;margin:1.5rem}h1,h2{font-weight:500}h2{margin-top:2rem;text-transform:capitalize;border-bottom:1px solid #334}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:1rem}.films{grid-template-columns:repeat(auto-fill,minmax(640px,1fr))}figure{margin:0;background:#181e27;border-radius:6px;overflow:hidden}
img,video{width:100%;display:block;background:#000}figcaption{padding:.6rem .8rem}small{color:#99a}code{font-size:11px;color:#8a9;word-break:break-all}a{color:#8cf}</style>
<h1>FlightSim hero pictures</h1><p>${shots.filter(s => existsSync(join(out, 'shots', `${s.name}.png`))).length} pictures. Click one for the lossless master. Made by <code>npm run media</code> (tools/media/README.md).</p>
${cards}
${videos}
`);
}

if (process.argv[1]?.endsWith('capture.mjs')) {
  const { parseArgs } = await import('./args.mjs');
  const o = parseArgs(process.argv.slice(2));
  await captureShots({ ...o, only: o.names });
  process.exit(0);
}
