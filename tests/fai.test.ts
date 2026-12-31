import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withinAny, type FaiBuilding } from '../src/terrain/fai';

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
});
