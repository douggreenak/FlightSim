import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';
import { roadWidth, TRACK, type Lot, type Road } from './roads';
import { parkedCars } from './parking';
import type { Shadows } from './shadows';

/** Cars per kilometre by road rank: none on a track, and fewer on gravel. */
const PER_KM = [9, 8, 7, 6, 4, 2, 1.5, 0, 1];
const MOST = 700, MOST_HEAVY = 48, REACH_NM = 2.5, RENEW_NM = 0.6;
/** Mostly white, silver, grey and black, as on the road, with a few muted colours. */
export const CAR_COLOURS = ['#dcdfe1', '#e6e7e6', '#c4c8cb', '#aeb3b8', '#8d9298', '#6f747a', '#1f2327', '#2a2d31', '#d9dbdc', '#4b5a69', '#6d3a37', '#52604f', '#a69c86', '#b8bcc0'].map(c => new THREE.Color(c));
const BUS_COLOURS = ['#d8a31a', '#dadcdd', '#456785'].map(c => new THREE.Color(c));
const TRUCK_COLOURS = ['#dcdfe0', '#bfc3c6', '#7f3430', '#35506c', '#e6e6e4'].map(c => new THREE.Color(c));
/** Half the length of each kind of vehicle, for its lights: car, bus, box truck. */
const HALF = [2.4, 5.6, 4.4];
/** Parked cars: how many at most, how far from the aircraft their lots count, and how much of a lot is full. */
const MOST_PARKED = 1600, PARKED_NM = 1.2, FULL = 0.55, FULL_GRAVEL = 0.3;

/**
 * Cars keep to the right. On a one-way road (a motorway, or one carriageway of a divided road, see `oneWay`) they all go
 * the way it is drawn, in one of two lanes to the right of its middle; on any other road they go both ways, 22 per cent of the width to the right.
 */
export function laneOf(oneWay: boolean, width: number, roll: number): { direction: number; lane: number } {
  if (oneWay) return { direction: 1, lane: width * (roll < 0.5 ? 0.12 : 0.3) };
  return { direction: roll < 0.5 ? 1 : -1, lane: width * 0.22 };
}

/**
 * Which roads are one carriageway of a divided road. The data has no one-way tag, but OpenStreetMap draws a one-way way in
 * the direction of traffic, so a road with another of the same rank 6 to 40 m away on its left, running the opposite
 * way for at least half its length, is one carriageway of a divided road (each has the other on its left, as right-hand traffic is drawn) and is driven the way it is drawn. Motorways are one-way anyway.
 * Lines are in metres (x east, z south); only roads of rank 3 or better are looked at.
 */
export function oneWay(lines: { rank: number; xz: [number, number][] }[]): boolean[] {
  const CELL = 40, STEP = 12, MAX_RANK = 3;
  interface Sample { line: number; x: number; z: number; dx: number; dz: number }
  const sample = (xz: [number, number][], each: (x: number, z: number, dx: number, dz: number) => void) => {
    for (let i = 1; i < xz.length; i++) {
      const [ax, az] = xz[i - 1], [bx, bz] = xz[i], length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-6) continue;
      const dx = (bx - ax) / length, dz = (bz - az) / length;
      for (let t = STEP / 2; t < length; t += STEP) each(ax + dx * t, az + dz * t, dx, dz);
    }
  };
  const grid = new Map<string, Sample[]>();
  const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  lines.forEach((l, line) => {
    if (l.rank > MAX_RANK) return;
    sample(l.xz, (x, z, dx, dz) => {
      const k = key(x, z);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push({ line, x, z, dx, dz });
    });
  });
  return lines.map((l, line) => {
    if (l.rank === 0) return true;
    if (l.rank > MAX_RANK) return false;
    let total = 0, divided = 0;
    sample(l.xz, (x, z, dx, dz) => {
      total++;
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const o of grid.get(`${cx + i},${cz + j}`) ?? []) {
            if (o.line === line || lines[o.line].rank !== l.rank) continue;
            const d = Math.hypot(o.x - x, o.z - z);
            // Opposite way, and on the left of this one (left of travel is (dz, -dx)).
            if (d < 6 || d > 40 || dx * o.dx + dz * o.dz > -0.85 || (o.x - x) * dz - (o.z - z) * dx <= 0) continue;
            divided++;
            return;
          }
        }
      }
    });
    return total > 0 && divided >= total * 0.5;
  });
}

