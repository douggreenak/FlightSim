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
  // [shot name, caption, the aircraft it is for (left out: every aircraft)]. The screen shows the pictures of the aircraft about
  // to load, so that a 737 never opens on the Cessna's seat; each aircraft's set is five pictures.
  ['fairbanks-sunrise', 'Fairbanks at sunrise', 'c172'],
  ['b737-final-dusk', 'Final approach at dusk', 'b738max'],
  ['denali-summer-10k', 'Denali, 10,000 ft', 'c172'],
  ['b737-flight-deck-day', 'Flight deck, runway 02L', 'b738max'],
  ['fairbanks-runway-cessna-summer', 'Runway 02L, Fairbanks', 'c172'],
  ['b737-denali-10k', 'Cruising past Denali', 'b738max'],
  ['denali-alpenglow', 'Alpenglow on the Alaska Range', 'c172'],
  ['b737-gate-exterior', 'At the gate, Fairbanks', 'b738max'],
  ['aurora-kp9', 'Northern lights over the Interior'],
];
/** Each picture at most this many bytes; the set of one aircraft at most TOTAL (the whole folder is a little more than that twice over). */
const EACH = 210 * 1024, TOTAL = 1.5 * 1024 * 1024, WIDTH = 1920;

const [from] = process.argv.slice(2);
if (!from) { console.error('usage: node tools/loading-images.mjs <folder with NAME.png masters>'); process.exit(1); }
const out = resolve('public/loading');
mkdirSync(out, { recursive: true });
let total = 0;
const slides = [];
const sizes = {};
for (const [name, caption, aircraft] of SLIDES) {
  const src = join(resolve(from), `${name}.png`);
  const dest = join(out, `${name}.webp`);
  // Only what has a new master is drawn again: a picture that is already in public/loading/ stays as it is, so that adding a
  // few stills does not need every master again.
  if (!existsSync(src)) {
    if (!existsSync(dest)) { console.error(`missing ${src} and no ${dest}: skipped`); continue; }
    console.log(`${name}.webp  kept (${(statSync(dest).size / 1024).toFixed(0)} KB)`);
    total += statSync(dest).size;
    sizes[name] = statSync(dest).size;
    slides.push({ file: `${name}.webp`, caption, ...(aircraft && { aircraft: [aircraft] }) });
    continue;
  }
  for (let q = 84; q >= 50; q -= 3) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-vf', `scale=${WIDTH}:-2:flags=lanczos`, '-c:v', 'libwebp', '-q:v', String(q), '-compression_level', '6', '-frames:v', '1', dest]);
    if (r.status !== 0) { console.error(String(r.stderr)); process.exit(1); }
    if (statSync(dest).size <= EACH) { console.log(`${name}.webp  q${q}  ${(statSync(dest).size / 1024).toFixed(0)} KB`); break; }
  }
  total += statSync(dest).size;
  sizes[name] = statSync(dest).size;
  slides.push({ file: `${name}.webp`, caption, ...(aircraft && { aircraft: [aircraft] }) });
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ _about: 'The loading screen (src/loading.ts). Made by tools/loading-images.mjs. Drop loop.webm or loop.mp4 next to these and it plays instead of the stills.', slides }, null, 1) + '\n');
// What one visit downloads: the pictures for every aircraft plus those of its own.
const perAircraft = [...new Set(SLIDES.map(s => s[2]).filter(Boolean))].map(a => [a, SLIDES.filter(s => !s[2] || s[2] === a).reduce((n, s) => n + (sizes[s[0]] ?? 0), 0)]);
for (const [a, bytes] of perAircraft) console.log(`${a}: ${(bytes / 1024).toFixed(0)} KB${bytes > TOTAL ? ' (OVER THE LIMIT)' : ''}`);
console.log(`${slides.length} pictures, ${(total / 1024).toFixed(0)} KB in all`);
