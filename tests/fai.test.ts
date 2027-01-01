import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { largelyWithin, withinAny, type FaiBuilding } from '../src/terrain/fai';

const fai: FaiBuilding[] = JSON.parse(readFileSync('public/data/fai.json', 'utf8'));

describe('Fairbanks International', () => {
  it('has one terminal and its hangars', () => {
    expect(fai.filter(b => b.kind === 'terminal')).toHaveLength(1);
    expect(fai.filter(b => b.kind === 'hangar').length).toBeGreaterThan(40);
  });
  it('leaves the town boxes out only where its own buildings stand', () => {
    const square: FaiBuilding = { kind: 'shed', box: [0.5, 0.5, 1, 1, 0], ring: [[0, 0], [0, 1], [1, 1], [1, 0]] };
    expect(withinAny([square], 0.5, 0.5)).toBe(true);
    expect(withinAny([square], 1.5, 0.5)).toBe(false);
  });
  it('counts a big box whose middle is in a bend of an outline as on it', () => {
    // An L of two arms, each 0.0005 degrees wide.
    const bend: FaiBuilding = { kind: 'terminal', box: [0, 0, 1, 1, 0], ring: [[0, 0], [0, 0.002], [0.0005, 0.002], [0.0005, 0.0005], [0.002, 0.0005], [0.002, 0]] };
    const middle = [0.0012, 0.0012, 200, 200, 0];
    expect(withinAny([bend], 0.0012, 0.0012)).toBe(false);
    expect(largelyWithin([bend], middle, 0.1)).toBe(true);
    expect(largelyWithin([bend], [0.05, 0.05, 20, 20, 0])).toBe(false);
  });
});
