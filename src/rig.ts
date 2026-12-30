import * as THREE from 'three';

/**
 * One movement of a part, as the FlightGear model describes it: turning about a
 * hinge, sliding, or spinning, by an amount set by a named property.
 */
export interface Step {
  k: 'r' | 't' | 's';
  v: string;
  /** Degrees, metres or revolutions per minute for each unit of the property. */
  f: number;
  o: number;
  tab?: [number, number][];
  /** A point on the hinge, and the direction of the hinge or slide. */
  p?: [number, number, number];
  a: [number, number, number];
}

export type Values = Record<string, number>;

export function amount(step: Step, value: number): number {
  const { tab } = step;
  if (!tab) return value * step.f + step.o;
  if (value <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    const [x0, y0] = tab[i - 1], [x1, y1] = tab[i];
    if (value <= x1) return y0 + ((y1 - y0) * (value - x0)) / (x1 - x0 || 1);
  }
  return tab[tab.length - 1][1];
}

const one = new THREE.Matrix4(), shift = new THREE.Matrix4(), axis = new THREE.Vector3();

/** Sets `out` to the combined movement. `turned` holds how far each spinning step has gone, in degrees. */
export function pose(out: THREE.Matrix4, steps: Step[], values: Values, turned: number[] = []): THREE.Matrix4 {
  out.identity();
  steps.forEach((step, i) => {
    axis.set(...step.a);
    if (step.k === 't') {
      const d = amount(step, values[step.v] ?? 0);
      one.makeTranslation(axis.x * d, axis.y * d, axis.z * d);
    } else {
      const deg = step.k === 's' ? (turned[i] ?? 0) : amount(step, values[step.v] ?? 0);
      const [x, y, z] = step.p!;
      one.makeRotationAxis(axis, THREE.MathUtils.degToRad(deg));
      one.premultiply(shift.makeTranslation(x, y, z)).multiply(shift.makeTranslation(-x, -y, -z));
    }
    // The first movement listed carries all those after it.
    out.multiply(one);
  });
  return out;
}

/** Drives every animated node of a loaded model. */
export function rig(root: THREE.Object3D) {
  const parts = root.children
    .filter(node => node.userData.anim)
    .map(node => {
      node.matrixAutoUpdate = false;
      return { node, steps: node.userData.anim as Step[], turned: [] as number[], last: '' };
    });
  return (values: Values, dt: number) => {
    for (const part of parts) {
      const key = part.steps.map((step, i) => {
        if (step.k !== 's') return (values[step.v] ?? 0).toFixed(4);
        part.turned[i] = ((part.turned[i] ?? 0) + (values[step.v] ?? 0) * step.f * 6 * dt) % 360;
        return part.turned[i].toFixed(1);
      }).join();
      if (key === part.last) continue;
      part.last = key;
      pose(part.node.matrix, part.steps, values, part.turned);
      part.node.matrixWorldNeedsUpdate = true;
    }
  };
}
