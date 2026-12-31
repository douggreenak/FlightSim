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
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(shape.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(shape.normal, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(shape.uv, 2));
    const colour = new THREE.Color(paintOf(b)), tint: number[] = [];
    const roofColour = new THREE.Color('#ffffff');
    const vertices = shape.position.length / 3, wallVertices = vertices - outline.length;
    for (let v = 0; v < vertices; v++) tint.push(...(v < wallVertices ? colour : roofColour).toArray());
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
    geometry.setIndex(shape.index);
    geometry.addGroup(0, shape.walls, 0);
    geometry.addGroup(shape.walls, shape.index.length - shape.walls, 1);
    geometry.computeBoundingSphere();
    const mesh = new THREE.InstancedMesh(geometry, [walls, roofs], 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z));
    mesh.frustumCulled = true;
    const shade = shadows.of(mesh);
    shade.frustumCulled = false;
    return [mesh, shade] as THREE.Object3D[];
  }

  function clear() {
    for (const entry of buildings) {
      if (entry.mesh) (entry.mesh[0] as THREE.InstancedMesh).geometry.dispose();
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
