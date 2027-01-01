import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pose, type Step, type Values } from './rig';

/**
 * Detail under and around the 737's spoiler panels. The model's panels are thin plates with nothing
 * under them: raised, they show the wing skin. On the real aircraft each panel lies in a well in the
 * wing (its floor painted in green primer), hinges on brackets along its front edge, is held by a
 * hydraulic actuator and has ribs on its underside. Those parts are built here from the model's own
 * panels, so they follow wherever the panel and the wing are.
 */

export interface PanelFrame {
  /** A point on the hinge, at the top of the panel's front edge. */
  origin: THREE.Vector3;
  /** Along the hinge, across the panel (towards the chord's rear) and out of the panel's top face. */
  a: THREE.Vector3; c: THREE.Vector3; n: THREE.Vector3;
  /** Thickness: the panel's bottom face, as a distance below the top face (negative). */
  hMin: number;
  /** The front and rear edges: their distance along the chord from the hinge, and the span they cover. */
  wFront: number; wRear: number;
  front: [number, number]; rear: [number, number];
}

/** The panel's own frame of reference, from its triangles and the hinge the model turns it about. */
export function panelFrame(geometry: THREE.BufferGeometry, hinge: THREE.Vector3, axis: THREE.Vector3): PanelFrame {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const a = axis.clone().normalize();
  const at = (i: number, v: THREE.Vector3) => v.fromBufferAttribute(pos, index ? index.getX(i) : i);
  // The top face is the big triangles facing up: the others are the edges and the hollow.
  const sum = new THREE.Vector3(), v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), cross = new THREE.Vector3();
  for (let i = 0; i + 2 < count; i += 3) {
    at(i, v0); at(i + 1, v1); at(i + 2, v2);
    cross.crossVectors(v1.clone().sub(v0), v2.clone().sub(v0));
    if (cross.y < 0) cross.negate();
    // Area-weighted, counting only what faces roughly upwards.
    if (cross.y > 0.7 * cross.length()) sum.add(cross);
  }
  if (sum.lengthSq() === 0) sum.set(0, 1, 0);
  const n = sum.sub(a.clone().multiplyScalar(sum.dot(a))).normalize();
  // Aft is +z in the model.
  const c = new THREE.Vector3().crossVectors(n, a).normalize();
  // Turning both the span and chord round together keeps the top face's normal as it was.
  if (c.z < 0) { c.negate(); a.negate(); }
  n.crossVectors(a, c);
  const points: [number, number, number][] = [];
  const v = new THREE.Vector3();
  let hMax = -Infinity, hMin = Infinity, wMin = Infinity, wMax = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(hinge);
    const p: [number, number, number] = [v.dot(a), v.dot(c), v.dot(n)];
    points.push(p);
    hMax = Math.max(hMax, p[2]); hMin = Math.min(hMin, p[2]);
    wMin = Math.min(wMin, p[1]); wMax = Math.max(wMax, p[1]);
  }
  const edge = (w: number, side: 1 | -1): [number, number] => {
    let lo = Infinity, hi = -Infinity;
    for (const [u, pw] of points) if (side * (pw - w) <= 0.04 && side * (pw - w) >= -0.0001) { lo = Math.min(lo, u); hi = Math.max(hi, u); }
    return [lo, hi];
  };
  // The hinge is the top of the front edge: measure heights down from it.
  const origin = hinge.clone().addScaledVector(n, hMax).addScaledVector(c, wMin);
  return { origin, a, c, n, hMin: hMin - hMax, wFront: 0, wRear: wMax - wMin,
    front: edge(wMin, 1).map(u => u) as [number, number], rear: edge(wMax, -1) as [number, number] };
}

/** Whether a panel's footprint is a sane, non-degenerate four-sided shape. */
export function footprintOk(f: PanelFrame): boolean {
  return f.wRear > 0.15 && f.front[1] - f.front[0] > 0.3 && f.rear[1] - f.rear[0] > 0.3 && f.hMin < -0.005 && f.hMin > -0.4;
}

/** A point of the panel: s runs along the span from 0 to 1, t from the hinge (0) to the trailing edge (1), h is the height above the top face. */
export function panelPoint(f: PanelFrame, s: number, t: number, h: number, out = new THREE.Vector3()): THREE.Vector3 {
  const lerp = (x: number, y: number, k: number) => x + (y - x) * k;
  const u = lerp(lerp(f.front[0], f.front[1], s), lerp(f.rear[0], f.rear[1], s), t);
  return out.copy(f.origin).addScaledVector(f.a, u).addScaledVector(f.c, t * f.wRear).addScaledVector(f.n, h);
}

