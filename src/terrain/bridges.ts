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

/** A road bridge from tools/import_bridges.py: the road's width and the line of the deck (mostly two points). */
export interface RoadBridge { width: number; points: LatLon[]; length: number; at: number[]; box: [number, number, number, number] }
let roadBridges: RoadBridge[] = [];
const DECK_UP = 0.15, SHOW_ROAD_NM = 5, PIER_SPACING = 26;

/** Reads rows of [width, latitude, longitude, steps...] in 1e-5 degrees. */
export function decodeRoadBridges(rows: number[][]): RoadBridge[] {
  return rows.map(row => {
    const points: LatLon[] = [];
    for (let i = 1, lat = 0, lon = 0; i + 1 < row.length; i += 2) {
      lat += row[i];
      lon += row[i + 1];
      points.push({ lat: lat / 1e5, lon: lon / 1e5 });
    }
    const at = [0];
    for (let i = 1; i < points.length; i++) at.push(at[i - 1] + span(points[i - 1], points[i]).length);
    const lats = points.map(p => p.lat), lons = points.map(p => p.lon);
    return { width: row[0], points, length: at[at.length - 1], at, box: [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)] as [number, number, number, number] };
  });
}

export function loadRoadBridges(rows: number[][]) {
  roadBridges = decodeRoadBridges(rows);
}

/** Where on a road bridge a point is (metres along it), or null if it is not on one. */
export function onRoadBridge(p: LatLon): { bridge: RoadBridge; along: number } | null {
  for (const bridge of roadBridges) {
    const [south, north, west, east] = bridge.box;
    if (p.lat < south - 0.0005 || p.lat > north + 0.0005 || p.lon < west - 0.001 || p.lon > east + 0.001) continue;
    for (let i = 1; i < bridge.points.length; i++) {
      const a = bridge.points[i - 1], { x, y, k, length } = span(a, bridge.points[i]);
      if (length < 1e-6) continue;
      const px = (p.lon - a.lon) * k, py = (p.lat - a.lat) * 111320, along = (px * x + py * y) / length;
      if (along >= 0 && along <= length && Math.abs(px * y - py * x) / length <= bridge.width / 2 + 1) return { bridge, along: bridge.at[i - 1] + along };
    }
  }
  return null;
}

/** The height of the road over a road bridge at a point (the slope between its two ends' ground), or null off one or while the ground at its ends is loading. */
export function roadDeckHeight(p: LatLon, heightAt: (p: LatLon) => number | null): number | null {
  const on = onRoadBridge(p);
  if (!on) return null;
  const { points, length } = on.bridge;
  const low = heightAt(points[0]), high = heightAt(points[points.length - 1]);
  if (low === null || high === null) return null;
  return low + ((high - low) * on.along) / Math.max(1, length) + DECK_UP;
}

