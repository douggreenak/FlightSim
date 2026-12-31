import { describe, expect, it } from 'vitest';
import { lampHaze, paintFade } from '../src/terrain/airport';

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
