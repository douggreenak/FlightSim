import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';
import { oneWay, roadWidth, TRACK, type Lot, type Road } from './roads';
import { parkedCars } from './parking';
import type { Shadows } from './shadows';

/** Cars per kilometre by road rank: none on a track, and fewer on gravel. */
const PER_KM = [9, 8, 7, 6, 4, 2, 1.5, 0, 1];
/** The most cars the buffers hold, and the most drawn on the Low tier (which keeps the old, thinner traffic); the other tiers draw `DENSER` times as many, as many more to the kilometre. */
const MOST = 1400, MOST_LOW = 700, DENSER = 1.5, MOST_HEAVY = 48, REACH_NM = 2.5, RENEW_NM = 0.6;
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
 * the way it is drawn, in one of two lanes either side of its middle (the dashed white line); on any other road they go both ways, a quarter of the width to the right of the yellow line.
 */
export function laneOf(oneWay: boolean, width: number, roll: number): { direction: number; lane: number } {
  // The painted lines are a dashed white one down the middle of a carriageway, and a solid yellow one down the middle of a two-way road: a car rides in the middle of its half.
  if (oneWay) return { direction: 1, lane: width * (roll < 0.5 ? -0.25 : 0.25) };
  return { direction: roll < 0.5 ? 1 : -1, lane: width * 0.25 };
}

export { oneWay };

/**
 * How much to make cars stand out at this height above the ground (metres): 0 below 60 m, rising smoothly to 1 at 350 m (1150 ft), so that a car is still a readable few pixels at 1000 ft.
 * A car of 4.5 m seen from 300 m is a dozen dark pixels, so higher up they are drawn longer and wider, brighter, with bigger lamps.
 */
export function emphasis(aglM: number): number {
  const t = Math.max(0, Math.min(1, (aglM - 60) / 290));
  return t * t * (3 - 2 * t);
}

/** How much of the vehicle lamps to show at this height above the ground (metres): all of them below 250 m, none above 700 m. */
export function vehicleLampShow(aglM: number): number {
  const t = Math.max(0, Math.min(1, (aglM - 250) / 450));
  return 1 - t * t * (3 - 2 * t);
}

/** The scale of a car's box (across, up, along) for an emphasis from 0 to 1: up to 1.9 times as wide and 2.6 times as long. */
export const carScale = (e: number): [number, number, number] => [1 + 0.9 * e, 1 + 0.4 * e, 1 + 1.6 * e];

/**
 * The scale of a parked car for an emphasis from 0 to 1. A parked car has its bay, so it grows less than a driven one: up to 1.35 times
 * as wide (a bay is 2.95 m across and a car 1.8 m) and 1.55 times as long (a row of bays is 12 m from the next).
 */
export const parkedScale = (e: number): [number, number, number] => [1 + 0.35 * e, 1 + 0.2 * e, 1 + 0.55 * e];

