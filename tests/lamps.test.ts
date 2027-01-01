import { describe, expect, it } from 'vitest';
import { lampHaze, paintFade, rubberField } from '../src/terrain/airport';
import { lampDraw, lampWaver } from '../src/terrain/lamps';

describe('runway lamps in haze', () => {
  it('fade smoothly with distance, with no cliff at the visibility', () => {
    let last = 1;
    for (let d = 0; d <= 60000; d += 1000) {
      const now = lampHaze(d, 16000);
      expect(now).toBeLessThanOrEqual(last);
      expect(last - now).toBeLessThan(0.12);
      last = now;
    }
    expect(lampHaze(0, 16000)).toBe(1);
  });
  it('reach farther in clear air than in haze', () => {
    expect(lampHaze(30000, 60000)).toBeGreaterThan(lampHaze(30000, 16000) * 10);
  });
});

describe('runway paint wear', () => {
  it('is full-bright where clean and only gently dimmed where chipped or grimy', () => {
    expect(paintFade(0.8, 0.2)).toBe(1);
    expect(paintFade(0.1, 0.2)).toBeGreaterThan(0.8);
    expect(paintFade(0.1, 0.2)).toBeLessThan(0.9);
    expect(paintFade(0.8, 0.95)).toBeLessThan(1);
    expect(paintFade(0.1, 0.95)).toBeGreaterThan(0.7);
  });
  it('changes smoothly with the chip noise (no hard-edged blotches)', () => {
    let last = paintFade(0, 0.2);
    for (let c = 0.01; c <= 1; c += 0.01) {
      const now = paintFade(c, 0.2);
      expect(Math.abs(now - last)).toBeLessThan(0.02);
      last = now;
    }
  });
});

describe('rubber in the touchdown zone', () => {
  const across = 64, along = 256, field = rubberField(across, along);
  const alpha = (j: number, i: number) => field[(j * across + i) * 4 + 3];
  it('lies in the wheel tracks, more in the middle of the zone than at its ends, and not at the outer edge', () => {
    let middle = 0, ends = 0, edge = 0;
    for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) {
      const a = alpha(j, i);
      if (j > along * 0.35 && j < along * 0.65) middle += a; else if (j < along * 0.1 || j > along * 0.9) ends += a;
      if (i < 2 || i >= across - 2) edge += a;
    }
    expect(middle / (along * 0.3)).toBeGreaterThan((ends / (along * 0.2)) * 2);
    expect(edge).toBeLessThan(middle * 0.02);
  });
  it('is faint enough to read as wear, never a black slab', () => {
    let top = 0;
    for (let k = 3; k < field.length; k += 4) top = Math.max(top, field[k]);
    expect(top).toBeLessThanOrEqual(128);
    expect(top).toBeGreaterThan(40);
  });
});

describe('far lamps', () => {
  it('are never drawn under the floor size and keep their light', () => {
    for (const want of [0.4, 1, 1.7, 2.3, 4, 9]) {
      const { drawn, share } = lampDraw(want, 2.3);
      expect(drawn).toBeGreaterThanOrEqual(2.3);
      // Peak times area is what the eye adds up: it is unchanged by the floor.
      expect(share * drawn * drawn).toBeCloseTo(want * want, 9);
      expect(share).toBeLessThanOrEqual(1);
    }
    expect(lampDraw(5, 2.3).share).toBe(1);
  });
  it('waver by a few percent at most, and not at all close up', () => {
    for (let t = 0; t < 20; t += 0.1) {
      expect(lampWaver(500, t, 1.3)).toBe(1);
      expect(Math.abs(lampWaver(20000, t, 1.3) - 1)).toBeLessThanOrEqual(0.05 + 1e-9);
    }
    // Slow: frame to frame (16 ms) it moves by far less than a percent.
    expect(Math.abs(lampWaver(20000, 1.016, 0.4) - lampWaver(20000, 1, 0.4))).toBeLessThan(0.004);
  });
});
