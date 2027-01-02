import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FLOOR_SHADES, FUEL_FILLERS, floorShade, fuelFillers, fuelSelector, ribbon, seatDetails, trimPointer, trimWheelIndex, windscreenFrame, type CabinKit } from '../src/cessnaCabin';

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

  it('with a crown is rounded across: five columns, the middle proud, the shading tipped toward the edges', () => {
    const g = ribbon(line, new THREE.Vector3(0, 1, 0), 0.05, 4, 0.1, 0.004);
    const at = g.getAttribute('position'), n = g.getAttribute('normal');
    expect(at.count).toBe(25);
    // Columns 0..4 of the first section: the edges lie at the base, the middle stands 4 mm proud, all 0.05 across.
    expect(at.getY(0)).toBeCloseTo(0);
    expect(at.getY(2)).toBeCloseTo(0.004);
    expect(at.getY(4)).toBeCloseTo(0);
    expect(at.getX(4) - at.getX(0)).toBeCloseTo(0.05);
    expect(n.getY(2)).toBeCloseTo(1);
    // The two edges lean away from each other (their normals point outward across the strip), and every normal is a unit vector.
    expect(n.getX(0) * n.getX(4)).toBeLessThan(0);
    for (let i = 0; i < n.count; i++) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1);
    // Every triangle refers to a vertex that exists.
    for (const i of g.getIndex()!.array) expect(i).toBeLessThan(at.count);
    expect(g.getIndex()!.count).toBe(4 * 4 * 6);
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
    // Per seat: one headrest and two bolsters (no posts: they stood out of the thin seat back as grey spikes).
    expect(meshes.length).toBe(6);
    expect(meshes.every(m => m.geometry.type !== 'CylinderGeometry')).toBe(true);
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

describe('floor contact shadows', () => {
  /** A floor that falls away aft: y = -0.68 - 0.02 z, found by a ray straight down. */
  const sloped: CabinKit = { ...kit(), cast: (from, to) => (to.y === -1 ? { point: new THREE.Vector3(from.x, -0.68 - 0.02 * from.z, from.z), normal: new THREE.Vector3(0, 1, 0) } : undefined) };
  it('lays one flat soft blob for each shade, just over the carpet and along its slope', () => {
    const g = floorShade({ ...sloped, low: false });
    expect(g.children.length).toBe(FLOOR_SHADES.length);
    g.children.forEach((child, i) => {
      const blob = child as THREE.Mesh, shade = FLOOR_SHADES[i];
      expect(blob.position.x).toBeCloseTo(shade.x);
      expect(blob.position.z).toBeCloseTo(shade.z);
      const floor = -0.68 - 0.02 * shade.z;
      expect(blob.position.y).toBeGreaterThan(floor);
      expect(blob.position.y - floor).toBeLessThan(0.05);
      // The floor falls aft, so the blob's far end is lower: rotated about x, up to the slope (0.02 rise per metre).
      expect(blob.rotation.x).toBeCloseTo(Math.atan(0.02), 2);
      expect(((blob.material as THREE.MeshBasicMaterial).opacity)).toBeCloseTo(shade.dark);
    });
  });
  it('keeps only the main shades on Low', () => {
    const g = floorShade({ ...sloped, low: true });
    expect(g.children.length).toBe(FLOOR_SHADES.filter(s => !s.minor).length);
    expect(g.children.length).toBeLessThan(FLOOR_SHADES.length);
  });
  it('falls back on the fitted floor plane when no ray finds the floor', () => {
    const none: CabinKit = { ...kit(), cast: () => undefined };
    const g = floorShade(none);
    for (const child of g.children) {
      expect(child.position.y).toBeLessThan(-0.6);
      expect(child.position.y).toBeGreaterThan(-0.8);
    }
  });
});

describe('trim wheel', () => {
  it('adds a tyre, ribs and index marks to the wheel itself, so that they turn with it', () => {
    const wheel = new THREE.Group();
    expect(trimWheelIndex({ ...kit(), low: false }, wheel)).toBe(wheel);
    // Tyre, ribs, stripe, two flanks and five white marks.
    expect(wheel.children.length).toBe(10);
    // The stripe shows above the pedestal's top (y -0.43) toward the pilot, behind the panel face (z -0.369).
    const stripe = wheel.children[2];
    expect(stripe.position.y).toBeGreaterThan(-0.43);
    expect(stripe.position.z).toBeGreaterThan(-0.369);
  });
  it('leaves the ribs out on Low', () => {
    const wheel = new THREE.Group();
    trimWheelIndex({ ...kit(), low: true }, wheel);
    expect(wheel.children.length).toBe(9);
  });
  it('puts a larger pointer tab over the model\'s own, on its scale beside the wheel', () => {
    const tab = new THREE.Group();
    trimPointer(kit(), tab);
    expect(tab.children.length).toBe(2);
    for (const c of tab.children) {
      expect(c.position.x).toBeLessThan(-0.0425 + 0.0001);
      expect(c.position.y).toBeCloseTo(-0.437);
    }
  });
});

describe('header trim', () => {
  it('is a curved lip with thickness and a lit lower edge, not a flat bar', () => {
    const frame = windscreenFrame({ ...kit(), low: true });
    const lit = frame.userData.lit as THREE.MeshStandardMaterial, edge = frame.userData.edge as THREE.MeshStandardMaterial;
    expect(lit).toBeDefined();
    expect(edge.emissiveIntensity).toBeGreaterThan(0);
    const trim = frame.children.find(c => (c as THREE.Mesh).material === lit && new THREE.Box3().setFromObject(c).getSize(new THREE.Vector3()).x > 0.9) as THREE.Mesh;
    expect(trim).toBeDefined();
    const box = new THREE.Box3().setFromObject(trim), size = box.getSize(new THREE.Vector3());
    // A lip with real depth and height (a few centimetres each), arching a little higher in the middle.
    expect(size.z).toBeGreaterThan(0.025);
    expect(size.y).toBeGreaterThan(0.08);
    const at = trim.geometry.getAttribute('position');
    const topAt = (x: number) => { let y = -Infinity; for (let i = 0; i < at.count; i++) if (Math.abs(at.getX(i) - x) < 0.01) y = Math.max(y, at.getY(i)); return y; };
    expect(topAt(0)).toBeGreaterThan(topAt(-0.5) + 0.015);
    // Every normal is unit length and the lower edge faces down.
    const n = trim.geometry.getAttribute('normal');
    let down = false;
    for (let i = 0; i < n.count; i++) {
      expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 3);
      if (n.getY(i) < -0.9) down = true;
    }
    expect(down).toBe(true);
    // The edge strip lies along the bottom of the lip.
    const strip = frame.children.find(c => (c as THREE.Mesh).material === edge) as THREE.Mesh;
    expect(new THREE.Box3().setFromObject(strip).min.y).toBeLessThanOrEqual(box.min.y + 0.002);
  });
});

