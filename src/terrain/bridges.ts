import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';

/**
 * The two river crossings a pilot would look for. The ends are where the mapped
 * railway and pipeline leave their banks.
 */
export const BRIDGES: { name: string; kind: 'truss' | 'suspension'; a: LatLon; b: LatLon; deck: number; from: number; to: number }[] = [
  // The Alaska Railroad's Mears Memorial Bridge, one long through truss over the Tanana.
  { name: 'Mears Memorial Bridge, Nenana', kind: 'truss', a: { lat: 64.56795, lon: -149.07941 }, b: { lat: 64.56489, lon: -149.07562 }, deck: 12, from: 8, to: 221 },
  // The Trans-Alaska Pipeline hung across the Tanana at Big Delta.
  { name: 'Tanana River pipeline bridge', kind: 'suspension', a: { lat: 64.15873, lon: -145.85096 }, b: { lat: 64.15577, lon: -145.8472 }, deck: 9, from: 28, to: 345 },
];

const SHOW_NM = 14, RAMP_M = 30;

const span = (a: LatLon, b: LatLon) => {
  const k = 111320 * Math.cos((a.lat * Math.PI) / 180);
  const x = (b.lon - a.lon) * k, y = (b.lat - a.lat) * 111320;
  return { x, y, k, length: Math.hypot(x, y) };
};

/** Which bridge a point of a line is on, and how far along it in metres. */
export function onBridge(p: LatLon) {
  for (const bridge of BRIDGES) {
    if (Math.abs(p.lat - bridge.a.lat) > 0.01 || Math.abs(p.lon - bridge.a.lon) > 0.02) continue;
    const { x, y, k, length } = span(bridge.a, bridge.b);
    const px = (p.lon - bridge.a.lon) * k, py = (p.lat - bridge.a.lat) * 111320;
    const along = (px * x + py * y) / length;
    if (along >= 0 && along <= length && Math.abs(px * y - py * x) / length < 25) return { bridge, along, length };
  }
  return null;
}

/**
 * The height of the deck at a point on a bridge, ramping up from each bank,
 * or null off a bridge or while the ground at its ends is still loading.
 */
export function deckHeight(p: LatLon, heightAt: (p: LatLon) => number | null): number | null {
  const on = onBridge(p);
  if (!on) return null;
  const low = heightAt(on.bridge.a), high = heightAt(on.bridge.b);
  if (low === null || high === null) return null;
  const ramp = Math.min(1, on.along / RAMP_M, (on.length - on.along) / RAMP_M);
  return low + ((high - low) * on.along) / on.length + on.bridge.deck * ramp;
}

/** A square steel member from one point to another. */
function beam(from: THREE.Vector3, to: THREE.Vector3, thick: number) {
  const run = new THREE.Vector3().subVectors(to, from), shape = new THREE.BoxGeometry(thick, thick, run.length());
  shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), run.normalize()));
  return shape.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
}

