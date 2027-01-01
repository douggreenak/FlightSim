import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createNightLights } from '../src/nightLights';

/** The few numbers the lamps read from the atmosphere. */
const air = { lamp: { value: 0 }, lampPos: { value: new THREE.Vector3() }, lampDir: { value: new THREE.Vector3(0, 0, -1) } } as never;

describe('the aircraft lamps seen from the seat', () => {
  const model = { nav: { tip: [5.6, 0.5, 0.1] as [number, number, number], power: 1 } };
  const lit = (scene: THREE.Scene) => scene.children.filter(c => (c as THREE.Light).isLight && (c as THREE.Light).visible).length;

  it('light the wing and the ground outside, at night', () => {
    const scene = new THREE.Scene(), lights = createNightLights(scene, air);
    lights.update(model, new THREE.Vector3(), new THREE.Quaternion(), 1, new THREE.Vector3(0, 10, 0), 0, false);
    // Two wingtip lamps, two strobes and the apron floodlight.
    expect(lit(scene)).toBe(5);
  });

  it('stay out of the cockpit view, where they shine through the fuselage and wash the cabin green, red and white', () => {
    const scene = new THREE.Scene(), lights = createNightLights(scene, air);
    lights.update(model, new THREE.Vector3(), new THREE.Quaternion(), 1, new THREE.Vector3(0, 10, 0), 0, true);
    expect(lit(scene)).toBe(0);
    // And they come back in the outside view.
    lights.update(model, new THREE.Vector3(), new THREE.Quaternion(), 1, null, 0, false);
    expect(lit(scene)).toBe(4);
  });
});