/** Adds a closed box, given its two opposite corners in the panel's (s, t, h) terms, to a list of triangles. */
function box(f: PanelFrame, s0: number, s1: number, t0: number, t1: number, h0: number, h1: number, out: number[]) {
  const p = (s: number, t: number, h: number) => panelPoint(f, s, t, h).toArray();
  const quad = (a: number[], b: number[], c: number[], d: number[]) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const c = [
    p(s0, t0, h0), p(s1, t0, h0), p(s1, t1, h0), p(s0, t1, h0),
    p(s0, t0, h1), p(s1, t0, h1), p(s1, t1, h1), p(s0, t1, h1),
  ];
  quad(c[3], c[2], c[1], c[0]);
  quad(c[4], c[5], c[6], c[7]);
  quad(c[0], c[1], c[5], c[4]);
  quad(c[1], c[2], c[6], c[5]);
  quad(c[2], c[3], c[7], c[6]);
  quad(c[3], c[0], c[4], c[7]);
}

function toGeometry(flat: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
  g.computeVertexNormals();
  return g;
}

/** A thin upright plate between two lines, for a rib: each line is a list of points. */
function plate(lower: THREE.Vector3[], upper: THREE.Vector3[], out: number[]) {
  for (let i = 0; i + 1 < lower.length; i++) {
    const a = lower[i], b = lower[i + 1], c = upper[i + 1], d = upper[i];
    out.push(...a.toArray(), ...b.toArray(), ...c.toArray(), ...a.toArray(), ...c.toArray(), ...d.toArray());
  }
}

/** How deep the well floor is sought and kept, in metres below the panel's underside. */
const FLOOR_MIN = 0.012, FLOOR_MAX = 0.09;
const GRID = 3;

/** Height of the surface under a point of a panel: the first thing below the panel's underside, kept within a sensible depth. */
export type Floor = (x: number, y: number, z: number) => number | null;

export interface WellParts {
  /** What stays with the wing: the well's floor, walls, ribs and brackets. */
  well: THREE.BufferGeometry;
  /** What moves with the panel: its underside, ribs and hinge lugs. */
  under: THREE.BufferGeometry;
  /** Where the actuator is fixed on the well floor, and where it holds the panel (both in the wing's rest frame). */
  foot: THREE.Vector3; head: THREE.Vector3;
}

