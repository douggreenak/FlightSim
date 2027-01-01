import * as THREE from 'three';
import type { ParkedJet } from '../aircraft3d';
import { distanceNm, type LatLon } from '../nav/geo';
import { APRON_DROP_M } from './pavement';

/** Fairbanks International as built: tools/import_fai.py, from OpenStreetMap outlines. */
export interface FaiBuilding {
  kind: 'terminal' | 'hangar' | 'shed';
  ring: [number, number][];
  /** Latitude, longitude, width, depth, and the width axis's angle anticlockwise from east. */
  box: [number, number, number, number, number];
  name?: string;
  /** The terminal only, traced from the air: its tall hall, raised roofs, jet bridges and rows of parked cars. */
  hall?: [number, number][];
  blocks?: [number, number][][];
  bridges?: [number, number][][];
  /** Which of those bridges have an aircraft at them. */
  occupied?: number[];
  rows?: [number, number][][];
  /** Pavement: the car parks, and the concrete at the gates. */
  lots?: [number, number][][];
  pads?: [number, number][][];
}

/** Whether a place lies within one of the outlines. */
export function withinAny(buildings: FaiBuilding[], lat: number, lon: number) {
  return buildings.some(({ ring }) => {
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = [ring[i], ring[j]];
      if (a[0] > lat !== b[0] > lat && lon < ((b[1] - a[1]) * (lat - a[0])) / (b[0] - a[0]) + a[1]) odd = !odd;
    }
    return odd;
  });
}

const SHOW_NM = 6;
/** Toward the runways from the terminal, in world x (east) and z (south). */
const AIRSIDE = new THREE.Vector3(0.79, 0, 0.62);

function picture(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  paint(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Ribbed sheet metal, four metres of it, pale so that each building's paint tints it. */
const corrugated = () => picture(128, 32, g => {
  for (let x = 0; x < 128; x += 8) {
    g.fillStyle = '#e8e8e8'; g.fillRect(x, 0, 5, 32);
    g.fillStyle = '#c4c4c4'; g.fillRect(x + 5, 0, 3, 32);
  }
});

/** A bay of the terminal's glass, four metres wide, with its frames. */
const glazing = (lit: boolean) => picture(128, 128, g => {
  g.fillStyle = lit ? '#000' : '#4a5052'; g.fillRect(0, 0, 128, 128);
  for (let x = 4; x < 128; x += 42) {
    const pane = g.createLinearGradient(0, 0, 0, 128);
    pane.addColorStop(0, lit ? '#ffca7a' : '#8fb0c8');
    pane.addColorStop(1, lit ? '#b87830' : '#27394a');
    g.fillStyle = pane; g.fillRect(x, 6, 36, 116);
  }
});

const lettering = (text: string, colour: string, back: string | null, width = 1024, height = 96) => picture(width, height, g => {
  if (back) { g.fillStyle = back; g.fillRect(0, 0, width, height); }
  g.fillStyle = colour;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = height * 0.7;
  do g.font = `bold ${size}px sans-serif`; while (g.measureText(text).width > width * 0.95 && (size -= 2) > 8);
  g.fillText(text, width / 2, height / 2);
}, false);

/** A repeatable 0 to 1 from a whole number. */
const chance = (n: number) => Math.abs(Math.sin(n * 127.1 + 31.7) * 43758.5453) % 1;

type Corner = THREE.Vector3;

/** Flat faces gathered by material, so that the whole airport is a handful of draws. */
function gatherer() {
  const faces = new Map<THREE.Material, { p: number[]; uv: number[] }>();
  return {
    /** Corners in order round the face, with the picture's coordinates for each. */
    face(material: THREE.Material, corners: Corner[], uvs: [number, number][]) {
      let f = faces.get(material);
      if (!f) faces.set(material, (f = { p: [], uv: [] }));
      for (let i = 1; i + 1 < corners.length; i++) {
        for (const k of [0, i, i + 1]) {
          f.p.push(corners[k].x, corners[k].y, corners[k].z);
          f.uv.push(...uvs[k]);
        }
      }
    },
    meshes() {
      return [...faces].map(([material, f]) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(f.p, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(f.uv, 2));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, material);
        mesh.castShadow = mesh.receiveShadow = true;
        return mesh;
      });
    },
  };
}

