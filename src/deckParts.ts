import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Parts the 737 flight deck model draws too crudely, made here as smooth shapes: the control wheels ("yokes"), the window seals and
 * the seat belts. Everything is in the flight deck model's own space (metres, the nose toward -z, the pilots facing it).
 * Nothing here needs a picture: shapes, flat colours (vertex colours) and a shader hook or two.
 */

/** The hub of each control wheel: the pivot the model's roll animation turns it about (x is mirrored for the first officer). */
export const YOKE_PIVOT = { x: 0.4781, y: -0.1181, z: -0.3555 };

/** Adds a colour to every vertex of a geometry (the merged parts of a shape keep their own colours). */
function tint(geometry: THREE.BufferGeometry, colour: string): THREE.BufferGeometry {
  const c = new THREE.Color(colour), n = geometry.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geometry;
}

/** Every part must carry the same attributes to merge: drop what the others lack, and index them all alike. */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map(p => {
    const g = p.index ? p.toNonIndexed() : p;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name);
    return g;
  });
  return mergeGeometries(flat)!;
}

/** A capsule whose axis runs from `a` to `b`. */
function capsule(a: THREE.Vector3, b: THREE.Vector3, radius: number, colour: string): THREE.BufferGeometry {
  const length = a.distanceTo(b);
  const g = new THREE.CapsuleGeometry(radius, Math.max(0.0001, length - 2 * radius), 6, 16);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return tint(g, colour);
}

/**
 * A 737 control wheel about its hub at the origin (+z toward the pilot): a rounded "ram's horn" U of tube that sweeps out and up from the
 * hub to a grip on each side, a rounded hub block with the autopilot disconnect bar across its top, a lighter push-to-talk button under
 * each grip's thumb, and a boot where the column enters the hub. About 0.36 m across and 0.17 m tall, which is what the model's own one was.
 */
export function yokeGeometry(): THREE.BufferGeometry {
  const body = '#1b1c1f', grip = '#141517', accent = '#4b4e54', red = '#7a2823';
  const parts: THREE.BufferGeometry[] = [];
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.172, 0.078, 0.062), new THREE.Vector3(-0.183, 0.03, 0.054), new THREE.Vector3(-0.16, -0.002, 0.04),
    new THREE.Vector3(-0.108, -0.02, 0.022), new THREE.Vector3(-0.05, -0.026, 0.008), new THREE.Vector3(0, -0.028, 0.004),
    new THREE.Vector3(0.05, -0.026, 0.008), new THREE.Vector3(0.108, -0.02, 0.022), new THREE.Vector3(0.16, -0.002, 0.04),
    new THREE.Vector3(0.183, 0.03, 0.054), new THREE.Vector3(0.172, 0.078, 0.062),
  ], false, 'centripetal');
  parts.push(tint(new THREE.TubeGeometry(curve, 56, 0.0115, 14, false), body));
  for (const s of [-1, 1]) {
    // The grip: a fatter capsule over the top of each horn, leaning a little toward the pilot, with a push-to-talk button on its back.
    parts.push(capsule(new THREE.Vector3(s * 0.172, 0.082, 0.062), new THREE.Vector3(s * 0.182, 0.012, 0.053), 0.0185, grip));
    const button = new RoundedBoxGeometry(0.014, 0.022, 0.008, 2, 0.003);
    button.translate(s * 0.183, 0.05, 0.036);
    parts.push(tint(button, accent));
  }
  // The hub: a rounded block with the boot behind it, and the autopilot disconnect bar across the top of it.
  const hub = new RoundedBoxGeometry(0.09, 0.06, 0.07, 4, 0.02);
  hub.translate(0, -0.012, -0.004);
  parts.push(tint(hub, body));
  const boot = new THREE.CylinderGeometry(0.03, 0.036, 0.06, 20);
  boot.rotateX(Math.PI / 2);
  boot.translate(0, -0.012, -0.062);
  parts.push(tint(boot, grip));
  const bar = new RoundedBoxGeometry(0.07, 0.012, 0.016, 2, 0.005);
  bar.translate(0, 0.024, 0.02);
  parts.push(tint(bar, red));
  // A small flat display plate on the hub's face, where a control wheel carries its trim and autopilot switches.
  const plate = new RoundedBoxGeometry(0.052, 0.026, 0.006, 2, 0.002);
  plate.translate(0, -0.012, 0.034);
  parts.push(tint(plate, accent));
  return merge(parts);
}

