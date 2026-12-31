import { sunAzimuth } from '../src/sky';
import { skylight, snowFor, sunlight, visibilityInCloud } from '../src/sky';
import { describe, expect, it } from 'vitest';
import { alaskaDate, lightFor, moonAt, sunElevation, veilFor } from '../src/sky';

const at = (month: number, hour: number) => sunElevation(alaskaDate(month, hour, 2026), 64.8, -147.85);

describe('sun over Fairbanks', () => {
  it('barely rises at noon in December', () => expect(at(12, 12)).toBeGreaterThan(0));
  it('stays low in December', () => expect(at(12, 12)).toBeLessThan(5));
  it('is high at noon in June', () => expect(at(6, 13)).toBeGreaterThan(45));
  it('is only just down at midnight in June', () => expect(at(6, 1)).toBeGreaterThan(-6));
  it('is well down at midnight in December', () => expect(at(12, 0)).toBeLessThan(-30));
});

describe('lighting', () => {
  it('runs from night to day', () => {
    expect(lightFor(-30).ground).toBeLessThan(0.1);
    expect(lightFor(30).ground).toBe(1);
    expect(lightFor(-4).ground).toBeCloseTo(0.3);
  });
});

describe('high thin cloud', () => {
  it('has a different pattern each month and each day, and the same one on a repeat visit', () => {
    expect(veilFor(3, 12).seed).toEqual(veilFor(3, 12).seed);
    expect(veilFor(3, 12).seed).not.toEqual(veilFor(6, 12).seed);
    expect(veilFor(9, 2).seed).not.toEqual(veilFor(9, 3).seed);
  });
  it('covers more of the sky in autumn than in the calm of winter, and stays within 0 to 1', () => {
    for (const day of [1, 10, 20, 28]) expect(veilFor(9, day).cover).toBeGreaterThan(veilFor(1, day).cover);
    for (let m = 1; m <= 12; m++) { const c = veilFor(m, 15).cover; expect(c).toBeGreaterThan(0); expect(c).toBeLessThanOrEqual(1); }
  });
  it('deepens the blue overhead as the sun climbs', () => {
    expect(lightFor(40).sky[0]).toBeLessThan(lightFor(12).sky[0]);
    expect(lightFor(5).sky[0]).toBeGreaterThan(lightFor(40).sky[0]);
  });
});

describe('winter and cloud', () => {
  it('snows in winter only', () => expect([1, 4, 7, 12].map(snowFor)).toEqual([1, 0.4, 0, 1]));
  it('cuts visibility inside an overcast layer and nowhere else', () => {
    const cloud = { cover: 1, baseFt: 3000, topFt: 5000 };
    expect(visibilityInCloud(cloud, 2000, 50)).toBe(50);
    expect(visibilityInCloud(cloud, 6000, 50)).toBe(50);
    expect(visibilityInCloud(cloud, 4000, 50)).toBeCloseTo(0.08);
    expect(visibilityInCloud({ ...cloud, cover: 0.4 }, 4000, 50)).toBe(50);
  });
});

describe('sun direction', () => {
  // Solar noon in Fairbanks is near 21:50 UTC.
  it('is south at noon, east in the morning, west in the evening', () => {
    const az = (h: number) => sunAzimuth(new Date(Date.UTC(2026, 2, 21, h, 50)), 64.815, -147.856);
    expect(Math.abs(az(21) - 180)).toBeLessThan(5);
    expect(Math.abs(az(15) - 90)).toBeLessThan(12);
    expect(Math.abs(az(27) - 270)).toBeLessThan(12);
  });
});

describe('the moon', () => {
  const fairbanks = (date: number) => moonAt(new Date(date), 64.815, -147.856);
  it('is full and new on the right days', () => {
    // Full moon 3 January 2026 10:03 UTC; new moon 18 January 2026 19:52 UTC.
    expect(fairbanks(Date.UTC(2026, 0, 3, 10)).lit).toBeGreaterThan(0.99);
    expect(fairbanks(Date.UTC(2026, 0, 18, 20)).lit).toBeLessThan(0.01);
  });
  it('rides high in the south at midnight when full in winter', () => {
    const moon = fairbanks(Date.UTC(2026, 0, 3, 10));
    expect(moon.elevation).toBeGreaterThan(40);
    expect(Math.abs(moon.azimuth - 180)).toBeLessThan(25);
  });
});

describe('snow and rain', () => {
  const cloud = { cover: 1, baseFt: 1800, topFt: 6000, falling: true };
  it('cuts the view below the tops and not above', () => {
    expect(visibilityInCloud(cloud, 1000, 50)).toBe(5);
    expect(visibilityInCloud(cloud, 1000, 3)).toBe(3);
    expect(visibilityInCloud(cloud, 7000, 50)).toBe(50);
  });
});

describe('light on the aircraft in cloud', () => {
  it('gives the full sun in clear air and almost none in cloud or under overcast', () => {
    expect(sunlight(0)).toBe(1);
    expect(sunlight(1)).toBeLessThan(0.1);
    expect(sunlight(0.4)).toBeGreaterThan(sunlight(0.8));
  });
  it('keeps the sky light up under overcast, and dims it deep in cloud', () => {
    expect(skylight(0, 0)).toBe(1);
    expect(skylight(1, 0)).toBeGreaterThan(1);
    expect(skylight(1, 1)).toBeLessThan(1);
    // Never negative, whatever it is given.
    expect(skylight(5, 5)).toBeGreaterThan(0);
  });
});
