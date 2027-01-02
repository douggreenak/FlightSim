import { expect, test } from 'vitest';
import { LEVEL_M, LIGHT_FOOTPRINT, offset, spawnOnGround, type Spot } from '../src/sim/spawnGround';

const origin: Spot = { lat: 63.8, lon: -148.9 };
/** Metres east and north of the origin. */
const local = (p: Spot) => [(p.lon - origin.lon) * 111320 * Math.cos((origin.lat * Math.PI) / 180), (p.lat - origin.lat) * 111320];

test('level ground is left where it is', () => {
  const s = spawnOnGround(origin, 200, LIGHT_FOOTPRINT, () => 500)!;
  expect(s.moved).toBe(false);
  expect(s.lifted).toBe(false);
  expect(s.lat).toBe(origin.lat);
  expect(s.heightM).toBe(500);
});

test('an unknown height under the gear changes nothing', () => {
  expect(spawnOnGround(origin, 0, LIGHT_FOOTPRINT, () => null)).toBeNull();
});

test('a slope under the gear moves the aircraft to the nearest level ground', () => {
  // A 20 degree hill rising to the east for the first 40 m, flat beyond.
  const height = (p: Spot) => 500 + Math.min(Math.max(local(p)[0], 0), 40) * 0.36;
  const s = spawnOnGround({ lat: origin.lat, lon: origin.lon }, 90, LIGHT_FOOTPRINT, height)!;
  expect(s.moved).toBe(true);
  const [e, n] = local(s);
  expect(Math.hypot(e, n)).toBeLessThanOrEqual(45);
  // There it is level enough: the spread under the footprint is within the tolerance.
  const h = [0, LIGHT_FOOTPRINT.nose, LIGHT_FOOTPRINT.tail].map(f => height(offset(s, f, 0)));
  expect(Math.max(...h) - Math.min(...h)).toBeLessThanOrEqual(LEVEL_M);
});

test('water is never chosen, and a slope with no level ground near is lifted onto its highest point', () => {
  const slope = (p: Spot) => 500 + local(p)[0] * 0.3;
  const s = spawnOnGround(origin, 90, LIGHT_FOOTPRINT, slope)!;
  expect(s.moved).toBe(false);
  expect(s.lifted).toBe(true);
  // The gear stands on the highest ground under the footprint: the nose end, 2.4 m east.
  expect(s.heightM).toBeCloseTo(500 + 2.4 * 0.3, 1);
  // Level ground everywhere near, but all of it water: the same.
  const flatEast = (p: Spot) => 500 + Math.min(Math.max(local(p)[0], 0), 3) * 0.3;
  const w = spawnOnGround(origin, 90, LIGHT_FOOTPRINT, flatEast, () => true)!;
  expect(w.moved).toBe(false);
  expect(w.lifted).toBe(true);
});

import { EDGE_IN_M, EDGE_OUT_M, edgeWearBytes } from '../src/terrain/airport';

test('the runway edge wear is patchy, bleached inside the edge and fades out over the shoulder', () => {
  const size = 128, b = edgeWearBytes(size);
  const alphaAt = (x: number, y: number) => b[(y * size + x) * 4 + 3];
  const column = (x0: number, x1: number) => {
    let sum = 0, n = 0;
    for (let y = 0; y < size; y++) for (let x = x0; x < x1; x++) { sum += alphaAt(x, y); n++; }
    return sum / n;
  };
  const px = (m: number) => Math.round(((m + EDGE_IN_M) / (EDGE_IN_M + EDGE_OUT_M)) * size);
  // Wear at the edge, little at the inner end and none on the far shoulder.
  expect(column(px(-0.3), px(0))).toBeGreaterThan(column(px(-1), px(-0.8)));
  expect(column(px(0), px(0.5))).toBeGreaterThan(column(px(2), px(2.5)));
  expect(column(px(2.3), px(2.5))).toBeLessThan(12);
  // Patchy: some rows are far more worn than others, and it is not a flat band.
  const rows: number[] = [];
  for (let y = 0; y < size; y++) { let s = 0; for (let x = px(0); x < px(1.5); x++) s += alphaAt(x, y); rows.push(s); }
  expect(Math.max(...rows)).toBeGreaterThan(Math.min(...rows) * 1.5 + 1);
});
