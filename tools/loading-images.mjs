#!/usr/bin/env node
/**
 * Makes the loading screen's pictures: public/loading/*.webp and public/loading/manifest.json.
 *
 *   node tools/loading-images.mjs <folder of 2560x1440 masters named NAME.png>
 *
 * The masters are the hero screenshots of the media pipeline (tools/media, `npm run media -- --only NAME,...`; they end up
 * in media/out/shots). Each is scaled to 1920 wide and written as WebP at the best quality that still fits the size limit,
 * so that the whole loading screen is a download of about a megabyte and a half at most. Needs ffmpeg with libwebp.
 * Nothing is downloaded: the pictures are renders of this simulator (its map data is credited in the README).
 *
 * The order below is the order of the show: the first picture is the one that is on screen first, so it is the strongest.
 * To use other pictures, change the list and run it again; tests/loadingScreen.test.ts checks the result.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * [shot name in tools/media/shots.json, caption]. Rendered and left out after looking at them: anchorage-skyline (spiky rock-like
 * terrain artefacts on the inlet's tidal flats) and winter-snow-landscape (a flat white plain with nothing to look at).
 */
export const SLIDES = [
  ['fairbanks-sunrise', 'Fairbanks at sunrise'],
  ['denali-summer-10k', 'Denali, 10,000 ft'],
  ['b737-final-dusk', 'Final approach at dusk'],
  ['fairbanks-runway-cessna-summer', 'Runway 02L, Fairbanks'],
  ['denali-alpenglow', 'Alpenglow on the Alaska Range'],
  ['denali-winter-10k', 'Denali in winter light'],
  ['aurora-kp9', 'Northern lights over the Interior'],
];
/** Each picture at most this many bytes; the set at most TOTAL. */
const EACH = 230 * 1024, TOTAL = 1.5 * 1024 * 1024, WIDTH = 1920;

const [from] = process.argv.slice(2);
if (!from) { console.error('usage: node tools/loading-images.mjs <folder with NAME.png masters>'); process.exit(1); }
const out = resolve('public/loading');
mkdirSync(out, { recursive: true });
let total = 0;
const slides = [];
for (const [name, caption] of SLIDES) {
  const src = join(resolve(from), `${name}.png`);
  if (!existsSync(src)) { console.error(`missing ${src}: skipped`); continue; }
  const dest = join(out, `${name}.webp`);
  for (let q = 84; q >= 50; q -= 3) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-vf', `scale=${WIDTH}:-2:flags=lanczos`, '-c:v', 'libwebp', '-q:v', String(q), '-compression_level', '6', '-frames:v', '1', dest]);
    if (r.status !== 0) { console.error(String(r.stderr)); process.exit(1); }
    if (statSync(dest).size <= EACH) { console.log(`${name}.webp  q${q}  ${(statSync(dest).size / 1024).toFixed(0)} KB`); break; }
  }
  total += statSync(dest).size;
  slides.push({ file: `${name}.webp`, caption });
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ _about: 'The loading screen (src/loading.ts). Made by tools/loading-images.mjs. Drop loop.webm or loop.mp4 next to these and it plays instead of the stills.', slides }, null, 1) + '\n');
console.log(`${slides.length} pictures, ${(total / 1024).toFixed(0)} KB${total > TOTAL ? ' (OVER THE LIMIT)' : ''}`);
