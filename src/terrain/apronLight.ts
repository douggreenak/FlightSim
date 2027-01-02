import * as THREE from 'three';
import { lampGeometry, lampMaterial, nightFactor, type LampSpec } from './lamps';
import { LAMP_COLOURS } from './lighting';
import { pavementRise } from './pavement';

/**
 * Sodium floodlights over a ramp, for the places the airfield's own mast grid does not reach: the Fairbanks terminal front and
 * the stands at the gates. Each light is a lamp head (a point, drawn by the one lamp shader) and a soft additive pool on the
 * pavement under it. The Low tier keeps the lamp heads and draws no pools.
 */

/** How far the lights are on for a ground brightness (1 day, 0 night): out above 0.58, full at 0.3 and below. */
export const rampGlow = (brightness: number) => nightFactor(brightness, 0.58, 0.3);

/** The most lamp heads one builder places on the Low tier (a share of the spots it is given). */
export const LOW_KEEP = 3;

/** One light: where its lamp head hangs and where its pool lies on the ground. */
export interface RampSpot {
  /** The pool's centre on the pavement. */
  at: THREE.Vector3;
  /** The lamp head, above the pavement; left out where another spot's lamp lights this pool too. */
  head?: THREE.Vector3;
  /** Half the pool's length and width, metres; `along` turns the length (radians about the vertical, 0 is along x). */
  reach: [number, number];
  turn?: number;
  /** A strength factor for the pool (1 is a mast's). */
  power?: number;
}

/**
 * The lamp heads that a tier draws: all of them, or on Low every `LOW_KEEP`th, so that a long terminal front or a row of stands
 * does not add a point per lamp to a phone.
 */
export function heads(count: number, lite: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) if (!lite || i % LOW_KEEP === 0) out.push(i);
  return out;
}

export function createRampLight() {
  const lamp = lampMaterial({ size: 5.2, within: 900, least: 0.4, power: 1.0, additive: true, rise: true });
  const colour = new THREE.Color(LAMP_COLOURS.sodium);
  const shape = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const pool = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!, soft = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    // Bright in the middle, falling smoothly to nothing at the rim, so that no edge is seen.
    for (let k = 0; k <= 8; k++) soft.addColorStop(k / 8, `rgba(255,255,255,${(Math.max(0, 1 - k / 8) ** 2.0).toFixed(3)})`);
    g.fillStyle = soft;
    g.fillRect(0, 0, 64, 64);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    return pavementRise(new THREE.MeshBasicMaterial({ map, color: '#8c5626', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  })();
  let glow = 0, lite = false;
  const apply = () => {
    lamp.visible = glow > 0.002;
    lamp.uniforms.level.value = glow;
    pool.visible = glow > 0.002 && !lite;
    pool.opacity = glow;
  };

  return {
    lamp, pool,
    /** Lamp heads and pools for these spots, as objects to add to a group (the lamp points are tagged as floodlights for the aircraft's lighting). */
    build(spots: RampSpot[], low: boolean): THREE.Object3D[] {
      if (!spots.length) return [];
      const out: THREE.Object3D[] = [];
      const lamps = spots.flatMap(s => (s.head ? [s.head] : []));
      const keep = heads(lamps.length, low);
      if (keep.length) {
        const points = new THREE.Points(lampGeometry(keep.map((i): LampSpec => ({ at: lamps[i], colour, gain: 1.5 }))), lamp);
        points.userData.flood = true;
        points.userData.reflects = { lift: 0, gain: 0.5, colour: '#ffb457' };
        out.push(points);
      }
      const pools = new THREE.InstancedMesh(shape, pool, spots.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
      spots.forEach((s, k) => {
        q.setFromAxisAngle(up, s.turn ?? 0);
        m.compose(s.at, q, new THREE.Vector3(s.reach[0], 1, s.reach[1]));
        pools.setMatrixAt(k, m);
        pools.setColorAt(k, new THREE.Color().setScalar(s.power ?? 1));
      });
      pools.computeBoundingSphere();
      pools.renderOrder = 2;
      pools.userData.pools = true;
      out.push(pools);
      return out;
    },
    /** Follows the light (ground brightness, 1 day to 0 night) and the tier. */
    set(brightness: number, isLow: boolean) {
      glow = rampGlow(brightness);
      lite = isLow;
      apply();
    },
    dispose() {
      shape.dispose();
      lamp.dispose();
      pool.map?.dispose();
      pool.dispose();
    },
  };
}
