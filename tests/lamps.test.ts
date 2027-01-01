import { describe, expect, it } from 'vitest';
import { lampHaze, paintFade } from '../src/terrain/airport';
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
  it('is full-bright where clean and dimmed where chipped or grimy', () => {
    expect(paintFade(0.8, 0.2)).toBe(1);
    expect(paintFade(0.1, 0.2)).toBeCloseTo(0.55);
    expect(paintFade(0.8, 0.95)).toBeLessThan(0.85);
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
