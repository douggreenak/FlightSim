import { describe, expect, it } from 'vitest';
import { heads, LOW_KEEP, rampGlow } from '../src/terrain/apronLight';

describe('apron floodlights', () => {
  it('are out by day, full at night and eased between', () => {
    expect(rampGlow(1)).toBe(0);
    expect(rampGlow(0.58)).toBe(0);
    expect(rampGlow(0.3)).toBe(1);
    expect(rampGlow(0)).toBe(1);
    const mid = rampGlow(0.44);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
  });

  it('keep every lamp head on the normal tiers and a share on Low', () => {
    expect(heads(30, false)).toHaveLength(30);
    const low = heads(30, true);
    expect(low).toHaveLength(Math.ceil(30 / LOW_KEEP));
    expect(low[0]).toBe(0);
    expect(heads(0, true)).toEqual([]);
  });
});
