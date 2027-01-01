import { describe, expect, it } from 'vitest';
import { feetLabel, roadLook, roadRankLimit, stillFits } from '../src/ui/mapBase';

describe('the map base layer', () => {
  it('draws side streets only when close in', () => {
    expect(roadRankLimit(5)).toBe(5);
    expect(roadRankLimit(40)).toBe(3);
    expect(roadRankLimit(160)).toBe(1);
    // Never more roads as the map zooms out.
    let last = 5;
    for (const r of [5, 10, 20, 40, 80, 160]) { expect(roadRankLimit(r)).toBeLessThanOrEqual(last); last = roadRankLimit(r); }
  });

  it('draws roads lighter and wider on the far maps, so that they read at 40 and 160 NM', () => {
    const lum = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
    for (const rank of [0, 1, 2, 3]) {
      expect(lum(roadLook(rank, 40).colour)).toBeGreaterThan(lum(roadLook(rank, 10).colour));
      expect(roadLook(rank, 160).width).toBeGreaterThanOrEqual(roadLook(rank, 10).width);
    }
    expect(roadLook(5, 5)).toEqual({ colour: '#32373c', width: 1 });
  });

  const base = { radius: 40, turn: 0.2, w: 300, h: 300, dx: 0, dy: 0 };
  it('keeps the picture while the aircraft is near where it was drawn', () => {
    expect(stillFits(base, { ...base, dx: 60, dy: -50 })).toBe(true);
  });
  it('draws again when the scale, size or turn changes, or the aircraft has moved far', () => {
    expect(stillFits(null, base)).toBe(false);
    expect(stillFits(base, { ...base, radius: 20 })).toBe(false);
    expect(stillFits(base, { ...base, w: 400 })).toBe(false);
    expect(stillFits(base, { ...base, turn: 0.3 })).toBe(false);
    expect(stillFits(base, { ...base, dx: 80 })).toBe(false);
    expect(stillFits(base, { ...base, dy: -80 })).toBe(false);
  });
});

describe('spot heights', () => {
  it('are written in feet with a comma, as an altimeter reads', () => {
    expect(feetLabel(0)).toBe('0');
    expect(feetLabel(133.8)).toBe('440');
    expect(feetLabel(1524)).toBe('5,000');
    expect(feetLabel(6190)).toBe('20,310');
  });
});
