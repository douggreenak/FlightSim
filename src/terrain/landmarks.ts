import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';

export interface LandmarkData { rail: number[][]; pipe: number[][] }

/** Undoes the packing of tools/import_landmarks.py. */
export function unpack(line: number[]): LatLon[] {
  const points: LatLon[] = [];
  for (let i = 0, lat = 0, lon = 0; i + 1 < line.length; i += 2) {
    lat += line[i];
    lon += line[i + 1];
    points.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return points;
}

/** Places every so many metres along a line, both ends included. */
export function resample(points: LatLon[], step: number): LatLon[] {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const metres = Math.hypot((b.lat - a.lat) * 111320, (b.lon - a.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));
    const parts = Math.max(1, Math.round(metres / step));
    for (let k = 1; k <= parts; k++) out.push({ lat: a.lat + ((b.lat - a.lat) * k) / parts, lon: a.lon + ((b.lon - a.lon) * k) / parts });
  }
  return out;
}

const CELL = 0.04, SHOW_NM = 4;
/** Height of the middle of the pipe above the ground, metres. */
const PIPE_M = 2.6;

interface Cell { at: LatLon; rail: LatLon[][]; pipe: LatLon[][]; group?: THREE.Group }

/** A stretch of track seen from above: gravel, wooden sleepers and two steel rails. */
function trackPicture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5d5850';
  g.fillRect(0, 0, 128, 128);
  let seed = 5;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1400; i++) {
    const v = 60 + random() * 80;
    g.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
    g.fillRect(random() * 128, random() * 128, 2 + random() * 2, 2 + random() * 2);
  }
  g.fillStyle = '#3a2d22';
  for (let y = 4; y < 128; y += 16) g.fillRect(28, y, 72, 7);
  g.fillStyle = '#8d8a86';
  g.fillRect(42, 0, 4, 128);
  g.fillRect(82, 0, 4, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** The Alaska Railroad and the Trans-Alaska Pipeline, built as the aircraft comes near. */
export function createLandmarks(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null, shadows: Shadows) {
  const group = new THREE.Group();
  const cells = new Map<string, Cell>();
  const track = new THREE.MeshBasicMaterial({ map: trackPicture(), side: THREE.DoubleSide });
  const pipeSteel = new THREE.MeshLambertMaterial({ color: '#c3c6c8' });
  const supportSteel = new THREE.MeshLambertMaterial({ color: '#5f5a54' });
  // One metre of pipe lying along -z to +z, and one bent: two posts and the beam the pipe rests on.
  const length = new THREE.CylinderGeometry(0.66, 0.66, 1, 10, 1, true).rotateX(Math.PI / 2);
  const post = new THREE.CylinderGeometry(0.22, 0.22, PIPE_M + 1.2, 6);
  const bent = mergeGeometries([
    post.clone().translate(1.35, (PIPE_M + 1.2) / 2, 0), post.clone().translate(-1.35, (PIPE_M + 1.2) / 2, 0),
    new THREE.BoxGeometry(3, 0.3, 0.4).translate(0, PIPE_M - 0.8, 0),
  ]);
  let brightness = 1;

  /** Null while the ground under it is still loading. */
  function place(p: LatLon, lift: number): THREE.Vector3 | null {
    const h = heightAt(p);
    return h === null ? null : local(p).setY(h + lift);
  }

  function build(cell: Cell): THREE.Group | undefined {
    const out = new THREE.Group();
    const positions: number[] = [], uvs: number[] = [], index: number[] = [];
    for (const line of cell.rail) {
      const points = resample(line, 12).map(p => place(p, 0.45));
      if (points.includes(null)) return undefined;
      let along = 0;
      (points as THREE.Vector3[]).forEach((at, i, all) => {
        const ahead = all[Math.min(all.length - 1, i + 1)], behind = all[Math.max(0, i - 1)];
        const side = new THREE.Vector3(behind.z - ahead.z, 0, ahead.x - behind.x).normalize().multiplyScalar(2.6);
        if (i) along += at.distanceTo(all[i - 1]);
        const k = positions.length / 3;
        positions.push(at.x + side.x, at.y, at.z + side.z, at.x - side.x, at.y, at.z - side.z);
        uvs.push(0, along / 5.2, 1, along / 5.2);
        if (i) index.push(k - 2, k - 1, k, k - 1, k + 1, k);
      });
    }
    if (index.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(index);
      out.add(new THREE.Mesh(geometry, track));
    }
    const lengths: THREE.Matrix4[] = [], bents: THREE.Matrix4[] = [];
    const forward = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1), turn = new THREE.Quaternion();
    for (const line of cell.pipe) {
      const points = resample(line, 18).map(p => place(p, 0));
      if (points.includes(null)) return undefined;
      (points as THREE.Vector3[]).forEach((at, i, all) => {
        const next = all[i + 1];
        const heading = new THREE.Vector3().subVectors(next ?? at, next ? at : all[i - 1]);
        const flat = new THREE.Vector3(heading.x, 0, heading.z).normalize();
        bents.push(new THREE.Matrix4().compose(new THREE.Vector3(at.x, at.y - 1, at.z), turn.setFromUnitVectors(forward, flat), one));
        if (!next) return;
        const run = heading.length();
        const middle = at.clone().add(next).multiplyScalar(0.5);
        middle.y += PIPE_M;
        lengths.push(new THREE.Matrix4().compose(middle, turn.setFromUnitVectors(forward, heading.normalize()), new THREE.Vector3(1, 1, run)));
      });
    }
    for (const [shape, material, places, foot] of [[length, pipeSteel, lengths, PIPE_M], [bent, supportSteel, bents, -1]] as const) {
      if (!places.length) continue;
      const copies = new THREE.InstancedMesh(shape, material, places.length);
      places.forEach((m, i) => copies.setMatrixAt(i, m));
      copies.computeBoundingSphere();
      out.add(copies);
      if (foot > 0) out.add(shadows.of(copies, foot));
    }
    return out;
  }

  const shade = () => {
    const level = Math.max(brightness, 0.2);
    track.color.setScalar(level);
    pipeSteel.color.set('#c3c6c8').multiplyScalar(level);
    supportSteel.color.set('#5f5a54').multiplyScalar(level);
  };
  shade();

  function clear() {
    for (const cell of cells.values()) {
      cell.group?.children.forEach(c => {
        if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose();
        else (c as THREE.Mesh).geometry.dispose();
      });
      cell.group = undefined;
    }
    group.clear();
  }

  return {
    group,
    clear,
    setBrightness(value: number) {
      brightness = value;
      shade();
    },
    load(data: LandmarkData) {
      for (const kind of ['rail', 'pipe'] as const) {
        for (const line of data[kind]) {
          const points = unpack(line);
          // Each step of the line belongs to the cell its middle is in.
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i];
            const lat = (a.lat + b.lat) / 2, lon = (a.lon + b.lon) / 2;
            const key = `${Math.floor(lat / CELL)},${Math.floor(lon / CELL / 2)}`;
            let cell = cells.get(key);
            if (!cell) cells.set(key, (cell = { at: { lat, lon }, rail: [], pipe: [] }));
            const last = cell[kind][cell[kind].length - 1];
            if (last && last[last.length - 1].lat === a.lat && last[last.length - 1].lon === a.lon) last.push(b);
            else cell[kind].push([a, b]);
          }
        }
      }
    },
    /** Call every frame. Builds at most one cell each time. */
    update(at: LatLon, show: boolean) {
      group.visible = show;
      if (!show) return;
      let built = false;
      for (const cell of cells.values()) {
        const near = Math.abs(cell.at.lat - at.lat) < 0.1 && distanceNm(cell.at, at) < SHOW_NM;
        if (near && !cell.group && !built) {
          cell.group = build(cell);
          if (cell.group) {
            group.add(cell.group);
            built = true;
          }
        }
        if (cell.group) cell.group.visible = near;
      }
    },
  };
}
