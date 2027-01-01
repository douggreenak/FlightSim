import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { choose, createPool, makeStand, type Stand, type TreeBudget } from '../src/terrain/batches';

/** A stand of `n` trees of kind 0 and `m` of kind 1, each at (i, 0, 0) from the tile centre. */
function stand(origin: [number, number, number], n: number, m = 0, ring = false): Stand {
  const kind = (count: number) => {
    const matrices = new Float32Array(count * 16);
    for (let i = 0; i < count; i++) new THREE.Matrix4().makeTranslation(i, 0, 0).toArray(matrices, i * 16);
    return { count, matrices, colours: new Float32Array(count * 3).fill(0.5) };
  };
  return makeStand(new THREE.Vector3(...origin), [kind(n), kind(m)], ring)!;
}
const budget: TreeBudget = { near: 100, shadow: 50, far: 100, ring: 100, shadowM: 200, held: 1000 };
const everywhere = () => true;
const at = (stand: Stand, close: boolean, distance: number, ground = distance) => ({ stand, close, distance, ground });

describe('tree pools', () => {
  const pool = () => createPool(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), true);
  it('puts the trees of many tiles in one mesh, shifted to be relative to its middle', () => {
    const p = pool(), a = stand([1000, 5, 0], 3), b = stand([3000, 5, 0], 2);
    p.set([a, b], 0);
    const mesh = p.object.children[0] as THREE.InstancedMesh;
    expect(p.object.children).toHaveLength(1);
    expect(mesh.count).toBe(5);
    expect(mesh.position.x).toBe(2000);
    // World position = mesh position + matrix translation: tile origin + tree offset.
    const world = (i: number) => mesh.position.x + mesh.instanceMatrix.array[i * 16 + 12];
    expect(world(0)).toBe(1000);
    expect(world(2)).toBe(1002);
    expect(world(3)).toBe(3000);
    expect(world(4)).toBe(3001);
    expect(mesh.instanceColor!.array[0]).toBe(0.5);
  });
  it('takes the second kind from the same stands', () => {
    const p = pool();
    p.set([stand([0, 0, 0], 3, 4)], 1);
    expect(p.count).toBe(4);
  });
  it('does not touch the buffer when the set is the same, and only the used part when it changes', () => {
    const p = pool(), a = stand([0, 0, 0], 3), b = stand([500, 0, 0], 3);
    p.set([a], 0);
    const mesh = p.object.children[0] as THREE.InstancedMesh, version = mesh.instanceMatrix.version;
    p.set([a], 0);
    expect(mesh.instanceMatrix.version).toBe(version);
    p.set([a, b], 0);
    expect(mesh.instanceMatrix.version).toBeGreaterThan(version);
    expect(mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 6 * 16 }]);
  });
  it('grows by replacing its mesh, and hides when empty', () => {
    const p = pool();
    p.set([stand([0, 0, 0], 3)], 0);
    const small = p.capacity;
    p.set([stand([0, 0, 0], 3000)], 0);
    expect(p.capacity).toBeGreaterThan(small);
    expect(p.object.children).toHaveLength(1);
    p.set([], 0);
    expect(p.count).toBe(0);
    expect((p.object.children[0] as THREE.InstancedMesh).visible).toBe(false);
  });
});

