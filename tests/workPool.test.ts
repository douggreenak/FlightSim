import { describe, expect, it, vi } from 'vitest';
import { createPool, workerCount, type WorkerLike } from '../src/work/pool';
import { latticeIndex, latticeSide, localXZ, packSpots, runJob, sampleDem, tileLattice, unpackSpots, type LatticeJob, type Reply, type Request } from '../src/work/jobs';
import { requestedWorkers } from '../src/work/shared';
import { relief } from '../src/terrain/relief';
import { tilePoint, tileWidthM, type Tile } from '../src/terrain/tiles';
import { shoreField } from '../src/terrain/water';
import { bearingTrue, distanceNm } from '../src/nav/geo';
import { landDetailBytes } from '../src/terrain/landDetailField';
import { noiseBytes } from '../src/terrain/noiseField';
import { puffPixels } from '../src/cloudPuffs';

/** A worker that answers on the next tick with the real job code, as worker.ts does, unless told to misbehave. */
class Fake implements WorkerLike {
  static made: Fake[] = [];
  onmessage: ((e: { data: Reply }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminated = false;
  seen: Request[] = [];
  constructor(private mode: 'ok' | 'throw' | 'silent' | 'crash' = 'ok') { Fake.made.push(this); }
  postMessage(m: unknown): void {
    const req = m as Request;
    this.seen.push(req);
    if (this.mode === 'silent') return;
    queueMicrotask(() => {
      if (this.mode === 'crash') { this.onerror?.(new Error('boom')); return; }
      if (this.mode === 'throw') { this.onmessage?.({ data: { id: req.id, ok: false, error: 'bad' } }); return; }
      this.onmessage?.({ data: { id: req.id, ok: true, output: runJob(req.kind, req.input as never) } });
    });
  }
  terminate(): void { this.terminated = true; }
}
const tile: Tile = { z: 13, x: 1850, y: 1900 };
const demTile: Tile = { z: 11, x: tile.x >> 2, y: tile.y >> 2 };
const heights = (() => { const h = new Float32Array(65536); for (let i = 0; i < h.length; i++) h[i] = 1200 + 900 * Math.sin(i * 0.0137) * Math.cos((i >> 8) * 0.05); return h; })();
const job = (segments = 32): LatticeJob => ({ tile, segments, dem: { tile: demTile, heights } });

describe('worker count', () => {
  it('leaves two cores free, at most four workers, none on fewer than three cores', () => {
    expect([1, 2].map(workerCount)).toEqual([0, 0]);
    expect([3, 4, 6, 8, 16, 64].map(workerCount)).toEqual([1, 2, 4, 4, 4, 4]);
    expect(workerCount(null)).toBe(2);
    expect(workerCount(undefined)).toBe(2);
  });
  it('reads workers=N from the link', () => {
    expect(requestedWorkers('?workers=0')).toBe(0);
    expect(requestedWorkers('?a=1&workers=3')).toBe(3);
    expect(requestedWorkers('?workers=99')).toBe(8);
    expect(requestedWorkers('?workers=')).toBeNull();
    expect(requestedWorkers('?workers=x')).toBeNull();
    expect(requestedWorkers('')).toBeNull();
  });
});

describe('worker pool protocol', () => {
  it('sends jobs to workers and gives the same answer as running them inline', async () => {
    Fake.made = [];
    const pool = createPool({ size: 2, make: () => new Fake() });
    const [viaWorker] = await Promise.all([pool.run('lattice', job()), pool.run('lattice', job(48))]);
    expect(Fake.made).toHaveLength(2);
    expect(Fake.made.flatMap(f => f.seen)).toHaveLength(2);
    const direct = runJob('lattice', job());
    expect(Array.from(viaWorker.heights)).toEqual(Array.from(direct.heights));
    expect(Array.from(viaWorker.normals)).toEqual(Array.from(direct.normals));
    const s = pool.stats();
    expect(s).toMatchObject({ mode: 'workers', workers: 2, offloaded: 2, inline: 0, retried: 0, queued: 0, busy: 0 });
  });
  it('runs one job at a time in each worker, lowest priority number first, oldest first among equals', async () => {
    Fake.made = [];
    const pool = createPool({ size: 1, make: () => new Fake() });
    const order: string[] = [];
    const red = () => ({ rgba: new Uint8ClampedArray(16 * 16 * 4), width: 16, tileM: 100 });
    const tag = (n: string, p: number) => pool.run('shore', red(), [], p).then(() => order.push(n));
    await Promise.all([tag('first', 5), tag('far', 9), tag('near', 1), tag('also-near', 1), tag('mid', 4)]);
    // The first is sent at once (nothing else was queued yet); the rest go by priority.
    expect(order).toEqual(['first', 'near', 'also-near', 'mid', 'far']);
  });
  it('runs inline where there are no workers (size 0, or no way to make one)', async () => {
    for (const pool of [createPool({ size: 0, make: null }), createPool({ size: 3, make: null }), createPool({ size: 2, make: () => { throw new Error('no Worker'); } })]) {
      const out = await pool.run('lattice', job());
      expect(out.heights).toHaveLength(latticeSide(32) ** 2);
      expect(pool.stats()).toMatchObject({ mode: 'inline', workers: 0, inline: 1, offloaded: 0 });
    }
  });
  it('redoes a job inline when the worker reports an error, and keeps the worker', async () => {
    Fake.made = [];
    const pool = createPool({ size: 1, make: () => new Fake('throw') });
    const out = await pool.run('lattice', job());
    expect(out.normals).toHaveLength(latticeSide(32) ** 2 * 3);
    expect(pool.stats()).toMatchObject({ retried: 1, inline: 1, workers: 1 });
  });
  it('gives up a worker that crashes: its job and everything waiting run inline, and the pool turns inline', async () => {
    Fake.made = [];
    const pool = createPool({ size: 1, make: () => new Fake('crash') });
    const outs = await Promise.all([pool.run('lattice', job()), pool.run('lattice', job()), pool.run('lattice', job())]);
    expect(outs).toHaveLength(3);
    expect(Fake.made[0].terminated).toBe(true);
    expect(pool.stats()).toMatchObject({ mode: 'inline', workers: 0, inline: 3 });
    // And it keeps working afterwards.
    expect((await pool.run('lattice', job())).heights).toHaveLength(latticeSide(32) ** 2);
  });
  it('gives up a worker that never answers after the timeout', async () => {
    vi.useFakeTimers();
    try {
      Fake.made = [];
      const pool = createPool({ size: 1, make: () => new Fake('silent'), timeoutMs: 5000 });
      const p = pool.run('lattice', job());
      await vi.advanceTimersByTimeAsync(5001);
      expect((await p).heights).toHaveLength(latticeSide(32) ** 2);
      expect(pool.stats()).toMatchObject({ mode: 'inline', retried: 1 });
    } finally { vi.useRealTimers(); }
  });
  it('dispose finishes what waits, inline', async () => {
    Fake.made = [];
    const pool = createPool({ size: 1, make: () => new Fake('silent') });
    const a = pool.run('lattice', job()), b = pool.run('lattice', job());
    pool.dispose();
    await expect(b).resolves.toBeDefined();
    expect(Fake.made[0].terminated).toBe(true);
    void a.catch(() => 0);
  });
});

describe('the tile lattice job', () => {
  /** The ground as the page worked it out before the job existed: five evaluations a vertex. */
  const oldWay = (segments: number) => {
    const side = latticeSide(segments), step = tileWidthM(tile) / segments, du = 1 / segments;
    const around = (p: { lat: number; lon: number }) => sampleDem(demTile, heights, p);
    const ground = (p: { lat: number; lon: number }) => { const h = around(p); return h + relief(p, h, step, around); };
    const h: number[] = [], n: number[] = [];
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
      const u = Math.max(0, Math.min(1, (i - 1) / segments)), v = Math.max(0, Math.min(1, (j - 1) / segments));
      h.push(ground(tilePoint(tile, u, v)));
      const g = (a: number, b: number) => ground(tilePoint(tile, u + a, v + b));
      const x = (g(-du, 0) - g(du, 0)) / (2 * step), z = (g(0, -du) - g(0, du)) / (2 * step), len = Math.hypot(x, 1, z);
      n.push(x / len, 1 / len, z / len);
    }
    return { h, n };
  };
  it('gives the heights and normals of the old five-evaluations-a-vertex loop', () => {
    for (const segments of [32, 48]) {
      const result = tileLattice(job(segments)), old = oldWay(segments), side = latticeSide(segments);
      for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        expect(result.heights[latticeIndex(segments, i, j)]).toBeCloseTo(old.h[j * side + i], 2);
        for (let c = 0; c < 3; c++) expect(result.normals[(j * side + i) * 3 + c]).toBeCloseTo(old.n[(j * side + i) * 3 + c], 4);
      }
    }
  });
  it('with an origin, also gives each vertex its place as the scene reckons it (distance and bearing from the origin), relative to the tile centre', () => {
    const origin = { lat: 64.815, lon: -147.856 };
    // The scene's own `local` (scene.ts), written out.
    const local = (p: { lat: number; lon: number }) => { const d = distanceNm(origin, p) * 1852, b = (bearingTrue(origin, p) * Math.PI) / 180; return { x: d * Math.sin(b), z: -d * Math.cos(b) }; };
    const segments = 32, side = latticeSide(segments), r = tileLattice({ ...job(segments), origin }), centre = local(tilePoint(tile, 0.5, 0.5));
    expect(r.lat).toHaveLength(side * side);
    for (const [i, j] of [[0, 0], [1, 1], [17, 5], [34, 34], [34, 0], [3, 30]]) {
      const k = j * side + i, u = Math.max(0, Math.min(1, (i - 1) / segments)), v = Math.max(0, Math.min(1, (j - 1) / segments)), p = tilePoint(tile, u, v), at = local(p);
      expect(r.lat![k]).toBe(p.lat);
      expect(r.lon![k]).toBe(p.lon);
      expect(r.x![k]).toBeCloseTo(at.x - centre.x, 2);
      expect(r.z![k]).toBeCloseTo(at.z - centre.z, 2);
    }
    expect(localXZ(origin, origin)[0]).toBeCloseTo(0, 6);
    // Without an origin the job is as it was.
    expect(tileLattice(job(segments)).lat).toBeUndefined();
  });
  it('gives unit normals that point up, and the same edge height to the skirt ring and the edge it hangs from', () => {
    const { normals, heights: h } = tileLattice(job(32));
    for (let k = 0; k < normals.length; k += 3) {
      expect(Math.hypot(normals[k], normals[k + 1], normals[k + 2])).toBeCloseTo(1, 5);
      expect(normals[k + 1]).toBeGreaterThan(0);
    }
    expect(h[latticeIndex(32, 0, 5)]).toBe(h[latticeIndex(32, 1, 5)]);
    expect(h[latticeIndex(32, 34, 5)]).toBe(h[latticeIndex(32, 33, 5)]);
  });
});