export interface Path { points: THREE.Vector3[]; at: number[]; length: number }

/** A road as a line that can be travelled, with the distance to each of its corners. */
export function path(points: THREE.Vector3[]): Path {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + points[i].distanceTo(points[i - 1]));
  return { points, at, length: at[at.length - 1] };
}

const other = new THREE.Vector3();

/**
 * Where something is this far along, in its lane to the right of travel; direction is 1 or -1.
 * The heading is turned gradually through a corner, from halfway along one piece of road to halfway
 * along the next, so that a car swings round it instead of snapping. Returns the slope (rise over run)
 * in the direction of travel.
 */
export function along(p: Path, s: number, direction: number, lane: number, out: THREE.Vector3, heading: THREE.Vector3): number {
  let i = 1;
  while (i < p.at.length - 1 && p.at[i] < s) i++;
  const a = p.points[i - 1], b = p.points[i];
  const t = (s - p.at[i - 1]) / Math.max(1e-6, p.at[i] - p.at[i - 1]);
  out.lerpVectors(a, b, t);
  heading.subVectors(b, a).setY(0).normalize();
  const slope = Math.max(-0.3, Math.min(0.3, (b.y - a.y) / Math.max(1e-6, Math.hypot(b.x - a.x, b.z - a.z))));
  // Lean towards the neighbouring piece of road across the nearer end: half way at the corner, not at all in the middle.
  const first = t < 0.5, c = p.points[first ? i - 2 : i + 1];
  if (c) {
    (first ? other.subVectors(a, c) : other.subVectors(c, b)).setY(0);
    if (other.lengthSq() > 1e-9 && other.normalize().dot(heading) > -0.3) heading.lerp(other, 0.5 - Math.min(t, 1 - t)).normalize();
  }
  heading.multiplyScalar(direction);
  out.x -= heading.z * lane;
  out.z += heading.x * lane;
  return slope * direction;
}

