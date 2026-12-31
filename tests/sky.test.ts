import { sunAzimuth } from '../src/sky';
import { snowFor, visibilityInCloud } from '../src/sky';
import { describe, expect, it } from 'vitest';
import { alaskaDate, lightFor, moonAt, sunElevation } from '../src/sky';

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
