import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';

/** A university building with its real outline from OpenStreetMap: [lat, lon, lat, lon, ...]. */
export interface CampusBuilding { name: string; kind: string; levels: number; ring: number[] }

const SHOW_NM = 3.5, WALL_M = 12.8;

/** Is the point inside the box round the building (a little roomy), which is where the plain box of the same building stood? */
export function nearCampus(list: CampusBuilding[], lat: number, lon: number, margin = 3) {
  const dLat = margin / 111320;
  return list.some(({ ring }) => {
    let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      south = Math.min(south, ring[i]); north = Math.max(north, ring[i]);
      west = Math.min(west, ring[i + 1]); east = Math.max(east, ring[i + 1]);
    }
    const dLon = dLat / Math.cos((lat * Math.PI) / 180);
    return lat > south - dLat && lat < north + dLat && lon > west - dLon && lon < east + dLon;
  });
}

/** How tall a building is: its floors if the map says, otherwise a guess from what it is. */
export function heightOf(b: CampusBuilding) {
  if (b.levels > 0) return b.levels * 3.5 + 1;
  if (/museum of the north/i.test(b.name)) return 19;
  if (/library/i.test(b.name)) return 15;
  return b.kind === 'dormitory' ? 14 : b.kind === 'university' ? 12 : 9;
}

/**
 * Boxes a landmark carries on its roof, in metres from the middle of the building at roof level: [x, y (up), z, width, height, depth, colour].
 * The Geophysical Institute (the Elvey Building) has a lift and stair tower, a radio mast with cross arms, an auroral dome and a dish.
 */
export function roofLandmark(name: string): [number, number, number, number, number, number, string][] {
  if (!/elvey/i.test(name)) return [];
  return [
    [-3, 2, 2, 7, 4, 6, '#b8bcbf'], // the lift and stair tower
    [4, 9, -2, 0.7, 18, 0.7, '#d9dcde'], // the mast
    [4, 12, -2, 5, 0.3, 0.3, '#d9dcde'],
    [4, 16, -2, 3.4, 0.3, 0.3, '#d9dcde'],
    [4, 19.1, -2, 0.5, 0.5, 0.5, '#c23a2e'], // the aviation lamp's housing
    [-7, 1.6, -4, 3.4, 3.2, 3.4, '#e6e8ea'], // the dome of an all-sky camera
    [2, 0.8, -6, 2.6, 1.6, 2.6, '#cfd3d6'], // a dish's mount
  ];
}

/** Brick for the older halls, pale concrete for the rest, a few of them tinted. */
export function paintOf(b: CampusBuilding) {
  if (/museum of the north/i.test(b.name)) return '#d4dade';
  if (/eielson|bunnell building|duckering|constitution|signer|wickersham|stuart|walsh/i.test(b.name)) return '#94604f';
  const palette = ['#b9b4a8', '#a9aeb1', '#c4b8a0', '#d6d3ca', '#8d9aa3', '#b09a86'];
  let sum = 0;
  for (const c of b.name) sum = (sum * 31 + c.charCodeAt(0)) >>> 0;
  return palette[sum % palette.length];
}

/**
 * The walls and flat roof of an outline given in metres (x east, z south), standing on ground
 * at these heights (one per corner, relative to the building's origin), roof at roofY.
 * Positions, normals, UVs and indices, walls first.
 */
export function extrude(points: [number, number][], ground: number[], roofY: number) {
  const n = points.length;
  let signed = 0;
  for (let i = 0; i < n; i++) {
    const [ax, az] = points[i], [bx, bz] = points[(i + 1) % n];
    signed += ax * bz - bx * az;
  }
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  let along = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, [ax, az] = points[i], [bx, bz] = points[j];
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    // Outward is to the right of the way round when the outline runs one way, to the left when the other.
    const sign = signed > 0 ? 1 : -1, nx = (dz / length) * sign, nz = (-dx / length) * sign;
    const base = position.length / 3;
    position.push(ax, ground[i], az, bx, ground[j], bz, bx, roofY, bz, ax, roofY, az);
    for (let k = 0; k < 4; k++) normal.push(nx, 0, nz);
    const u0 = along / WALL_M, u1 = (along + length) / WALL_M;
    // Floors count up from the building's origin, so that they line up from one corner to the next.
    uv.push(u0, ground[i] / WALL_M, u1, ground[j] / WALL_M, u1, roofY / WALL_M, u0, roofY / WALL_M);
    // Counter-clockwise seen from outside.
    const outwards = new THREE.Vector3(nx, 0, nz);
    const a = new THREE.Vector3(ax, ground[i], az), b = new THREE.Vector3(bx, ground[j], bz), c = new THREE.Vector3(bx, roofY, bz);
    const facing = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).dot(outwards);
    if (facing > 0) index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else index.push(base, base + 2, base + 1, base, base + 3, base + 2);
    along += length;
  }
  const walls = index.length;
  const first = position.length / 3;
  for (const [x, z] of points) {
    position.push(x, roofY, z);
    normal.push(0, 1, 0);
    uv.push(0.5, 0.5);
  }
  const triangles = THREE.ShapeUtils.triangulateShape(points.map(([x, z]) => new THREE.Vector2(x, z)), []);
  for (const [p, q, r] of triangles) {
    // Up is the front.
    const turn = (points[q][0] - points[p][0]) * (points[r][1] - points[p][1]) - (points[q][1] - points[p][1]) * (points[r][0] - points[p][0]);
    if (turn < 0) index.push(first + p, first + q, first + r);
    else index.push(first + p, first + r, first + q);
  }
  return { position, normal, uv, index, walls };
}

