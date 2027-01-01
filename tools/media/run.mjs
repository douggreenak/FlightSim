#!/usr/bin/env node
/**
 * One command for all the pictures and films:   npm run media -- [options]   (see --help and tools/media/README.md)
 * Without options it makes every screenshot and then every film in tools/media/trailers/.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HELP, parseArgs } from './args.mjs';
import { captureShots } from './capture.mjs';
import { OUT, ROOT, readShots } from './lib.mjs';
import { prepareTrailer } from './moves.mjs';
import { timeline } from './path.mjs';
import { loadTrailer, renderTrailer, resolveSettings, trailerNames } from './trailer.mjs';

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
const hours = seconds => (seconds >= 5400 ? `${(seconds / 3600).toFixed(1)} h` : `${Math.round(seconds / 60)} min`);

/** One line about a film: its length and segments at the frame rate it would be drawn at. */
export function describeFilm(name, opts = {}) {
  const film = prepareTrailer(loadTrailer(name)), settings = resolveSettings(film, opts), plan = timeline(film, settings.fps);
  return { name, title: film.title ?? name, seconds: plan.seconds, frames: plan.frames, segments: plan.segments.length, fps: settings.fps, width: settings.width, height: settings.height, blur: settings.blur, pictures: plan.segments.reduce((a, s) => a + s.frames, 0) * settings.blur };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { console.log(HELP); return; }
  const films = trailerNames();
  if (o.list) {
    console.log('Shots:');
    for (const s of readShots().shots) console.log(`  ${s.name.padEnd(34)} ${s.caption}`);
    console.log(`Films (length at ${o.quality === 'draft' ? 'draft' : 'final'} settings; ${films.length} of them, all made by a plain "npm run media"):`);
    for (const f of films) {
      const d = describeFilm(f, o);
      console.log(`  ${f.padEnd(34)} ${clock(d.seconds)} (${d.seconds.toFixed(1)} s), ${d.segments} segments, ${d.width}x${d.height} at ${d.fps} fps, ${d.pictures} pictures to draw`);
    }
    return;
  }
  if (!existsSync(join(process.env.DIST ?? join(ROOT, 'dist'), 'index.html'))) {
    console.log('No built simulator yet: building it first (npm run build).');
    if (spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) process.exit(1);
  }
  if (o.names) {
    const known = new Set([...readShots().shots.map(s => s.name), ...films]);
    const unknown = o.names.filter(n => !known.has(n));
    if (unknown.length) { console.error(`Unknown name: ${unknown.join(', ')}. Try: npm run media -- --list`); process.exit(1); }
  }
  const began = Date.now();
  const shotNames = o.names ? o.names.filter(n => readShots().shots.some(s => s.name === n)) : null;
  const filmNames = films.filter(f => !o.names || o.names.includes(f));
  const steps = [o.what.shots && (!o.names || shotNames.length) ? 'screenshots' : null, ...(o.what.trailer ? filmNames : [])].filter(Boolean);
  console.log(`Plan: ${steps.length} step${steps.length === 1 ? '' : 's'}: ${steps.join(', ')}`);
  const summary = { quality: o.quality, steps: [] };
  let n = 0;
  if (steps[0] === 'screenshots') {
    console.log(`\n=== Step ${++n} of ${steps.length}: screenshots ===`);
    const t0 = Date.now();
    const shots = await captureShots({ ...o, only: o.names ? shotNames : null });
    summary.steps.push({ step: 'screenshots', count: shots.length, seconds: Math.round((Date.now() - t0) / 1000) });
  }
  if (o.what.trailer) {
    for (const name of filmNames) {
      const d = describeFilm(name, o);
      console.log(`\n=== Step ${++n} of ${steps.length}: film ${name} (${clock(d.seconds)}, ${d.pictures} pictures) ===`);
      const t0 = Date.now();
      const report = await renderTrailer(name, o);
      summary.steps.push({ step: name, seconds: Math.round((Date.now() - t0) / 1000), film: report });
    }
  }
  mkdirSync(OUT, { recursive: true });
  summary.minutes = +((Date.now() - began) / 60000).toFixed(1);
  writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
  console.log('\nSummary');
  for (const s of summary.steps) {
    console.log(s.film ? `  film ${s.step.padEnd(12)} ${s.film.seconds.toFixed(1)} s ${s.film.width}x${s.film.height} at ${s.film.fps} fps, ${(s.film.bytes / 1e6).toFixed(0)} MB, made in ${hours(s.seconds)}` : `  ${s.step.padEnd(17)} ${s.count} pictures in ${hours(s.seconds)}`);
  }
  console.log(`Done in ${summary.minutes} minutes. Open media/out/index.html to look through everything (timings: media/out/timings.json, media/out/trailers/*.timings.json, media/out/summary.json).`);
}

if (process.argv[1]?.endsWith('run.mjs')) {
  await main();
  process.exit(0);
}
