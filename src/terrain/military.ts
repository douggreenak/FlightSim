import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';

export type Kind = 'fighter' | 'tanker' | 'helicopter';

/** The two military fields, whose ramps hold no light aircraft. */
const BASES: { at: LatLon; reachNm: number; air: 'force' | 'army' }[] = [
  { at: { lat: 64.665, lon: -147.1 }, reachNm: 2.5, air: 'force' }, // Eielson Air Force Base.
  { at: { lat: 64.8375, lon: -147.614 }, reachNm: 1.5, air: 'army' }, // Ladd Field, Fort Wainwright.
];

export const baseAt = (p: LatLon) => BASES.find(b => distanceNm(b.at, p) < b.reachNm)?.air ?? null;

const TANKERS = 8, APART_M: Record<Kind, number> = { tanker: 62, fighter: 26, helicopter: 26 };

export interface Spot extends LatLon {
  angle: number;
  /** Whether an airliner-sized aircraft would fit on the apron here. */
  roomy?: boolean;
  /** Which apron, row and place along the row this is: what decides if a light aircraft stands here. */
  group?: number;
  row?: number;
  col?: number;
}

/** Chooses which of an apron's places are taken at a military field, and by what. */
export function parkMilitary<S extends Spot>(spots: S[], random: () => number): { spot: S; kind: Kind }[] {
  const taken: { spot: S; kind: Kind }[] = [];
  const clear = (s: S, kind: Kind) => taken.every(t => distanceNm(t.spot, s) * 1852 >= (APART_M[kind] + APART_M[t.kind]) / 2);
  // Tankers first, as they need the room.
  for (const spot of spots) {
    if (taken.length >= TANKERS) break;
    if (spot.roomy && baseAt(spot) === 'force' && clear(spot, 'tanker')) taken.push({ spot, kind: 'tanker' });
  }
  for (const spot of spots) {
    const base = baseAt(spot);
    if (!base || random() > 0.3) continue;
    const kind: Kind = base === 'force' ? 'fighter' : 'helicopter';
    if (clear(spot, kind)) taken.push({ spot, kind });
  }
  return taken;
}

const box = (w: number, h: number, l: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, l).translate(x, y, z).toNonIndexed();
/** A flat slab the shape of an outline seen from above, given as (x, z) points. */
function plate(outline: [number, number][], thick: number, y: number) {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  // Drawn in x-y, then laid flat: the outline's y becomes z.
  return new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, y + thick / 2, 0);
}
/** Both sides of a wing from the outline of one. */
const pair = (outline: [number, number][], thick: number, y: number) =>
  [plate(outline, thick, y), plate(outline.map(([x, z]): [number, number] => [-x, z]).reverse(), thick, y)];
const tube = (front: number, back: number, l: number, x: number, y: number, z: number, sides = 10) =>
  new THREE.CylinderGeometry(front, back, l, sides).rotateX(-Math.PI / 2).translate(x, y, z).toNonIndexed();

/** Low-polygon aircraft, noses north, standing on the ground at height nought. */
export function militaryShapes(): Record<Kind, THREE.BufferGeometry> {
  // A stealth fighter of about 15.7 m, spanning 10.7 m.
  const fighter = mergeGeometries([
    plate([[0, -8], [1.5, -3.5], [2.1, 5.6], [-2.1, 5.6], [-1.5, -3.5]], 1.1, 1.9),
    ...pair([[1.8, -1.4], [5.35, 2.2], [5.35, 3.4], [1.8, 3.9]], 0.2, 1.9),
    ...pair([[1.6, 4.3], [3.6, 6.4], [3.6, 7.4], [1.6, 7]], 0.15, 1.85),
    ...[-1, 1].map(s => box(0.14, 2.3, 1.9, 0, 0, 0).rotateZ(-s * 0.42).translate(s * 2, 3.4, 4.8)),
    tube(0.55, 0.45, 2.2, 0, 1.9, 6.4),
    tube(0.3, 0.6, 2.4, 0, 2.6, -3.3, 8),
    ...[[0, -5.2], [-1.6, 1.4], [1.6, 1.4]].map(([x, z]) => box(0.3, 1.4, 0.5, x, 0.7, z)),
  ])!;
  // A four-engined tanker of 41 m, spanning 40 m.
  const tanker = mergeGeometries([
    tube(1.9, 1.9, 30, 0, 4.6, -1),
    tube(0.3, 1.9, 5, 0, 4.6, -18.5),
    tube(1.9, 0.4, 7, 0, 5, 17.5),
    ...pair([[1.5, -6], [20, 6.5], [20, 8.3], [1.5, 2]], 0.4, 3.9),
    ...pair([[0.8, 15], [7.4, 19.5], [7.4, 20.8], [0.8, 19]], 0.25, 5.4),
    box(0.35, 7, 3.6, 0, 0, 0).rotateX(0.35).translate(0, 9.3, 18.4),
    ...[-12.5, -7, 7, 12.5].map(x => tube(0.95, 0.75, 3.6, x, 2.9, Math.abs(x) * 0.66 - 5.6)),
    // The boom it refuels with, stowed under the tail.
    tube(0.18, 0.18, 8, 0, 3, 16.5, 6),
    ...[[0, -13], [-3, 1], [3, 1]].map(([x, z]) => box(0.5, 2.8, 1.1, x, 1.4, z)),
  ])!;
  // A utility helicopter with a 16 m rotor.
  const helicopter = mergeGeometries([
    box(2.3, 1.8, 6, 0, 1.9, -0.6),
    tube(0.55, 1.1, 2, 0, 1.75, -4.4, 8),
    tube(0.75, 0.28, 7.6, 0, 2.3, 6, 8),
    box(0.2, 2.6, 1.3, 0, 3.3, 9.6),
    box(4, 0.14, 0.9, 0, 2.1, 9.2),
    box(1.5, 0.8, 3, 0, 3.2, 0),
    box(0.35, 0.8, 0.35, 0, 3.9, -0.3),
    ...[0.3, 0.3 + Math.PI / 2].map(a => box(16.3, 0.07, 0.55, 0, 0, 0).rotateY(a).translate(0, 4.3, -0.3)),
    ...[0.5, 0.5 + Math.PI / 2].map(a => box(0.06, 3.2, 0.25, 0, 0, 0).rotateX(a).translate(0.25, 3.7, 9.8)),
    ...[[-1.3, -2.2], [1.3, -2.2], [0, 8.6]].map(([x, z]) => box(0.3, 1.1, 0.7, x, 0.55, z)),
  ])!;
  return { fighter, tanker, helicopter };
}
