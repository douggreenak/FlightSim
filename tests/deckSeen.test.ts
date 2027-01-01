import { describe, expect, it } from 'vitest';
import { roomSeenFromOutside } from '../src/cabinShade';

describe('flight deck seen through the windows from outside', () => {
  it('leaves the view from the seat alone', () => {
    expect(roomSeenFromOutside(false, 0)).toEqual({ fill: 1, direct: 1 });
    expect(roomSeenFromOutside(false, 1)).toEqual({ fill: 1, direct: 1 });
  });
  it('is a shaded room by day: less fill, most of the direct light', () => {
    const day = roomSeenFromOutside(true, 0);
    expect(day.fill).toBeLessThan(0.5);
    expect(day.direct).toBeLessThan(1);
    expect(day.direct).toBeGreaterThan(day.fill);
  });
  it('is dimmer in fill and keeps its own lamps at night', () => {
    const day = roomSeenFromOutside(true, 0), night = roomSeenFromOutside(true, 1);
    expect(night.fill).toBeLessThan(day.fill);
    expect(night.direct).toBe(1);
  });
});
