import * as THREE from 'three';
import { createRampLight, type RampSpot } from './apronLight';
import { distanceNm, type LatLon } from '../nav/geo';
import { block, chance, corrugated, draped, gatherer, glazing, lettering, lid, picture, sign, wall, type Corner, type Gather } from './builder';
import { pavementRise } from './pavement';
import { APRON_TILE_M, apronTexture, varied } from './apronSurface';

/** Fairbanks International as built: tools/import_fai.py, from OpenStreetMap outlines. */
export interface FaiBuilding {
  kind: 'terminal' | 'hangar' | 'shed';
  ring: [number, number][];
  /** Latitude, longitude, width, depth, and the width axis's angle anticlockwise from east. */
  box: [number, number, number, number, number];
  name?: string;
  /** The terminal only, traced from the air: its tall hall, raised roofs and rows of parked cars. */
  hall?: [number, number][];
  blocks?: [number, number][][];
  rows?: [number, number][][];
  /** Pavement: the car parks, and the concrete at the gates. */
  lots?: [number, number][][];
  pads?: [number, number][][];
}

/** The box around each outline (south, north, west, east): most places are nowhere near most outlines, and this settles that at once. */
const around = new WeakMap<[number, number][], [number, number, number, number]>();
const boxOf = (ring: [number, number][]) => {
  let b = around.get(ring);
  if (!b) {
    b = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [la, lo] of ring) { if (la < b[0]) b[0] = la; if (la > b[1]) b[1] = la; if (lo < b[2]) b[2] = lo; if (lo > b[3]) b[3] = lo; }
    around.set(ring, b);
  }
  return b;
};

/** Whether a place lies within one of the outlines. (A place outside an outline's box is outside it: the answer is the same, found sooner; this once took seconds of the start-up.) */
export function withinAny(buildings: FaiBuilding[], lat: number, lon: number) {
  return buildings.some(({ ring }) => {
    const box = boxOf(ring);
    if (lat < box[0] || lat > box[1] || lon < box[2] || lon > box[3]) return false;
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = [ring[i], ring[j]];
      if (a[0] > lat !== b[0] > lat && lon < ((b[1] - a[1]) * (lat - a[0])) / (b[0] - a[0]) + a[1]) odd = !odd;
    }
    return odd;
  });
}

/**
 * Whether a box ([lat, lon, width, depth, angle anticlockwise from east] in metres) lies largely on one of the
 * outlines: a grid of places in it is tried, and the box counts if its middle or a fifth of them are inside.
 */
const extents = new WeakMap<FaiBuilding[], [number, number, number, number]>();
export function largelyWithin(buildings: FaiBuilding[], b: ArrayLike<number>, share = 0.2) {
  const [lat, lon, w, d, angle] = [b[0], b[1], b[2], b[3], (b[4] * Math.PI) / 180];
  const kLon = 111320 * Math.cos((lat * Math.PI) / 180);
  // Most boxes are nowhere near an outline: a bounding box settles that cheaply.
  let box = extents.get(buildings);
  if (!box) {
    const all = buildings.flatMap(x => x.ring);
    extents.set(buildings, (box = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))]));
  }
  const reach = Math.hypot(w, d) / 2 / 111320;
  if (!buildings.length || lat < box[0] - reach || lat > box[1] + reach || lon < box[2] - reach * 2 || lon > box[3] + reach * 2) return false;
  if (withinAny(buildings, lat, lon)) return true;
  let inside = 0, n = 0;
  for (let i = -2; i <= 2; i++) {
    for (let j = -2; j <= 2; j++) {
      const u = (i / 2.5) * (w / 2), v = (j / 2.5) * (d / 2);
      const x = u * Math.cos(angle) - v * Math.sin(angle), y = u * Math.sin(angle) + v * Math.cos(angle);
      n++;
      if (withinAny(buildings, lat + y / 111320, lon + x / kLon)) inside++;
    }
  }
  return inside / n >= share;
}

