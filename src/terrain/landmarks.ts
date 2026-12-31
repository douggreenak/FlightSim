import * as THREE from 'three';
import { deckHeight, onBridge } from './bridges';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';

export interface LandmarkData { main: number[][]; side: number[][]; pipe: number[][] }

/** The place so many metres along a line of points, and which way the line runs there. */
export function placeAlong(points: THREE.Vector3[], at: number[], s: number, out: THREE.Vector3, heading: THREE.Vector3) {
  let low = 1, high = at.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (at[middle] < s) low = middle + 1;
    else high = middle;
  }
  const a = points[low - 1], b = points[low];
  out.lerpVectors(a, b, Math.max(0, Math.min(1, (s - at[low - 1]) / Math.max(1e-6, at[low] - at[low - 1]))));
  heading.subVectors(b, a).normalize();
}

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

interface Cell { at: LatLon; rail: LatLon[][]; yard: LatLon[][]; pipe: LatLon[][]; group?: THREE.Group }

const CAR_M = 17, GAP_M = 1.2;

/** A stretch of track seen from above: gravel, wooden sleepers and two steel rails. */
function trackPicture(snowy: boolean) {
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
  if (snowy) {
    // Snow lies between and beside the rails, thinner under passing wheels.
    g.fillStyle = 'rgba(226,230,238,0.72)';
    for (let i = 0; i < 900; i++) g.fillRect(random() * 128, random() * 128, 4 + random() * 6, 4 + random() * 5);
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
  const bare = trackPicture(false), white = trackPicture(true);
  const track = new THREE.MeshBasicMaterial({ map: bare, side: THREE.DoubleSide });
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

  // Rolling stock: a car, its stripe, and the bogies beneath, lying along z with rails at y 0.
  // A roof ridge with a walkway along it and a sill at each end, so that a car has a roof and not a flat lid.
  const body = mergeGeometries([new THREE.BoxGeometry(3, 3.1, CAR_M).translate(0, 2.75, 0), new THREE.BoxGeometry(2.4, 0.3, CAR_M - 0.8).translate(0, 4.45, 0), ...[-1, 1].map(e => new THREE.BoxGeometry(3.1, 0.4, 0.5).translate(0, 1.4, e * (CAR_M / 2 - 0.25)))]);
  const stripe = new THREE.BoxGeometry(3.04, 0.5, CAR_M + 0.04).translate(0, 2.1, 0);
  const windows = new THREE.BoxGeometry(3.06, 0.75, CAR_M - 2.4).translate(0, 3.35, 0);
  // Two bogies, each a frame on two axles of four wheels' worth of discs, and a coupler at each end.
  const wheels = mergeGeometries([-5.6, 5.6].flatMap(z => [
    new THREE.BoxGeometry(2.2, 0.35, 3.1).translate(0, 0.95, z),
    ...[-1.15, 1.15].flatMap(a => [-0.78, 0.78].map(x => new THREE.CylinderGeometry(0.46, 0.46, 0.16, 10).rotateZ(Math.PI / 2).translate(x, 0.46, z + a))),
  ]).concat([-1, 1].map(e => new THREE.BoxGeometry(0.5, 0.4, 1.5).translate(0, 1.3, e * (CAR_M / 2 + 0.25)))));
  const cab = mergeGeometries([body, new THREE.BoxGeometry(2.6, 0.9, 3).translate(0, 4.7, CAR_M / 2 - 2)]);
  const painted = () => new THREE.MeshLambertMaterial();
  const stock = [cab, body, stripe, wheels, windows].map(shape => ({ shape, material: painted() }));
  const BLUE = new THREE.Color('#1c3d7a'), GOLD = new THREE.Color('#e8b322'), IRON = new THREE.Color('#26272a'), GLASS = new THREE.Color('#1b252e');
  const freight = ['#7a3b28', '#3f4a52', '#8a8f94', '#5b2f22', '#2f4d3a', '#b8b9b4'].map(c => new THREE.Color(c));

  /** Cars for this many places, the first few of each train being locomotives. */
  function rolling(count: number) {
    const meshes = stock.map(({ shape, material }) => {
      const mesh = new THREE.InstancedMesh(shape, material, count);
      mesh.frustumCulled = false;
      mesh.count = 0;
      return mesh;
    });
    const [locos, cars, stripes, under, glazing] = meshes;
    let nLocos = 0, nCars = 0, n = 0, nGlass = 0;
    const turn = new THREE.Quaternion(), matrix = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), forward = new THREE.Vector3(0, 0, 1);
    return {
      meshes,
      reset() {
        nLocos = nCars = n = nGlass = 0;
      },
      add(at: THREE.Vector3, heading: THREE.Vector3, colour: THREE.Color, loco: boolean, banded: boolean) {
        matrix.compose(at, turn.setFromUnitVectors(forward, heading), one);
        if (loco) {
          locos.setMatrixAt(nLocos, matrix);
          locos.setColorAt(nLocos++, colour);
        } else {
          cars.setMatrixAt(nCars, matrix);
          cars.setColorAt(nCars++, colour);
        }
        if (banded) {
          stripes.setMatrixAt(n, matrix);
          stripes.setColorAt(n++, GOLD);
          // Passengers look out; locomotives have only their cab.
          if (!loco) {
            glazing.setMatrixAt(nGlass, matrix);
            glazing.setColorAt(nGlass++, GLASS);
          }
        }
        under.setMatrixAt(nLocos + nCars - 1, matrix);
        under.setColorAt(nLocos + nCars - 1, IRON);
      },
      finish() {
        for (const [mesh, count] of [[locos, nLocos], [cars, nCars], [stripes, n], [under, nLocos + nCars], [glazing, nGlass]] as const) {
          mesh.count = count;
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      },
    };
  }

  // One train out on the line: two locomotives and a string of passenger cars.
  const CARS = 12, train = rolling(CARS);
  group.add(...train.meshes);
  let routes: LatLon[][] = [];
  let running: { points: THREE.Vector3[]; at: number[]; s: number } | null = null;
  let looked = 0, last = 0, routeStart: LatLon = { lat: 0, lon: 0 };

  /** Picks the mainline passing nearest and starts a train on it, or none. */
  function dispatch(here: LatLon) {
    running = null;
    let best = SHOW_NM, route: LatLon[] | null = null, nearest = 0;
    for (const r of routes) {
      for (let i = 0; i < r.length; i += 3) {
        if (Math.abs(r[i].lat - here.lat) > 0.07) continue;
        const d = distanceNm(here, r[i]);
        if (d < best) [best, route, nearest] = [d, r, i];
      }
    }
    if (!route) return;
    // A few miles either way of the nearest point is as far as it will be seen.
    const stretch = resample(route.slice(Math.max(0, nearest - 40), nearest + 41), 25);
    const points = stretch.map(p => place(p, 0.45));
    if (points.includes(null)) return;
    const at = [0];
    for (let i = 1; i < points.length; i++) at.push(at[i - 1] + points[i]!.distanceTo(points[i - 1]!));
    const length = at[at.length - 1];
    if (length < CARS * (CAR_M + GAP_M) * 2) return;
    // Its head a little way past where it is closest to the aircraft.
    const eye = local(here);
    const closest = points.reduce((b, p, i) => (Math.hypot(p!.x - eye.x, p!.z - eye.z) < Math.hypot(points[b]!.x - eye.x, points[b]!.z - eye.z) ? i : b), 0);
    running = { points: points as THREE.Vector3[], at, s: Math.min(length, Math.max(CARS * (CAR_M + GAP_M), at[closest] + 150)) };
  }

  const spot = new THREE.Vector3(), heading = new THREE.Vector3();
  function drive(dt: number) {
    train.reset();
    if (running) {
      const length = running.at[running.at.length - 1], whole = CARS * (CAR_M + GAP_M);
      running.s += 15 * dt;
      if (running.s > length) running.s = whole;
      for (let i = 0; i < CARS; i++) {
        placeAlong(running.points, running.at, running.s - i * (CAR_M + GAP_M), spot, heading);
        train.add(spot, heading, BLUE, i < 2, true);
      }
    }
    train.finish();
  }

  /** Null while the ground under it is still loading. */
  function place(p: LatLon, lift: number): THREE.Vector3 | null {
    // Over the two big rivers the line runs on its bridge's deck.
    const h = onBridge(p) ? deckHeight(p, heightAt) : heightAt(p);
    return h === null ? null : local(p).setY(h + lift);
  }

  function build(cell: Cell): THREE.Group | undefined {
    const out = new THREE.Group();
    const positions: number[] = [], uvs: number[] = [], index: number[] = [];
    for (const line of [...cell.rail, ...cell.yard]) {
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
    // Strings of freight cars standing on some of the yard tracks.
    let seed = Math.floor(Math.abs(cell.at.lat * 1000 + cell.at.lon * 100));
    const random = () => (seed = (seed * 16807 + 11) % 2147483647) / 2147483647;
    const standing: { at: THREE.Vector3; heading: THREE.Vector3; colour: THREE.Color }[] = [];
    for (const line of cell.yard) {
      if (random() > 0.55) continue;
      const points = resample(line, 12).map(p => place(p, 0.45));
      if (points.includes(null)) return undefined;
      const at = [0];
      for (let i = 1; i < points.length; i++) at.push(at[i - 1] + points[i]!.distanceTo(points[i - 1]!));
      const colour = freight[Math.floor(random() * freight.length)];
      for (let s = CAR_M; s < at[at.length - 1] - CAR_M && standing.length < 200; s += CAR_M + GAP_M) {
        const where = new THREE.Vector3(), way = new THREE.Vector3();
        placeAlong(points as THREE.Vector3[], at, s, where, way);
        standing.push({ at: where, heading: way, colour: random() < 0.75 ? colour : freight[Math.floor(random() * freight.length)] });
      }
    }
    if (standing.length) {
      const cars = rolling(standing.length);
      cars.reset();
      for (const car of standing) cars.add(car.at, car.heading, car.colour, false, false);
      cars.finish();
      out.add(...cars.meshes);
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

  /** Throws away what was built for a cell; it is built again if the aircraft returns. */
  function drop(cell: Cell) {
    if (!cell.group) return;
    group.remove(cell.group);
    cell.group.children.forEach(c => {
      if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose();
      else (c as THREE.Mesh).geometry.dispose();
    });
    cell.group = undefined;
  }

  function clear() {
    cells.forEach(drop);
    group.clear();
    group.add(...train.meshes);
    running = null;
    looked = 0;
  }

  return {
    group,
    clear,
    setSnow(amount: number) {
      track.map = amount >= 0.5 ? white : bare;
    },
    setBrightness(value: number) {
      brightness = value;
      shade();
    },
    load(data: LandmarkData) {
      routes = data.main.map(unpack);
      for (const [kind, lines] of [['rail', data.main], ['yard', data.side], ['pipe', data.pipe]] as const) {
        for (const line of lines) {
          const points = unpack(line);
          // Each step of the line belongs to the cell its middle is in.
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1], b = points[i];
            const lat = (a.lat + b.lat) / 2, lon = (a.lon + b.lon) / 2;
            const key = `${Math.floor(lat / CELL)},${Math.floor(lon / CELL / 2)}`;
            let cell = cells.get(key);
            if (!cell) cells.set(key, (cell = { at: { lat, lon }, rail: [], yard: [], pipe: [] }));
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
      const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000);
      last = now;
      if (!show) return;
      // Look for a line in reach now and then; the train drives between looks.
      if (now - looked > 5000 && (!running || distanceNm(at, routeStart) > SHOW_NM)) {
        looked = now;
        dispatch(at);
        routeStart = { lat: at.lat, lon: at.lon };
      }
      drive(dt);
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
        if (!near && cell.group && distanceNm(cell.at, at) > SHOW_NM * 2) drop(cell);
      }
    },
  };
}
