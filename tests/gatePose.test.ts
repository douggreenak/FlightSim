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
