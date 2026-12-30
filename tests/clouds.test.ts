import { describe, expect, it } from 'vitest';
import { heap } from '../src/clouds';

const cells = Array.from({ length: 400 }, (_, k) => [k % 20, Math.floor(k / 20)] as const);

describe('cumulus', () => {
  it('puts the same cloud in the same place every time', () => {
    expect(heap(3, -7, 1)).toEqual(heap(3, -7, 1));
  });
  it('fills about the share of cells the cover asks for', () => {
    const share = cells.filter(([i, j]) => heap(i, j, 0.4)).length / cells.length;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.5);
  });
  it('keeps every puff above the cloud base, and near its own cloud', () => {
    for (const [i, j] of cells) {
      const h = heap(i, j, 1)!;
      for (const p of h.puffs) {
        expect(p.y).toBeGreaterThan(0);
        expect(Math.hypot(p.x - h.x, p.z - h.z)).toBeLessThan(h.wide);
      }
    }
  });
});
