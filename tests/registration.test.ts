import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { cutPatch, gateRegistration, GATE_REGISTRATIONS, hash, PLAYER_REGISTRATION } from '../src/registration';

describe('registrations', () => {
  it('keeps the player\'s mark out of the gate jets\' pool, and every mark well formed', () => {
    expect(GATE_REGISTRATIONS).not.toContain(PLAYER_REGISTRATION);
    expect(new Set(GATE_REGISTRATIONS).size).toBe(GATE_REGISTRATIONS.length);
    for (const reg of GATE_REGISTRATIONS) expect(reg).toMatch(/^N\d{3}A[KS]$/);
  });

  it('gives the same gate the same registration every time, and differs between gates', () => {
    expect(gateRegistration('FAI:B1')).toBe(gateRegistration('FAI:B1'));
    const seeds = Array.from({ length: 40 }, (_, i) => `FAI:${i}`);
    expect(new Set(seeds.map(s => gateRegistration(s))).size).toBeGreaterThan(8);
    expect(hash('a')).not.toBe(hash('b'));
  });

  it('never gives two jets at a field the same mark while the pool lasts', () => {
    const taken = new Set<string>();
    for (let i = 0; i < GATE_REGISTRATIONS.length; i++) {
      const reg = gateRegistration(`ANC:${i % 3}`, taken);
      expect(taken.has(reg)).toBe(false);
      taken.add(reg);
    }
  });

  it('cuts a patch out of a triangle that is much larger than the rectangle, on the triangle itself, with uv 0 to 1', () => {
    // One big right triangle in the plane z = 2, whose picture coordinates equal x and y.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 2, 1, 0, 2, 0, 1, 2], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    // Picture rectangle x 0.2 to 0.4, y (from the top) 0.6 to 0.7, that is v from 0.3 to 0.4.
    const patch = cutPatch(g, { x0: 0.2, y0: 0.6, x1: 0.4, y1: 0.7 }, new THREE.Matrix4(), 0.001)!;
    const pos = patch.getAttribute('position'), uv = patch.getAttribute('uv');
    expect(pos.count % 3).toBe(0);
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getZ(i)).toBeCloseTo(2.001, 5);
      expect(pos.getX(i)).toBeGreaterThanOrEqual(0.2 - 1e-6);
      expect(pos.getX(i)).toBeLessThanOrEqual(0.4 + 1e-6);
      expect(pos.getY(i)).toBeGreaterThanOrEqual(0.3 - 1e-6);
      expect(pos.getY(i)).toBeLessThanOrEqual(0.4 + 1e-6);
      expect(uv.getX(i)).toBeCloseTo((pos.getX(i) - 0.2) / 0.2, 5);
      expect(uv.getY(i)).toBeCloseTo((pos.getY(i) - 0.3) / 0.1, 5);
    }
    // The whole rectangle is covered (the triangle contains it: x + y < 1 at its far corner 0.4 + 0.4).
    let area = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, i), b = new THREE.Vector3().fromBufferAttribute(pos, i + 1), c = new THREE.Vector3().fromBufferAttribute(pos, i + 2);
      area += b.sub(a).cross(c.sub(a)).length() / 2;
    }
    expect(area).toBeCloseTo(0.2 * 0.1, 5);
  });

  it('returns nothing where the mesh has no picture there', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0.1, 0, 0, 0.1], 2));
    expect(cutPatch(g, { x0: 0.5, y0: 0.1, x1: 0.6, y1: 0.2 }, new THREE.Matrix4())).toBeNull();
  });
});
