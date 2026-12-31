import { describe, expect, it } from 'vitest';
import { cduPages, latLonText, timeToGo } from '../src/ui/cdu';

describe('control display unit', () => {
  it('writes positions in degrees and minutes', () => {
    expect(latLonText(64.8032, -147.885)).toBe('N64°48.2 W147°53.1');
    expect(latLonText(-33.9, 151.2)).toBe('S33°54.0 E151°12.0');
    expect(latLonText(10, -5)).toBe('N10°00.0 W005°00.0');
    expect(latLonText(64.99999, -147)).toBe('N65°00.0 W147°00.0');
  });

  it('gives the time to go, or dashes when stationary', () => {
    expect(timeToGo(100, 200)).toBe('00+30');
    expect(timeToGo(500, 250)).toBe('02+00');
    expect(timeToGo(10, 5)).toBe('--+--');
  });

  it('lists position and progress', () => {
    const [left, right] = cduPages({ lat: 64.8, lon: -147.9, groundKts: 240.4, altFt: 3000.2, headingMag: 5, route: { to: 'ENN', distanceNm: 28.34, bearingMag: 253 } })
      .map(p => p.split('\n'));
    expect(left[0]).toBe('POS REF');
    expect(left).toContain('240KT / 005°');
    expect(left).toContain('3000FT');
    expect(right[0]).toBe('PROGRESS');
    expect(right).toContain('ENN');
    expect(right).toContain('28.3NM / 00+07');
    expect(right).toContain('253°');
  });

  it('shows dashes with no route', () => {
    const [, right] = cduPages({ lat: 0, lon: 0, groundKts: 0, altFt: 0, headingMag: 0, route: null }).map(p => p.split('\n'));
    expect(right).toContain('------');
    expect(right).toContain('---.-NM / --+--');
  });
});
