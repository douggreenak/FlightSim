import { describe, expect, it } from 'vitest';
import { createTerrainOverlay, peak, sampleGrid, terrainClass, terrainZoom } from '../src/ui/terrainMap';

describe('terrain colours', () => {
  const alt = 10000;
  it('is red well above the aircraft, yellow near it, then two greens, then nothing', () => {
    expect(terrainClass(alt + 2500, alt, false)).toBe(4);
    expect(terrainClass(alt + 2000, alt, false)).toBe(4);
    expect(terrainClass(alt + 500, alt, false)).toBe(3);
    expect(terrainClass(alt - 400, alt, false)).toBe(3);
    expect(terrainClass(alt - 700, alt, false)).toBe(2);
    expect(terrainClass(alt - 1500, alt, false)).toBe(1);
    expect(terrainClass(alt - 2500, alt, false)).toBe(0);
  });
  it('lowers the yellow threshold with the gear down, for landing', () => {
    expect(terrainClass(alt - 400, alt, true)).toBe(2);
    expect(terrainClass(alt - 200, alt, true)).toBe(3);
  });
  it('does not mark the sea', () => {
    expect(terrainClass(0, 500, false)).toBe(0);
    expect(terrainClass(0, -100, false)).toBe(0);
  });
});

describe('terrain tiles for a range', () => {
  it('uses coarser tiles for longer ranges, so that few are needed', () => {
    const zooms = [5, 10, 20, 40, 80, 160, 320].map(r => terrainZoom(r, 64.8));
    for (let i = 1; i < zooms.length; i++) expect(zooms[i]).toBeLessThan(zooms[i - 1]);
    expect(Math.min(...zooms)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...zooms)).toBeLessThanOrEqual(11);
  });
});

describe('the terrain grid', () => {
  const own = { lat: 64.8, lon: -147.8 };
  // A ridge 2000 m high lying across the track, 20 NM north of the aircraft; flat and low elsewhere.
  const ridge = (p: { lat: number; lon: number }) => (Math.abs(p.lat - (own.lat + 20 / 60)) < 1.5 / 60 ? 2000 : 100);

  it('puts ground ahead of the aircraft in the upper half, heading up', () => {
    const grid = sampleGrid(own, 0, 40, ridge);
    const high: number[] = [];
    for (let i = 0; i < grid.count; i++) if (grid.ft[i] > 5000) high.push(grid.lat[i]);
    expect(high.length).toBeGreaterThan(20);
    for (const lat of high) expect(Math.abs(lat - (own.lat + 20 / 60))).toBeLessThan(2 / 60);
    expect(peak(grid)).toBeCloseTo(2000 * 3.28084, 0);
  });

  it('turns with the heading: flying east, a ridge to the east is straight ahead', () => {
    const east = (p: { lat: number; lon: number }) => (Math.abs((p.lon - own.lon) * Math.cos((own.lat * Math.PI) / 180) * 60 - 20) < 1.5 ? 2000 : 100);
    const grid = sampleGrid(own, 90, 40, east);
    expect(peak(grid)).toBeGreaterThan(6000);
  });

  it('is incomplete while tiles are on their way, and says how much is known', () => {
    const grid = sampleGrid(own, 0, 40, p => (p.lat > own.lat ? 300 : null));
    expect(grid.complete).toBe(false);
    expect(grid.known).toBeGreaterThan(0.2);
    expect(grid.known).toBeLessThan(1);
  });

  it('keeps the highest of several points where a cell spans many tile pixels', () => {
    // A single narrow pinnacle: at 320 NM a cell is 50 km wide, yet the peak must still show.
    const pin = (p: { lat: number; lon: number }) => (Math.hypot(p.lat - (own.lat + 100 / 60), (p.lon - own.lon) * 0.42) < 1 / 60 ? 6000 : 100);
    expect(peak(sampleGrid(own, 0, 320, pin))).toBeGreaterThan(0);
  });
});

describe('summits', () => {
  const own = { lat: 64.8, lon: -147.8 };
  // Two cones 20 and 35 NM ahead (3000 m and 2000 m) on a plain at 300 m, and a broad plateau to the west at 1800 m.
  const cone = (p: { lat: number; lon: number }, nm: number, top: number) => Math.max(0, top - Math.hypot(p.lat - (own.lat + nm / 60), (p.lon - own.lon) * Math.cos((own.lat * Math.PI) / 180)) * 60 * 160);
  const land = (p: { lat: number; lon: number }) => Math.max(300, cone(p, 20, 3000), cone(p, 35, 2000));

  it('finds each cone once, the highest first, and names nothing on the plain', () => {
    const grid = sampleGrid(own, 0, 40, land);
    const peaks = grid.peaks ?? [];
    expect(peaks.length).toBe(2);
    expect(peaks[0].ft).toBeGreaterThan(peaks[1].ft);
    expect(peaks[0].ft).toBeGreaterThan(2500 * 3.28084);
    expect(Math.abs(peaks[0].lat - (own.lat + 20 / 60))).toBeLessThan(2 / 60);
    expect(Math.abs(peaks[1].lat - (own.lat + 35 / 60))).toBeLessThan(2 / 60);
  });

  it('does not take a flat table-land or a gentle slope for a summit, and gives a flat top one summit', () => {
    expect(sampleGrid(own, 0, 40, () => 2500).peaks).toEqual([]);
    expect(sampleGrid(own, 0, 40, p => 500 + (p.lat - own.lat) * 60 * 20).peaks).toEqual([]);
    const mesa = (p: { lat: number; lon: number }) => (Math.hypot(p.lat - (own.lat + 20 / 60), p.lon - own.lon) < 3 / 60 ? 2500 : 300);
    expect(sampleGrid(own, 0, 40, mesa).peaks?.length).toBe(1);
  });

  it('keeps at most four, and none where the heights are unknown', () => {
    const many = (p: { lat: number; lon: number }) => 300 + 1500 * Math.max(0, Math.cos((p.lat - own.lat) * 60 * 0.9) * Math.cos((p.lon - own.lon) * 60 * 0.9));
    expect((sampleGrid(own, 0, 40, many).peaks ?? []).length).toBeLessThanOrEqual(4);
    expect(sampleGrid(own, 0, 40, () => null).peaks).toEqual([]);
  });
});

describe('the terrain overlay', () => {
  it('reuses its grid, and makes another for a new range or a big turn', () => {
    let calls = 0;
    const overlay = createTerrainOverlay(() => { calls++; return 100; });
    const own = { lat: 64.8, lon: -147.8 };
    const a = overlay.grid(own, 0, 40, 0);
    const n = calls;
    expect(overlay.grid(own, 1, 40, 100)).toBe(a);
    expect(calls).toBe(n);
    expect(overlay.grid(own, 1, 80, 200)).not.toBe(a);
    const b = overlay.grid(own, 1, 80, 300);
    expect(overlay.grid(own, 40, 80, 800)).not.toBe(b);
    expect(overlay.grid(own, 40, 80, 3000)).not.toBe(b);
  });
});
