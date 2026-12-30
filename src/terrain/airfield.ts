import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';
import { lampLit, type Atmosphere } from '../atmosphere';

/** Airport pavement from OpenStreetMap; the flag marks gravel or dirt. */
export interface Aeroway {
  taxiways: [number, [number, number][]][];
  aprons: [number, [number, number][]][];
  windsocks: [number, number][];
}

const SHOW_NM = 6, CELL = 0.05;
/** Control towers at Fairbanks International, Fort Wainwright and Eielson, as placed by OpenStreetMap. */
const TOWERS: [number, number][] = [[64.81084, -147.84866], [64.83978, -147.61763], [64.66193, -147.08840]];
const M_PER_DEG = 111320;

interface Site { at: LatLon; data: Aeroway & { towers: [number, number][] }; group?: THREE.Group }

/** Taxiways, aprons, parked aircraft and windsocks, built as the aircraft comes near. */
export function createAirfields(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null,
  tarmac: THREE.Texture, envMap: THREE.Texture, shadows: Shadows, air: Atmosphere) {
  const group = new THREE.Group();
  const sites = new Map<string, Site>();
  let brightness = 1, waiting = 0;
  /** Materials that dim with the daylight, with their full colour. */
  const lit: { material: THREE.MeshBasicMaterial; colour: THREE.Color }[] = [];
  const paint = (colour: THREE.Color | string, map: THREE.Texture | null = null) => {
    const material = lampLit(new THREE.MeshBasicMaterial({ map, color: colour, side: THREE.DoubleSide }), air);
    lit.push({ material, colour: material.color.clone() });
    return material;
  };
  const materials = {
    paved: paint(new THREE.Color(1.35, 1.35, 1.35), tarmac),
    loose: paint(new THREE.Color(2.5, 2.25, 1.85), tarmac),
    line: paint('#c9a21e'),
  };
  const lamp = new THREE.PointsMaterial({ color: '#4070ff', size: 3, sizeAttenuation: false });

  const socks = new THREE.MeshLambertMaterial({ color: '#f26a1b', side: THREE.DoubleSide });
  const pole = new THREE.MeshLambertMaterial({ color: '#9a9ea2' });
  const sock = new THREE.CylinderGeometry(0.18, 0.5, 2.6, 10, 1, true).rotateZ(-Math.PI / 2 - 0.35).translate(1.25, 5.55, 0);
  const mast = new THREE.CylinderGeometry(0.06, 0.09, 6, 6).translate(0, 3, 0);

  // A tapering concrete shaft, a balcony, windows leaning outward all round, and a roof with its mast.
  const towerParts = [
    { shape: new THREE.CylinderGeometry(2.6, 3.4, 26, 8).translate(0, 13, 0), material: new THREE.MeshLambertMaterial({ color: '#cfc9bc', flatShading: true }) },
    { shape: new THREE.CylinderGeometry(5, 4, 1.4, 8).translate(0, 26.7, 0), material: new THREE.MeshLambertMaterial({ color: '#8d9095', flatShading: true }) },
    { shape: new THREE.CylinderGeometry(4.6, 3.4, 3.2, 8, 1, true).translate(0, 29, 0),
      material: new THREE.MeshStandardMaterial({ color: '#1d3038', roughness: 0.08, metalness: 0.7, envMap, flatShading: true }) },
    { shape: new THREE.CylinderGeometry(4.2, 5, 0.9, 8).translate(0, 31.05, 0), material: new THREE.MeshLambertMaterial({ color: '#70747a', flatShading: true }) },
    { shape: new THREE.CylinderGeometry(0.08, 0.12, 4.5, 5).translate(0, 33.7, 0), material: pole },
  ];
  const towerShapes = new Set<THREE.BufferGeometry>(towerParts.map(p => p.shape));
  /** The airport beacon: green and white in turn. */
  const beacon = new THREE.PointsMaterial({ size: 9, sizeAttenuation: false });
  const beaconShape = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 36, 0)]);

  /** Parked Cessnas: each piece of the flying model, drawn once for every aircraft. */
  let pieces: Promise<THREE.Mesh[]> | undefined;
  const loadPieces = () => (pieces ??= (async () => {
    const base = `${import.meta.env.BASE_URL}models/`;
    const [gltf, list] = await Promise.all([
      new GLTFLoader().loadAsync(`${base}c172-parked.glb`),
      fetch(`${base}c172-parked.json`).then(r => r.json()) as Promise<{ map: string | null; color: [number, number, number]; glass: boolean }[]>,
    ]);
    const loader = new THREE.TextureLoader();
    const found: THREE.Mesh[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      const info = list[Number((o.material as THREE.Material).name)];
      const map = info.map ? loader.load(`${base}tex/${info.map}`) : null;
      if (map) {
        map.colorSpace = THREE.SRGBColorSpace;
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
      }
      const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
      found.push(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        map, color: info.glass ? '#223038' : new THREE.Color().setRGB(...info.color, THREE.SRGBColorSpace),
        roughness: info.glass ? 0.1 : 0.4, metalness: info.glass ? 0.6 : 0.05, envMap, envMapIntensity: 0.6,
        side: THREE.DoubleSide, alphaTest: map ? 0.4 : 0,
      })));
    });
    return found;
  })());

  const metres = (from: [number, number], to: [number, number]): [number, number] =>
    [(to[1] - from[1]) * M_PER_DEG * Math.cos((from[0] * Math.PI) / 180), (to[0] - from[0]) * M_PER_DEG];

  /** Extra points every 25 m, so pavement follows the ground. */
  function densify(path: [number, number][]) {
    const out: [number, number][] = [];
    for (let i = 0; i + 1 < path.length; i++) {
      const [a, b] = [path[i], path[i + 1]];
      const steps = Math.max(1, Math.ceil(Math.hypot(...metres(a, b)) / 25));
      for (let k = 0; k < steps; k++) out.push([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
    }
    out.push(path[path.length - 1]);
    return out;
  }

  const mesh = (points: number[], uvs: number[], index: number[], material: THREE.Material) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(index);
    return new THREE.Mesh(g, material);
  };

  function build(site: Site): THREE.Group | undefined {
    const ground = (p: [number, number], lift: number) => {
      const h = heightAt({ lat: p[0], lon: p[1] });
      return h === null ? null : local({ lat: p[0], lon: p[1] }).setY(h + lift);
    };
    const out = new THREE.Group();
    const shapes = { paved: { p: [] as number[], uv: [] as number[], i: [] as number[] }, loose: { p: [] as number[], uv: [] as number[], i: [] as number[] }, line: { p: [] as number[], uv: [] as number[], i: [] as number[] } };
    const lamps: THREE.Vector3[] = [];
    const push = (kind: keyof typeof shapes, v: THREE.Vector3) => {
      const s = shapes[kind];
      s.p.push(v.x, v.y, v.z);
      s.uv.push(v.x / 24, v.z / 24);
      return s.p.length / 3 - 1;
    };

    for (const [loose, path] of site.data.taxiways) {
      const points: THREE.Vector3[] = [];
      for (const p of densify(path)) {
        const at = ground(p, 0.3);
        if (!at) return undefined;
        points.push(at);
      }
      const half = loose ? 5 : 8;
      const strip = (kind: keyof typeof shapes, width: number, lift: number) => {
        let last: [number, number] | null = null;
        points.forEach((at, i) => {
          const along = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]);
          const side = new THREE.Vector3(-along.z, 0, along.x).normalize().multiplyScalar(width);
          const next: [number, number] = [push(kind, at.clone().sub(side).setY(at.y + lift)), push(kind, at.clone().add(side).setY(at.y + lift))];
          if (last) shapes[kind].i.push(last[0], last[1], next[0], next[0], last[1], next[1]);
          last = next;
          if (kind !== 'line' && !loose && i % 2 === 0) lamps.push(at.clone().add(side).setY(at.y + 0.3), at.clone().sub(side).setY(at.y + 0.3));
        });
      };
      strip(loose ? 'loose' : 'paved', half, 0);
      if (!loose) strip('line', 0.22, 0.05);
    }

    const spots: { lat: number; lon: number; angle: number }[] = [];
    for (const [loose, path] of site.data.aprons) {
      const ring = densify(path);
      ring.pop(); // The last point repeats the first.
      const flat = ring.map(p => new THREE.Vector2(...metres(path[0], p)));
      const kind = loose ? 'loose' : 'paved';
      const corner = new Map<string, number>();
      /** A vertex at this many metres from the first point, resting on the ground. */
      const rest = (p: THREE.Vector2) => {
        const key = `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        let k = corner.get(key);
        if (k === undefined) {
          const at = ground([path[0][0] + p.y / M_PER_DEG, path[0][1] + p.x / (M_PER_DEG * Math.cos((path[0][0] * Math.PI) / 180))], 0.28);
          if (!at) return null;
          corner.set(key, (k = push(kind, at)));
        }
        return k;
      };
      // Cut big triangles up, so that the middle of an apron follows the ground too.
      const lay = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2): boolean => {
        const sides = [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)];
        const longest = sides.indexOf(Math.max(...sides));
        if (sides[longest] > 45) {
          const [from, to, other] = [[a, b, c], [b, c, a], [c, a, b]][longest];
          const middle = from.clone().add(to).multiplyScalar(0.5);
          return lay(from, middle, other) && lay(middle, to, other);
        }
        const ks = [rest(a), rest(b), rest(c)];
        if (ks.includes(null)) return false;
        shapes[kind].i.push(...(ks as number[]));
        return true;
      };
      for (const tri of THREE.ShapeUtils.triangulateShape(flat, [])) if (!lay(flat[tri[0]], flat[tri[1]], flat[tri[2]])) return undefined;

      // Park rows of aircraft across the apron, clear of its edges.
      const inside = (p: THREE.Vector2) => {
        let odd = false;
        for (let i = 0, j = flat.length - 1; i < flat.length; j = i++) {
          if (flat[i].y > p.y !== flat[j].y > p.y && p.x < ((flat[j].x - flat[i].x) * (p.y - flat[i].y)) / (flat[j].y - flat[i].y) + flat[i].x) odd = !odd;
        }
        return odd;
      };
      const [a, b] = flat.reduce<[THREE.Vector2, THREE.Vector2]>((best, p, i) => {
        const q = flat[(i + 1) % flat.length];
        return p.distanceTo(q) > best[0].distanceTo(best[1]) ? [p, q] : best;
      }, [flat[0], flat[0]]);
      // The longest drawn edge sets the direction of the rows.
      const long = path.reduce<[number, number]>((best, p, i) => {
        const d = i + 1 < path.length ? metres(p, path[i + 1]) : [0, 0] as [number, number];
        return Math.hypot(...d) > Math.hypot(...best) ? d : best;
      }, metres([path[0][0], path[0][1]], [ring[1][0], ring[1][1]]));
      const angle = long[0] || long[1] ? Math.atan2(long[1], long[0]) : Math.atan2(b.y - a.y, b.x - a.x);
      const u = new THREE.Vector2(Math.cos(angle), Math.sin(angle)), v = new THREE.Vector2(-u.y, u.x);
      const us = flat.map(p => p.dot(u)), vs = flat.map(p => p.dot(v));
      for (let across = Math.min(...vs) + 14; across < Math.max(...vs) - 8; across += 34) {
        for (let along = Math.min(...us) + 10; along < Math.max(...us) - 8; along += 15) {
          const p = u.clone().multiplyScalar(along).addScaledVector(v, across);
          const clear = [[0, 0], [8, 0], [-8, 0], [0, 7], [0, -7]].every(([x, y]) => inside(p.clone().addScaledVector(u, x).addScaledVector(v, y)));
          if (!clear) continue;
          spots.push({ lat: path[0][0] + p.y / M_PER_DEG, lon: path[0][1] + p.x / (M_PER_DEG * Math.cos((path[0][0] * Math.PI) / 180)), angle });
        }
      }
    }

    // As many aircraft as a computer can draw, spread evenly over every apron of this patch of airfield.
    const parked: THREE.Matrix4[] = [];
    let seed = 41;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const share = Math.min(0.5, 150 / spots.length);
    for (const { lat, lon, angle } of spots) {
      if (random() > share) continue;
      const at = ground([lat, lon], 1.98);
      if (!at) return undefined;
      // Noses point across the row; the model faces north.
      const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle + (random() - 0.5) * 0.08);
      parked.push(new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)));
    }

    for (const kind of ['paved', 'loose', 'line'] as const) {
      const s = shapes[kind];
      if (s.i.length) out.add(mesh(s.p, s.uv, s.i, materials[kind]));
    }
    if (lamps.length) out.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(lamps), lamp));
    for (const p of site.data.windsocks) {
      const at = ground(p, 0);
      if (!at) return undefined;
      for (const [shape, material] of [[mast, pole], [sock, socks]] as const) {
        const m = new THREE.Mesh(shape, material);
        m.position.copy(at);
        out.add(m);
      }
    }
    for (const p of site.data.towers) {
      const at = ground(p, 0);
      if (!at) return undefined;
      for (const { shape, material } of towerParts) {
        const m = new THREE.Mesh(shape, material);
        m.position.copy(at);
        out.add(m);
      }
      const light = new THREE.Points(beaconShape, beacon);
      light.position.copy(at);
      out.add(light);
    }
    if (parked.length) {
      void loadPieces().then(list => {
        for (const piece of list) {
          const copies = new THREE.InstancedMesh(piece.geometry, piece.material, parked.length);
          parked.forEach((m, i) => copies.setMatrixAt(i, m));
          copies.computeBoundingSphere();
          const shadow = shadows.of(copies);
          copies.userData.parked = shadow.userData.parked = true;
          out.add(copies, shadow);
        }
      });
    }
    return out;
  }

  function clear() {
    for (const site of sites.values()) {
      // Parked aircraft share their shapes, so only the pavement is thrown away.
      site.group?.children.forEach(c => {
        if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose();
        else {
          const shape = (c as THREE.Mesh).geometry;
          if (![mast, sock, beaconShape].includes(shape) && !towerShapes.has(shape)) shape.dispose();
        }
      });
      site.group = undefined;
    }
    group.clear();
  }

  const shade = () => {
    lit.forEach(({ material, colour }) => material.color.copy(colour).multiplyScalar(Math.max(brightness, 0.2)));
    lamp.visible = brightness < 0.6;
  };
  shade();

  return {
    group,
    get waiting() { return waiting; },
    clear,
    setBrightness(value: number) {
      brightness = value;
      shade();
    },
    load(data: Aeroway) {
      const site = (p: [number, number]) => {
        const key = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL / 2)}`;
        let s = sites.get(key);
        if (!s) sites.set(key, (s = { at: { lat: p[0], lon: p[1] }, data: { taxiways: [], aprons: [], windsocks: [], towers: [] } }));
        return s.data;
      };
      data.taxiways.forEach(t => site(t[1][0]).taxiways.push(t));
      data.aprons.forEach(a => site(a[1][0]).aprons.push(a));
      data.windsocks.forEach(w => site(w).windsocks.push(w));
      TOWERS.forEach(t => site(t).towers.push(t));
    },
    /** Call every frame. Builds at most one patch of airfield each time. */
    update(at: LatLon, show: boolean) {
      group.visible = show;
      waiting = 0;
      // The beacon flashes by night and in poor light.
      const second = (performance.now() / 1000) % 3;
      beacon.color.set(second < 1.5 ? '#40ff70' : '#ffffff');
      beacon.visible = brightness < 0.6 && second % 1.5 < 0.6;
      if (!show) return;
      let built = false;
      for (const site of sites.values()) {
        const near = Math.abs(site.at.lat - at.lat) < 0.2 && distanceNm(site.at, at) < SHOW_NM;
        if (near && !site.group) {
          waiting++;
          if (!built) {
            site.group = build(site);
            if (site.group) {
              group.add(site.group);
              built = true;
            }
          }
        }
        if (site.group) {
          site.group.visible = near;
          // Parked aircraft are too small to see from far off.
          const close = near && distanceNm(site.at, at) < 2.5;
          site.group.children.forEach(c => c.userData.parked && (c.visible = close));
        }
      }
    },
  };
}
