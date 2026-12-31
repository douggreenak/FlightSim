import { describe, expect, it } from 'vitest';
import { readLink } from '../src/ui/link';

describe('links to a place', () => {
  it('reads a position, time and view', () => {
    const l = readLink('?lat=64.8&lon=-147.8&alt=2000&hdg=90&month=1&view=outside&paused=1');
    expect(l.start).toEqual({ lat: 64.8, lon: -147.8, headingTrue: 90, groundElevFt: 439, altFt: 2000 });
    expect(l).toMatchObject({ month: 1, hour: null, view: 'outside', paused: true });
  });
  it('ignores a link without a position, and bad numbers', () => {
    expect(readLink('').start).toBeNull();
    expect(readLink('?lat=abc&lon=2').start).toBeNull();
  });

  it('reads the kind of air', () => {
    expect(readLink('?air=smoke').air).toBe('smoke');
    expect(readLink('?month=1').air).toBeNull();
  });
});