export function createBridges(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  const steel = new THREE.MeshLambertMaterial(), stone = new THREE.MeshLambertMaterial();
  let built = new Map<string, THREE.Group>();

  function build(bridge: (typeof BRIDGES)[number]): THREE.Group | null {
    const low = heightAt(bridge.a), high = heightAt(bridge.b);
    if (low === null || high === null) return null;
    const a = local(bridge.a), b = local(bridge.b), { length } = span(bridge.a, bridge.b);
    const way = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize(), side = new THREE.Vector3(-way.z, 0, way.x);
    /** A point so far along the bridge, so far off its middle and so far above the deck. */
    const at = (s: number, off: number, up: number) => new THREE.Vector3().lerpVectors(a, b, s / length)
      .addScaledVector(side, off).setY(low + ((high - low) * s) / length + bridge.deck + up);
    const metal: THREE.BufferGeometry[] = [], piers: THREE.BufferGeometry[] = [];
    const add = (p: THREE.Vector3, q: THREE.Vector3, thick: number) => metal.push(beam(p, q, thick));
    const pier = (s: number, wide: number) => {
      const top = at(s, 0, -0.6), foot = top.clone().setY(Math.min(low, high) - 3);
      const shape = new THREE.BoxGeometry(wide, top.y - foot.y, 3);
      shape.rotateY(Math.atan2(way.x, way.z)).translate(top.x, (top.y + foot.y) / 2, top.z);
      piers.push(shape);
    };
    const { from, to } = bridge;
    if (bridge.kind === 'truss') {
      add(at(0, 0, -0.5), at(length, 0, -0.5), 0.8);
      const panels = 10, step = (to - from) / panels;
      // The top chord arches: tallest at the middle of the span.
      const rise = (i: number) => (i <= 0 || i >= panels ? 0 : 13 + 11 * Math.sin((Math.PI * i) / panels));
      for (const off of [-3.4, 3.4]) {
        add(at(from, off, 0), at(to, off, 0), 0.9);
        for (let i = 0; i < panels; i++) {
          const s = from + i * step;
          add(at(s, off, rise(i)), at(s + step, off, rise(i + 1)), 0.85);
          if (i) add(at(s, off, 0), at(s, off, rise(i)), 0.6);
          // Diagonals slope toward the middle from both ends.
          const lean = i < panels / 2;
          if (i && i < panels - 1) add(at(s, off, lean ? rise(i) : 0), at(s + step, off, lean ? 0 : rise(i + 1)), 0.45);
        }
      }
      for (let i = 1; i < panels; i++) {
        const s = from + i * step;
        add(at(s, -3.4, rise(i)), at(s, 3.4, rise(i)), 0.4);
        if (i < panels - 1) add(at(s, -3.4, rise(i)), at(s + step, 3.4, rise(i + 1)), 0.25);
      }
      for (let s = 0; s < length; s += s >= from - 1 && s < to - 1 ? to - from : 45) pier(s, 9);
      pier(to, 9);
    } else {
      add(at(0, 0, -0.5), at(length, 0, -0.5), 1.4);
      const tall = 38, sag = tall - 4, middle = (from + to) / 2, half = (to - from) / 2;
      const cable = (s: number) => tall - sag * (1 - ((s - middle) / half) ** 2);
      for (const off of [-4, 4]) {
        for (const s of [from, to]) {
          add(at(s, off, -bridge.deck - 2), at(s, off * 0.55, tall), 1.5);
          pier(s, 11);
        }
        // Down from each tower to an anchor on the bank.
        add(at(from, off * 0.55, tall), at(0, off, -bridge.deck), 0.5);
        add(at(to, off * 0.55, tall), at(length, off, -bridge.deck), 0.5);
        const lean = (s: number) => off * (0.55 + 0.45 * (1 - ((s - middle) / half) ** 2));
        const steps = 20;
        for (let i = 0; i < steps; i++) {
          const s = from + ((to - from) * i) / steps, next = from + ((to - from) * (i + 1)) / steps;
          add(at(s, lean(s), cable(s)), at(next, lean(next), cable(next)), 0.5);
          if (i) add(at(s, lean(s), cable(s)), at(s, off * 0.3, -0.3), 0.18);
        }
      }
      for (const s of [from, to]) for (const up of [tall, tall * 0.6]) add(at(s, -2.6, up), at(s, 2.6, up), 0.8);
    }
    const out = new THREE.Group();
    const frame = new THREE.Mesh(mergeGeometries(metal)!, steel), stones = new THREE.Mesh(mergeGeometries(piers)!, stone);
    [...metal, ...piers].forEach(g => g.dispose());
    out.add(frame, stones);
    return out;
  }

  return {
    group,
    setBrightness(value: number) {
      const level = Math.max(value, 0.2);
      // Lambert materials are lit by the sun as well; this keeps them dim after dark.
      steel.color.set('#4a4e52').multiplyScalar(level);
      stone.color.set('#8e8a82').multiplyScalar(level);
    },
    /** The world has moved. */
    clear() {
      built.forEach(g => g.children.forEach(c => (c as THREE.Mesh).geometry.dispose()));
      built = new Map();
      group.clear();
    },
    update(here: LatLon, show: boolean) {
      group.visible = show;
      if (!show) return;
      for (const bridge of BRIDGES) {
        if (built.has(bridge.name) || distanceNm(bridge.a, here) > SHOW_NM) continue;
        const made = build(bridge);
        if (made) {
          built.set(bridge.name, made);
          group.add(made);
        }
      }
    },
  };
}