describe('tree layers', () => {
  it('has no stand for a tile without trees', () => expect(makeStand(new THREE.Vector3(), [{ count: 0, matrices: new Float32Array(), colours: new Float32Array() }], false)).toBeNull());
  it('bounds a stand by its trees', () => {
    const s = stand([100, 0, 0], 11);
    expect(s.sphere.center.x).toBeCloseTo(105);
    expect(s.sphere.radius).toBeGreaterThanOrEqual(5);
  });
  it('gives shadows only to tiles within the tier distance', () => {
    const near = stand([0, 0, 0], 10), mid = stand([0, 0, 0], 10), far = stand([0, 0, 0], 10);
    const c = choose([at(near, true, 50), at(mid, true, 400), at(far, false, 900)], budget, everywhere);
    expect(c.near).toEqual([near, mid]);
    expect(c.shadow).toEqual([near]);
    expect(c.far).toEqual([far]);
  });
  it('measures shadow reach along the ground, so that a high aircraft still sees the shadows below', () => {
    const s = stand([0, 0, 0], 10);
    expect(choose([at(s, true, 300, 20)], budget, everywhere).shadow).toEqual([s]);
    expect(choose([at(s, true, 300, 250)], budget, everywhere).shadow).toEqual([]);
  });
  it('drops the furthest tiles of a layer over budget, and shows a close tile that does not fit as cones', () => {
    const list = [0, 1, 2].map(i => stand([i * 500, 0, 0], 60));
    const c = choose(list.map((s, i) => at(s, true, i * 100)), { ...budget, near: 100, far: 70 }, everywhere);
    expect(c.near).toEqual([list[0]]);
    expect(c.far).toEqual([list[1]]);
  });
  it('keeps wide tiles out of the near layers, and only when not close', () => {
    const wide = stand([0, 0, 0], 10, 0, true);
    expect(choose([at(wide, false, 2000)], budget, everywhere).ring).toEqual([wide]);
    const c = choose([at(wide, true, 100)], budget, everywhere);
    expect([c.ring, c.near, c.far, c.shadow]).toEqual([[], [], [], []]);
  });
  it('culls tiles out of view, but pads shadows', () => {
    const s = stand([0, 0, 0], 10);
    const test = (_: Stand, pad: number) => pad > 0;
    const c = choose([at(s, true, 50)], budget, test);
    expect(c.near).toEqual([]);
    expect(c.shadow).toEqual([s]);
  });
  it('lists tiles in a steady order whatever their distance', () => {
    const a = stand([0, 0, 0], 5), b = stand([0, 0, 0], 5);
    const one = choose([at(a, true, 10), at(b, true, 20)], budget, everywhere);
    const two = choose([at(a, true, 30), at(b, true, 20)], budget, everywhere);
    expect(one.near).toEqual(two.near);
  });
});

describe('thinning a stand that only partly fits', () => {
  const pool = () => createPool(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), true);
  it('thins the last tile of the cheap layers to what is left of the budget and drops only what is far too big', () => {
    const a = stand([0, 0, 0], 60, 0, true), b = stand([2000, 0, 0], 100, 0, true), c = stand([4000, 0, 0], 60, 0, true);
    const c1 = choose([at(a, false, 1000), at(b, false, 2000), at(c, false, 3000)], { ...budget, ring: 130 }, everywhere);
    expect(c1.ring).toEqual([a, b]);
    expect(c1.share.get(a.id)).toBeUndefined();
    expect(c1.share.get(b.id)).toBeCloseTo(0.7);
    // Too little left to be worth a stand: skipped.
    const c2 = choose([at(a, false, 1000), at(b, false, 2000)], { ...budget, ring: 70 }, everywhere);
    expect(c2.ring).toEqual([a]);
    expect(c2.share.size).toBe(0);
  });
  it('never takes more than the budget, over all kinds', () => {
    const a = stand([0, 0, 0], 40, 40, true), b = stand([2000, 0, 0], 40, 40, true);
    const c = choose([at(a, false, 1000), at(b, false, 2000)], { ...budget, ring: 150 }, everywhere);
    const f = c.share.get(b.id)!;
    expect(f).toBeGreaterThan(0);
    expect(Math.floor(40 * f) * 2).toBeLessThanOrEqual(70);
  });
  it('draws the first part of each of those stands, and redraws when the fraction changes', () => {
    const p = pool(), a = stand([0, 0, 0], 10), b = stand([500, 0, 0], 10);
    p.set([a, b], 0, new Map([[b.id, 0.5]]));
    expect(p.count).toBe(15);
    const mesh = p.object.children[0] as THREE.InstancedMesh, version = mesh.instanceMatrix.version;
    p.set([a, b], 0, new Map([[b.id, 0.5]]));
    expect(mesh.instanceMatrix.version).toBe(version);
    p.set([a, b], 0, new Map([[b.id, 0.8]]));
    expect(p.count).toBe(18);
    expect(mesh.instanceMatrix.version).toBeGreaterThan(version);
    p.set([a, b], 0);
    expect(p.count).toBe(20);
  });
});