/** Cars on the roads near the aircraft, with headlights and tail lights after dark. */
export function createTraffic(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null, shadows?: Shadows) {
  const group = new THREE.Group();
  /** A box whose colour is this much of the car's paint. */
  const part = (width: number, height: number, length: number, y: number, z: number, shade: number) => {
    const box = new THREE.BoxGeometry(width, height, length).translate(0, y, z);
    box.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(box.getAttribute('position').count * 3).fill(shade), 3));
    return box;
  };
  // Body (a lower skirt in shadow, the paint, the dark glass, then a roof a step in from it).
  const body = mergeGeometries([
    part(1.7, 0.3, 4.2, 0.38, 0, 0.1), part(1.8, 0.5, 4.5, 0.72, 0, 1), part(1.78, 0.14, 4.4, 1.04, 0, 1),
    part(1.6, 0.46, 2.45, 1.34, 0.28, 0.1), part(1.58, 0.07, 1.95, 1.6, 0.3, 1),
  ]);
  const paint = new THREE.MeshLambertMaterial({ vertexColors: true });
  const cars = new THREE.InstancedMesh(body, paint, MOST);
  cars.frustumCulled = false;
  cars.count = 0;
  for (let i = 0; i < MOST; i++) cars.setColorAt(i, CAR_COLOURS[(i * 5 + (i >> 4)) % CAR_COLOURS.length]);
  // A transit bus and a box truck: one more instanced mesh each, a few dozen at most.
  const bus = mergeGeometries([
    part(2.5, 0.45, 10.4, 0.35, 0, 0.1), part(2.5, 2.7, 11, 1.7, 0, 1), part(2.54, 0.85, 9.6, 2.05, 0, 0.1), part(2.2, 0.12, 9.4, 3.1, 0, 0.78),
  ]);
  const truck = mergeGeometries([
    part(2.2, 0.5, 8.4, 0.5, 0.4, 0.1), part(2.4, 3.0, 5.6, 2.05, 1.5, 1), part(2.3, 1.9, 2.0, 1.45, -2.9, 1), part(2.32, 0.7, 0.1, 2.1, -3.9, 0.1),
  ]);
  const makeHeavy = (geometry: THREE.BufferGeometry, colours: THREE.Color[]) => {
    const mesh = new THREE.InstancedMesh(geometry, paint, MOST_HEAVY);
    mesh.frustumCulled = false;
    mesh.count = 0;
    for (let i = 0; i < MOST_HEAVY; i++) mesh.setColorAt(i, colours[(i * 3) % colours.length]);
    const shadow = shadows?.of(mesh);
    if (shadow) {
      shadow.frustumCulled = false;
      group.add(shadow);
    }
    group.add(mesh);
    return { mesh, shadow };
  };
  const heavy = [makeHeavy(bus, BUS_COLOURS), makeHeavy(truck, TRUCK_COLOURS)];
  // Two headlights' worth of glare in front and a red lamp behind.
  const lamps = new THREE.BufferGeometry();
  lamps.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(MOST * 2 * 3), 3));
  const tint = new Float32Array(MOST * 2 * 3);
  for (let i = 0; i < MOST; i++) tint.set([1, 0.95, 0.8, 0.9, 0.08, 0.05], i * 6);
  lamps.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  const lights = new THREE.Points(lamps, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true }));
  lights.frustumCulled = false;
  // Each car throws a shadow like the buildings and trees do.
  const shade = shadows?.of(cars);
  if (shade) {
    shade.frustumCulled = false;
    group.add(shade);
  }
  // The parked cars are one more draw of the same body.
  const parked = new THREE.InstancedMesh(body, paint, MOST_PARKED);
  parked.frustumCulled = false;
  parked.count = 0;
  for (let i = 0; i < MOST_PARKED; i++) parked.setColorAt(i, CAR_COLOURS[(i * 3 + (i >> 3)) % CAR_COLOURS.length]);
  const parkedShade = shadows?.of(parked);
  if (parkedShade) {
    parkedShade.frustumCulled = false;
    group.add(parkedShade);
  }
  group.add(cars, lights, parked);

  let roads: Road[] = [];
  let lots: Lot[] = [];
  let parkedAround: LatLon | null = null, parkedAt = 0, incomplete = false;
  let driving: { path: Path; s: number; direction: number; lane: number; speed: number; kind: number }[] = [];
  let around: LatLon | null = null;
  let last = 0;

  /** Puts cars on every road within reach, more on the busier ones. */
  function populate(at: LatLon) {
    driving = [];
    let seed = 97;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const near = roads.filter(r => Math.abs(r.points[0].lat - at.lat) < 0.06 && distanceNm(at, r.points[0]) < REACH_NM)
      .sort((a, b) => distanceNm(at, a.points[0]) - distanceNm(at, b.points[0])); // Nearest first.
    // The lines first (the ground may still be loading), so that divided roads can be found among them.
    const lines: { road: Road; line: Path }[] = [];
    let expected = 0;
    for (const road of near) {
      if (road.rank === TRACK || !PER_KM[road.rank]) continue;
      if (expected >= MOST * 1.2) break;
      const points: THREE.Vector3[] = [];
      for (const p of road.points) {
        const h = heightAt(p);
        if (h === null) {
          around = null; // The ground is still loading: try again.
          return;
        }
        points.push(local(p).setY(h + 0.15));
      }
      const line = path(points);
      expected += (line.length / 1000) * PER_KM[road.rank] * (road.unpaved ? 0.5 : 1);
      lines.push({ road, line });
    }
    const one = oneWay(lines.map(({ road, line }) => ({ rank: road.rank, xz: line.points.map(p => [p.x, p.z] as [number, number]) })));
    let heavies = 0;
    lines.forEach(({ road, line }, n) => {
      if (driving.length >= MOST) return;
      const wanted = (line.length / 1000) * PER_KM[road.rank] * (road.unpaved ? 0.5 : 1);
      for (let k = Math.floor(wanted + random()); k > 0 && driving.length < MOST; k--) {
        const { direction, lane } = laneOf(one[n], roadWidth(road.rank, road.unpaved), random());
        // A few buses and box trucks on the main streets (never on gravel).
        const big = random(), kind = road.unpaved || road.rank > 4 || heavies >= MOST_HEAVY - 2 ? 0 : big < 0.04 ? 1 : big < 0.1 ? 2 : 0;
        if (kind) heavies++;
        driving.push({ path: line, s: random() * line.length, direction, lane, speed: (road.unpaved ? 8 : road.rank < 3 ? 22 : 11) * (0.85 + random() * 0.3) * (kind ? 0.85 : 1), kind });
      }
    });
  }

  /** Fills the lots near the aircraft with parked cars. */
  function park(at: LatLon) {
    let n = 0;
    incomplete = false;
    parkedAt = performance.now();
    const near = lots.filter(l => Math.abs(l.ring[0].lat - at.lat) < 0.03 && distanceNm(at, l.ring[0]) < PARKED_NM)
      .sort((a, b) => distanceNm(at, a.ring[0]) - distanceNm(at, b.ring[0]));
    for (const lot of near) {
      if (n >= MOST_PARKED) break;
      const corners = lot.ring.map(p => local(p));
      // The ground at each corner of the lot; a car stands at the height of the corners weighted by nearness.
      const ground = lot.ring.map(p => heightAt(p));
      if (ground.includes(null)) {
        incomplete = true; // The ground is still loading: this lot is tried again in a moment.
        continue;
      }
      const ring = corners.map(v => [v.x, v.z] as [number, number]);
      for (const slot of parkedCars(ring, lot.unpaved ? FULL_GRAVEL : FULL, MOST_PARKED - n)) {
        let sum = 0, weights = 0;
        ring.forEach(([x, z], i) => {
          const w = 1 / (1 + (x - slot.x) ** 2 + (z - slot.z) ** 2);
          sum += ground[i]! * w;
          weights += w;
        });
        position.set(slot.x, sum / weights + 0.15, slot.z);
        heading.set(Math.cos(slot.angle), 0, Math.sin(slot.angle));
        turn.setFromUnitVectors(forward, heading);
        parked.setMatrixAt(n++, matrix.compose(position, turn, one));
      }
    }
    parked.count = n;
    if (parkedShade) parkedShade.count = n;
    parked.instanceMatrix.needsUpdate = true;
  }

  const position = new THREE.Vector3(), heading = new THREE.Vector3(), turn = new THREE.Quaternion(), matrix = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1), tilted = new THREE.Vector3(), forward = new THREE.Vector3(0, 0, -1);

  return {
    group,
    load(data: Road[]) {
      roads = data;
      around = null;
    },
    loadLots(data: Lot[]) {
      lots = data;
      parkedAround = null;
    },
    clear() {
      around = null;
      parkedAround = null;
      parked.count = 0;
      if (parkedShade) parkedShade.count = 0;
      driving = [];
      cars.count = 0;
      if (shade) shade.count = 0;
      for (const h of heavy) { h.mesh.count = 0; if (h.shadow) h.shadow.count = 0; }
      lamps.setDrawRange(0, 0);
    },
    /** Call every frame. */
    update(at: LatLon, dark: boolean, show: boolean) {
      group.visible = show;
      const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000);
      last = now;
      if (!show) return;
      if (!around || distanceNm(around, at) > RENEW_NM) {
        around = { lat: at.lat, lon: at.lon };
        populate(at);
      }
      if (!parkedAround || distanceNm(parkedAround, at) > RENEW_NM / 2 || (incomplete && now - parkedAt > 2000)) {
        parkedAround = { lat: at.lat, lon: at.lon };
        park(at);
      }
      const spot = lamps.getAttribute('position') as THREE.BufferAttribute;
      const counts = [0, 0, 0];
      driving.forEach((car, i) => {
        car.s = (car.s + car.direction * car.speed * dt + car.path.length) % car.path.length;
        const slope = along(car.path, car.s, car.direction, car.lane, position, heading);
        // Nose up on a rise and down on a fall.
        turn.setFromUnitVectors(forward, tilted.set(heading.x, slope, heading.z).normalize());
        const kind = car.kind;
        if (kind === 0) cars.setMatrixAt(counts[0]++, matrix.compose(position, turn, one));
        else if (counts[kind] < MOST_HEAVY) heavy[kind - 1].mesh.setMatrixAt(counts[kind]++, matrix.compose(position, turn, one));
        const half = HALF[kind];
        spot.setXYZ(i * 2, position.x + heading.x * half, position.y + 0.8, position.z + heading.z * half);
        spot.setXYZ(i * 2 + 1, position.x - heading.x * half, position.y + 0.9, position.z - heading.z * half);
      });
      cars.count = counts[0];
      if (shade) shade.count = counts[0];
      heavy.forEach((h, k) => {
        h.mesh.count = counts[k + 1];
        if (h.shadow) h.shadow.count = counts[k + 1];
        h.mesh.instanceMatrix.needsUpdate = true;
      });
      cars.instanceMatrix.needsUpdate = true;
      spot.needsUpdate = true;
      lamps.setDrawRange(0, driving.length * 2);
      lights.visible = dark;
    },
  };
}
