import * as THREE from 'three';
import type { ParkedJet } from '../aircraft3d';
import { gateRegistration } from '../registration';
import { distanceNm, type LatLon } from '../nav/geo';
import { block, chance, gatherer, glazing, lettering, lid, wall, type Corner, type Gather } from './builder';
import { fromStand, standPose } from './gatePose';
import { PAVE, pavementRise } from './pavement';
import { createRampLight, type RampSpot } from './apronLight';
import { createParkedShadows } from './parkedShadow';
import type { Atmosphere } from '../atmosphere';

/** A terminal wall already built, for the walls of the next outline to be compared with. */
interface DrawnWall { a: Corner; b: Corner; storeys: number }

/** Whether the wall from c to d lies along the wall from a to b: both ends within 0.6 m of it (in the plan), and not beyond its ends by more than that. */
export function alongWall(a: Corner, b: Corner, c: Corner, d: Corner, tolerance = 0.6): boolean {
  const ex = b.x - a.x, ez = b.z - a.z, length = Math.hypot(ex, ez);
  if (length < 1e-6) return false;
  const near = (p: Corner) => {
    const along = ((p.x - a.x) * ex + (p.z - a.z) * ez) / length, across = Math.abs(-(p.x - a.x) * ez + (p.z - a.z) * ex) / length;
    return across <= tolerance && along >= -tolerance && along <= length + tolerance;
  };
  return near(c) && near(d);
}

/** One gate with a jet bridge, as tools/import_gates.py wrote it from the map. */
export interface GateData {
  ref: string;
  /** From the terminal wall to the aircraft door. */
  bridge: [number, number][];
  /** The way the aircraft's nose points, degrees true. */
  head: number;
  occupied?: 1;
  start?: 1;
}

export interface GateTerminal { name: string; ring: [number, number][]; levels: number; size: [number, number] }

export interface GateField {
  gates: GateData[];
  /** Gates without a bridge: a number on the apron. */
  bare: { ref: string; at: [number, number] }[];
  terminals: GateTerminal[];
}
export type GatesFile = { source: string } & Record<string, GateField | string>;

/** The fields the file holds, each built when the aircraft is within this many NM. */
const SHOW_NM = 3;
/** Height of the bridge floor above the apron: a little below the sill of the 737's front door. */
const FLOOR = 2.95;

/** Where a terminal outline is drawn at Anchorage: the gates' start (nose stop) is this far ahead of the model's origin. */
const NOSE_WHEEL = 15.3;

const solid = (colour: string, more: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color: colour, side: THREE.DoubleSide, ...more });
const standard = (colour: string, rough: number, metal: number) => new THREE.MeshStandardMaterial({ color: colour, roughness: rough, metalness: metal, side: THREE.DoubleSide });
const painted = (text: string, colour: string, back: string | null = null, w = 256, h = 128) =>
  new THREE.MeshLambertMaterial({ map: lettering(text, colour, back, w, h), transparent: true, side: THREE.DoubleSide });

const gatePaint = new Map<string, THREE.MeshLambertMaterial>();
/** The numbered boards on the bridges, which glow at night. */
const boards: THREE.MeshLambertMaterial[] = [];
let boardGlow = 0;
/** A gate's number as painted on the apron, and on the board at the bridge. */
const apronNumber = (ref: string) => {
  let m = gatePaint.get('a' + ref);
  if (!m) gatePaint.set('a' + ref, (m = pavementRise(painted(ref.replace('-', ''), '#f2c91b', null, 256, 128))));
  return m;
};
const boardNumber = (ref: string) => {
  let m = gatePaint.get('b' + ref);
  if (!m) {
    gatePaint.set('b' + ref, (m = painted(ref.replace('-', ''), '#ffffff', '#1c2a44', 256, 128)));
    // The board at the bridge is lit from behind after dark: its own picture glows, dimly enough that the navy face stays dark.
    m.emissive = new THREE.Color('#ffffff');
    m.emissiveMap = m.map;
    m.emissiveIntensity = boardGlow;
    boards.push(m);
  }
  return m;
};

