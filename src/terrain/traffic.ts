import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';
import { ROAD_WIDTH_M, type Road } from './roads';

/** Cars per kilometre by road rank. */
const PER_KM = [9, 8, 7, 6, 4, 2];
const MOST = 700, REACH_NM = 2.5, RENEW_NM = 0.6;

export interface Path { points: THREE.Vector3[]; at: number[]; length: number }

/** A road as a line that can be travelled, with the distance to each of its corners. */
export function path(points: THREE.Vector3[]): Path {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + points[i].distanceTo(points[i - 1]));
  return { points, at, length: at[at.length - 1] };
}

/** Where something is this far along, in its lane to the right of travel; direction is 1 or -1. */
export function along(p: Path, s: number, direction: number, lane: number, out: THREE.Vector3, heading: THREE.Vector3) {
  let i = 1;
  while (i < p.at.length - 1 && p.at[i] < s) i++;
  const a = p.points[i - 1], b = p.points[i];
  out.lerpVectors(a, b, (s - p.at[i - 1]) / Math.max(1e-6, p.at[i] - p.at[i - 1]));
  heading.subVectors(b, a).setY(0).normalize().multiplyScalar(direction);
  out.x -= heading.z * lane;
  out.z += heading.x * lane;
}

/** Cars on the roads near the aircraft, with headlights and tail lights after dark. */
export function createTraffic(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  /** A box whose colour is this much of the car's paint. */
  const part = (width: number, height: number, length: number, y: number, z: number, shade: number) => {
    const box = new THREE.BoxGeometry(width, height, length).translate(0, y, z);
    box.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(box.getAttribute('position').count * 3).fill(shade), 3));
    return box;
  };
  // Body, windows and roof.
  const body = mergeGeometries([part(1.9, 0.75, 4.6, 0.75, 0, 1), part(1.72, 0.5, 2.5, 1.37, 0.35, 0.12), part(1.68, 0.1, 1.9, 1.66, 0.45, 1)]);
  const paint = new THREE.MeshLambertMaterial({ vertexColors: true });
  const cars = new THREE.InstancedMesh(body, paint, MOST);
  cars.frustumCulled = false;
  cars.count = 0;
  const colours = ['#d8dadc', '#23262b', '#8d9298', '#9c2f28', '#2c4a72', '#f0f0ee', '#4a5548'].map(c => new THREE.Color(c));
  for (let i = 0; i < MOST; i++) cars.setColorAt(i, colours[(i * 5) % colours.length]);
  // Two headlights' worth of glare in front and a red lamp behind.
  const lamps = new THREE.BufferGeometry();
  lamps.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(MOST * 2 * 3), 3));
  const tint = new Float32Array(MOST * 2 * 3);
  for (let i = 0; i < MOST; i++) tint.set([1, 0.95, 0.8, 0.9, 0.08, 0.05], i * 6);
  lamps.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  const lights = new THREE.Points(lamps, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true }));
  lights.frustumCulled = false;
  group.add(cars, lights);

  let roads: Road[] = [];
  let driving: { path: Path; s: number; direction: number; lane: number; speed: number }[] = [];
  let around: LatLon | null = null;
  let last = 0;

  /** Puts cars on every road within reach, more on the busier ones. */
  function populate(at: LatLon) {
    driving = [];
    let seed = 97;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const near = roads.filter(r => Math.abs(r.points[0].lat - at.lat) < 0.06 && distanceNm(at, r.points[0]) < REACH_NM)
      .sort((a, b) => distanceNm(at, a.points[0]) - distanceNm(at, b.points[0])); // Nearest first.
    for (const road of near) {
      if (driving.length >= MOST) break;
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
      const wanted = (line.length / 1000) * PER_KM[road.rank];
      for (let k = Math.floor(wanted + random()); k > 0 && driving.length < MOST; k--) {
        const direction = random() < 0.5 ? 1 : -1;
        driving.push({ path: line, s: random() * line.length, direction, lane: ROAD_WIDTH_M[road.rank] * 0.22, speed: (road.rank < 3 ? 22 : 11) * (0.85 + random() * 0.3) });
      }
    }
  }

  const position = new THREE.Vector3(), heading = new THREE.Vector3(), turn = new THREE.Quaternion(), matrix = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1), forward = new THREE.Vector3(0, 0, -1);

  return {
    group,
    load(data: Road[]) {
      roads = data;
      around = null;
    },
    clear() {
      around = null;
      driving = [];
      cars.count = 0;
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
      const spot = lamps.getAttribute('position') as THREE.BufferAttribute;
      driving.forEach((car, i) => {
        car.s = (car.s + car.direction * car.speed * dt + car.path.length) % car.path.length;
        along(car.path, car.s, car.direction, car.lane, position, heading);
        turn.setFromUnitVectors(forward, heading);
        cars.setMatrixAt(i, matrix.compose(position, turn, one));
        spot.setXYZ(i * 2, position.x + heading.x * 2.4, position.y + 0.8, position.z + heading.z * 2.4);
        spot.setXYZ(i * 2 + 1, position.x - heading.x * 2.4, position.y + 0.9, position.z - heading.z * 2.4);
      });
      cars.count = driving.length;
      cars.instanceMatrix.needsUpdate = true;
      spot.needsUpdate = true;
      lamps.setDrawRange(0, driving.length * 2);
      lights.visible = dark;
    },
  };
}