const SHOW_NM = 6;
/** The tone of a gate pad's concrete: close to the asphalt of the apron round it (it was 1.45, a pale hexagon from the air). */
const PAD_TONE = 0.95;
/** How wide the fade round a pad is, metres. */
export const SKIRT_M = 4.5;
/** Alpha of the fade: 1 at the pad's edge (`t` 0) to 0 at its outer side (`t` 1), the line between them broken by noise of the ground's position. */
const SKIRT_GLSL = `
  float skirtAlpha(float t, vec2 at) {
    vec2 i = floor(at / 2.3), f = fract(at / 2.3);
    f = f * f * (3.0 - 2.0 * f);
    float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
    float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
    float n = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    float k = clamp(t + (n - 0.5) * 1.1 * sin(3.14159 * t), 0.0, 1.0);
    return 1.0 - smoothstep(0.0, 1.0, k);
  }`;
/** The points of a strip round an outline: each inner point on the ring, each outer point `width` metres out along the mitred normal, subdivided to about `step` metres. Pure, for the test. */
export function skirtRing(ring: { x: number; z: number }[], facing: { x: number; z: number }[], width: number, step = 9) {
  const out: { x: number; z: number; ox: number; oz: number }[] = [];
  const n = ring.length;
  const vertexNormal = (i: number) => {
    const a = facing[(i + n - 1) % n], b = facing[i];
    let x = a.x + b.x, z = a.z + b.z;
    const len = Math.hypot(x, z) || 1;
    x /= len; z /= len;
    // Mitre: the further out for a sharp corner, but never past 1.6 widths.
    const cos = Math.max(0.62, x * b.x + z * b.z);
    return { x: (x / cos) * width, z: (z / cos) * width };
  };
  for (let i = 0; i < n; i++) {
    const p = ring[i], q = ring[(i + 1) % n], vp = vertexNormal(i), vq = vertexNormal((i + 1) % n);
    const parts = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / step));
    for (let k = 0; k < parts; k++) {
      const t = k / parts;
      out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, ox: vp.x + (vq.x - vp.x) * t, oz: vp.z + (vq.z - vp.z) * t });
    }
  }
  return out;
}
/** Toward the runways from the terminal, in world x (east) and z (south). */
const AIRSIDE = new THREE.Vector3(0.79, 0, 0.62);

