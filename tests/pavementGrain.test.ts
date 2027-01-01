import { describe, expect, it } from 'vitest';
import { grainBytes } from '../src/terrain/pavementGrain';

describe('asphalt micro-relief tile', () => {
  const size = 64, bytes = grainBytes(size);
  it('is a full RGBA square, the same every time', () => {
    expect(bytes.length).toBe(size * size * 4);
    expect(grainBytes(size)).toEqual(bytes);
  });
  it('is flat on average (slopes centred on one half) with some relief', () => {
    for (const c of [0, 1, 2]) {
      let sum = 0, sq = 0;
      for (let i = c; i < bytes.length; i += 4) { sum += bytes[i]; sq += bytes[i] ** 2; }
      const n = size * size, mean = sum / n, sd = Math.sqrt(sq / n - mean * mean);
      expect(mean).toBeGreaterThan(118);
      expect(mean).toBeLessThan(138);
      expect(sd).toBeGreaterThan(c === 2 ? 5 : 4);
      expect(sd).toBeLessThan(80);
    }
  });
  it('tiles: the step over the wrapped edge is like the steps inside', () => {
    let inside = 0, edge = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size - 1; x++) inside += Math.abs(bytes[(y * size + x + 1) * 4 + 2] - bytes[(y * size + x) * 4 + 2]);
      edge += Math.abs(bytes[(y * size) * 4 + 2] - bytes[(y * size + size - 1) * 4 + 2]);
    }
    expect(edge / size).toBeLessThan((inside / (size * (size - 1))) * 2.5 + 2);
  });
});
