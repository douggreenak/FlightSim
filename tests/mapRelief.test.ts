import { describe, expect, it } from 'vitest';
import places from '../public/data/places.json';
import { placeRankLimit } from '../src/ui/mapBase';
import { paintRelief, reliefZoom, shade, SEA, tint } from '../src/ui/mapRelief';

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
