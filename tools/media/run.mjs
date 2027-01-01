#!/usr/bin/env node
/**
 * One command for all the pictures and films:   npm run media -- [options]   (see --help and tools/media/README.md)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { HELP, parseArgs } from './args.mjs';
import { captureShots } from './capture.mjs';
import { ROOT, readShots } from './lib.mjs';
import { renderTrailer } from './trailer.mjs';

const o = parseArgs(process.argv.slice(2));
if (o.help) { console.log(HELP); process.exit(0); }
const trailers = readdirSync(join(ROOT, 'tools/media/trailers')).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''));
if (o.list) {
  console.log('Shots:');
  for (const s of readShots().shots) console.log(`  ${s.name.padEnd(34)} ${s.caption}`);
  console.log('Trailers:');
  for (const t of trailers) console.log(`  ${t}`);
  process.exit(0);
}
if (!existsSync(join(process.env.DIST ?? join(ROOT, 'dist'), 'index.html'))) {
  console.log('No built simulator yet: building it first (npm run build).');
  if (spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) process.exit(1);
}
const began = Date.now();
if (o.names) {
  const known = new Set([...readShots().shots.map(s => s.name), ...trailers]);
  const unknown = o.names.filter(n => !known.has(n));
  if (unknown.length) { console.error(`Unknown name: ${unknown.join(', ')}. Try: npm run media -- --list`); process.exit(1); }
}
if (o.what.shots) await captureShots({ ...o, only: o.names });
if (o.what.trailer) for (const name of trailers) if (!o.names || o.names.includes(name)) await renderTrailer(name, o);
if (o.names && !o.what.shots) { /* the contact sheet is rewritten by captureShots only */ }
console.log(`Done in ${((Date.now() - began) / 60000).toFixed(1)} minutes. Open media/out/index.html to look through everything.`);
process.exit(0);
