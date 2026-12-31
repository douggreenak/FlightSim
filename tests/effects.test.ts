import { describe, expect, it } from 'vitest';
import { airTempC, touchedDown, trailLife, trailReach, trails, trailStrength } from '../src/effects';

describe('tyre smoke and contrails', () => {
  it('smokes only on a touchdown at speed', () => {
    expect(touchedDown({ onGround: false }, { onGround: true, groundKts: 60 })).toBe(true);
    expect(touchedDown({ onGround: true }, { onGround: true, groundKts: 60 })).toBe(false);
    expect(touchedDown({ onGround: false }, { onGround: true, groundKts: 5 })).toBe(false);
    expect(touchedDown(null, { onGround: true, groundKts: 60 })).toBe(false);
  });
  it('works out the air temperature from the field and the height', () => {
    expect(airTempC(15, 439)).toBeCloseTo(15, 5);
    expect(airTempC(15, 35000)).toBeCloseTo(-53.4, 0);
    // Above the tropopause it stays put.
    expect(airTempC(15, 45000)).toBeCloseTo(airTempC(15, 36089), 5);
  });
  it('leaves trails behind the jet in air colder than -40 C: up high in summer, lower in winter', () => {
    expect(trails(true, airTempC(15, 31000))).toBe(true);
    expect(trails(true, airTempC(15, 24000))).toBe(false);
    expect(trails(true, airTempC(-20, 24000))).toBe(true);
    expect(trails(true, airTempC(-20, 8000))).toBe(false);
    expect(trails(false, airTempC(15, 31000))).toBe(false);
  });
  it('makes trails longer-lived and wider the colder the air is', () => {
    expect(trailStrength(-40)).toBe(0);
    expect(trailStrength(-30)).toBe(0);
    expect(trailStrength(-56)).toBe(1);
    expect(trailStrength(-70)).toBe(1);
    expect(trailLife(trailStrength(-44))).toBeLessThan(trailLife(trailStrength(-54)));
    expect(trailReach(0.2)).toBeLessThan(trailReach(0.9));
    // A trail just past the threshold is gone in well under half a minute.
    expect(trailLife(trailStrength(-41))).toBeLessThan(30);
  });
});