export function createFai(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null, loadJet: () => Promise<ParkedJet>) {
  const group = new THREE.Group();
  /** Fairbanks International's own buildings and the airliners at its gates. */
  const faiGroup = new THREE.Group();
  group.add(faiGroup);
  /** The airliners at the gates: fetched once, moved when the world's origin does. */
  const gates = new THREE.Group();
  let jets: ParkedJet | undefined, asked = false, darkness = 0;
  faiGroup.add(gates);
  /** Other fields: their hangars, sheds and terminals, built as the aircraft comes near. */
  interface Field { id: string; at: LatLon; buildings: FaiBuilding[]; group: THREE.Group; built: boolean }
  let fields: Field[] = [];
  /** The runways, as two ends each, to tell a hangar which side the aircraft are on. */
  let strips: [LatLon, LatLon][] = [];
  /** Puts an aircraft nose-in at each occupied gate, its front left door at the end of the bridge. */
  function park() {
    const terminal_ = buildings.find(b => b.kind === 'terminal');
    if (!jets || !built || gates.children.length || !terminal_?.bridges) return;
    const y = heightAt({ lat: terminal_.box[0], lon: terminal_.box[1] });
    if (y === null) return;
    const nose = AIRSIDE.clone().negate().normalize(), left = new THREE.Vector3(nose.z, 0, -nose.x);
    for (const i of terminal_.occupied ?? []) {
      const [lat, lon] = terminal_.bridges[i][terminal_.bridges[i].length - 1];
      const plane = i === terminal_.occupied![0] ? jets.group : jets.group.clone();
      plane.position.copy(local({ lat, lon })).addScaledVector(nose, -13).addScaledVector(left, -3.4).setY(y + jets.height + 0.45 - APRON_DROP_M);
      plane.rotation.set(0, Math.atan2(-nose.x, -nose.z), 0);
      gates.add(plane);
    }
  }
  let buildings: FaiBuilding[] = [], built = false;
  const solid = (colour: string, more: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color: colour, side: THREE.DoubleSide, ...more });
  const sheet = corrugated();
  const walls = ['#b9ad92', '#c6c8c6', '#8c9aa6', '#a99a80', '#d8d6cf', '#7f8f86'].map(c => solid(c, { map: sheet }));
  const roofs = [solid('#8a8f94', { map: sheet }), solid('#5d6a72', { map: sheet })];
  const roofColours = roofs.map(r => r.color.clone());
  const doors = solid('#8f8b80', { map: sheet }), frame = solid('#4c4f52'), dark = solid('#33302d'), timber = solid('#a9713e');
  const rust = solid('#8a5236', { map: sheet }), stone = solid('#8d857a'), tube = solid('#e4e4e0');
  const porch = solid('#d9762b', { emissive: '#e07a20', emissiveIntensity: 0 }); const flat = solid('#7d6e62'), concrete = solid('#b9b7b0');
  const glassLit = glazing(true);
  const glass = solid('#ffffff', { map: glazing(false), emissive: '#ffffff', emissiveMap: glassLit, emissiveIntensity: 0 });
  const grit = picture(128, 128, g => {
    for (let i = 0; i < 128 * 128; i += 1) {
      const v = 190 + chance(i) * 65;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(i % 128, Math.floor(i / 128), 1, 1);
    }
  });
  const asphalt = solid('#55575b', { map: grit }), apronConcrete = solid('#a9a8a0', { map: grit });
  const lamp = new THREE.MeshBasicMaterial({ color: '#6b6558' });
  const flatColour = flat.color.clone();

  /** An upright rectangle from a to b, from height y0 to y1, its picture repeating every `tile` metres. */
  const wall = (out: ReturnType<typeof gatherer>, m: THREE.Material, a: Corner, b: Corner, y0: number, y1: number, tile = 4, tall = y1 - y0) => {
    const run = Math.hypot(b.x - a.x, b.z - a.z) / tile;
    out.face(m, [a.clone().setY(y0), b.clone().setY(y0), b.clone().setY(y1), a.clone().setY(y1)], [[0, 0], [run, 0], [run, (y1 - y0) / tall], [0, (y1 - y0) / tall]]);
  };
  /** A box standing on its base, turned so that its width runs along `along`. */
  const block = (out: ReturnType<typeof gatherer>, m: THREE.Material, centre: Corner, along: Corner, width: number, depth: number, height: number) => {
    const u = along.clone().setY(0).normalize().multiplyScalar(width / 2), v = new THREE.Vector3(-u.z, 0, u.x).normalize().multiplyScalar(depth / 2);
    const c = [centre.clone().sub(u).sub(v), centre.clone().add(u).sub(v), centre.clone().add(u).add(v), centre.clone().sub(u).add(v)];
    for (let i = 0; i < 4; i++) wall(out, m, c[i], c[(i + 1) % 4], centre.y, centre.y + height);
    out.face(m, c.map(p => p.clone().setY(centre.y + height)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  };
  const sign = (out: ReturnType<typeof gatherer>, m: THREE.Material, middle: Corner, facing: Corner, width: number, height: number) => {
    // Reads left to right for someone looking at the wall.
    const right = new THREE.Vector3(facing.z, 0, -facing.x).normalize().multiplyScalar(width / 2);
    const at = middle.clone().addScaledVector(facing, 0.25);
    const low = at.y - height / 2, high = at.y + height / 2;
    out.face(m, [at.clone().sub(right).setY(low), at.clone().add(right).setY(low), at.clone().add(right).setY(high), at.clone().sub(right).setY(high)], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  };
  const painted = (text: string, colour: string) => new THREE.MeshLambertMaterial({ map: lettering(text, colour, null), transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });

  function hangar(out: ReturnType<typeof gatherer>, b: FaiBuilding, y: number, n: number, airside: THREE.Vector3 = AIRSIDE) {
    const [lat, lon, width, depth, angle] = b.box;
    const centre = local({ lat, lon }).setY(y);
    const a = (angle * Math.PI) / 180;
    // The ridge runs along the longer side.
    const alongWidth = width >= depth;
    const long = Math.max(width, depth), short = Math.min(width, depth);
    const turned = a + (alongWidth ? 0 : Math.PI / 2);
    const u = new THREE.Vector3(Math.cos(turned), 0, -Math.sin(turned)), v = new THREE.Vector3(-u.z, 0, u.x);
    const big = long * short > 700;
    const eaves = b.kind === 'hangar' ? (big ? 8.5 : 5.5) : 4 + 2 * chance(n + 3), rise = short * 0.13;
    const at = (i: number, j: number, h: number) => centre.clone().addScaledVector(u, (i * long) / 2).addScaledVector(v, (j * short) / 2).setY(y + h);
    const paint = walls[Math.floor(chance(n) * walls.length)], roof = roofs[chance(n + 7) < 0.6 ? 0 : 1];
    for (const j of [-1, 1]) {
      wall(out, paint, at(-1, j, 0), at(1, j, 0), y - 0.5, y + eaves);
      // Roof slopes, overhanging a little.
      const slope = [at(-1.01, j * 1.04, eaves), at(1.01, j * 1.04, eaves), at(1.01, 0, eaves + rise), at(-1.01, 0, eaves + rise)];
      out.face(roof, slope, [[0, 0], [long / 4, 0], [long / 4, 1], [0, 1]]);
    }
    for (const i of [-1, 1]) {
      wall(out, paint, at(i, -1, 0), at(i, 1, 0), y - 0.5, y + eaves);
      out.face(paint, [at(i, -1, eaves), at(i, 1, eaves), at(i, 0, eaves + rise)], [[0, 0], [short / 4, 0], [short / 8, rise / eaves]]);
    }
    if (b.kind === 'hangar') {
      // Sliding doors in the gable end nearer the runways' side of the field.
      const end = u.dot(airside) >= 0 ? 1 : -1, leaves = big ? 4 : 2, span = short * 0.82, high = eaves * 0.86;
      for (let k = 0; k < leaves; k++) {
        const out_ = 0.15 + (k % 2) * 0.2;
        const from = at(end, 0, 0).addScaledVector(u, end * out_).addScaledVector(v, -span / 2 + (k * span) / leaves);
        const to = from.clone().addScaledVector(v, span / leaves - 0.15);
        wall(out, doors, from, to, y, y + high, 2);
      }
      block(out, frame, at(end, 0, high).addScaledVector(u, end * 0.3), v, span + 1, 0.5, 0.5);
    }
    // A person's door and a few small windows along each side.
    for (const j of [-1, 1]) {
      for (let s = -long / 2 + 5; s < long / 2 - 4; s += 9) {
        const spot = centre.clone().addScaledVector(u, s).addScaledVector(v, j * (short / 2 + 0.12));
        const door = chance(n + s) < 0.18;
        wall(out, door ? frame : glass, spot, spot.clone().addScaledVector(u, door ? 1 : 1.6), y + (door ? 0 : 2), y + (door ? 2.2 : 3.2), door ? 1 : 4);
      }
    }
    if (b.name && b.kind === 'hangar') {
      const side = v.dot(airside) >= 0 ? 1 : -1, facing = v.clone().multiplyScalar(side);
      sign(out, painted(b.name.toUpperCase(), '#22303c'), centre.clone().addScaledVector(v, (side * short) / 2).setY(y + eaves - 1.6), facing, Math.min(long * 0.8, b.name.length * 1.5), 2.2);
    }
  }

  /** A traced outline on the ground, with each side's direction and the way it faces. */
  function outline(points: [number, number][], y: number) {
    const ring = points.map(([lat, lon]) => local({ lat, lon }).setY(y));
    const area = ring.reduce((sum, p, i) => sum + p.x * ring[(i + 1) % ring.length].z - ring[(i + 1) % ring.length].x * p.z, 0);
    return {
      ring,
      edges: ring.map((from, i) => {
        const to = ring[(i + 1) % ring.length], along = to.clone().sub(from), length = along.length();
        along.normalize();
        return { from, to, along, length, facing: new THREE.Vector3(along.z, 0, -along.x).multiplyScalar(area > 0 ? 1 : -1) };
      }),
    };
  }
  function lid(out: ReturnType<typeof gatherer>, m: THREE.Material, ring: Corner[], y: number) {
    const shape = ring.map(p => new THREE.Vector2(p.x, p.z));
    for (const t of THREE.ShapeUtils.triangulateShape(shape, [])) {
      const corners = t.map(i => ring[i].clone().setY(y));
      out.face(m, corners, corners.map(c => [c.x / 8, c.z / 8]));
    }
  }

  function terminal(out: ReturnType<typeof gatherer>, b: FaiBuilding, y: number) {
    const whole = outline(b.ring, y), hall = outline(b.hall!, y);
    const landward = (e: { facing: Corner }) => e.facing.dot(AIRSIDE) < -0.45;

    // The concourse and offices: a stone base, weathered metal, a band of windows upstairs.
    for (const e of whole.edges) {
      if (landward(e)) continue;
      wall(out, stone, e.from, e.to, y - 0.5, y + 3.2, 3);
      wall(out, rust, e.from, e.to, y + 3.2, y + 6, 4);
      wall(out, glass, e.from, e.to, y + 6, y + 8.6);
      wall(out, rust, e.from, e.to, y + 8.6, y + 10.4, 4);
      wall(out, dark, e.from, e.to, y + 10.4, y + 10.9);
    }
    lid(out, flat, whole.ring, y + 10.4);
    for (const block_ of b.blocks ?? []) {
      const raised = outline(block_, y);
      for (const e of raised.edges) {
        wall(out, rust, e.from, e.to, y + 10.4, y + 12.6, 4);
        wall(out, dark, e.from, e.to, y + 12.6, y + 13);
      }
      lid(out, flat, raised.ring, y + 12.6);
    }

    // The entrance hall: two storeys of glass to the road under a deep dark fascia.
    for (const e of hall.edges) {
      if (landward(e)) {
        wall(out, glass, e.from, e.to, y - 0.3, y + 5.6, 4);
        wall(out, glass, e.from, e.to, y + 5.6, y + 11.6, 4);
        for (let s = 0; s <= e.length; s += 4) block(out, frame, e.from.clone().addScaledVector(e.along, s).addScaledVector(e.facing, 0.15).setY(y), e.along, 0.16, 0.3, 11.6);
        wall(out, dark, e.from, e.to, y + 11.6, y + 13.6);
        // The roof's edge reaches out past the glass.
        const lip = [e.from, e.to, e.to.clone().addScaledVector(e.facing, 2.2), e.from.clone().addScaledVector(e.facing, 2.2)];
        out.face(timber, lip.map(p => p.clone().setY(y + 11.6)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
        out.face(dark, lip.map(p => p.clone().setY(y + 12.1)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
        wall(out, dark, lip[3], lip[2], y + 11.6, y + 12.1);
      } else {
        wall(out, rust, e.from, e.to, y + 10.4, y + 13.6, 4);
      }
    }
    lid(out, flat, hall.ring, y + 13.3);

    const land = hall.edges.filter(e => landward(e) && e.length > 9).sort((p, q) => q.length - p.length);
    for (const e of land) {
      // The kerbside canopy: a timber soffit on slanting rusted steel columns.
      const reach = 6.5;
      const top = [e.from.clone(), e.to.clone(), e.to.clone().addScaledVector(e.facing, reach), e.from.clone().addScaledVector(e.facing, reach)];
      out.face(timber, top.map(p => p.clone().setY(y + 4.6)), [[0, 0], [e.length / 4, 0], [e.length / 4, 2], [0, 2]]);
      out.face(dark, top.map(p => p.clone().setY(y + 5)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
      wall(out, rust, top[3], top[2], y + 4.6, y + 5);
      for (let s = 2; s < e.length; s += 7) block(out, rust, e.from.clone().addScaledVector(e.along, s).addScaledVector(e.facing, reach - 0.5).setY(y), e.along, 0.4, 0.4, 7.4);
    }
    const front = land[0];
    if (front) {
      // Four orange glass entrance porches, which glow after dark.
      for (let i = 0; i < 4; i++) {
        const at = front.from.clone().addScaledVector(front.along, ((i + 0.5) / 4) * front.length).addScaledVector(front.facing, 2.4).setY(y);
        block(out, porch, at, front.along, 6, 4.6, 4.5);
        block(out, frame, at.clone().addScaledVector(front.facing, 2.35), front.along, 2.6, 0.15, 2.9);
      }
      const mid = front.from.clone().lerp(front.to, 0.5);
      sign(out, painted('FAIRBANKS INTERNATIONAL AIRPORT', '#f4f1e8'), mid.clone().setY(y + 12.6), front.facing, Math.min(48, front.length * 0.8), 1.7);
      const pylon = mid.clone().addScaledVector(front.along, front.length * 0.3).addScaledVector(front.facing, 9).setY(y);
      block(out, dark, pylon, front.along, 1.4, 0.5, 6);
      sign(out, painted('ARRIVALS', '#ffffff'), pylon.clone().addScaledVector(front.facing, 0.05).setY(y + 5.2), front.facing, 1.3, 0.5);
    }

    // Jet bridges: a short walkway, a turning drum, the long tube and its cab on wheels.
    for (const path of b.bridges ?? []) {
      const points = path.map(([lat, lon]) => local({ lat, lon }).setY(y));
      for (let i = 0; i + 1 < points.length; i++) {
        const along = points[i + 1].clone().sub(points[i]), run = along.length(), middle = points[i].clone().lerp(points[i + 1], 0.5);
        block(out, tube, middle.clone().setY(y + 3.4), along, run, 3, 2.9);
        block(out, tube, middle.clone().setY(y + 6.3), along, run, 3.2, 0.15);
        for (let s = 3; s < run; s += 3) block(out, frame, points[i].clone().addScaledVector(along, s / run).setY(y + 3.4), along, 0.12, 3.08, 2.9);
        if (i) block(out, concrete, points[i].clone().setY(y + 3.2), along, 3.8, 3.8, 3.4);
      }
      const head = points[points.length - 1], last = head.clone().sub(points[points.length - 2]).normalize();
      block(out, frame, head.clone().setY(y + 3.2), last, 3, 4.2, 3.4);
      const leg = head.clone().addScaledVector(last, -5);
      block(out, frame, leg, last, 0.6, 2.6, 3.4);
      block(out, dark, leg, last, 1.1, 3.4, 0.8);
    }

    for (const lot of b.lots ?? []) lid(out, asphalt, outline(lot, y).ring, y + 0.4);
    for (const pad of b.pads ?? []) lid(out, apronConcrete, outline(pad, y).ring, y + 0.45);
    carPark(out, b.rows ?? [], y);
  }

  /** The inverse of `local`, near the terminal: enough to ask whether a point is indoors. */
  const latLon = (p: Corner): [number, number] => {
    const at = buildings[0].ring[0], o = local({ lat: at[0], lon: at[1] });
    return [at[0] - (p.z - o.z) / 111320, at[1] + (p.x - o.x) / (111320 * Math.cos((at[0] * Math.PI) / 180))];
  };

  /** Cars in the rows the aerial picture shows, with lamp posts down every other one. */
  function carPark(out: ReturnType<typeof gatherer>, rows: [number, number][][], y: number) {
    const paints = ['#8f1f1f', '#20344f', '#d9dadb', '#2b2d30', '#7a7f84', '#3f5a45', '#e8e6e0', '#4a3a30'].map(c => solid(c));
    let n = 0;
    rows.forEach((row, r) => {
      const [from, to] = row.map(([lat, lon]) => local({ lat, lon }).setY(y));
      const along = to.clone().sub(from), run = along.length();
      along.normalize();
      const across = new THREE.Vector3(-along.z, 0, along.x);
      for (let s = 1.5; s < run; s += 2.9) {
        n++;
        if (chance(n) > 0.7) continue;
        const at = from.clone().addScaledVector(along, s).setY(y + 0.35);
        const paint = paints[Math.floor(chance(n + 1) * paints.length)];
        block(out, paint, at, across, 4.5, 1.9, 0.75);
        block(out, frame, at.clone().setY(y + 1.1), across, 2.3, 1.75, 0.65);
      }
      if (r % 2 === 0) {
        for (let s = 10; s < run; s += 32) {
          const at = from.clone().addScaledVector(along, s).addScaledVector(across, 3.5).setY(y);
          block(out, frame, at, along, 0.25, 0.25, 10);
          block(out, lamp, at.clone().setY(y + 10), along, 1.6, 0.6, 0.35);
        }
      }
    });
  }

  function build() {
    const out = gatherer();
    for (const [n, b] of buildings.entries()) {
      const y = heightAt({ lat: b.box[0], lon: b.box[1] });
      if (y === null) return false; // Elevation still loading.
      if (b.kind === 'terminal' && b.hall) terminal(out, b, y);
      else hangar(out, b, y, n);
    }
    faiGroup.add(...out.meshes());
    return true;
  }

  /** The way from a place towards the nearest runway, in the scene's axes: the side hangar doors face. */
  function towardRunway(at: THREE.Vector3): THREE.Vector3 {
    let best = new THREE.Vector3(0, 0, 1), far = Infinity;
    for (const [a, b] of strips) {
      const p = local(a), q = local(b), along = q.clone().sub(p).setY(0), len2 = along.lengthSq();
      const t = len2 ? Math.max(0, Math.min(1, at.clone().sub(p).setY(0).dot(along) / len2)) : 0;
      const near = p.addScaledVector(along, t).sub(at).setY(0), d = near.length();
      if (d < far) { far = d; best = near.normalize(); }
    }
    return best;
  }

  /** A building drawn from its outline alone: a stone base, a band of glass and a flat roof. */
  function plain(out: ReturnType<typeof gatherer>, b: FaiBuilding, y: number, n: number) {
    const shape = outline(b.ring, y);
    const high = 7 + 3 * chance(n + 5), paint = walls[Math.floor(chance(n) * walls.length)];
    for (const e of shape.edges) {
      wall(out, stone, e.from, e.to, y - 0.5, y + 3, 3);
      wall(out, glass, e.from, e.to, y + 3, y + high - 1.4);
      wall(out, paint, e.from, e.to, y + high - 1.4, y + high, 4);
    }
    lid(out, flat, shape.ring, y + high);
  }

  /** Builds a field's hangars, sheds and terminals; false while the ground under them is still loading. */
  function buildField(field: Field) {
    const out = gatherer();
    for (const [n, b] of field.buildings.entries()) {
      const y = heightAt({ lat: b.box[0], lon: b.box[1] });
      if (y === null) return false;
      if (b.kind === 'terminal') plain(out, b, y, n);
      else hangar(out, b, y, n, towardRunway(local({ lat: b.box[0], lon: b.box[1] })));
    }
    field.group.add(...out.meshes());
    return true;
  }

  function clear() {
    for (const holder of [faiGroup, ...fields.map(f => f.group)]) {
      for (const child of [...holder.children]) {
        if (child === gates) continue;
        (child as THREE.Mesh).geometry.dispose();
        holder.remove(child);
      }
    }
    // The aircraft's shapes are shared and kept.
    gates.clear();
    built = false;
    for (const f of fields) f.built = false;
  }

  return {
    group,
    clear,
    get waiting() { return 0; },
    /** The other fields' buildings, and the runways (two ends each) that their hangars face. */
    loadFields(list: { id: string; buildings: FaiBuilding[] }[], runways: [LatLon, LatLon][]) {
      strips = runways;
      for (const f of fields) group.remove(f.group);
      fields = list.filter(f => f.buildings.length).map(f => {
        const sum = f.buildings.reduce((t, b) => [t[0] + b.box[0], t[1] + b.box[1]], [0, 0]);
        const field: Field = { id: f.id, at: { lat: sum[0] / f.buildings.length, lon: sum[1] / f.buildings.length }, buildings: f.buildings, group: new THREE.Group(), built: false };
        field.group.visible = false;
        group.add(field.group);
        return field;
      });
    },
    load(data: FaiBuilding[]) {
      // The terminal first: the helpers measure from its outline.
      buildings = [...data].sort((a, b) => Number(b.kind === 'terminal') - Number(a.kind === 'terminal'));
    },
    setConditions(daylight: number, snow: number) {
      const night = Math.max(0, Math.min(1, (0.7 - daylight) * 2));
      glass.emissiveIntensity = night;
      darkness = night;
      jets?.night(night);
      porch.emissiveIntensity = night * 0.9;
      lamp.color.set(night > 0.3 ? '#ffd08a' : '#6b6558');
      roofs.forEach((r, i) => r.color.copy(roofColours[i]).lerp(new THREE.Color('#e9eef4'), snow * 0.9));
      asphalt.color.set('#55575b').lerp(new THREE.Color('#c9d0d8'), snow * 0.6);
      apronConcrete.color.set('#a9a8a0').lerp(new THREE.Color('#dfe5ec'), snow * 0.7);
      flat.color.copy(flatColour).lerp(new THREE.Color('#dfe5ec'), snow * 0.9);
    },
    update(at: LatLon, show: boolean) {
      group.visible = show;
      if (!show) return;
      // One field is built at a time, so that no frame carries more than one.
      let busy = false;
      for (const f of fields) {
        const near = distanceNm(at, f.at) < SHOW_NM;
        f.group.visible = near;
        if (near && !f.built && !busy) {
          busy = true;
          f.built = buildField(f);
        }
      }
      if (!buildings.length || distanceNm(at, { lat: buildings[0].box[0], lon: buildings[0].box[1] }) > SHOW_NM) {
        faiGroup.visible = false;
        return;
      }
      faiGroup.visible = true;
      if (!built) built = build();
      if (built && !asked) {
        asked = true;
        void loadJet().then(loaded => { jets = loaded; jets.night(darkness); }).catch(e => console.warn('No aircraft at the gates', e));
      }
      park();
    },
  };
}
