import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fuelSelector, ribbon, seatDetails, type CabinKit } from '../src/cessnaCabin';

describe('belt webbing ribbon', () => {
  const line = new THREE.LineCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));

  it('is as wide as asked, lies square to the face direction and runs along the curve', () => {
    const g = ribbon(line, new THREE.Vector3(0, 1, 0), 0.05, 4, 0.1);
    const at = g.getAttribute('position');
    expect(at.count).toBe(10);
    // Both edges of the first section are 0.05 apart, level, across x.
    expect(at.getX(1) - at.getX(0)).toBeCloseTo(0.05);
    expect(at.getY(1)).toBeCloseTo(at.getY(0));
    expect(at.getZ(8)).toBeCloseTo(-1);
    // The face looks along +y.
    expect(g.getAttribute('normal').getY(0)).toBeCloseTo(1);
  });

  it('repeats its texture along the length, once every `repeat` metres', () => {
    const uv = ribbon(line, new THREE.Vector3(0, 1, 0), 0.05, 4, 0.1).getAttribute('uv');
    expect(uv.getY(0)).toBeCloseTo(0);
    expect(uv.getY(8)).toBeCloseTo(10);
    expect(uv.getX(0)).toBe(0);
    expect(uv.getX(1)).toBe(1);
  });

  it('copes with a face direction along the curve', () => {
    const g = ribbon(line, new THREE.Vector3(0, 0, 1), 0.05, 2);
    for (const v of g.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true);
  });
});

/** A cabin kit with no pictures and a seat back that leans 25 degrees: its front face is the plane z = 0.3 + 0.466 (y + 0.5). */
function kit(): CabinKit {
  const tilt = Math.tan((25 * Math.PI) / 180);
  return {
    texture: () => new THREE.Texture(), dataTexture: () => new THREE.Texture(), probe: new THREE.Texture(), low: true, fonts: Promise.resolve(),
    cast: (from, to) => (to.z === 1 ? { point: new THREE.Vector3(from.x, from.y, 0.3 + tilt * (from.y + 0.5)), normal: new THREE.Vector3(0, 0, -1) } : undefined),
  };
}

describe('fuel selector', () => {
  const armAt = (setting: 'both' | 'left' | 'right' | 'off') => {
    const g = fuelSelector(kit(), setting);
    const arm = g.children.find(c => c.type === 'Group')!;
    // Where the tip of the lever points, as a direction on the floor.
    return new THREE.Vector3(0, 0, -1).applyQuaternion(arm.quaternion);
  };
  it('points the lever at each setting: BOTH ahead, OFF at the pilot, LEFT and RIGHT to the sides', () => {
    expect(armAt('both').z).toBeCloseTo(-1);
    expect(armAt('off').z).toBeCloseTo(1);
    expect(armAt('left').x).toBeCloseTo(-1);
    expect(armAt('right').x).toBeCloseTo(1);
  });
  it('stands over the middle of the model plate, low on the pedestal', () => {
    const g = fuelSelector(kit());
    expect(g.position.x).toBe(0);
    expect(g.position.y).toBeLessThan(-0.6);
    expect(g.position.z).toBeCloseTo(-0.243);
  });
});

describe('seat details', () => {
  it('puts a headrest above each seat back and a bolster each side, leaning with the back', () => {
    const g = seatDetails(kit());
    const meshes = g.children as THREE.Mesh[];
    // Per seat: one headrest, two posts, two bolsters.
    expect(meshes.length).toBe(10);
    const pad = meshes.filter(m => m.geometry.type === 'RoundedBoxGeometry');
    expect(pad.length).toBe(2);
    for (const m of pad) {
      // Higher than the cushion top and the point the back was measured at (y 0.09); behind the face of the back at that height.
      expect(m.position.y).toBeGreaterThan(0.09);
      expect(m.position.z).toBeGreaterThan(0.3 + Math.tan((25 * Math.PI) / 180) * 0.59);
      // Its up is the back's lean: 25 degrees from vertical.
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(m.quaternion);
      expect(Math.atan2(up.z, up.y) * 180 / Math.PI).toBeCloseTo(25, 0);
    }
  });
  it('leaves a seat out if its back cannot be found', () => {
    const none: CabinKit = { ...kit(), cast: () => undefined };
    expect(seatDetails(none).children.length).toBe(0);
  });
});
