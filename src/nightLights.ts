/**
 * The aircraft's own lamps as light on what is near: the red and green wingtip lamps tint the wing, the strobes flash on the wing and
 * the ground beside it, the landing light is a spot that lights the nose, gear and whatever stands ahead, and the nearest apron
 * floodlight lights the aircraft's paint and metal from above. They are real three.js lights, so the aircraft's PBR materials
 * (aluminium, paint, glass, gear struts) answer with proper highlights. (The ground is drawn by its own shader, which takes the
 * landing light's pool and the wet-pavement highlights from `atmosphere.ts` and `wet.ts`.)
 *
 * A light costs every lit pixel, so they are out of the scene by day, and the strobes are left out on Medium and Low.
 */
import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';
import { doubleFlash } from './terrain/lighting';

type Tier = 'low' | 'medium' | 'normal' | 'high';

export interface NightModel { nav: { tip: [number, number, number]; power: number } }

export function createNightLights(scene: THREE.Scene, air: Atmosphere) {
  const nav = [new THREE.PointLight('#ff2a1a', 0, 14, 2), new THREE.PointLight('#28ff58', 0, 14, 2)];
  const strobes = [0, 1].map(() => new THREE.PointLight('#eef4ff', 0, 40, 2));
  const landing = new THREE.SpotLight('#fff0d0', 0, 160, 0.36, 0.6, 2);
  const flood = new THREE.PointLight('#ffb457', 0, 75, 2);
  const all: THREE.Light[] = [...nav, ...strobes, landing, flood];
  for (const light of all) light.visible = false;
  scene.add(...all, landing.target);
  const tip = new THREE.Vector3(), up = new THREE.Vector3();
  let tier: Tier = 'normal';
  const wasOn = new Map<THREE.Light, boolean>();

  /** A light changes the aircraft's shaders only when it comes into or goes out of the scene, so it keeps a margin at the edge. */
  const show = (light: THREE.Light, want: boolean) => {
    if (wasOn.get(light) === want) return;
    wasOn.set(light, want);
    light.visible = want;
  };

  return {
    setTier(name: Tier) { tier = name; },
    /**
     * `dark` is 0 by day to 1 at night, `at` and `turned` the aircraft's place and attitude, `mast` the closest apron floodlight
     * (or null), `ms` the clock that times the strobes. `inside`: the eye is in the cockpit, where the wingtip lamps, the strobes and
     * the apron floodlight (point lights that shine through the fuselage, which casts no shadow from them) would only wash the cabin
     * with green, red and white; the wing is not seen lit by them from the seat, so they stay off.
     */
    update(model: NightModel, at: THREE.Vector3, turned: THREE.Quaternion, dark: number, mast: THREE.Vector3 | null, ms: number, inside = false) {
      const on = tier !== 'low' && !inside && dark > (nav[0].visible ? 0.02 : 0.05);
      const power = model.nav.power;
      for (let i = 0; i < 2; i++) {
        const side = i ? 1 : -1;
        tip.set(side * model.nav.tip[0], model.nav.tip[1], model.nav.tip[2]).applyQuaternion(turned).add(at);
        nav[i].position.copy(tip);
        nav[i].distance = 10 + power * 3;
        nav[i].intensity = on ? 4 * power * Math.min(1, dark * 1.5) : 0;
        show(nav[i], on);
        strobes[i].position.copy(tip).add(up.set(0, 0.1, 0.6).applyQuaternion(turned));
        const flashing = on && tier !== 'medium';
        strobes[i].distance = 30 + power * 8;
        strobes[i].intensity = flashing && doubleFlash(ms, 1200) ? 70 * power : 0;
        show(strobes[i], flashing);
      }
      // The landing light: from the nose gear, aimed where the ground's own pool is (atmosphere.ts).
      const lit = tier !== 'low' && air.lamp.value > 0.02;
      landing.position.copy(air.lampPos.value);
      landing.target.position.copy(air.lampPos.value).add(air.lampDir.value);
      landing.intensity = lit ? 260 * air.lamp.value : 0;
      show(landing, lit);
      // The apron floodlight, if one is within reach: lights the aircraft from above.
      const flooded = on && mast !== null && !inside;
      if (mast) {
        flood.position.copy(mast);
        flood.intensity = 220 * Math.min(1, dark * 1.3);
      } else flood.intensity = 0;
      show(flood, flooded);
    },
  };
}
