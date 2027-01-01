import { describe, expect, it } from 'vitest';
import { CAB_ASIDE, DOOR_AHEAD, fromStand, standPose } from '../src/terrain/gatePose';

describe('an aircraft at its gate', () => {
  for (const heading of [0, 40, 90, 180, 271, 356]) {
    it(`has its front left door at the end of the bridge, heading ${heading}`, () => {
      const cab = { x: 120, z: -340 };
      const pose = standPose(cab, heading);
      const door = fromStand(pose, DOOR_AHEAD, -CAB_ASIDE);
      expect(door.x).toBeCloseTo(cab.x, 6);
      expect(door.z).toBeCloseTo(cab.z, 6);
    });
  }
  it('points its nose the way the heading says', () => {
    const east = standPose({ x: 0, z: 0 }, 90);
    expect(east.nose.x).toBeCloseTo(1);
    expect(east.nose.z).toBeCloseTo(0);
    // The left of an aircraft heading east is north, which is -z.
    expect(east.left.z).toBeCloseTo(-1);
    const north = standPose({ x: 0, z: 0 }, 0);
    expect(north.nose.z).toBeCloseTo(-1);
    expect(north.left.x).toBeCloseTo(-1);
  });
  it('is turned to the model axes: nose toward -z at zero yaw', () => {
    expect(standPose({ x: 0, z: 0 }, 0).yaw).toBeCloseTo(0);
    // Heading east: the nose (-z at yaw 0) is turned to +x, a quarter turn the other way round.
    const yaw = standPose({ x: 0, z: 0 }, 90).yaw;
    expect(Math.sin(yaw) * -1).toBeCloseTo(1);
  });
});

describe('gatePad', () => {
  it('is a closed rectangle that holds the aircraft and the end of the bridge', async () => {
    const { gatePad } = await import('../src/terrain/gatePose');
    const bridge: [number, number][] = [[61.1728, -149.9832], [61.17275, -149.98274]];
    const ring = gatePad(bridge, 288);
    expect(ring.length).toBe(5);
    expect(ring[4]).toEqual(ring[0]);
    const m = (p: [number, number]) => [(p[1] - bridge[1][1]) * 111320 * Math.cos((61.17 * Math.PI) / 180), (p[0] - bridge[1][0]) * 111320];
    // Long along the nose (heading 288: west-north-west), as wide as the wings.
    const len = Math.hypot(m(ring[1])[0] - m(ring[0])[0], m(ring[1])[1] - m(ring[0])[1]);
    const wid = Math.hypot(m(ring[2])[0] - m(ring[1])[0], m(ring[2])[1] - m(ring[1])[1]);
    expect(len).toBeGreaterThan(70);
    expect(wid).toBeGreaterThan(45);
    // The end of the bridge lies inside it.
    const [x, y] = m(bridge[1]);
    const xs = ring.map(p => m(p)[0]), ys = ring.map(p => m(p)[1]);
    expect(x).toBeGreaterThan(Math.min(...xs));
    expect(x).toBeLessThan(Math.max(...xs));
    expect(y).toBeGreaterThan(Math.min(...ys));
    expect(y).toBeLessThan(Math.max(...ys));
  });
});

describe('barePad', () => {
  it('is a closed square round the point', async () => {
    const { barePad } = await import('../src/terrain/gatePose');
    const ring = barePad([61.17, -149.98], 38);
    expect(ring.length).toBe(5);
    expect(ring[4]).toEqual(ring[0]);
    const m = (p: [number, number]) => [(p[1] + 149.98) * 111320 * Math.cos((61.17 * Math.PI) / 180), (p[0] - 61.17) * 111320];
    expect(Math.abs(m(ring[0])[0])).toBeCloseTo(38, 0);
    expect(Math.abs(m(ring[2])[1])).toBeCloseTo(38, 0);
  });
});
