import { describe, expect, it } from 'vitest';
import { crashReason, safeStartAlt } from '../src/sim/crash';

describe('starting in the air', () => {
  it('lifts a start inside the terrain well clear of it (healy-2000 over high ground)', () => {
    expect(safeStartAlt(2000, 3500)).toBe(4500);
    expect(safeStartAlt(2000, 2000)).toBe(3000);
    expect(safeStartAlt(-50, 400)).toBe(1400);
  });
  it('lifts a start that is only just above the coarse ground', () => {
    expect(safeStartAlt(2300, 2000)).toBe(3000);
  });
  it('leaves a start with room alone', () => {
    expect(safeStartAlt(2000, 1300)).toBe(2000);
    expect(safeStartAlt(2500, 2000)).toBe(2500);
    expect(safeStartAlt(12500, 2000)).toBe(12500);
  });
  it('leaves it alone when the ground is unknown', () => {
    expect(safeStartAlt(2000, NaN)).toBe(2000);
  });
  it('the aircraft that would have started inside terrain no longer counts as a crash', () => {
    const at = (altFt: number, groundFt: number) => ({ aglFt: safeStartAlt(altFt, groundFt) - groundFt, vsFpm: 0, pitch: 0, roll: 0, gearPos: 1, groundHeightFt: 0 });
    expect(crashReason(at(2000, 3500))).toBeNull();
  });
});
