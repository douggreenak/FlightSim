import { describe, expect, it } from 'vitest';
import { treeTint } from '../src/terrain/trees';

describe('the tint of a single tree', () => {
  const tints = Array.from({ length: 400 }, (_, i) => treeTint(i, 0.45));
  it('varies little in brightness', () => {
    const lum = tints.map(c => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b);
    expect(Math.max(...lum) / Math.min(...lum)).toBeLessThan(1.5);
  });
  it('spreads in hue, so an autumn stand is not one colour', () => {
    const ratio = tints.map(c => c.g / c.r);
    expect(Math.max(...ratio) / Math.min(...ratio)).toBeGreaterThan(1.25);
    expect(Math.max(...ratio) / Math.min(...ratio)).toBeLessThan(1.6);
  });
  it('stays within sensible bounds', () => {
    for (const c of tints) for (const v of [c.r, c.g, c.b]) { expect(v).toBeGreaterThan(0.5); expect(v).toBeLessThan(1.4); }
  });
});
