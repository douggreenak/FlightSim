import { describe, expect, it } from 'vitest';
import { noiseField } from '../src/terrain/noise';

describe('ground noise', () => {
  const size = 64, field = noiseField(size, 4);

  it('stays between nought and one', () => {
    expect(Math.min(...field)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...field)).toBeLessThanOrEqual(1);
  });

  it('repeats without a seam', () => {
    // The step from the last column back to the first is no bigger than a step within.
    let inside = 0, seam = 0;
    for (let j = 0; j < size; j++) {
      for (let i = 0; i + 1 < size; i++) inside = Math.max(inside, Math.abs(field[j * size + i + 1] - field[j * size + i]));
      seam = Math.max(seam, Math.abs(field[j * size] - field[j * size + size - 1]));
    }
    expect(seam).toBeLessThanOrEqual(inside);
  });
});