/** The roof a campus building wears over its flat top: none, a hip or gable, or the Museum of the North's row of white peaks. */
export type RoofPlan = { kind: 'flat' } | { kind: 'gable' | 'hip' | 'peaks'; rise: number };

/** The area of an outline in square metres. */
export function areaOf(points: readonly (readonly [number, number])[]) {
  let sum = 0;
  points.forEach(([ax, az], i) => {
    const [bx, bz] = points[(i + 1) % points.length];
    sum += ax * bz - bx * az;
  });
  return Math.abs(sum) / 2;
}

/** The direction of the longest wall (radians, x east, z south) and the extents of the outline along it and across it. */
export function frameOf(points: readonly (readonly [number, number])[]) {
  let long = 0, angle = 0;
  points.forEach(([x, z], i) => {
    const [nx, nz] = points[(i + 1) % points.length], length = Math.hypot(nx - x, nz - z);
    if (length > long) { long = length; angle = Math.atan2(nz - z, nx - x); }
  });
  const c = Math.cos(angle), s = Math.sin(angle);
  const u = points.map(([x, z]) => x * c + z * s), v = points.map(([x, z]) => -x * s + z * c);
  return { angle, u0: Math.min(...u), u1: Math.max(...u), v0: Math.min(...v), v1: Math.max(...v) };
}

/**
 * Which roof a building has, from its name, kind and shape. Roofs sit inside the box round the
 * outline, so only buildings that nearly fill it get one; the others stay flat.
 */
export function roofPlan(b: Pick<CampusBuilding, 'name' | 'kind'>, points: readonly (readonly [number, number])[]): RoofPlan {
  if (points.length < 3) return { kind: 'flat' };
  const f = frameOf(points), length = f.u1 - f.u0, span = f.v1 - f.v0;
  const fill = areaOf(points) / Math.max(1, length * span);
  if (Math.min(length, span) < 8) return { kind: 'flat' };
  if (/museum of the north/i.test(b.name)) return fill > 0.55 ? { kind: 'peaks', rise: 6 } : { kind: 'flat' };
  if (fill < 0.8) return { kind: 'flat' };
  if (b.kind === 'dormitory') return { kind: 'hip', rise: Math.min(span * 0.2, 3.2) };
  if (/ice arena|recreation center|high school|hutchison/i.test(b.name)) return { kind: 'gable', rise: Math.min(span * 0.12, 4) };
  return { kind: 'flat' };
}

/**
 * The faces of a roof over the outline's box, standing at height y0, as positions, normals and indices
 * (to be appended after a building's other faces; `first` is the number of vertices already there).
 * A gable's ridge runs along the long side; peaks are gables across it, side by side, rising and falling.
 */