/**
 * Rubber window seals: along the edge of every window pane, a dark half-round bead, lying just in front of the pane's own edge and
 * its frame, so that each window is seen as a glazed opening set in a gasket (the model's panes end in a raw edge against the lining).
 * `panes` are the panes' geometry in the deck model's space; `inside` is a point in the cabin (which side the seal stands to).
 */
export function windowSeals(panes: readonly THREE.BufferGeometry[], inside = new THREE.Vector3(0, 0.1, 0.5)): THREE.BufferGeometry | null {
  const key = (v: THREE.Vector3) => `${Math.round(v.x * 2000)},${Math.round(v.y * 2000)},${Math.round(v.z * 2000)}`;
  const count = new Map<string, number>();
  const edges: { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3 }[] = [];
  const corner = (g: THREE.BufferGeometry, index: number) => new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), index);
  for (const g of panes) {
    const n = g.index ? g.index.count : g.getAttribute('position').count;
    for (let i = 0; i + 2 < n; i += 3) {
      const v = [0, 1, 2].map(k => corner(g, g.index ? g.index.getX(i + k) : i + k));
      for (let k = 0; k < 3; k++) {
        const a = v[k], b = v[(k + 1) % 3], c = v[(k + 2) % 3];
        const id = [key(a), key(b)].sort().join('|');
        count.set(id, (count.get(id) ?? 0) + 1);
        edges.push({ a, b, c });
      }
    }
  }
  // An edge that only one triangle has is the pane's outline.
  const outline = edges.filter(e => count.get([key(e.a), key(e.b)].sort().join('|')) === 1 && e.a.distanceTo(e.b) > 0.004);
  if (!outline.length) return null;
  const position: number[] = [];
  const quad = (p: THREE.Vector3[]) => position.push(...p[0].toArray(), ...p[1].toArray(), ...p[2].toArray(), ...p[0].toArray(), ...p[2].toArray(), ...p[3].toArray());
  for (const { a, b, c } of outline) {
    const along = b.clone().sub(a), n = new THREE.Vector3().crossVectors(along, c.clone().sub(a)).normalize();
    // The pane's normal, to the cabin side; the outward direction in the plane, away from the triangle.
    if (n.dot(inside.clone().sub(a)) < 0) n.negate();
    const out = new THREE.Vector3().crossVectors(along, n).normalize();
    if (out.dot(c.clone().sub(a)) > 0) out.negate();
    // Four rows of the bead's profile, from the glass's edge out over the frame: inset 3 mm on the glass, up to 8 mm proud at 9 mm out, and down to the lining at 26 mm.
    const row = (across: number, height: number) => [a.clone().addScaledVector(out, across).addScaledVector(n, height), b.clone().addScaledVector(out, across).addScaledVector(n, height)];
    const profile = [row(-0.003, 0.0005), row(0.002, 0.0055), row(0.009, 0.008), row(0.017, 0.0055), row(0.026, 0.0005)];
    for (let k = 0; k + 1 < profile.length; k++) quad([profile[k][0], profile[k][1], profile[k + 1][1], profile[k + 1][0]]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Push decal geometry toward the viewer: the depth buffer here is logarithmic, which ignores polygon offsets, so a decal laid over its
 * panel on the same surface flickers wherever their depths tie (the white speckle along the overhead's edges). `lift` metres along the
 * face's own normal, turned to face `eye`, settles it. Returns the same geometry.
 */
export function liftDecal(geometry: THREE.BufferGeometry, eye: THREE.Vector3, lift = 0.0006): THREE.BufferGeometry {
  const p = geometry.getAttribute('position'), n = geometry.getAttribute('normal');
  if (!n) return geometry;
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    w.fromBufferAttribute(n, i);
    if (w.lengthSq() < 0.5) continue;
    if (w.dot(eye.clone().sub(v)) < 0) w.negate();
    p.setXYZ(i, v.x + w.x * lift, v.y + w.y * lift, v.z + w.z * lift);
  }
  p.needsUpdate = true;
  geometry.computeBoundingSphere();
  return geometry;
}
