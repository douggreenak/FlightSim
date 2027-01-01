import * as THREE from 'three';

/** One kind of tree on one tile: matrices (relative to the tile's origin) and tints, ready to copy into a shared buffer. */
export interface Planting { count: number; matrices: Float32Array; colours: Float32Array }

/** Every tree on one terrain tile. */
export interface Stand {
  id: number;
  /** A stand of cheap trees on a wide tile; it is only drawn once the tile is not one of the closest. */
  ring: boolean;
  /** The tile centre, which the matrices are relative to, in world metres. */
  origin: THREE.Vector3;
  /** Holds every tree of the stand, in world metres. */
  sphere: THREE.Sphere;
  kinds: Planting[];
  /** Instances over all kinds. */
  total: number;
}

let ids = 0;

/** How many of `count` trees a stand draws when it shows the fraction `f` of them. */
export const portion = (count: number, f: number) => (f >= 1 ? count : Math.floor(count * f));

/** Wraps the planted trees of a tile with the sphere that holds them, to cull and sort the stand as a whole. */
export function makeStand(origin: THREE.Vector3, kinds: Planting[], ring: boolean): Stand | null {
  const total = kinds.reduce((sum, k) => sum + k.count, 0);
  if (!total) return null;
  // The middle of the trees and the furthest of them from it, plus the height of a tree.
  const mid = new THREE.Vector3();
  for (const k of kinds) for (let i = 0; i < k.count; i++) mid.add(new THREE.Vector3(k.matrices[i * 16 + 12], k.matrices[i * 16 + 13], k.matrices[i * 16 + 14]));
  mid.divideScalar(total);
  let radius = 0;
  for (const k of kinds) {
    for (let i = 0; i < k.count; i++) {
      radius = Math.max(radius, Math.hypot(k.matrices[i * 16 + 12] - mid.x, k.matrices[i * 16 + 13] - mid.y, k.matrices[i * 16 + 14] - mid.z));
    }
  }
  return { id: ++ids, ring, origin: origin.clone(), sphere: new THREE.Sphere(mid.add(origin), radius + (ring ? 45 : 20)), kinds, total };
}

/**
 * One instanced mesh holding the trees of every tile in a set, in place of one mesh per tile: a few draw calls
 * however many tiles are in view. The buffer is rewritten when the set changes, which is seldom, and only up to the
 * trees in use. Positions are relative to the middle of the set, so that they stay accurate far from the origin.
 */
export function createPool(geometry: THREE.BufferGeometry, material: THREE.Material, coloured: boolean) {
  const object = new THREE.Group();
  let mesh: THREE.InstancedMesh | null = null, capacity = 0, shown: readonly Stand[] = [], shownShare: number[] = [];
  let used = 0;
  const same = (a: readonly Stand[], b: readonly Stand[], fa: number[], fb: number[]) => a.length === b.length && a.every((s, i) => s === b[i] && fa[i] === fb[i]);
  return {
    object,
    /** Trees drawn now. */
    get count() { return used; },
    /** Slots in the buffer (graphics memory is this many matrices, and tints if coloured). */
    get capacity() { return capacity; },
    /** `share` says, for stands that only partly fit the budget, what fraction of their trees to draw (the others draw all). */
    set(stands: readonly Stand[], kind: number, share?: ReadonlyMap<number, number>) {
      const fractions = stands.map(s => share?.get(s.id) ?? 1);
      if (same(stands, shown, fractions, shownShare)) return;
      shown = stands.slice();
      shownShare = fractions;
      const taken = stands.map((s, i) => portion(s.kinds[kind].count, fractions[i]));
      used = taken.reduce((sum, n) => sum + n, 0);
      if (!used) {
        if (mesh) mesh.visible = false;
        used = 0;
        return;
      }
      if (used > capacity) {
        capacity = Math.ceil((used * 1.25) / 1024) * 1024;
        if (mesh) {
          object.remove(mesh);
          mesh.dispose();
        }
        mesh = new THREE.InstancedMesh(geometry, material, capacity);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (coloured) {
          mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
          mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        }
        // Tiles are culled one by one before they get here.
        mesh.frustumCulled = false;
        object.add(mesh);
      }
      const m = mesh!, matrices = m.instanceMatrix.array as Float32Array, colours = m.instanceColor?.array as Float32Array | undefined;
      const anchor = new THREE.Vector3();
      for (const s of stands) anchor.add(s.origin);
      anchor.divideScalar(stands.length);
      m.position.copy(anchor);
      m.updateMatrix();
      let at = 0;
      for (const [i, s] of stands.entries()) {
        const { matrices: from, colours: tints } = s.kinds[kind], count = taken[i];
        if (!count) continue;
        // The trees of a stand are in a random order, so the first of them are an even thinning of all.
        matrices.set(from.subarray(0, count * 16), at * 16);
        const dx = s.origin.x - anchor.x, dy = s.origin.y - anchor.y, dz = s.origin.z - anchor.z;
        for (let i = at * 16 + 12, end = (at + count) * 16; i < end; i += 16) {
          matrices[i] += dx;
          matrices[i + 1] += dy;
          matrices[i + 2] += dz;
        }
        if (colours) colours.set(tints.subarray(0, count * 3), at * 3);
        at += count;
      }
      m.count = used;
      m.visible = true;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, used * 16);
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) {
        m.instanceColor.clearUpdateRanges();
        m.instanceColor.addUpdateRange(0, used * 3);
        m.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      if (mesh) mesh.dispose();
    },
  };
}
export type Pool = ReturnType<typeof createPool>;

