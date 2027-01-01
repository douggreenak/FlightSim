#!/usr/bin/env node
/**
 * Deals the browser-test groups out to the CI runners by measured time, so that every runner finishes about together.
 *   node tools/controls-shards.mjs plan [shards]        what each of the shards would run, and the load on it
 *   node tools/controls-shards.mjs update log-files…    rewrites tools/controls-timings.json from CI logs
 *                                                       (`gh run view <id> --log > log.txt`, of green runs; the mean of the runs is kept)
 * tools/controls.mjs prints "<group> took N s" after each group; that is all `update` reads.
 *
 * The dealing is longest-first (LPT): groups from the slowest down, each to the shard with the least load so far. It needs nothing
 * but the group names and tools/controls-timings.json, so every runner comes to the same answer; a group with no entry in the
 * file (a new one) counts DEFAULT_SECONDS, so a missing entry never breaks anything, it only balances a little worse.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TIMINGS_FILE = fileURLToPath(new URL('./controls-timings.json', import.meta.url));
/** What a group with no measured time is taken to need: a little more than the typical one. */
export const DEFAULT_SECONDS = 150;

export function loadTimings(file = TIMINGS_FILE) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; }
}

/** The seconds to plan for a group; junk or a missing entry counts the default. */
export const seconds = (timings, name) => (Number.isFinite(timings?.[name]) && timings[name] > 0 ? timings[name] : DEFAULT_SECONDS);

/** Deals the group names out to `shards` lists (each in the order the names were given), longest first, to the least loaded. */
export function deal(names, timings, shards) {
  const n = Math.max(1, Math.floor(shards) || 1);
  const load = Array(n).fill(0), out = Array.from({ length: n }, () => []);
  const order = names.map((name, at) => ({ name, at, s: seconds(timings, name) })).sort((a, b) => b.s - a.s || a.at - b.at);
  for (const g of order) {
    // The first of the least loaded, so that ties always break the same way.
    const to = load.indexOf(Math.min(...load));
    load[to] += g.s;
    out[to].push(g);
  }
  return out.map(list => list.sort((a, b) => a.at - b.at).map(g => g.name));
}

/** The groups shard `shard` (1-based) of `shards` runs. */
export const groupsOf = (names, timings, shard, shards) => deal(names, timings, shards)[shard - 1] ?? [];

/** Planned seconds of each shard. */
export const loads = (dealt, timings) => dealt.map(list => list.reduce((sum, name) => sum + seconds(timings, name), 0));

/** "<group> took N s" lines of one or more logs (with or without the prefixes `gh run view --log` puts before them) → name → [seconds]. */
export function parseLogs(texts) {
  const found = {};
  for (const text of texts) for (const line of text.split('\n')) {
    const m = /\s{5}(\S.*?) took (\d+) s\s*$/.exec(line);
    if (m) (found[m[1]] ??= []).push(+m[2]);
  }
  return found;
}

/** The mean of what was seen, for the groups that still exist; the old entry stays for one not seen. */
export function mergeTimings(old, seen, names) {
  const next = {};
  for (const name of names) {
    const runs = seen[name];
    const v = runs?.length ? Math.round(runs.reduce((a, b) => a + b, 0) / runs.length) : old[name];
    if (Number.isFinite(v) && v > 0) next[name] = v;
  }
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  const { GROUPS } = await import('./controls-list.mjs');
  const names = Object.keys(GROUPS), timings = loadTimings();
  if (cmd === 'update' && args.length) {
    const next = mergeTimings(timings, parseLogs(args.map(f => readFileSync(f, 'utf8'))), names);
    writeFileSync(TIMINGS_FILE, JSON.stringify(next, null, 2) + '\n');
    console.log(`${Object.keys(next).length} of ${names.length} groups have a time; ${names.filter(n => !(n in next)).join(', ') || 'none missing'}`);
  } else if (cmd === 'plan') {
    const dealt = deal(names, timings, +(args[0] ?? 8)), l = loads(dealt, timings);
    dealt.forEach((list, i) => console.log(`shard ${i + 1}: ${String(l[i]).padStart(4)} s  ${list.join(' | ')}`));
    console.log(`total ${l.reduce((a, b) => a + b, 0)} s, longest ${Math.max(...l)} s, mean ${Math.round(l.reduce((a, b) => a + b, 0) / l.length)} s`);
  } else {
    console.log('usage: controls-shards.mjs plan [shards] | update log-files…');
    process.exit(2);
  }
}
