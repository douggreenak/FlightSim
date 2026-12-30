import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { cessnaValues, jetValues, type Motion } from '../src/motion';
import { pose, type Step, type Values } from '../src/rig';
import { groundSpoilers, spoilerAngles } from '../src/sim/spoilers';

/** Reads the vertices and movements of each animated node of a converted model. */
async function model(name: string) {
  const file = await readFile(`public/models/${name}.glb`);
  const length = file.readUInt32LE(12);
  const gltf = JSON.parse(file.subarray(20, 20 + length).toString());
  const data = file.subarray(28 + length);
  return (gltf.nodes as any[]).filter(n => n.extras.anim).map(n => {
    const points = (gltf.meshes[n.mesh].primitives as any[]).flatMap(p => {
      const accessor = gltf.accessors[p.attributes.POSITION], view = gltf.bufferViews[accessor.bufferView];
      return Array.from({ length: accessor.count }, (_, i) =>
        new THREE.Vector3(...[0, 4, 8].map(k => data.readFloatLE(view.byteOffset + i * 12 + k)) as [number, number, number]));
    });
    return { steps: n.extras.anim as Step[], points: points as THREE.Vector3[] };
  });
}
type Node = Awaited<ReturnType<typeof model>>[number];

const rest: Motion = {
  aileron: 0, elevator: 0, rudder: 0, flaps: 0, flapLever: 0, speedbrake: 0, groundSpoilers: 0, speedbrakeLever: 0, gearLever: 1,
  gear: 1, throttle: 0, mixture: 1, trim: 0, reverser: 0, rpm: 0, fuelLbs: 240, clock: 14, flex: 0, dt: 0,
};

/** The average movement of the rearmost points of the parts driven by a property, on one side. */
function moved(nodes: Node[], property: string, values: Values, still: Values, side = 0) {
  const total = new THREE.Vector3();
  let count = 0;
  const m = new THREE.Matrix4(), r = new THREE.Matrix4();
  for (const node of nodes.filter((n: Node) => n.steps.some(s => s.v === property))) {
    const mine = node.points.filter(p => !side || Math.sign(p.x) === side);
    if (!mine.length) continue;
    const back = Math.max(...mine.map(p => p.z));
    pose(m, node.steps, values);
    pose(r, node.steps, still);
    // The rearmost quarter metre shows which way the trailing edge went.
    for (const p of mine.filter(p => p.z > back - 0.25)) {
      total.add(p.clone().applyMatrix4(m).sub(p.clone().applyMatrix4(r)));
      count++;
    }
  }
  expect(count, property).toBeGreaterThan(0);
  return total.divideScalar(count);
}

describe.each([['c172', cessnaValues], ['max', jetValues]] as const)('%s surfaces', (name, values) => {
  let nodes: Node[];
  beforeAll(async () => { nodes = await model(name); });
  const still = values(rest);
  const jet = name === 'max';
  const prop = {
    left: jet ? 'sim/multiplay/generic/float[7]' : 'surface-positions/left-aileron-pos-norm',
    right: jet ? 'sim/multiplay/generic/float[8]' : 'surface-positions/right-aileron-pos-norm',
    elevator: jet ? 'sim/multiplay/generic/float[9]' : 'surface-positions/elevator-pos-norm',
    rudder: jet ? 'sim/multiplay/generic/float[11]' : 'surface-positions/rudder-pos-norm',
    flaps: 'surface-positions/flap-pos-norm',
  };

  it('rolls right with the left aileron down and the right one up', () => {
    const v = values({ ...rest, aileron: 1 });
    expect(moved(nodes, prop.left, v, still).y).toBeLessThan(-0.05);
    expect(moved(nodes, prop.right, v, still).y).toBeGreaterThan(0.05);
  });
  it('raises the elevator to pitch up', () => {
    expect(moved(nodes, prop.elevator, values({ ...rest, elevator: -1 }), still).y).toBeGreaterThan(0.05);
  });
  it('swings the rudder right for right rudder', () => {
    expect(moved(nodes, prop.rudder, values({ ...rest, rudder: 1 }), still).x).toBeGreaterThan(jet ? 0.1 : 0.012);
  });
  it('lowers the flaps and runs them back, further at each stage', () => {
    const half = moved(nodes, prop.flaps, values({ ...rest, flaps: 0.5 }), still, -1);
    const full = moved(nodes, prop.flaps, values({ ...rest, flaps: 1 }), still, -1);
    expect(full.y).toBeLessThan(half.y);
    expect(half.y).toBeLessThan(-0.02);
  });
});

describe('737 spoilers', () => {
  let nodes: Node[];
  beforeAll(async () => { nodes = await model('max'); });
  const still = jetValues(rest);
  const panel = (i: number) => `controls/flight/spoiler-${i}`;

  it('rise on the wing that is going down, and only there', () => {
    const v = jetValues({ ...rest, aileron: 1 });
    // Panels 8 to 11 are the right wing's flight spoilers, 2 to 5 the left's.
    for (const i of [8, 9, 10, 11]) expect(moved(nodes, panel(i), v, still).y).toBeGreaterThan(0.1);
    for (const i of [1, 2, 3, 4, 5, 6, 7, 12]) expect(moved(nodes, panel(i), v, still).length()).toBeLessThan(0.001);
  });
  it('all twelve rise on the ground', () => {
    const v = jetValues({ ...rest, speedbrake: 1, groundSpoilers: 1 });
    for (let i = 1; i <= 12; i++) expect(moved(nodes, panel(i), v, still).y, panel(i)).toBeGreaterThan(0.1);
  });
  it('leave the ground spoilers down when used as speed brakes in flight', () => {
    const v = jetValues({ ...rest, speedbrake: 1 });
    for (const i of [1, 6, 7, 12]) expect(moved(nodes, panel(i), v, still).length()).toBeLessThan(0.001);
    for (const i of [2, 3, 4, 5, 8, 9, 10, 11]) expect(moved(nodes, panel(i), v, still).y).toBeGreaterThan(0.1);
  });
  it('bends the wingtips up under load, carrying the panels with it', () => {
    const v = jetValues({ ...rest, flex: 0.13 });
    for (const i of [1, 6, 7, 12]) expect(moved(nodes, panel(i), v, still).y).toBeGreaterThan(i === 6 || i === 7 ? -0.001 : 0.02);
    expect(moved(nodes, 'sim/multiplay/generic/float[8]', v, still).y).toBeGreaterThan(0.2);
  });
  it('ignore small wheel movements', () => {
    expect(spoilerAngles({ wheel: 0.1, brake: 0, ground: 0 }).right).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it('deploy by themselves on landing and stow with thrust', () => {
    expect(groundSpoilers(false, false, 0, 140)).toBe(false);
    expect(groundSpoilers(false, true, 0, 130)).toBe(true);
    expect(groundSpoilers(true, true, 0, 10)).toBe(true);
    expect(groundSpoilers(true, true, 0.5, 10)).toBe(false);
    // Taxiing slowly, or rolling for take-off, does not raise them.
    expect(groundSpoilers(false, true, 0, 15)).toBe(false);
    expect(groundSpoilers(false, true, 0.9, 130)).toBe(false);
  });
});