describe('the other jobs', () => {
  it('packs spots into one array and back without loss', () => {
    const spots = [{ u: 0.25, v: 0.5, species: 2, height: 12.5, tone: 0.75 }, { u: 0.125, v: 0.0625, species: 3, height: 1.5, tone: 0.25 }];
    expect(unpackSpots(packSpots(spots))).toEqual(spots);
    expect(unpackSpots(new Float32Array(0))).toEqual([]);
  });
  it('picks tree spots from a green, grainy picture and none from bare grey', () => {
    const grid = 32, rgba = new Uint8ClampedArray(grid * grid * 4);
    for (let i = 0; i < grid * grid; i++) { const g = 60 + ((i * 7919) % 23); rgba.set([30, g, 28, 255], i * 4); }
    expect(unpackSpots(runJob('spots', { rgba, slice: null, grid, undergrowth: false })).length).toBeGreaterThan(5);
    const grey = new Uint8ClampedArray(grid * grid * 4).fill(140);
    expect(runJob('spots', { rgba: grey, slice: null, grid, undergrowth: false })).toHaveLength(0);
  });
  it('the shore job reads the red channel of the canvas mask like shoreField', () => {
    const width = 256, rgba = new Uint8ClampedArray(width * width * 4), red = new Uint8Array(width * width);
    for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) { const on = x > 100 && x < 160 ? 255 : 0; rgba[(y * width + x) * 4] = on; red[y * width + x] = on; }
    const viaJob = runJob('shore', { rgba, width, tileM: 2000 }), direct = shoreField(red, width, 2000);
    expect(viaJob).not.toBeNull();
    expect(Array.from(viaJob!)).toEqual(Array.from(direct!));
    expect(runJob('shore', { rgba: new Uint8ClampedArray(width * width * 4), width, tileM: 2000 })).toBeNull();
  });
  it('makes the startup textures the way the page does, so that a worker can fill them in later', () => {
    expect(Array.from(runJob('landDetail', { size: 64 }))).toEqual(Array.from(landDetailBytes(64)));
    expect(Array.from(runJob('noise', { size: 64, coarsest: 8 }))).toEqual(Array.from(noiseBytes(64, 8)));
    const plain = runJob('puffs', { rich: false });
    expect(plain).toHaveLength(puffPixels(false).length);
    expect(plain.subarray(0, 4000)).toEqual(puffPixels(false).subarray(0, 4000));
  });
  it('the noise bytes are grey and average one half, as the texture always was', () => {
    const bytes = noiseBytes(64, 8);
    let sum = 0;
    for (let i = 0; i < bytes.length; i += 4) { expect(bytes[i + 1]).toBe(bytes[i]); expect(bytes[i + 3]).toBe(bytes[i]); sum += bytes[i]; }
    expect(sum / (bytes.length / 4)).toBeGreaterThan(118);
    expect(sum / (bytes.length / 4)).toBeLessThan(138);
  });
});

describe('the worker entry', () => {
  it('answers a request with the job result and hands its buffers over, and reports an error instead of dying', async () => {
    const sent: { message: Reply; transfer?: Transferable[] }[] = [];
    const scope: { onmessage: ((e: { data: Request }) => void) | null; postMessage(m: Reply, t?: Transferable[]): void } = { onmessage: null, postMessage: (message, transfer) => { sent.push({ message, transfer }); } };
    (globalThis as unknown as { self: unknown }).self = scope;
    await import('../src/work/worker');
    expect(scope.onmessage).toBeTypeOf('function');
    const width = 64, rgba = new Uint8ClampedArray(width * width * 4);
    for (let y = 0; y < width; y++) for (let x = 20; x < 40; x++) rgba[(y * width + x) * 4] = 255;
    scope.onmessage!({ data: { id: 7, kind: 'shore', input: { rgba, width, tileM: 500 } } });
    expect(sent[0].message).toMatchObject({ id: 7, ok: true });
    expect(sent[0].transfer).toHaveLength(1);
    scope.onmessage!({ data: { id: 8, kind: 'lattice', input: null } });
    expect(sent[1].message).toMatchObject({ id: 8, ok: false });
    delete (globalThis as unknown as { self?: unknown }).self;
  });
});

