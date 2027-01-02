import { describe, expect, it } from 'vitest';
import { snowlineAt, snowlineM } from '../src/terrain/snowline';

describe('snow line', () => {
  it('is at the valley floors in winter and highest in summer', () => {
    for (const m of [1, 2, 3, 11, 12]) expect(snowlineM(m, 15)).toBe(0);
    expect(snowlineM(7, 15)).toBeGreaterThan(1400);
    expect(snowlineM(7, 15)).toBeGreaterThan(snowlineM(3, 15) + 1400);
  });
  it('climbs through spring and falls through autumn', () => {
    const line = [4, 5, 6, 7].map(m => snowlineM(m, 15));
    expect(line).toEqual([...line].sort((a, b) => a - b));
    const fall = [8, 9, 10, 11].map(m => snowlineM(m, 15));
    expect(fall).toEqual([...fall].sort((a, b) => b - a));
  });
  it('moves through the month without a jump at its end', () => {
    expect(Math.abs(snowlineM(5, 31) - snowlineM(6, 1))).toBeLessThan(60);
    expect(Math.abs(snowlineM(12, 31) - snowlineM(1, 1))).toBeLessThan(1);
    expect(snowlineM(5, 1)).toBeLessThan(snowlineM(5, 28));
  });
  it('is lower the further north, and never negative', () => {
    expect(snowlineM(7, 15, 66)).toBeLessThan(snowlineM(7, 15, 63));
    expect(snowlineM(7, 15, 70)).toBeGreaterThan(0);
    expect(snowlineM(1, 5, 70)).toBe(0);
  });
  it('reads a date in Alaska time', () => {
    expect(snowlineAt(new Date('2026-07-15T20:00:00Z'))).toBe(snowlineM(7, 15));
    // 03:00 UTC on 1 August is still 31 July in Alaska.
    expect(snowlineAt(new Date('2026-08-01T03:00:00Z'))).toBe(snowlineM(7, 31));
  });
});