export function wellParts(f: PanelFrame, floor: Floor): WellParts {
  const well: number[] = [], under: number[] = [];
  const inset = 0.012;
  const lo = inset / Math.max(0.3, f.front[1] - f.front[0]), lot = inset / f.wRear;
  // The well's floor, a grid following the surface found under the panel.
  const grid: THREE.Vector3[][] = [];
  for (let i = 0; i <= GRID; i++) {
    const row: THREE.Vector3[] = [];
    for (let j = 0; j <= GRID; j++) {
      const s = lo + (1 - 2 * lo) * (i / GRID), t = lot + (1 - 2 * lot) * (j / GRID);
      const top = panelPoint(f, s, t, f.hMin - FLOOR_MIN);
      const found = floor(top.x, top.y, top.z);
      // At the front the wing's skin rises over the well's lip: the floor is never shallower or deeper than this.
      const y = Math.min(top.y, Math.max(top.y - (FLOOR_MAX - FLOOR_MIN), found ?? top.y - 0.04)) + 0.003;
      row.push(new THREE.Vector3(top.x, y, top.z));
    }
    grid.push(row);
  }
  const floorAt = (s: number, t: number) => {
    const gi = Math.min(GRID - 1e-6, Math.max(0, (s - lo) / (1 - 2 * lo) * GRID)), gj = Math.min(GRID - 1e-6, Math.max(0, (t - lot) / (1 - 2 * lot) * GRID));
    const i = Math.floor(gi), j = Math.floor(gj), fi = gi - i, fj = gj - j;
    const p00 = grid[i][j], p10 = grid[i + 1][j], p01 = grid[i][j + 1], p11 = grid[i + 1][j + 1];
    return new THREE.Vector3().copy(p00).multiplyScalar((1 - fi) * (1 - fj)).addScaledVector(p10, fi * (1 - fj)).addScaledVector(p01, (1 - fi) * fj).addScaledVector(p11, fi * fj);
  };
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
      well.push(...a.toArray(), ...d.toArray(), ...c.toArray(), ...a.toArray(), ...c.toArray(), ...b.toArray());
    }
  }
  // Walls round the edge, from the panel's underside down to the floor.
  const rim = (s: number, t: number) => panelPoint(f, s, t, f.hMin - 0.004);
  const edges: [number, number, number, number][] = [[lo, lot, 1 - lo, lot], [1 - lo, lot, 1 - lo, 1 - lot], [1 - lo, 1 - lot, lo, 1 - lot], [lo, 1 - lot, lo, lot]];
  for (const [s0, t0, s1, t1] of edges) {
    const low: THREE.Vector3[] = [], high: THREE.Vector3[] = [];
    for (let k = 0; k <= GRID; k++) {
      const s = s0 + (s1 - s0) * k / GRID, t = t0 + (t1 - t0) * k / GRID;
      low.push(floorAt(s, t));
      high.push(rim(s, t));
    }
    plate(low, high, well);
  }
  // Two ribs across the well, standing from the floor nearly to the panel's underside.
  for (const s of [0.22, 0.78]) {
    const low: THREE.Vector3[] = [], high: THREE.Vector3[] = [];
    for (let k = 0; k <= GRID; k++) {
      const t = lot + (1 - 2 * lot) * k / GRID;
      low.push(floorAt(s, t));
      high.push(panelPoint(f, s, t, f.hMin - 0.012));
    }
    plate(low, high, well);
  }
  // Hinge brackets on the floor, just behind the front edge, and the actuator's mounting block.
  const bracket = (s: number) => {
    const foot = floorAt(s, 0.09);
    const h = (foot.clone().sub(f.origin).dot(f.n)) - 0.002;
    box(f, s - 0.025, s + 0.025, 0.07, 0.13, h, f.hMin - 0.006, well);
  };
  for (const s of [0.12, 0.5, 0.88]) bracket(s);
  const foot = floorAt(0.5, 0.84), head = panelPoint(f, 0.5, 0.5, f.hMin - 0.004);
  {
    const h = foot.clone().sub(f.origin).dot(f.n) - 0.002;
    box(f, 0.45, 0.55, 0.8, 0.9, h, h + 0.03, well);
  }
  // The underside: a plate with two ribs along the chord, one across, and lugs for the hinge and the actuator.
  const flat = (s0: number, s1: number, t0: number, t1: number, h: number) => {
    const a = panelPoint(f, s0, t0, h), b = panelPoint(f, s1, t0, h), c = panelPoint(f, s1, t1, h), d = panelPoint(f, s0, t1, h);
    under.push(...a.toArray(), ...c.toArray(), ...b.toArray(), ...a.toArray(), ...d.toArray(), ...c.toArray());
  };
  flat(0.01, 0.99, 0.01, 0.99, f.hMin - 0.0015);
  for (const s of [0.3, 0.7]) {
    const low: THREE.Vector3[] = [], high: THREE.Vector3[] = [];
    for (let k = 0; k <= 1; k++) {
      low.push(panelPoint(f, s, 0.06 + 0.88 * k, f.hMin - 0.03));
      high.push(panelPoint(f, s, 0.06 + 0.88 * k, f.hMin));
    }
    plate(low, high, under);
  }
  plate([panelPoint(f, 0.05, 0.5, f.hMin - 0.025), panelPoint(f, 0.95, 0.5, f.hMin - 0.025)], [panelPoint(f, 0.05, 0.5, f.hMin), panelPoint(f, 0.95, 0.5, f.hMin)], under);
  for (const s of [0.12, 0.5, 0.88]) box(f, s - 0.02, s + 0.02, 0.01, 0.05, f.hMin - 0.04, f.hMin, under);
  box(f, 0.47, 0.53, 0.46, 0.54, f.hMin - 0.03, f.hMin, under);
  return { well: toGeometry(well), under: toGeometry(under), foot, head };
}

/** The colours: green primer on the wing's side (the real wells are painted so), a paler grey under the panel. */
function materials(envMap: THREE.Texture | null) {
  const make = (color: string, rough: number, metal: number) =>
    new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: THREE.DoubleSide, envMap, envMapIntensity: 0.25 });
  return { well: make('#59644a', 0.85, 0.1), under: make('#878d93', 0.7, 0.25), rod: make('#9aa0a6', 0.35, 0.85) };
}