/** Cars to the kilometre as a multiple of the base: up to 2.2 times as many by 350 m up, in steps (so that the road is filled again only now and then). */
export const thickness = (e: number) => 1 + 0.3 * Math.round(e * 4);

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
  for (let i = 0; i < MOST; i++) tint.set([2, 1.8, 1.36, 1.8, 0.12, 0.08], i * 6);
  lamps.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  // Each lamp is a tiny round point that adds its light (a head or tail lamp seen from above is a point, not a square sprite), a pixel or two across whatever the
  // height; shown only when the aircraft is low (`vehicleLampShow`), where the eye can tell a car's two lamps from the street's.
  const dot = document.createElement('canvas');
  dot.width = dot.height = 16;
  const paintDot = dot.getContext('2d');
  if (paintDot) {
    const soft = paintDot.createRadialGradient(8, 8, 0, 8, 8, 8);
    soft.addColorStop(0, 'rgba(255,255,255,1)');
    soft.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    soft.addColorStop(1, 'rgba(255,255,255,0)');
    paintDot.fillStyle = soft;
    paintDot.fillRect(0, 0, 16, 16);
  }
  const lamp = new THREE.PointsMaterial({
    size: 3.4, sizeAttenuation: false, vertexColors: true, map: new THREE.CanvasTexture(dot), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const lights = new THREE.Points(lamps, lamp);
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

  /** How many cars to the kilometre, against the base figures: 1 on Low, more elsewhere. */
  let density = DENSER, lite = false;
  /** More cars with height, as many as the buffers hold; never on Low. */
  let rise = 1;
  const most = () => Math.min(MOST, Math.round(MOST_LOW * density * rise));
  let roads: Road[] = [];
  let lots: Lot[] = [];
  let parkedAround: LatLon | null = null, parkedAt = 0, incomplete = false, parkedStep = 0;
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
      if (expected >= most() * 1.2) break;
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
      expected += (line.length / 1000) * PER_KM[road.rank] * density * rise * (road.unpaved ? 0.5 : 1);
      lines.push({ road, line });
    }
    const one = oneWay(lines.map(({ road, line }) => ({ rank: road.rank, xz: line.points.map(p => [p.x, p.z] as [number, number]) })));
    let heavies = 0;
    lines.forEach(({ road, line }, n) => {
      if (driving.length >= most()) return;
      const wanted = (line.length / 1000) * PER_KM[road.rank] * density * rise * (road.unpaved ? 0.5 : 1);
      for (let k = Math.floor(wanted + random()); k > 0 && driving.length < most(); k--) {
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
        parked.setMatrixAt(n++, matrix.compose(position, turn, parkedSize));
      }
    }
    parked.count = n;
    if (parkedShade) parkedShade.count = n;
    parked.instanceMatrix.needsUpdate = true;
  }

  const position = new THREE.Vector3(), heading = new THREE.Vector3(), turn = new THREE.Quaternion(), matrix = new THREE.Matrix4();
  const parkedSize = new THREE.Vector3(1, 1, 1), one = new THREE.Vector3(1, 1, 1), tilted = new THREE.Vector3(), forward = new THREE.Vector3(0, 0, -1);

  return {
    group,
    load(data: Road[]) {
      roads = data;
      around = null;
    },
    /** Thinner traffic on the Low tier. */
    setLite(low: boolean) {
      lite = low;
      density = low ? 1 : DENSER;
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
    update(at: LatLon, dark: boolean, show: boolean, aglM = 0, pixels = 1) {
      group.visible = show;
      const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000);
      last = now;
      if (!show) return;
      const e = emphasis(aglM), more = lite ? 1 : thickness(e);
      if (more !== rise) {
        rise = more;
        around = null;
      }
      // Parked cars too grow with height, in steps (the lots are laid out again at each).
      const step = Math.round(e * 4);
      if (step !== parkedStep) {
        parkedStep = step;
        parkedSize.set(...parkedScale(step / 4));
        parkedAround = null;
      }
      // Cars are drawn bigger and brighter the higher the camera, with larger lamps at night.
      const [sx, sy, sz] = carScale(e);
      one.set(sx, sy, sz);
      paint.color.setScalar(1 + 0.5 * e);
      paint.emissive.setScalar(0.07 * e);
      lamp.opacity = vehicleLampShow(aglM);
      lamp.size = 3.4 * pixels;
      if (!around || distanceNm(around, at) > RENEW_NM) {
        around = { lat: at.lat, lon: at.lon };
        populate(at);
      }
      if (!parkedAround || distanceNm(parkedAround, at) > RENEW_NM / 2 || (incomplete && now - parkedAt > 2000)) {
        parkedAround = { lat: at.lat, lon: at.lon };
        park(at);
      }
      const spot = lamps.getAttribute('position') as THREE.BufferAttribute, sz0 = sz;
      const counts = [0, 0, 0];
      driving.forEach((car, i) => {
        car.s = (car.s + car.direction * car.speed * dt + car.path.length) % car.path.length;
        const slope = along(car.path, car.s, car.direction, car.lane, position, heading);
        // Nose up on a rise and down on a fall.
        turn.setFromUnitVectors(forward, tilted.set(heading.x, slope, heading.z).normalize());
        const kind = car.kind;
        if (kind === 0) cars.setMatrixAt(counts[0]++, matrix.compose(position, turn, one));
        else if (counts[kind] < MOST_HEAVY) heavy[kind - 1].mesh.setMatrixAt(counts[kind]++, matrix.compose(position, turn, one));
        const half = HALF[kind] * sz0;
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
      lights.visible = dark && lamp.opacity > 0.01;
    },
  };
}