describe('windscreen frame', () => {
  it('stands a header across the top and a pillar each side, inside the cabin', () => {
    const frame = windscreenFrame({ ...kit(), low: true });
    const box = new THREE.Box3().setFromObject(frame), size = box.getSize(new THREE.Vector3());
    // Wide as the windscreen and tall enough for a header that hangs to about fifteen degrees above the eye.
    expect(size.x).toBeGreaterThan(1);
    expect(box.min.y).toBeLessThan(0.3);
    expect(box.max.y).toBeGreaterThan(0.5);
    // The header hangs low enough to show at the top of a 90-degree lens tilted down 0.19 rad (its top edge is about 18 degrees above the level), seen from the eye (y 0.272, z 0.13).
    const spans = frame.children.map(c => new THREE.Box3().setFromObject(c)).filter(b => b.max.x - b.min.x > 0.9);
    expect(spans.length).toBeGreaterThanOrEqual(2);
    const headerLow = Math.min(...spans.map(b => b.min.y));
    const rise = Math.atan2(headerLow - 0.272, 0.13 + 0.17);
    expect(rise * 180 / Math.PI).toBeLessThan(16);
  });
});

describe('fuel fillers', () => {
  it('puts a steel ring, a cap and a lever at each filler, at the height of the wing round it', () => {
    const asked: [number, number][] = [];
    const g = fuelFillers((x, z) => { asked.push([x, z]); return 0.5 + 0.1 * x; });
    expect(g.children.length).toBe(FUEL_FILLERS.length);
    for (const [i, [x, z]] of FUEL_FILLERS.entries()) {
      const f = g.children[i];
      expect(f.position.x).toBeCloseTo(x);
      expect(f.position.z).toBeCloseTo(z);
      // The mean of a rim that is symmetric about the filler.
      expect(f.position.y).toBeCloseTo(0.5 + 0.1 * x);
      expect(f.children.length).toBe(3);
    }
    // The wing is sampled round the filler, never at it (the model's recess is there).
    expect(asked.every(([x, z]) => FUEL_FILLERS.every(([fx, fz]) => Math.hypot(x - fx, z - fz) > 0.05))).toBe(true);
  });
  it('leaves a filler out where the wing cannot be found', () => {
    expect(fuelFillers(() => undefined).children.length).toBe(0);
    expect(fuelFillers(x => (x < 0 ? undefined : 0.5)).children.length).toBe(1);
  });
});
