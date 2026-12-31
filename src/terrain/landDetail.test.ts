import { describe, expect, it } from 'vitest';
import { grassField, gravelField, landDetailBytes, LAND_SIZE, mossField, rippleField } from './landDetail';

const stats = (bytes: Uint8Array, channel: number) => {
  const v: number[] = [];
  for (let i = channel; i < bytes.length; i += 4) v.push(bytes[i]);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return { mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) };
};

describe('land-cover detail texture', () => {
  const bytes = landDetailBytes();
  it('has four channels of mid grey with some contrast and no clipping to flat', () => {
    expect(bytes.length).toBe(LAND_SIZE * LAND_SIZE * 4);
    for (let c = 0; c < 4; c++) {
      const { mean, sd } = stats(bytes, c);
      expect(mean).toBeGreaterThan(115);
      expect(mean).toBeLessThan(140);
      expect(sd).toBeGreaterThan(25);
      expect(sd).toBeLessThan(60);
    }
  });
  it('is the same every time', () => {
    expect(landDetailBytes(64)).toEqual(landDetailBytes(64));
  });
  it('tiles: the step across the wrapped edge is no bigger than steps inside', () => {
    const size = 128;
    for (const field of [grassField(size), gravelField(size), mossField(size), rippleField(size)]) {
      let inside = 0, edge = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size - 1; x++) inside += Math.abs(field[y * size + x + 1] - field[y * size + x]);
        edge += Math.abs(field[y * size] - field[y * size + size - 1]);
      }
      inside /= size * (size - 1);
      edge /= size;
      expect(edge).toBeLessThan(inside * 2.5 + 0.02);
    }
  });
  it('the size of the whole texture stays small', () => {
    expect(bytes.length).toBeLessThan(1024 * 1024);
  });
});