export function createGates(local: (p: LatLon) => Corner, heightAt: (p: LatLon) => number | null, loadJet: () => Promise<ParkedJet>, air: Atmosphere) {
  const group = new THREE.Group();
  interface Field { id: string; at: LatLon; data: GateField; group: THREE.Group; planes: THREE.Object3D[]; built: boolean }
  let fields: Field[] = [];
  let jets: ParkedJet | undefined, asked = false, darkness = 0, lite = false, brightness = 1;
  /** Sodium floodlights along each bridge, with their pools on the stand: the apron at a gate would otherwise be dark after dark. */
  const ramp = createRampLight();
  /** The shadows of the airliners at the gates, shown as the aircraft's own are. */
  const shadows = createParkedShadows(air);

  // Bridge materials: pale painted steel, a glazed band, the black folding canopy, the yellow column and its tyres.
  const shell = standard('#d8dad8', 0.55, 0.15), shellDark = standard('#bcc0c1', 0.6, 0.15), roofPaint = standard('#8f9598', 0.6, 0.2);
  const steel = standard('#5d6468', 0.6, 0.4), column = standard('#d7b73c', 0.55, 0.2), rubber = solid('#1b1b1c'), canopy = solid('#2b2c2e');
  const glassLit = glazing(true);
  const glass = solid('#ffffff', { map: glazing(false), emissive: '#ffffff', emissiveMap: glassLit, emissiveIntensity: 0 });
  const yellow = pavementRise(solid('#f0c419')), red = pavementRise(solid('#c9301f')), white = pavementRise(solid('#ecebe6'));
  // Terminal walls: spandrel panels, glazing, the roof and its fascia.
  const spandrel = standard('#9a9a94', 0.7, 0.2), fascia = standard('#4d5459', 0.6, 0.3), roofTop = solid('#6e7073');
  const roofBase = roofTop.color.clone();
  // Ground crew vehicles.
  const vGrey = solid('#7a848c'), vYellow = solid('#e2b422'), vOrange = solid('#d2601c'), vBlue = solid('#2f4a78'), vDark = solid('#2b2c2e');
  /** A strip of paint lying on the ground, from a to b. */
  const stripe = (out: Gather, m: THREE.Material, a: Corner, b: Corner, width: number, y: number) => {
    const along = b.clone().sub(a).setY(0), across = new THREE.Vector3(-along.z, 0, along.x).normalize().multiplyScalar(width / 2);
    const c = [a.clone().sub(across), b.clone().sub(across), b.clone().add(across), a.clone().add(across)].map(p => p.setY(y));
    out.face(m, c, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  };
  /** A picture (the gate number) lying on the ground, readable from the direction the aircraft comes from. */
  const lying = (out: Gather, m: THREE.Material, centre: Corner, nose: Corner, width: number, height: number, y: number) => {
    const right = new THREE.Vector3(-nose.z, 0, nose.x).multiplyScalar(-1).normalize().multiplyScalar(width / 2);
    const up = nose.clone().setY(0).normalize().multiplyScalar(height / 2);
    // Text reads left to right with its top toward the nose.
    const c = [centre.clone().sub(right).sub(up), centre.clone().add(right).sub(up), centre.clone().add(right).add(up), centre.clone().sub(right).add(up)].map(p => p.setY(y));
    out.face(m, c, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  };
  /** A flat board standing on a pole: the gate number seen from along the apron. */
  const board = (out: Gather, m: THREE.Material, at: Corner, facing: Corner, width: number, height: number, y: number) => {
    const right = new THREE.Vector3(facing.z, 0, -facing.x).normalize().multiplyScalar(width / 2);
    const c = [at.clone().sub(right).setY(y), at.clone().add(right).setY(y), at.clone().add(right).setY(y + height), at.clone().sub(right).setY(y + height)];
    out.face(m, c, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  };

  /**
   * The telescoping bridge: a rotunda at the wall, a fixed walkway, two nested sections on a leg with twin wheels,
   * and the cab with its canopy at the door. `points` run from the wall to the door.
   */
  function bridge(out: Gather, points: Corner[], nose: Corner, y: number, ref: string) {
    const top = y + FLOOR;
    const drum = (centre: Corner, radius: number, y0: number, y1: number, m: THREE.Material) => {
      const n = 12, ring = Array.from({ length: n }, (_, i) => centre.clone().add(new THREE.Vector3(Math.cos((i / n) * Math.PI * 2) * radius, 0, Math.sin((i / n) * Math.PI * 2) * radius)));
      for (let i = 0; i < n; i++) wall(out, m, ring[i], ring[(i + 1) % n], y0, y1, 3);
      lid(out, roofPaint, ring, y1 + 0.02);
    };
    // The rotunda at the terminal wall.
    drum(points[0], 2.3, top - 0.4, top + 3, shell);
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i], b = points[i + 1];
      const along = b.clone().sub(a).setY(0), run = along.length();
      if (run < 1) continue;
      along.normalize();
      const side = new THREE.Vector3(-along.z, 0, along.x);
      const last = i + 2 === points.length;
      // A drum turns the walkway where a reach joins the next.
      if (i) {
        drum(a, 1.8, top - 0.5, top + 3.1, shellDark);
        block(out, column, a.clone().setY(y), along, 0.7, 0.7, top - 0.5 - y);
      }
      const build = (from: number, to: number, depth: number, height: number, m: THREE.Material) => {
        const mid = a.clone().addScaledVector(along, (from + to) / 2).setY(top - 0.3);
        block(out, m, mid, along, to - from, depth, height);
        // A glazed band along both sides, and a darker roof.
        for (const s of [-1, 1]) {
          const p = a.clone().addScaledVector(along, from).addScaledVector(side, s * (depth / 2 + 0.04));
          const q = a.clone().addScaledVector(along, to).addScaledVector(side, s * (depth / 2 + 0.04));
          wall(out, glass, p, q, top + 0.75, top + 1.95, 2.6);
        }
        out.face(roofPaint, [mid.clone().addScaledVector(along, -(to - from) / 2).addScaledVector(side, depth / 2), mid.clone().addScaledVector(along, (to - from) / 2).addScaledVector(side, depth / 2),
          mid.clone().addScaledVector(along, (to - from) / 2).addScaledVector(side, -depth / 2), mid.clone().addScaledVector(along, -(to - from) / 2).addScaledVector(side, -depth / 2)].map(p => p.setY(top - 0.3 + height + 0.03)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
      };
      if (!last) {
        build(0.5, run - 0.5, 3.1, 2.9, shell);
        // A pier under the middle of a long reach.
        if (run > 22) block(out, steel, a.clone().addScaledVector(along, run / 2).setY(y), along, 0.6, 0.6, top - 0.3 - y);
        continue;
      }
      // The last reach: the outer section, the inner one sliding in it, a leg with twin wheels under the inner one.
      const cabLength = 1.2;
      build(0.5, run * 0.58, 3.1, 2.9, shell);
      build(run * 0.5, run - cabLength, 2.8, 2.7, shellDark);
      const legAt = a.clone().addScaledVector(along, run * 0.82);
      block(out, column, legAt.clone().setY(y + 0.7), along, 0.6, 0.6, top - 0.3 - y - 0.7);
      block(out, steel, legAt.clone().setY(y + 0.45), side, 2.4, 0.5, 0.4);
      for (const s of [-1, 1]) block(out, rubber, legAt.clone().addScaledVector(side, s * 1.0).setY(y), along, 0.35, 0.9, 0.9);
      // Accordion canopy at the end of the tunnel, then the cab, which turns to lie against the fuselage.
      const cabAt = b.clone().setY(top - 0.35);
      block(out, shellDark, cabAt, nose, 2.7, 2.2, 3.05);
      // The cab's door side: a black folding canopy round the aircraft's door.
      const toward = new THREE.Vector3(nose.z, 0, -nose.x).multiplyScalar(-1);
      block(out, canopy, cabAt.clone().addScaledVector(toward, 1.1), nose, 1.9, 0.45, 2.75);
      // The door side of the cab carries a board with the gate's number, and the terminal side a small lit window.
      wall(out, glass, cabAt.clone().addScaledVector(nose, -1.37).addScaledVector(toward, -1.1), cabAt.clone().addScaledVector(nose, -1.37).addScaledVector(toward, 1.0), top + 0.6, top + 2.0, 2);
      // The number board on the side of the tunnel, facing the approaching aircraft.
      const bd = a.clone().addScaledVector(along, run * 0.62).addScaledVector(side, -1.6);
      board(out, boardNumber(ref), bd.clone().addScaledVector(side, -0.1), side.clone().multiplyScalar(-1), 1.5, 0.75, top + 2.15);
      // Cables and the air hose hanging under the cab: a grey box.
      block(out, steel, cabAt.clone().addScaledVector(nose, 0.3).addScaledVector(toward, -0.4).setY(y + 1.0), nose, 1.2, 0.7, 1.2);
    }
  }

  function vehicles(out: Gather, pose: ReturnType<typeof standPose>, y: number, ref: string) {
    const at = (ahead: number, right: number) => { const p = fromStand(pose, ahead, right); return new THREE.Vector3(p.x, y, p.z); };
    const nose = new THREE.Vector3(pose.nose.x, 0, pose.nose.z), across = new THREE.Vector3(-nose.z, 0, nose.x);
    // Ground power in front of the nose wheel, to one side.
    const gpu = at(NOSE_WHEEL + 3.4, 3.2);
    block(out, vYellow, gpu.clone().setY(y + 0.35), nose, 2.5, 1.1, 1.05);
    block(out, vDark, gpu.clone().setY(y + 0.15), nose, 2.2, 1.0, 0.25);
    // The pushback tug waits well ahead of the nose.
    const tug = at(NOSE_WHEEL + 8.5 + chance(ref.length * 7) * 2, -2.6);
    block(out, vOrange, tug.clone().setY(y + 0.3), nose, 3.4, 2.0, 1.1);
    block(out, vDark, tug.clone().setY(y + 1.4), nose, 1.5, 1.6, 0.8);
    // A baggage belt at the rear hold, and a string of carts behind a tractor.
    const belt = at(-9.5, 5.6);
    block(out, vGrey, belt.clone().setY(y + 0.35), nose, 4.6, 1.9, 1.2);
    const top = at(-9.5, 2.9).setY(y + 2.3), low = at(-9.5, 4.6).setY(y + 1.0);
    for (const s of [-0.8, 0.8]) out.face(vDark, [low.clone().addScaledVector(nose, s), top.clone().addScaledVector(nose, s), top.clone().addScaledVector(nose, s * 0.92).addScaledVector(across, 0.06), low.clone().addScaledVector(nose, s * 0.92).addScaledVector(across, 0.06)], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    out.face(vDark, [low.clone().addScaledVector(nose, -0.8), top.clone().addScaledVector(nose, -0.8), top.clone().addScaledVector(nose, 0.8), low.clone().addScaledVector(nose, 0.8)], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    const tractor = at(-3.5, 10.6);
    block(out, vBlue, tractor.clone().setY(y + 0.3), across, 1.8, 2.6, 1.0);
    for (let k = 0; k < 3; k++) {
      const cart = at(-3.5 - 3.5 - k * 3.4, 10.6);
      block(out, vGrey, cart.clone().setY(y + 0.3), nose, 3.0, 1.7, 0.4);
      block(out, vDark, cart.clone().setY(y + 0.7), nose, 2.8, 1.6, 0.9);
    }
  }

  /** The paint of one stand: lead-in line, stop bar, the number, the staging zone of the ground crew. */
  function markings(out: Gather, pose: ReturnType<typeof standPose>, y: number, ref: string) {
    const py = y + PAVE.hold;
    const at = (ahead: number, right: number) => { const p = fromStand(pose, ahead, right); return new THREE.Vector3(p.x, py, p.z); };
    const nose = new THREE.Vector3(pose.nose.x, 0, pose.nose.z);
    // The yellow lead-in line along the centre line, with the bar across it where the nose wheel stops.
    stripe(out, yellow, at(NOSE_WHEEL - 60, 0), at(NOSE_WHEEL, 0), 0.2, py);
    stripe(out, yellow, at(NOSE_WHEEL, -1.6), at(NOSE_WHEEL, 1.6), 0.35, py);
    // Aft of the stop, the line carries on to the tail for the tug's guidance: broken.
    for (let s = NOSE_WHEEL - 70; s < NOSE_WHEEL - 60; s += 2) stripe(out, yellow, at(s, 0), at(s + 1, 0), 0.2, py);
    // Wing-tip marks, painted as white ticks on the tips' line.
    for (const side of [-1, 1]) stripe(out, white, at(-0.5, side * 18.3), at(-0.5 + 1.2, side * 18.3), 0.2, py);
    // The gate's number, beside the line, as pilots see it on the approach.
    lying(out, apronNumber(ref), at(NOSE_WHEEL - 12, -3.6), nose, 2.6, 1.6, py);
    // The red zone for ground vehicles, dashed on the aircraft's right.
    const zone = [[-16, 5.5], [-16, 12.6], [2, 12.6], [2, 5.5]];
    for (let i = 0; i < 3; i++) {
      const [a0, b0] = zone[i], [a1, b1] = zone[i + 1];
      const len = Math.hypot(a1 - a0, b1 - b0), n = Math.floor(len / 1.6);
      for (let k = 0; k < n; k += 2) stripe(out, red, at(a0 + ((a1 - a0) * k) / n, b0 + ((b1 - b0) * k) / n), at(a0 + ((a1 - a0) * (k + 1)) / n, b0 + ((b1 - b0) * (k + 1)) / n), 0.14, py);
    }
  }

  /** A concourse or terminal from its outline: spandrel base, two glazed bands, a deep roof edge, a flat roof. */
  function massing(out: Gather, t: GateTerminal, y: number, drawn: DrawnWall[]) {
    const ring = t.ring.map(([lat, lon]) => local({ lat, lon }).setY(y));
    const area = ring.reduce((sum, p, i) => sum + p.x * ring[(i + 1) % ring.length].z - ring[(i + 1) % ring.length].x * p.z, 0);
    const storeys = Math.max(2, t.levels || (t.size[0] > 200 && t.size[1] > 200 ? 3 : 2));
    const high = storeys * 5.4;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      if (a.distanceTo(b) < 0.5) continue;
      // A wall that lies along one already drawn (two outlines sharing a wall: a concourse against the terminal) is left out: two glass walls on one plane
      // fight for every pixel, and show as a scatter of dots.
      if (drawn.some(w => w.storeys >= storeys && alongWall(w.a, w.b, a, b))) continue;
      drawn.push({ a, b, storeys });
      wall(out, spandrel, a, b, y - 0.5, y + 1.0, 4);
      for (let s = 0; s < storeys; s++) {
        wall(out, glass, a, b, y + 1.0 + s * 5.4, y + 4.4 + s * 5.4, 4);
        wall(out, spandrel, a, b, y + 4.4 + s * 5.4, y + 6.4 + s * 5.4 > y + high ? y + high : y + 6.4 + s * 5.4, 4);
      }
      wall(out, fascia, a, b, y + high, y + high + 0.9, 4);
    }
    void area;
    lid(out, roofTop, ring, y + high + 0.9);
    // Mechanical boxes on the roof, so that it is not one slab.
    const sum = ring.reduce((c, p) => c.add(p), new THREE.Vector3()).multiplyScalar(1 / ring.length);
    const along = ring[1].clone().sub(ring[0]);
    for (let k = 0; k < Math.min(6, Math.floor(t.size[0] / 40)); k++) {
      const spot = sum.clone().addScaledVector(along.clone().normalize(), (k - 2.5) * 30);
      block(out, fascia, spot.setY(y + high + 0.9), along, 8 + 6 * chance(k), 5, 2.4);
    }
  }

  /**
   * The light of one stand: a sodium floodlight on the roof of the bridge, and soft pools on the pavement where the aircraft stops
   * (ahead of the nose, where the ground crew work) and along the lead-in line behind it. The aircraft covers the middle of the
   * first, so it reaches out past the wings on both sides.
   */
  function floodlight(spots: RampSpot[], pts: Corner[], pose: ReturnType<typeof standPose>, y: number) {
    const turn = Math.atan2(-pose.nose.z, pose.nose.x);
    const on = (ahead: number, right: number) => { const p = fromStand(pose, ahead, right); return new THREE.Vector3(p.x, y + 0.45, p.z); };
    // The lamp hangs over the bridge's last reach, a third of the way from the cab, so that it is seen against the terminal.
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const head = a.clone().lerp(b, 0.7).setY(y + FLOOR + 4.6);
    spots.push({ at: on(NOSE_WHEEL + 12, 0), head, reach: [24, 19], turn, power: 1 });
    spots.push({ at: on(NOSE_WHEEL - 44, 0), reach: [30, 17], turn, power: 0.8 });
  }

  function build(f: Field) {
    const out = gatherer();
    const drawn: DrawnWall[] = [];
    const first = f.data.terminals[0];
    for (const t of f.data.terminals) {
      // FAI's own terminal is drawn by fai.ts.
      if (f.id === 'FAI') continue;
      const y = heightAt({ lat: t.ring[0][0], lon: t.ring[0][1] });
      if (y === null) return false;
      massing(out, t, y, drawn);
    }
    void first;
    const spots: RampSpot[] = [];
    for (const g of f.data.gates) {
      const pts = g.bridge.map(([lat, lon]) => local({ lat, lon }));
      const cab = pts[pts.length - 1];
      const y = heightAt({ lat: g.bridge[g.bridge.length - 1][0], lon: g.bridge[g.bridge.length - 1][1] });
      if (y === null) return false;
      const pose = standPose(cab, g.head);
      const nose = new THREE.Vector3(pose.nose.x, 0, pose.nose.z);
      bridge(out, pts.map(p => p.clone().setY(y)), nose, y, g.ref);
      markings(out, pose, y, g.ref);
      floodlight(spots, pts, pose, y);
      if (g.occupied && !lite) vehicles(out, pose, y, g.ref);
    }
    for (const b of f.data.bare) {
      const y = heightAt({ lat: b.at[0], lon: b.at[1] });
      if (y === null) continue;
      lying(out, apronNumber(b.ref), local({ lat: b.at[0], lon: b.at[1] }), new THREE.Vector3(0, 0, -1), 2.6, 1.6, y + PAVE.hold);
    }
    f.group.add(...ramp.build(spots, lite));
    const meshes = out.meshes();
    // Walls lit from the side show the shadow map's stripes on their own glass: they cast, and do not receive.
    for (const m of meshes) m.receiveShadow = false;
    f.group.add(...meshes);
    return true;
  }

  /** Puts an airliner at each occupied gate, its front left door against the bridge's cab. */
  function park(f: Field) {
    if (!jets || !f.built || f.planes.length) return;
    let first = true, n = 0;
    const marks = new Set<string>();
    for (const g of f.data.gates) {
      // The Low tier keeps two airliners at a field: each is a full model.
      if (!g.occupied || (lite && n >= 2)) continue;
      n++;
      const last = g.bridge[g.bridge.length - 1];
      const y = heightAt({ lat: last[0], lon: last[1] });
      if (y === null) return;
      const pose = standPose(local({ lat: last[0], lon: last[1] }), g.head);
      const plane = first ? jets.group : jets.group.clone();
      first = false;
      plane.position.set(pose.origin.x, y + jets.height + PAVE.apron, pose.origin.z);
      plane.rotation.set(0, pose.yaw, 0);
      // Each jet has its own registration, the same one at the same gate every time, and no two at a field alike.
      const reg = gateRegistration(`${f.id}:${g.ref}`, marks);
      marks.add(reg);
      jets.register(plane, reg);
      f.group.add(plane);
      f.planes.push(plane);
      // Its shadow and the shade under it, beside it (not inside it: the next jet is a clone of this one).
      const shade = shadows.meshes(jets.proxy, plane.position, pose.yaw, lite);
      f.group.add(shade);
      f.planes.push(shade);
    }
  }

  function clear() {
    for (const f of fields) {
      for (const child of [...f.group.children]) {
        if (f.planes.includes(child)) continue;
        (child as THREE.Mesh).geometry?.dispose();
        f.group.remove(child);
      }
      for (const p of f.planes) f.group.remove(p);
      f.planes = [];
      f.built = false;
    }
  }

  return {
    group,
    clear,
    /** The Low tier: two airliners a field and no ground vehicles. */
    setLite(on: boolean) {
      if (on === lite) return;
      lite = on;
      ramp.set(brightness, lite);
      clear();
    },
    /** How strongly the jets' shadows show: the sun's (0 to 1), and the sky-shade contact patches' (0 to 1), as for the aircraft flown. */
    setShadow(power: number, ambient: number) { shadows.strength(power, ambient); },
    /** The outlines of the terminals drawn here, for the town's plain boxes to keep clear of. */
    outlines(): { ring: [number, number][] }[] { return fields.flatMap(f => f.data.terminals.map(t => ({ ring: t.ring }))); },
    load(file: GatesFile) {
      for (const f of fields) group.remove(f.group);
      fields = Object.entries(file).filter((e): e is [string, GateField] => typeof e[1] !== 'string').map(([id, data]) => {
        const all = data.gates.map(g => g.bridge[g.bridge.length - 1]);
        const at = { lat: all.reduce((s, p) => s + p[0], 0) / all.length, lon: all.reduce((s, p) => s + p[1], 0) / all.length };
        const field: Field = { id, at, data, group: new THREE.Group(), planes: [], built: false };
        field.group.visible = false;
        group.add(field.group);
        return field;
      });
    },
    setConditions(daylight: number, snow: number) {
      const night = Math.max(0, Math.min(1, (0.7 - daylight) * 2));
      glass.emissiveIntensity = night;
      darkness = night;
      boardGlow = night * 0.85;
      for (const m of boards) m.emissiveIntensity = boardGlow;
      brightness = daylight;
      ramp.set(brightness, lite);
      jets?.night(night);
      roofTop.color.copy(roofBase).lerp(new THREE.Color('#e9eef4'), snow * 0.9);
    },
    update(at: LatLon, show: boolean) {
      group.visible = show;
      if (!show) return;
      let busy = false;
      for (const f of fields) {
        const near = distanceNm(at, f.at) < SHOW_NM;
        f.group.visible = near;
        if (!near) continue;
        if (!f.built && !busy) { busy = true; f.built = build(f); }
        if (f.built && !asked) {
          asked = true;
          void loadJet().then(loaded => { jets = loaded; jets.night(darkness); }).catch(e => console.warn('No aircraft at the gates', e));
        }
        park(f);
      }
    },
  };
}
