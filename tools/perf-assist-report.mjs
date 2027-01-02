#!/usr/bin/env node
/**
 * Reads the log of a tools/perf-assist.mjs run (the page warnings `BENCH <name> <piece> <text>` that tools/shots.mjs prints) and prints one line a scene.
 *   node tools/perf-assist-report.mjs before.log [after.log]
 * With two logs it prints them side by side (main-thread milliseconds while loading, per frame, frame time and GPU time).
 */
import { readFileSync } from 'node:fs';

export function parse(log) {
  const pieces = new Map();
  for (const line of log.split('\n')) {
    const m = /^warning BENCH (\S+) (\d+) (.*)$/.exec(line);
    if (m) { const p = pieces.get(m[1]) ?? []; p[+m[2]] = m[3]; pieces.set(m[1], p); }
  }
  const out = {};
  for (const [name, p] of pieces) { try { out[name] = JSON.parse(p.join('')); } catch { out[name] = { error: 'unreadable' }; } }
  return out;
}

const load = b => Object.fromEntries(Object.entries(b.load ?? {}).map(([k, v]) => { const [ms, calls, worst] = v.split('/').map(Number); return [k, { ms, calls, worst }]; }));
const sum = (o, keys) => keys.reduce((n, k) => n + (o[k]?.ms ?? 0), 0);
export function row(name, b) {
  if (!b) return `${name.padEnd(26)} (missing)`;
  if (b.error) return `${name.padEnd(26)} ERROR ${b.error.slice(0, 120)}`;
  const l = load(b), f = b.frame ?? {};
  const tile = sum(l, ['tile:mesh', 'tile:plant', 'tile:spots', 'tile:shore', 'job:lattice:inline', 'job:spots:inline', 'job:shore:inline', 'job:landDetail:inline', 'job:noise:inline', 'job:puffs:inline']);
  return `${name.padEnd(26)} frame median ${String(b.medianMs).padStart(5)} ms p95 ${String(b.p95Ms).padStart(5)} | gpu ${b.gpu?.medianMs ?? '-'} ms | js/frame ${f['frame:js'] ?? '-'} render ${f['frame:render'] ?? '-'} sel ${f['frame:terrain-select'] ?? '-'} trees ${f['frame:trees'] ?? '-'} upd ${f['frame:scenery-update'] ?? '-'} | load: tile work on page ${tile.toFixed(0)} ms (mesh ${l['tile:mesh']?.ms ?? '-'}, plant ${l['tile:plant']?.ms ?? '-'}), long tasks ${b.loadLongTasks?.count ?? '-'} (${b.loadLongTasks?.ms ?? '-'} ms, worst ${b.loadLongTasks?.worst ?? '-'}); in-frame long tasks ${b.frameLongTasks?.count ?? '-'} | pool ${b.pool ? `${b.pool.mode} ${b.pool.workers}w off ${b.pool.offloaded} in ${b.pool.inline} worker ${b.pool.workerMs} ms` : '-'}`;
}

if (process.argv[1]?.endsWith('perf-assist-report.mjs')) {
  const [a, b] = process.argv.slice(2).map(f => parse(readFileSync(f, 'utf8')));
  for (const name of Object.keys(a)) {
    console.log('before', row(name, a[name]));
    if (b) console.log('after ', row(name, b[name]));
  }
}
