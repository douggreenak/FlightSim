import { describe, expect, it } from 'vitest';
import places from '../public/data/places.json';
import { placeRankLimit } from '../src/ui/mapBase';
import { contourStepFt, exaggerationFor, paintContours, paintRelief, reliefZoom, shade, SEA, spotHeights, tint } from '../src/ui/mapRelief';

describe('shaded relief for the map', () => {
  it('tints the sea blue and rises from green lowland to white peaks', () => {
    expect(tint(0)).toEqual([...SEA]);
    const low = tint(100), high = tint(4000);
    expect(low[1]).toBeGreaterThan(low[0]);
    expect(high[0]).toBeGreaterThan(200 - 40);
    expect(high[0] + high[1] + high[2]).toBeGreaterThan(low[0] + low[1] + low[2]);
  });
  it('lights slopes that face the north west and darkens the others', () => {
    // Rising toward the east means the slope faces west, toward the light.
    expect(shade(0.3, 0)).toBeGreaterThan(shade(0, 0));
    expect(shade(-0.3, 0)).toBeLessThan(shade(0, 0));
    expect(shade(0, -0.3)).toBeGreaterThan(shade(0, 0));
    expect(shade(0, 0.3)).toBeLessThan(shade(0, 0));
    expect(shade(0, 0)).toBeGreaterThan(0.9);
  });
  it('asks for fewer, coarser tiles as the map zooms out', () => {
    let last = 99;
    for (const cell of [0.1, 0.4, 1, 4, 16]) { const z = reliefZoom(cell, 64.8); expect(z).toBeLessThanOrEqual(last); last = z; }
    expect(reliefZoom(0.01, 64.8)).toBeLessThanOrEqual(11);
    expect(reliefZoom(500, 64.8)).toBeGreaterThanOrEqual(3);
  });
  it('leaves cells without a tile clear and counts them', () => {
    const heights = new Float32Array([100, 200, NaN, 300]), rgba = new Uint8ClampedArray(16);
    expect(paintRelief(heights, 2, 2, 100, rgba)).toBe(1);
    expect(rgba[3]).toBe(255);
    expect(rgba[11]).toBe(0);
  });
  it('shows a ridge brighter on its lit side', () => {
    // A north-south ridge along the middle column: the west side faces the light.
    const cols = 5, rows = 3, heights = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) heights[r * cols + c] = 500 - Math.abs(c - 2) * 200;
    const rgba = new Uint8ClampedArray(cols * rows * 4);
    paintRelief(heights, cols, rows, 100, rgba);
    const lum = (c: number) => rgba[(cols + c) * 4] + rgba[(cols + c) * 4 + 1] + rgba[(cols + c) * 4 + 2];
    expect(lum(1)).toBeGreaterThan(lum(3));
  });
});

describe('place names on the map', () => {
  it('the list is small and has cities, towns and villages near Fairbanks', () => {
    const list = places as [string, number, number, number][];
    expect(list.length).toBeGreaterThan(50);
    expect(JSON.stringify(list).length).toBeLessThan(20000);
    expect(list.some(p => p[0] === 'Fairbanks' && p[3] === 0)).toBe(true);
    for (const [name, lat, lon, rank] of list) {
      expect(name.length).toBeGreaterThan(0);
      expect(lat / 1e4).toBeGreaterThan(60); expect(lat / 1e4).toBeLessThan(66.5);
      expect(lon / 1e4).toBeLessThan(-142); expect(lon / 1e4).toBeGreaterThan(-153);
      expect(rank).toBeGreaterThanOrEqual(0); expect(rank).toBeLessThanOrEqual(3);
    }
  });
  it('names fewer places as the map zooms out', () => {
    let last = 3;
    for (const r of [5, 10, 20, 40, 80, 160]) { expect(placeRankLimit(r)).toBeLessThanOrEqual(last); last = placeRankLimit(r); }
    expect(placeRankLimit(160)).toBe(1);
  });
});

describe('contour lines and spot heights for the big map', () => {
  /** A cone 2000 m high in the middle of a 64 x 64 grid, 40 m per metre of distance from its edge. */
  const cone = (() => {
    const cols = 64, rows = 64, heights = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) heights[r * cols + c] = Math.max(0, 2000 - 60 * Math.hypot(c - 32, r - 32));
    return { cols, rows, heights };
  })();

  it('draws rings round a hill, and none on flat or missing ground', () => {
    const { cols, rows, heights } = cone, out = new Uint8ClampedArray(256 * 256 * 4);
    const marked = paintContours(heights, cols, rows, 256, 256, 1000, out);
    expect(marked).toBeGreaterThan(100);
    expect(out[3]).toBe(0);
    // The hill top lies inside the 6,000 ft ring (1829 m): no line through the very middle.
    expect(out[(128 * 256 + 128) * 4 + 3]).toBe(0);
    const flat = new Float32Array(cols * rows).fill(300), none = new Float32Array(cols * rows).fill(NaN);
    expect(paintContours(flat, cols, rows, 128, 128, 500, new Uint8ClampedArray(128 * 128 * 4))).toBe(0);
    expect(paintContours(none, cols, rows, 128, 128, 500, new Uint8ClampedArray(128 * 128 * 4))).toBe(0);
  });
  it('draws more lines at a closer interval', () => {
    const count = (step: number) => paintContours(cone.heights, cone.cols, cone.rows, 256, 256, step, new Uint8ClampedArray(256 * 256 * 4));
    expect(count(1000)).toBeGreaterThan(count(4000));
  });
  it('leaves the sea without lines', () => {
    const sea = new Float32Array(64 * 64).fill(0);
    expect(paintContours(sea, 64, 64, 64, 64, 250, new Uint8ClampedArray(64 * 64 * 4))).toBe(0);
  });
  it('spaces the lines wider as the map zooms out', () => {
    let last = 0;
    for (const r of [5, 10, 20, 40, 80, 160]) { expect(contourStepFt(r)).toBeGreaterThanOrEqual(last); last = contourStepFt(r); }
    expect(contourStepFt(160)).toBeGreaterThan(contourStepFt(10));
  });
  it('finds the hill top, and only hills that stand clear of the ground round them', () => {
    const spots = spotHeights(cone.heights, cone.cols, cone.rows, 8, 150, 10);
    expect(spots).toHaveLength(1);
    expect(spots[0]).toMatchObject({ col: 32, row: 32 });
    expect(spots[0].m).toBeCloseTo(2000, 0);
    expect(spotHeights(new Float32Array(64 * 64).fill(900), 64, 64, 8, 150, 10)).toEqual([]);
  });
  it('keeps the peaks apart and the highest first', () => {
    const cols = 64, rows = 32, heights = new Float32Array(cols * rows);
    for (const [cx, cy, top] of [[10, 16, 1500], [14, 16, 1400], [50, 16, 1800]]) {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) heights[r * cols + c] = Math.max(heights[r * cols + c], top - 100 * Math.hypot(c - cx, r - cy));
    }
    const spots = spotHeights(heights, cols, rows, 8, 150, 10);
    expect(spots.map(s => s.m)).toEqual([...spots.map(s => s.m)].sort((a, b) => b - a));
    expect(spots[0].col).toBe(50);
    expect(spots.filter(s => s.col < 20)).toHaveLength(1);
  });
  it('shows slopes more when the map is zoomed out, where a hill is averaged over miles', () => {
    expect(exaggerationFor(8000)).toBeGreaterThan(exaggerationFor(500));
    expect(exaggerationFor(1e6)).toBeLessThanOrEqual(9);
  });
});