export function roofFaces(plan: RoofPlan, points: readonly (readonly [number, number])[], y0: number, first: number) {
  const position: number[] = [], normal: number[] = [], index: number[] = [];
  if (plan.kind === 'flat') return { position, normal, index };
  const f = frameOf(points);
  const face = (corners: [number, number, number][], inside: [number, number, number]) => {
    const [a, b, c] = corners.map(p => new THREE.Vector3(...p));
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    // Away from the heart of the roof.
    const away = a.clone().sub(new THREE.Vector3(...inside));
    const flip = n.dot(away) < 0;
    const base = first + position.length / 3;
    for (const p of corners) {
      position.push(...p);
      normal.push(flip ? -n.x : n.x, flip ? -n.y : n.y, flip ? -n.z : n.z);
    }
    // Counter-clockwise seen from outside: the cross product of the first two edges points out.
    const order = flip ? [0, 2, 1] : [0, 1, 2];
    index.push(...order.map(k => base + k));
    if (corners.length === 4) index.push(...(flip ? [0, 3, 2] : [0, 2, 3]).map(k => base + k));
  };
  /** One prism, its ridge along `angle`, over the rectangle centred (cu, cv) in the outline's frame. */
  const prism = (cu: number, cv: number, run: number, span: number, rise: number, hip: boolean, turned: boolean) => {
    const c = Math.cos(f.angle), s = Math.sin(f.angle);
    // (a, b) are the ridge's axis and the way across it; a is u or v in the outline's frame.
    const at = (a: number, b: number, y: number): [number, number, number] => {
      const u = turned ? cu + b : cu + a, v = turned ? cv + a : cv + b;
      return [u * c - v * s, y, u * s + v * c];
    };
    const r = run / 2, w = span / 2, inset = hip ? Math.min(w, r * 0.9) : 0, top = y0 + rise;
    const e1 = at(-r, -w, y0), e2 = at(r, -w, y0), e3 = at(r, w, y0), e4 = at(-r, w, y0);
    const r1 = at(-r + inset, 0, top), r2 = at(r - inset, 0, top);
    const heart = at(0, 0, y0 + rise * 0.3);
    face([e1, e2, r2, r1], heart);
    face([e3, e4, r1, r2], heart);
    face([e4, e1, r1], heart);
    face([e2, e3, r2], heart);
  };
  const length = f.u1 - f.u0, span = f.v1 - f.v0, mu = (f.u0 + f.u1) / 2, mv = (f.v0 + f.v1) / 2;
  if (plan.kind === 'peaks') {
    // Three peaks across the long side, the middle one the tallest.
    const n = 3, each = length / n, heights = [0.75, 1, 0.85];
    for (let k = 0; k < n; k++) prism(f.u0 + each * (k + 0.5), mv, span * 0.94, each * 0.98, plan.rise * heights[k], false, true);
  } else {
    prism(mu, mv, length + 0.6, span + 0.6, plan.rise, plan.kind === 'hip', false);
  }
  return { position, normal, index };
}

