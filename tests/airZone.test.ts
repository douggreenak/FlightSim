import { expect, test } from 'vitest';
import { LAND_M, SHOULDER_M, landSteps, maskSize, shoulderSteps, zoneTouches, type AirZone } from '../src/terrain/airZone';

const zone: AirZone = {
  lines: [{ points: [[64.8, -147.9], [64.82, -147.85]], widthM: 45 }],
  rings: [[[64.7, -147.7], [64.7, -147.69], [64.71, -147.69]]],
};

test('a tile is drawn a mask only where an airport reaches it', () => {
  expect(zoneTouches(zone, 64.79, 64.81, -147.95, -147.88)).toBe(true);
  // A tile just off the end of the runway, inside the land reach, counts; one well away does not.
  expect(zoneTouches(zone, 64.8205, 64.83, -147.85, -147.84)).toBe(true);
  expect(zoneTouches(zone, 64.9, 64.92, -147.9, -147.8)).toBe(false);
  // Rings count too.
  expect(zoneTouches(zone, 64.695, 64.705, -147.705, -147.695)).toBe(true);
});

test('the soft shoulder and the land fall off in steps out to their reach', () => {
  for (const steps of [shoulderSteps, landSteps]) {
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
  }
  expect(shoulderSteps[shoulderSteps.length - 1]).toBe(SHOULDER_M);
  expect(landSteps[landSteps.length - 1]).toBe(LAND_M);
  // The shoulder is a few metres; the land is tens.
  expect(SHOULDER_M).toBeLessThan(10);
  expect(LAND_M).toBeGreaterThan(40);
});

test('the closest tiles get the finest masks', () => {
  expect(maskSize(16)).toBeGreaterThanOrEqual(maskSize(14));
  expect(maskSize(14)).toBeGreaterThanOrEqual(maskSize(13));
});