export function createFai(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  /** Fairbanks International's own buildings and the airliners at its gates. */
  const faiGroup = new THREE.Group();
  group.add(faiGroup);
  /** Other fields: their hangars, sheds and terminals, built as the aircraft comes near. */
  interface Field { id: string; at: LatLon; buildings: FaiBuilding[]; /** Self-serve fuel stands: latitude, longitude, heading of its front. */ fuel: [number, number, number][]; /** Mapped storage tanks: latitude, longitude, radius in metres. */ tanks: [number, number, number][]; group: THREE.Group; built: boolean }
  let fields: Field[] = [];
  /** The runways, as two ends each, to tell a hangar which side the aircraft are on. */
  let strips: [LatLon, LatLon][] = [];
  let buildings: FaiBuilding[] = [], built = false;
  const solid = (colour: string, more: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color: colour, side: THREE.DoubleSide, ...more });
  const sheet = corrugated();
  const walls = ['#b9ad92', '#c6c8c6', '#8c9aa6', '#a99a80', '#d8d6cf', '#7f8f86'].map(c => solid(c, { map: sheet }));
  const roofs = [solid('#8a8f94', { map: sheet }), solid('#5d6a72', { map: sheet })];
  const roofColours = roofs.map(r => r.color.clone());
  const doors = solid('#8f8b80', { map: sheet }), frame = solid('#4c4f52'), dark = solid('#33302d'), timber = solid('#a9713e');
  const rust = solid('#8a5236', { map: sheet }), stone = solid('#8d857a'), tube = solid('#e4e4e0');
  const porch = solid('#d9762b', { emissive: '#e07a20', emissiveIntensity: 0 }); const flat = solid('#4f4a45'), concrete = solid('#b9b7b0');
  /** Light leaking round the hangar doors, and the lamps over them (wall packs): lit after dark. */
  const stripLit = solid('#ffe9c4', { emissive: '#ffd59a', emissiveIntensity: 0 }), packLit = solid('#fff4d8', { emissive: '#ffe2a8', emissiveIntensity: 0 });
  const glassLit = glazing(true);
  const glass = solid('#ffffff', { map: glazing(false), emissive: '#ffffff', emissiveMap: glassLit, emissiveIntensity: 0 });
  const speckle = picture(128, 128, g => {
    for (let i = 0; i < 128 * 128; i += 1) {
      const v = 214 + chance(i + 9) * 41;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(i % 128, Math.floor(i / 128), 1, 1);
    }
  });
  const asphalt = pavementRise(solid('#55575b', { map: speckle })), apronConcrete = varied(pavementRise(solid('#ffffff')), 0.16, 0.2);
  apronConcrete.color.setRGB(PAD_TONE, PAD_TONE, PAD_TONE * 0.97);
  /** The same surface laid over the ground round each pad, fading out over a few metres with a broken edge: the pad melts into the asphalt round it instead of ending in a hard line. */
  const padSkirt = varied(pavementRise(solid('#ffffff', { transparent: true, depthWrite: false })), 0.16, 0.2);
  padSkirt.color.copy(apronConcrete.color);
  // After dark the pads take on the warm wash of the apron round them (which is lit by distance from its floodlights), so that a lit apron does not run up to a black pad.
  for (const m of [apronConcrete, padSkirt]) { m.emissive.set('#2b1d10'); m.emissiveIntensity = 0; }
  // The traced lots (car parks and the paved ground between the stands) catch the same wash, less of it.
  asphalt.emissive.set('#241a0e');
  padSkirt.onBeforeCompile = (() => {
    const before = padSkirt.onBeforeCompile;
    return (shader, renderer) => {
      before.call(padSkirt, shader, renderer);
      shader.vertexShader = 'attribute float skirt;\nvarying float vSkirt;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSkirt = skirt;');
      shader.fragmentShader = `varying float vSkirt;\n${SKIRT_GLSL}\n` + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.a *= skirtAlpha(vSkirt, vGround);`);
    };
  })();
  padSkirt.customProgramCacheKey = (() => { const key = padSkirt.customProgramCacheKey(); return () => `${key}-skirt`; })();
  const lamp = new THREE.MeshBasicMaterial({ color: '#6b6558' });
  /** Sodium floodlights along the terminal: under the roof edge on the apron side, and under the kerbside canopy. */
  const ramp = createRampLight();
  let rampSpots: RampSpot[] = [], lite = false, brightness = 1;
  const flatColour = flat.color.clone();

  const painted = (text: string, colour: string) => new THREE.MeshLambertMaterial({ map: lettering(text, colour, null), transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });

  function hangar(out: Gather, b: FaiBuilding, y: number, n: number, airside: THREE.Vector3 = AIRSIDE, lights = false) {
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
      // Light shows at the meeting of the leaves and along the top of the doors after dark, and a wall pack burns over each side of them.
      const face = at(end, 0, 0).addScaledVector(u, end * 0.37);
      const seam = face.clone().addScaledVector(v, -0.18), seamEnd = face.clone().addScaledVector(v, 0.18);
      wall(out, stripLit, seam, seamEnd, y + 0.2, y + high - 0.1, 1);
      wall(out, stripLit, face.clone().addScaledVector(v, -span / 2), face.clone().addScaledVector(v, span / 2), y + high + 0.05, y + high + 0.35, 1);
      for (const s of [-1, 1]) {
        const pack = at(end, 0, eaves - 1.4).addScaledVector(u, end * 0.35).addScaledVector(v, s * (span / 2 + 1.2));
        block(out, frame, pack.clone().setY(y + eaves - 1.7), u, 0.5, 0.42, 0.3);
        block(out, packLit, pack.clone().setY(y + eaves - 1.95), u, 0.46, 0.38, 0.14);
        // Its pool on the apron in front: a small one, and only for the hangars of the airport itself.
        if (lights && rampSpots.length < 110) {
          const ahead = u.clone().multiplyScalar(end);
          rampSpots.push({ head: pack.clone().setY(y + eaves - 1.9), at: pack.clone().addScaledVector(ahead, 5).setY(y + 0.4), reach: [7, 7], turn: 0, power: 0.4 });
        }
      }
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
  function terminal(out: Gather, b: FaiBuilding, y: number) {
    const whole = outline(b.ring, y), hall = outline(b.hall!, y);
    const landward = (e: { facing: Corner }) => e.facing.dot(AIRSIDE) < -0.45;

    // The concourse and offices: a stone base, weathered metal, a band of windows upstairs.
    for (const e of whole.edges) {
      if (landward(e)) continue;
      wall(out, stone, e.from, e.to, y - 0.5, y + 1, 3);
      // Ground-floor glazing along the concourse: lit windows after dark.
      wall(out, glass, e.from, e.to, y + 1, y + 3.2, 4);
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
        // A line of light along the roof's front edge, under it.
        wall(out, stripLit, lip[3], lip[2], y + 11.32, y + 11.6, 1);
      } else {
        wall(out, rust, e.from, e.to, y + 10.4, y + 13.6, 4);
      }
    }
    lid(out, flat, hall.ring, y + 13.3);

    // The apron side: a floodlight under the roof edge every 18 m, each with its pool on the ramp and the stand lines in front.
    const airside = whole.edges.filter(e => !landward(e) && e.length > 14 && e.facing.dot(AIRSIDE) > 0.5);
    for (const e of airside) {
      const turn = Math.atan2(-e.along.z, e.along.x), n = Math.max(1, Math.round(e.length / 18));
      for (let k = 0; k < n && rampSpots.length < 70; k++) {
        const along = ((k + 0.5) / n) * e.length;
        const wall_ = e.from.clone().addScaledVector(e.along, along);
        rampSpots.push({
          head: wall_.clone().addScaledVector(e.facing, 0.7).setY(y + 10),
          at: wall_.clone().addScaledVector(e.facing, 10).setY(y + 0.45),
          reach: [(e.length / n) * 0.75, 15], turn, power: 0.9,
        });
      }
    }

    const land = hall.edges.filter(e => landward(e) && e.length > 9).sort((p, q) => q.length - p.length);
    for (const e of land) {
      // The kerbside canopy: a timber soffit on slanting rusted steel columns.
      const reach = 6.5;
      const top = [e.from.clone(), e.to.clone(), e.to.clone().addScaledVector(e.facing, reach), e.from.clone().addScaledVector(e.facing, reach)];
      out.face(timber, top.map(p => p.clone().setY(y + 4.6)), [[0, 0], [e.length / 4, 0], [e.length / 4, 2], [0, 2]]);
      out.face(dark, top.map(p => p.clone().setY(y + 5)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
      wall(out, rust, top[3], top[2], y + 4.6, y + 5);
      wall(out, stripLit, top[3], top[2], y + 4.3, y + 4.6, 1);
      for (let s = 2; s < e.length; s += 7) block(out, rust, e.from.clone().addScaledVector(e.along, s).addScaledVector(e.facing, reach - 0.5).setY(y), e.along, 0.4, 0.4, 7.4);
      // Lamps in the soffit, every 14 m, and a warm wash on the kerb and the road under them.
      const turnE = Math.atan2(-e.along.z, e.along.x), m = Math.max(1, Math.round(e.length / 14));
      for (let k = 0; k < m && rampSpots.length < 70; k++) {
        const under = e.from.clone().addScaledVector(e.along, ((k + 0.5) / m) * e.length).addScaledVector(e.facing, reach * 0.55);
        rampSpots.push({ head: under.clone().setY(y + 4.45), at: under.clone().addScaledVector(e.facing, 1.5).setY(y + 0.35), reach: [(e.length / m) * 0.8, 7.5], turn: turnE, power: 0.75 });
      }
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

    // The jet bridges are drawn by gates.ts, from the gate data, with the aircraft at them.

    // Laid on the ground, which slopes away from the terminal.
    const ground = (x: number, z: number) => { const [lat, lon] = latLon(new THREE.Vector3(x, 0, z)); return heightAt({ lat, lon }); };
    for (const lot of b.lots ?? []) draped(out, asphalt, outline(lot, y).ring, ground, 0.08);
    // The ramp's picture is painted the first time a ramp is drawn (it takes a few hundred milliseconds).
    if ((b.pads?.length ?? 0) > 0 && !apronConcrete.map) { apronConcrete.map = padSkirt.map = apronTexture(); apronConcrete.needsUpdate = padSkirt.needsUpdate = true; }
    for (const pad of b.pads ?? []) {
      const shape = outline(pad, y);
      draped(out, apronConcrete, shape.ring, ground, 0.07, 10, APRON_TILE_M);
      fringe(shape, ground);
    }
    carPark(out, b.rows ?? [], y);
  }

  /** The fade strips round the pads, gathered while the terminal is built and added with its meshes. */
  let fringes: THREE.Mesh[] = [];
  function fringe(shape: ReturnType<typeof outline>, ground: (x: number, z: number) => number | null) {
    const pts = skirtRing(shape.ring, shape.edges.map(e => e.facing), SKIRT_M);
    const p: number[] = [], uv: number[] = [], edge: number[] = [], index: number[] = [];
    const lift = 0.075;
    for (const v of pts) {
      const ix = v.x, iz = v.z, ox = v.x + v.ox, oz = v.z + v.oz;
      p.push(ix, (ground(ix, iz) ?? shape.ring[0].y) + lift, iz, ox, (ground(ox, oz) ?? shape.ring[0].y) + lift, oz);
      uv.push(ix / APRON_TILE_M, iz / APRON_TILE_M, ox / APRON_TILE_M, oz / APRON_TILE_M);
      edge.push(0, 1);
    }
    for (let i = 0; i < pts.length; i++) {
      const a = i * 2, b = ((i + 1) % pts.length) * 2;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('skirt', new THREE.Float32BufferAttribute(edge, 1));
    g.setIndex(index);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, padSkirt);
    mesh.renderOrder = 1;
    fringes.push(mesh);
  }

  /** The inverse of `local`, near the terminal: enough to ask whether a point is indoors. */
  const latLon = (p: Corner): [number, number] => {
    const at = buildings[0].ring[0], o = local({ lat: at[0], lon: at[1] });
    return [at[0] - (p.z - o.z) / 111320, at[1] + (p.x - o.x) / (111320 * Math.cos((at[0] * Math.PI) / 180))];
  };

  /** Cars in the rows the aerial picture shows, with lamp posts down every other one. */
  function carPark(out: Gather, rows: [number, number][][], y: number) {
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
    rampSpots = [];
    fringes = [];
    for (const [n, b] of buildings.entries()) {
      const y = heightAt({ lat: b.box[0], lon: b.box[1] });
      if (y === null) return false; // Elevation still loading.
      if (b.kind === 'terminal' && b.hall) terminal(out, b, y);
      else hangar(out, b, y, n, AIRSIDE, true);
    }
    faiGroup.add(...out.meshes(), ...fringes, ...ramp.build(rampSpots, lite));
    fringes = [];
    rampSpots = [];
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
  function plain(out: Gather, b: FaiBuilding, y: number, n: number) {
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
    // The ground under every stand and tank first: a half-built field would be built a second time over itself.
    const tankAt = field.tanks.map(([lat, lon]) => heightAt({ lat, lon })), fuelAt = field.fuel.map(([lat, lon]) => heightAt({ lat, lon }));
    if ([...tankAt, ...fuelAt].includes(null)) return false;
    // A field with a fuel stand but no buildings gathers nothing: add() with no argument is an error in three.js.
    for (const mesh of out.meshes()) field.group.add(mesh);
    for (const [k, [lat, lon, radius]] of field.tanks.entries()) {
      const y = tankAt[k]!;
      // A steel tank: a drum a little taller than it is wide (12 m at most), a paler top, standing on its ring wall.
      const high = Math.max(3.5, Math.min(12, radius * 1.4));
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, high, 16), tube);
      drum.position.copy(local({ lat, lon })).setY(y + high / 2 - 0.2);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.96, radius, 0.5, 16), stone);
      lid.position.copy(drum.position).setY(y + high - 0.1);
      field.group.add(drum, lid);
    }
    for (const [k, [lat, lon, heading]] of field.fuel.entries()) {
      const y = fuelAt[k]!;
      // The ground a metre and a half either side of the pad: along is towards the stand's front, across to its right.
      const h = (heading * Math.PI) / 180, cosLat = 111320 * Math.cos((lat * Math.PI) / 180);
      const groundAt = (along: number, across: number) => {
        const east = Math.sin(h) * along + Math.cos(h) * across, north = Math.cos(h) * along - Math.sin(h) * across;
        return heightAt({ lat: lat + north / 111320, lon: lon + east / cosLat }) ?? y;
      };
      field.group.add(...fuelStand(local({ lat, lon }).setY(y), heading, groundAt));
    }
    return true;
  }

  /** A self-serve avgas stand: a white tank on saddles over a concrete pad, a red dispenser, a blue sign on a post, and bollards. */
  function fuelStand(at: THREE.Vector3, heading: number, groundAt: (along: number, across: number) => number = () => at.y): THREE.Mesh[] {
    const h = (heading * Math.PI) / 180;
    // Its front looks toward the apron, heading degrees clockwise from north (x east, z south).
    const front = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h)), right = new THREE.Vector3(-front.z, 0, front.x);
    const turn = Math.atan2(front.x, front.z);
    let base = at.y;
    const spot = (along: number, across: number, up: number) => at.clone().addScaledVector(front, along).addScaledVector(right, across).setY(base + up);
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, p: THREE.Vector3) => {
      const out = new THREE.Mesh(g.rotateY(turn), m);
      out.position.copy(p);
      return out;
    };
    const under = [-2.3, 0, 2.3].flatMap(a => [-4, 0, 4].map(c => groundAt(a, c)));
    // (The drawn ground follows the elevation data by its own triangles, a decimetre or two off it: a little margin over, and a deep skirt under.)
    const padTop = Math.max(...under) + 0.25, padDepth = padTop - Math.min(...under) + 0.9;
    /** Where a post or bollard stands: on its own ground, at least at the pad's top. */
    const foot = (along: number, across: number) => Math.max(groundAt(along, across), padTop - 0.25);
    base = padTop - 0.2;
    const standing = (along: number, across: number, up: number) => spot(along, across, foot(along, across) - base + up);
    const bollard = new THREE.MeshLambertMaterial({ color: '#d9b21f' }), pump = new THREE.MeshLambertMaterial({ color: '#b3342b' }), board = new THREE.MeshLambertMaterial({ color: '#2b6fb5' });
    const parts = [
      // The pad is a slab that stands on the highest ground under it and reaches down to the lowest, so that a slope does not bury one edge or lift the other.
      mesh(new THREE.BoxGeometry(8, padDepth, 4.6), concrete, spot(0, 0, 0.2 - padDepth / 2)),
      // The tank lies across the pad on two saddles.
      mesh(new THREE.CylinderGeometry(0.95, 0.95, 4.8, 14).rotateZ(Math.PI / 2), tube, spot(-1, 0, 1.55)),
      mesh(new THREE.BoxGeometry(0.4, 0.7, 1.6), dark, spot(-1, -1.6, 0.55)),
      mesh(new THREE.BoxGeometry(0.4, 0.7, 1.6), dark, spot(-1, 1.6, 0.55)),
      // The dispenser and its hose reel, a little in front of the tank.
      mesh(new THREE.BoxGeometry(0.8, 1.7, 0.55), pump, spot(1.3, -1.8, 1.05)),
      mesh(new THREE.BoxGeometry(0.5, 0.4, 0.6), dark, spot(1.3, -1.8, 1.9)),
      // The sign: a blue board on a post by the road side of the pad.
      mesh(new THREE.BoxGeometry(0.12, 2.6, 0.12), frame, standing(-2.2, 3.2, 1.3)),
      mesh(new THREE.BoxGeometry(1.5, 0.9, 0.08), board, standing(-2.2, 3.2, 2.5)),
    ];
    for (const across of [-3.6, -1.2, 1.2, 3.6]) parts.push(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.9, 6), bollard, standing(2.5, across, 0.55)));
    return parts;
  }

  function clear() {
    for (const holder of [faiGroup, ...fields.map(f => f.group)]) {
      for (const child of [...holder.children]) {
        (child as THREE.Mesh).geometry.dispose();
        holder.remove(child);
      }
    }
    built = false;
    for (const f of fields) f.built = false;
  }

  return {
    group,
    clear,
    get waiting() { return 0; },
    /** The Low tier keeps a third of the terminal's lamp heads and draws no pools of light. */
    setLite(on: boolean) {
      if (on === lite) return;
      lite = on;
      ramp.set(brightness, lite);
      clear();
    },
    /** The other fields' buildings, and the runways (two ends each) that their hangars face. */
    loadFields(list: { id: string; buildings: FaiBuilding[]; fuel?: [number, number, number][]; tanks?: [number, number, number][] }[], runways: [LatLon, LatLon][]) {
      strips = runways;
      for (const f of fields) group.remove(f.group);
      fields = list.filter(f => f.buildings.length || f.fuel?.length).map(f => {
        // The middle of what it has: its buildings, else its fuel stand.
        const spots = f.buildings.length ? f.buildings.map(b => [b.box[0], b.box[1]]) : (f.fuel ?? []).map(p => [p[0], p[1]]);
        const sum = spots.reduce((t, b) => [t[0] + b[0], t[1] + b[1]], [0, 0]);
        const field: Field = { id: f.id, at: { lat: sum[0] / spots.length, lon: sum[1] / spots.length }, buildings: f.buildings, fuel: f.fuel ?? [], tanks: f.tanks ?? [], group: new THREE.Group(), built: false };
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
      porch.emissiveIntensity = night * 0.9;
      stripLit.emissiveIntensity = night * 0.85;
      packLit.emissiveIntensity = night;
      apronConcrete.emissiveIntensity = padSkirt.emissiveIntensity = night * (1 - snow * 0.3);
      asphalt.emissiveIntensity = night * 0.7;
      lamp.color.set(night > 0.3 ? '#ffd08a' : '#6b6558');
      roofs.forEach((r, i) => r.color.copy(roofColours[i]).lerp(new THREE.Color('#e9eef4'), snow * 0.9));
      brightness = daylight;
      ramp.set(brightness, lite);
      asphalt.color.set('#55575b').lerp(new THREE.Color('#c9d0d8'), snow * 0.6);
      apronConcrete.color.setRGB(PAD_TONE, PAD_TONE, PAD_TONE * 0.97).lerp(new THREE.Color(2.6, 2.7, 2.8), snow * 0.8);
      padSkirt.color.copy(apronConcrete.color);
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
    },
  };
}