/** Draws the bigger campus buildings of the University of Alaska Fairbanks to their real outlines, a few at a time. */
export function createCampus(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null, shadows: Shadows) {
  const group = new THREE.Group();
  const buildings: { b: CampusBuilding; centre: LatLon; mesh?: THREE.Object3D[] }[] = [];
  const night = { value: 0 };

  // A sheet of windows: four by four panes, some lit after dark.
  let sheet: { lit: THREE.CanvasTexture; day: THREE.CanvasTexture } | undefined;
  function windows() {
    if (sheet) return sheet;
    const size = 512, cell = size / 4, day = document.createElement('canvas'), lit = document.createElement('canvas');
    day.width = day.height = lit.width = lit.height = size;
    const d = day.getContext('2d')!, l = lit.getContext('2d')!;
    d.fillStyle = '#fff';
    d.fillRect(0, 0, size, size);
    l.fillStyle = '#000';
    l.fillRect(0, 0, size, size);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        // Three windows to a cell, as on a floor of offices, a little different from each other.
        for (let k = 0; k < 3; k++) {
          const x = i * cell + cell * (0.07 + k * 0.31), y = j * cell + cell * 0.27, w = cell * 0.22, h = cell * 0.46;
          d.fillStyle = '#e8e8e8';
          d.fillRect(x - 3, y - 3, w + 6, h + 6);
          const sky = random();
          d.fillStyle = `rgb(${24 + sky * 40},${36 + sky * 50},${56 + sky * 60})`;
          d.fillRect(x, y, w, h);
          if (random() < 0.4) {
            l.fillStyle = `rgb(255,${170 + random() * 40},${90 + random() * 50})`;
            l.fillRect(x, y, w, h);
          }
        }
      }
    }
    const make = (c: HTMLCanvasElement) => {
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    };
    return (sheet = { day: make(day), lit: make(lit) });
  }

  const walls = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ffffff', emissiveIntensity: 0 });
  const roofs = new THREE.MeshLambertMaterial({ vertexColors: true });
  /** The Museum's white peaks: lit like the roofs, but pale all year and not tinted by snow cover. */
  const crowns = new THREE.MeshLambertMaterial({ vertexColors: true, color: '#e8ecef' });
  const trim = new THREE.MeshLambertMaterial();
  const bare = new THREE.Color('#7d8084');
  const snowy = new THREE.Color('#f4f8fc');

  function make(i: number) {
    const entry = buildings[i], { b } = entry;
    const heights: number[] = [];
    const corners: LatLon[] = [];
    for (let k = 0; k < b.ring.length; k += 2) corners.push({ lat: b.ring[k], lon: b.ring[k + 1] });
    for (const p of corners) {
      const h = heightAt(p);
      if (h === null) return undefined;
      heights.push(h);
    }
    const spots = corners.map(p => local(p));
    const origin = spots.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / spots.length);
    const low = Math.min(...heights);
    origin.setY(low);
    const outline = spots.map(p => [p.x - origin.x, p.z - origin.z] as [number, number]);
    const roofY = Math.max(...heights) - low + heightOf(b);
    const shape = extrude(outline, heights.map(h => h - low - 0.5), roofY);
    const plan = roofPlan(b, outline);
    // A hip or gable roof is more of the roof; the Museum's peaks are white, in a material of their own.
    const raised = roofFaces(plan, outline, roofY, shape.position.length / 3);
    shape.position.push(...raised.position);
    shape.normal.push(...raised.normal);
    for (let k = 0; k < raised.position.length / 3; k++) shape.uv.push(0.5, 0.5);
    const flatEnd = shape.index.length;
    shape.index.push(...raised.index);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(shape.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(shape.normal, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(shape.uv, 2));
    const colour = new THREE.Color(paintOf(b)), tint: number[] = [];
    const roofColour = new THREE.Color('#ffffff');
    const vertices = shape.position.length / 3, wallVertices = vertices - outline.length - raised.position.length / 3;
    for (let v = 0; v < vertices; v++) tint.push(...(v < wallVertices ? colour : roofColour).toArray());
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
    geometry.setIndex(shape.index);
    geometry.addGroup(0, shape.walls, 0);
    if (plan.kind === 'peaks') {
      geometry.addGroup(shape.walls, flatEnd - shape.walls, 1);
      geometry.addGroup(flatEnd, raised.index.length, 2);
    } else {
      geometry.addGroup(shape.walls, shape.index.length - shape.walls, 1);
    }
    geometry.computeBoundingSphere();
    const mesh = new THREE.InstancedMesh(geometry, [walls, roofs, crowns], 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z));
    mesh.frustumCulled = true;
    const shade = shadows.of(mesh);
    shade.frustumCulled = false;
    const extras = roofLandmark(b.name);
    const landmark: THREE.Object3D[] = [];
    if (extras.length) {
      const box = new THREE.BoxGeometry(1, 1, 1);
      const top = new THREE.InstancedMesh(box, trim, extras.length);
      extras.forEach(([x, y, z, w, h, d, c], k) => {
        top.setMatrixAt(k, new THREE.Matrix4().compose(new THREE.Vector3(origin.x + x, origin.y + roofY + y, origin.z + z), new THREE.Quaternion(), new THREE.Vector3(w, h, d)));
        top.setColorAt(k, new THREE.Color(c));
      });
      top.frustumCulled = false;
      landmark.push(top);
    }
    return [mesh, shade, ...landmark] as THREE.Object3D[];
  }

  function clear() {
    for (const entry of buildings) {
      if (entry.mesh) for (const part of entry.mesh) (part as THREE.InstancedMesh).geometry?.dispose();
      entry.mesh = undefined;
    }
    group.clear();
  }

  let waiting = 0;
  return {
    group,
    get waiting() { return waiting; },
    load(list: CampusBuilding[]) {
      clear();
      buildings.length = 0;
      for (const b of list) {
        let lat = 0, lon = 0;
        for (let k = 0; k < b.ring.length; k += 2) { lat += b.ring[k]; lon += b.ring[k + 1]; }
        buildings.push({ b, centre: { lat: lat / (b.ring.length / 2), lon: lon / (b.ring.length / 2) } });
      }
    },
    /** Call when the origin of the world moves. */
    clear,
    /** Lights the windows as it gets dark; snow covers the roofs. */
    setConditions(daylight: number, snow: number) {
      night.value = Math.max(0, Math.min(1, (0.7 - daylight) * 2));
      walls.emissiveIntensity = night.value * 0.9;
      roofs.color.copy(bare).lerp(snowy, snow * 0.95);
      // Snow is lit by the whole sky, so it stays white under a low orange sun.
      roofs.emissive.setRGB(0.24, 0.26, 0.28).multiplyScalar(snow * (1 - night.value));
      crowns.emissive.setRGB(0.12, 0.13, 0.14).multiplyScalar(1 - night.value);
    },
    /** Call every frame. Builds at most one building each time. */
    update(at: LatLon, show: boolean) {
      group.visible = show;
      if (!show || !buildings.length) return;
      if (!walls.map) {
        const { day, lit } = windows();
        walls.map = day;
        walls.emissiveMap = lit;
        walls.emissive.set('#ffffff');
        walls.needsUpdate = true;
      }
      let built = false;
      waiting = 0;
      for (const entry of buildings) {
        const near = Math.abs(entry.centre.lat - at.lat) < 0.1 && distanceNm(entry.centre, at) < SHOW_NM;
        if (near && !entry.mesh) {
          waiting++;
          if (!built) {
            entry.mesh = make(buildings.indexOf(entry));
            if (entry.mesh) {
              group.add(...entry.mesh);
              built = true;
              waiting--;
            }
          }
        }
        entry.mesh?.forEach(m => (m.visible = near));
      }
    },
  };
}