/** The ground, or the deck where a road bridge carries the way. */
export function withDecks(heightAt: (p: LatLon) => number | null): (p: LatLon) => number | null {
  return p => roadDeckHeight(p, heightAt) ?? heightAt(p);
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

  // Road bridges: a concrete deck on piers, parapets, and the lane lines, in one mesh each.
  const concrete = new THREE.MeshLambertMaterial({ vertexColors: true });
  const roadBuilt = new Map<RoadBridge, THREE.Mesh>();
  const colour = (g: THREE.BufferGeometry, hex: string) => {
    const c = new THREE.Color(hex), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  };
  /** A box whose middle is at `mid`, `across` wide, `thick` deep and `run` long, lying along `from` to `to` (which may slope). */
  const slab = (from: THREE.Vector3, to: THREE.Vector3, across: number, thick: number, extra: number, hex: string, lift = 0) => {
    const dir = new THREE.Vector3().subVectors(to, from), run = dir.length() + extra;
    const g = new THREE.BoxGeometry(across, thick, run);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize()));
    // A box turned from +z keeps its width level only if the run is nearly level, which a bridge's is.
    return colour(g.translate((from.x + to.x) / 2, (from.y + to.y) / 2 + lift, (from.z + to.z) / 2), hex);
  };
  function buildRoad(bridge: RoadBridge): THREE.Mesh | null {
    const { points, width, length } = bridge;
    const low = heightAt(points[0]), high = heightAt(points[points.length - 1]);
    if (low === null || high === null) return null;
    const parts: THREE.BufferGeometry[] = [];
    const deckAt = (s: number) => low + ((high - low) * s) / Math.max(1, length) + DECK_UP;
    const place = (i: number, t: number) => {
      const a = local(points[i - 1]), b = local(points[i]);
      return new THREE.Vector3().lerpVectors(a, b, t);
    };
    const side = new THREE.Vector3();
    for (let i = 1; i < points.length; i++) {
      const s0 = bridge.at[i - 1], s1 = bridge.at[i];
      if (s1 - s0 < 0.5) continue;
      const a = place(i, 0).setY(deckAt(s0)), b = place(i, 1).setY(deckAt(s1));
      const way = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
      side.set(-way.z, 0, way.x);
      const lateral = (p: THREE.Vector3, off: number, y: number) => p.clone().addScaledVector(side, off).setY(p.y + y);
      // The deck: concrete body and a dark road on it.
      parts.push(slab(lateral(a, 0, -0.75), lateral(b, 0, -0.75), width + 1.6, 1.3, 0.4, '#8b8a85'));
      parts.push(slab(lateral(a, 0, -0.04), lateral(b, 0, -0.04), width, 0.08, 0.4, '#2b2d30'));
      // Parapet barriers along both edges, with a thin rail on top.
      for (const off of [-1, 1]) {
        parts.push(slab(lateral(a, off * (width / 2 + 0.55), 0.35), lateral(b, off * (width / 2 + 0.55), 0.35), 0.5, 0.85, 0.4, '#a7a6a0'));
        parts.push(slab(lateral(a, off * (width / 2 + 0.55), 1.05), lateral(b, off * (width / 2 + 0.55), 1.05), 0.16, 0.16, 0.4, '#5a5d60'));
      }
      // Lane lines: a solid yellow centre line on a narrow road; on a carriageway (12 m or more) a dashed white middle line and a yellow left edge.
      const lineFrom = (off: number, s: number, len: number, hex: string) => parts.push(slab(lateral(a.clone().lerp(b, s), off, 0.02), lateral(a.clone().lerp(b, Math.min(1, s + len)), off, 0.02), 0.2, 0.02, 0, hex));
      if (width >= 12) {
        const run = s1 - s0;
        for (let s = 0; s + 3 < run; s += 12) lineFrom(0, s / run, 3 / run, '#d8d8d2');
        lineFrom(width / 2 - 0.4, 0, 1, '#c8a21a');
      } else lineFrom(0, 0, 1, '#c8a21a');
    }
    // Piers into the river bed or ground below, under the deck.
    const count = Math.max(0, Math.ceil(length / PIER_SPACING) - 1);
    for (let k = 1; k <= count; k++) {
      const s = (length * k) / (count + 1);
      let i = 1;
      while (i < points.length - 1 && bridge.at[i] < s) i++;
      const t = (s - bridge.at[i - 1]) / Math.max(1e-6, bridge.at[i] - bridge.at[i - 1]);
      const at = place(i, Math.max(0, Math.min(1, t))), ground = heightAt({ lat: points[i - 1].lat + (points[i].lat - points[i - 1].lat) * t, lon: points[i - 1].lon + (points[i].lon - points[i - 1].lon) * t });
      if (ground === null) continue;
      const a = local(points[i - 1]), b = local(points[i]);
      const top = deckAt(s) - 1.4, bottom = Math.min(ground, top - 1) - 3;
      const g = new THREE.BoxGeometry(Math.max(3, width - 3), top - bottom, 1.3);
      g.rotateY(Math.atan2(b.x - a.x, b.z - a.z)).translate(at.x, (top + bottom) / 2, at.z);
      parts.push(colour(g, '#7f7e79'));
    }
    if (!parts.length) return null;
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, concrete);
    parts.forEach(g => g.dispose());
    return mesh;
  }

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
      concrete.color.setScalar(level);
      stone.color.set('#8e8a82').multiplyScalar(level);
    },
    /** The world has moved. */
    clear() {
      built.forEach(g => g.children.forEach(c => (c as THREE.Mesh).geometry.dispose()));
      built = new Map();
      roadBuilt.forEach(m => m.geometry.dispose());
      roadBuilt.clear();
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
      // Road bridges near the aircraft, one a frame; let go of those it has left far behind.
      let madeOne = false;
      for (const bridge of roadBridges) {
        const mid = bridge.points[0], away = Math.abs(mid.lat - here.lat) < 0.2 ? distanceNm(mid, here) : 99;
        const have = roadBuilt.get(bridge);
        if (have && away > SHOW_ROAD_NM + 2) {
          group.remove(have);
          have.geometry.dispose();
          roadBuilt.delete(bridge);
        } else if (!have && !madeOne && away < SHOW_ROAD_NM) {
          const mesh = buildRoad(bridge);
          if (mesh) {
            roadBuilt.set(bridge, mesh);
            group.add(mesh);
            madeOne = true;
          }
        }
      }
    },
  };
}