/** How many trees each layer may draw at once, and how far shadows reach: the tier's budget. */
export interface TreeBudget {
  near: number;
  shadow: number;
  far: number;
  ring: number;
  /** Close tiles nearer than this many metres along the ground throw tree shadows. */
  shadowM: number;
  /** Trees kept in memory over all tiles built, in view or not. */
  held: number;
}

/** `distance` is metres from the aircraft including its height; `ground` ignores the height. */
export interface Shown { stand: Stand; close: boolean; distance: number; ground: number }
export interface Chosen {
  near: Stand[]; shadow: Stand[]; far: Stand[]; ring: Stand[];
  /** The fraction of the trees drawn for a stand (by id) of the far and ring layers that only partly fits the budget; the others are drawn whole. */
  share: Map<number, number>;
}

/** A tree's shadow reaches no further than this from its foot, in metres, so a tile just out of view can still shade the picture. */
export const SHADOW_PAD = 40;

/**
 * Sorts the tiles showing trees into layers: single trees with shadows close to, cheap cones further off and stands
 * of cheap trees on wide tiles. Nearest tiles (by `distance`) come first, so that a layer over its budget loses its furthest tiles;
 * a close tile that does not fit still shows as cones. `inView(stand, pad)` is the frustum test.
 */
export function choose(shown: Shown[], budget: TreeBudget, inView: (s: Stand, pad: number) => boolean): Chosen {
  const out: Chosen = { near: [], shadow: [], far: [], ring: [], share: new Map() };
  const used = { near: 0, shadow: 0, far: 0, ring: 0 };
  const take = (layer: 'near' | 'shadow' | 'far' | 'ring', s: Stand) => {
    const room = budget[layer] - used[layer];
    if (s.total <= room) {
      used[layer] += s.total;
      out[layer].push(s);
      return true;
    }
    // The cheap layers thin the last tile that fits instead of dropping it whole, so the wood thins out and does not stop at a tile's edge.
    if ((layer === 'far' || layer === 'ring') && room >= Math.max(64, s.total * 0.15)) {
      const f = room / s.total;
      used[layer] += s.kinds.reduce((sum, k) => sum + portion(k.count, f), 0);
      out[layer].push(s);
      out.share.set(s.id, f);
      return true;
    }
    return false;
  };
  for (const { stand, close, ground } of [...shown].sort((a, b) => a.distance - b.distance)) {
    if (stand.ring) {
      if (!close && inView(stand, 0)) take('ring', stand);
      continue;
    }
    if (!close) {
      if (inView(stand, 0)) take('far', stand);
      continue;
    }
    if (ground < budget.shadowM && inView(stand, SHADOW_PAD)) take('shadow', stand);
    if (inView(stand, 0) && !take('near', stand)) take('far', stand);
  }
  // A steady order, so that the buffers are only rewritten when the set changes.
  for (const list of [out.near, out.shadow, out.far, out.ring]) list.sort((a, b) => a.id - b.id);
  return out;
}