export interface Wells {
  /** Moves the actuators with the panels: call each frame with the animation values. */
  update(values: Values): void;
  /** How many panels were built. */
  panels: number;
}

const SPOILER = /^controls\/flight\/spoiler-\d+$/;

/**
 * Adds the wells, undersides and actuators to a loaded 737 (the nodes at the top of `scene` that carry `userData.anim`).
 * The parts belong to the scene so that its rig moves them: what is fixed to the wing bends with it, what is
 * fixed to a panel turns with it.
 */
export function addSpoilerWells(scene: THREE.Object3D, envMap: THREE.Texture | null, detailed = true): Wells {
  scene.updateMatrixWorld(true);
  const panels = scene.children.filter(node => (node.userData.anim as Step[] | undefined)?.some(s => SPOILER.test(s.v)) && (node as THREE.Mesh).isMesh) as THREE.Mesh[];
  const others = scene.children.filter(node => !panels.includes(node as THREE.Mesh));
  const caster = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const floor: Floor = (x, y, z) => {
    caster.set(new THREE.Vector3(x, y, z), down);
    caster.far = FLOOR_MAX;
    const hit = caster.intersectObjects(others, true)[0];
    return hit ? hit.point.y : null;
  };
  const mat = materials(envMap);
  const groups = new Map<string, { flex: Step[]; wells: THREE.BufferGeometry[] }>();
  const moving: { panel: Step[]; flex: Step[]; foot: THREE.Vector3; head: THREE.Vector3; rod: THREE.Mesh | null; last: string; home: THREE.Object3D }[] = [];
  let built = 0;
  const still = new THREE.Object3D();
  scene.add(still);
  const rest = new THREE.Matrix4();
  for (const panel of panels) {
    const steps = panel.userData.anim as Step[];
    const move = steps.find(s => SPOILER.test(s.v))!;
    const flex = steps.filter(s => s !== move);
    const frame = panelFrame(panel.geometry, new THREE.Vector3(...move.p!), new THREE.Vector3(...move.a));
    if (!footprintOk(frame)) continue;
    const parts = wellParts(frame, floor);
    built++;
    // The underside moves exactly as the panel does.
    const under = new THREE.Mesh(parts.under, mat.under);
    under.userData = { anim: steps, axis: [1, 0, 0] };
    under.name = `spoiler-under-${move.v.slice(-2).replace('-', '')}`;
    under.receiveShadow = true;
    scene.add(under);
    // The well stays with the wing, bending as it does: wells that bend alike are one mesh.
    const key = JSON.stringify(flex);
    (groups.get(key) ?? groups.set(key, { flex, wells: [] }).get(key)!).wells.push(parts.well);
    let rod: THREE.Mesh | null = null;
    if (detailed) {
      const g = new THREE.CylinderGeometry(0.011, 0.024, 1, 8, 1, false);
      rod = new THREE.Mesh(g, mat.rod);
      rod.frustumCulled = false;
    }
    moving.push({ panel: [move], flex, foot: parts.foot, head: parts.head, rod, last: '', home: still });
  }
  // One mesh for each way the wing bends; the parts that hold the rods stay in the same frames.
  const homes = new Map<string, THREE.Object3D>();
  for (const [key, { flex, wells }] of groups) {
    const merged = mergeGeometries(wells)!;
    const mesh = new THREE.Mesh(merged, mat.well);
    mesh.name = 'spoiler-wells';
    mesh.receiveShadow = true;
    mesh.userData = { axis: [1, 0, 0], ...(flex.length ? { anim: flex } : {}) };
    scene.add(mesh);
    homes.set(key, mesh);
  }
  for (const m of moving) {
    const home = homes.get(JSON.stringify(m.flex)) ?? still;
    m.home = home;
    if (m.rod) home.add(m.rod);
  }
  const head = new THREE.Vector3(), dir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  return {
    panels: built,
    update(values) {
      for (const m of moving) {
        if (!m.rod) continue;
        const angle = (values[m.panel[0].v] ?? 0).toFixed(3);
        if (angle === m.last) continue;
        m.last = angle;
        pose(rest, m.panel, values);
        head.copy(m.head).applyMatrix4(rest);
        dir.subVectors(head, m.foot);
        const length = dir.length();
        m.rod.position.copy(m.foot).addScaledVector(dir, 0.5);
        m.rod.quaternion.setFromUnitVectors(up, dir.divideScalar(length || 1));
        m.rod.scale.set(1, length, 1);
      }
    },
  };
}
