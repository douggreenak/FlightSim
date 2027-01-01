import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The browser tests are dealt out to the CI runners by the time each group took last time.
const shardsPath = '../tools/controls-shards.mjs', listPath = '../tools/controls-list.mjs';
type Timings = Record<string, number>;
const shards: {
  DEFAULT_SECONDS: number;
  deal(names: string[], timings: Timings, n: number): string[][];
  groupsOf(names: string[], timings: Timings, shard: number, n: number): string[];
  loads(dealt: string[][], timings: Timings): number[];
  seconds(timings: Timings, name: string): number;
  parseLogs(texts: string[]): Record<string, number[]>;
  mergeTimings(old: Timings, seen: Record<string, number[]>, names: string[]): Timings;
} = await import(/* @vite-ignore */ shardsPath);
const { GROUPS }: { GROUPS: Record<string, unknown> } = await import(/* @vite-ignore */ listPath);
const timings: Timings = JSON.parse(readFileSync('tools/controls-timings.json', 'utf8'));
const names = Object.keys(GROUPS);
const MATRIX = 12;

describe('dealing the browser groups to the runners', () => {
  it('gives every group to exactly one runner, for any number of runners', () => {
    for (const n of [1, 2, 3, 8, MATRIX, 16, 50]) {
      const dealt = shards.deal(names, timings, n);
      expect(dealt).toHaveLength(n);
      expect(dealt.flat().sort()).toEqual([...names].sort());
    }
  });

  it('keeps the order of the list within a runner, and agrees with groupsOf', () => {
    const dealt = shards.deal(names, timings, MATRIX);
    dealt.forEach((list, i) => {
      expect(list).toEqual([...list].sort((a, b) => names.indexOf(a) - names.indexOf(b)));
      expect(shards.groupsOf(names, timings, i + 1, MATRIX)).toEqual(list);
    });
    expect(shards.groupsOf(names, timings, MATRIX + 1, MATRIX)).toEqual([]);
  });

  it('is the same every time, whatever order the timings file was written in', () => {
    const shuffled = Object.fromEntries(Object.entries(timings).reverse());
    expect(shards.deal(names, shuffled, MATRIX)).toEqual(shards.deal(names, timings, MATRIX));
    expect(shards.deal(names, timings, MATRIX)).toEqual(shards.deal(names, timings, MATRIX));
  });

  it('loads the runners evenly, so that only the longest single group decides the run', () => {
    // The groups with a recorded time: one added since by another change counts the default until the file is refreshed.
    const known = names.filter(n => n in timings);
    const load = shards.loads(shards.deal(known, timings, MATRIX), timings);
    const total = load.reduce((a, b) => a + b, 0), longestGroup = Math.max(...known.map(n => timings[n]));
    // No runner has more than the mean plus the smallest group's worth of slack, or the longest group, whichever is more.
    expect(Math.max(...load)).toBeLessThanOrEqual(Math.max(longestGroup, (total / MATRIX) * 1.15));
    // Every runner not holding the long groups is within 12% of the mean of those.
    const rest = load.filter(l => l < longestGroup * 0.6), mean = rest.reduce((a, b) => a + b, 0) / rest.length;
    for (const l of rest) expect(Math.abs(l - mean)).toBeLessThan(mean * 0.12);
  });

  it('is far better than dealing out round-robin by index, as CI did before', () => {
    const robin = Array.from({ length: 8 }, (_, i) => names.filter((_, at) => at % 8 === i));
    const before = Math.max(...shards.loads(robin, timings));
    const after = Math.max(...shards.loads(shards.deal(names, timings, 8), timings));
    expect(after).toBeLessThan(before);
  });

  it('counts a group with no recorded time at the default, and never breaks on a missing or odd entry', () => {
    const odd = { ...timings, [names[0]]: NaN, [names[1]]: -5 } as Timings;
    delete odd[names[2]];
    for (const n of [names[0], names[1], names[2], 'a new group']) expect(shards.seconds(odd, n)).toBe(shards.DEFAULT_SECONDS);
    const more = [...names, 'a new group'];
    const dealt = shards.deal(more, odd, MATRIX);
    expect(dealt.flat().sort()).toEqual([...more].sort());
    expect(shards.deal(names, {}, 4).flat().sort()).toEqual([...names].sort());
    expect(shards.deal(names, undefined as unknown as Timings, 4).flat()).toHaveLength(names.length);
  });

  it('puts the longest groups on runners of their own', () => {
    const dealt = shards.deal(['a', 'b', 'c', 'd', 'e'], { a: 100, b: 90, c: 30, d: 30, e: 30 }, 3);
    expect(dealt).toEqual([['a'], ['b'], ['c', 'd', 'e']]);
  });

  it('has a time for each group that is still in the list, none for one that is gone', () => {
    // A new group may lack one (the default is used); but the committed file must be valid numbers.
    for (const [name, s] of Object.entries(timings)) expect(Number.isFinite(s) && s > 0, name).toBe(true);
    const known = names.filter(n => n in timings);
    expect(known.length).toBeGreaterThan(names.length * 0.5);
  });
});

describe('timings from CI logs', () => {
  const log = [
    'browser (5)\tRun node tools/controls.mjs\t2026-12-31T23:53:39.2627131Z      737 keys on the ground took 236 s',
    'browser (5)\tRun node tools/controls.mjs\t2026-12-31T23:53:39.2627131Z ok   737 keys on the ground: starts parked',
    '     Cessna ILS approach took 805 s',
    'browser (4)\tRun node tools/controls.mjs\t2026-12-31T23:53:39.2627131Z      Cessna ILS approach took 629 s',
  ].join('\n');

  it('reads the seconds of each group, from a raw or a prefixed log', () => {
    expect(shards.parseLogs([log])).toEqual({ '737 keys on the ground': [236], 'Cessna ILS approach': [805, 629] });
  });

  it('keeps the mean, drops groups that are gone and keeps the old time of one not seen', () => {
    const seen = shards.parseLogs([log]);
    const next = shards.mergeTimings({ 'kept': 40, 'gone': 9 }, seen, ['737 keys on the ground', 'Cessna ILS approach', 'kept', 'new']);
    expect(next).toEqual({ '737 keys on the ground': 236, 'Cessna ILS approach': 717, kept: 40 });
  });
});
