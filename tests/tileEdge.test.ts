import { describe, expect, it } from 'vitest';
import { sampleAcross, type Dem } from '../src/terrain/source';
import { tilePoint, tileXY, type Tile } from '../src/terrain/tiles';

/** A tile of a steady 30 degree slope climbing east (about 9 m a pixel at this latitude), in the tile at x, and the same land across the join. */
const Z = 12, SLOPE_M_PER_PX = 9;
const dem = (x: number): Dem => ({ tile: { z: Z, x, y: 1000 }, heights: Float32Array.from({ length: 65536 }, (_, i) => 500 + ((x - 500) * 256 + (i % 256)) * SLOPE_M_PER_PX) });
const a = dem(500), b = dem(501);
const sampleOnly = (d: Dem, p: { lat: number; lon: number }) => {
  const xy = tileXY(p, d.tile.z);
  const x = Math.max(0, Math.min(255, (xy.x - d.tile.x) * 256 - 0.5)), y = Math.max(0, Math.min(255, (xy.y - d.tile.y) * 256 - 0.5));
  return d.heights[Math.floor(y) * 256 + Math.floor(x)];
};

describe('height across the edge of an elevation tile', () => {
  const find = (t: Tile) => [a, b].find(d => d.tile.x === t.x && d.tile.y === t.y);
  // Walk across the join a quarter of a pixel at a time.
  const walk = (f: (p: { lat: number; lon: number }) => number) => {
    const out: number[] = [];
    for (let i = -8; i <= 8; i++) out.push(f(tilePoint({ z: Z, x: 501, y: 1000 }, i / 1024, 0.5) as never));
    return out;
  };
  it('is continuous with the neighbour loaded: no step where two tiles meet', () => {
    const h = walk(p => sampleAcross(find, (tileXY(p, Z).x >= 501 ? b : a), p));
    const steps = h.slice(1).map((v, i) => v - h[i]);
    expect(Math.max(...steps)).toBeLessThan(SLOPE_M_PER_PX / 3);
    expect(Math.min(...steps)).toBeGreaterThan(0);
  });
  it('would step by a pixel of slope without the neighbour (what the aircraft used to feel)', () => {
    const h = walk(p => sampleAcross(() => undefined, (tileXY(p, Z).x >= 501 ? b : a), p));
    expect(Math.max(...h.slice(1).map((v, i) => v - h[i]))).toBeGreaterThan(SLOPE_M_PER_PX * 0.9); // a whole pixel of slope at once, where a quarter is the true step
  });
  it('reads the same from either side of the join', () => {
    const p = tilePoint({ z: Z, x: 501, y: 1000 }, 0.5 / 256, 0.5);
    expect(Math.abs(sampleAcross(find, a, p) - sampleAcross(find, b, p))).toBeLessThan(1e-3);
  });
  it('falls back to the edge pixel while the neighbour is still loading', () => {
    const p = tilePoint({ z: Z, x: 501, y: 1000 }, -0.2 / 256, 0.5);
    expect(sampleAcross(() => undefined, a, p)).toBeCloseTo(sampleOnly(a, p), 3);
  });
});
