import * as THREE from 'three';

/** Half the size of the box of weather carried round the camera, in metres. */
const REACH = 30;
const FLAKES = 4000;

const wrap = (v: number) => ((((v + REACH) % (REACH * 2)) + REACH * 2) % (REACH * 2)) - REACH;

/**
 * Falling snow or rain round the camera. Each flake or drop is a short line along
 * its path as seen from the aircraft, so speed turns the flurry into streaks.
 */
export function createPrecipitation() {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const at = Float32Array.from({ length: FLAKES * 3 }, () => (random() * 2 - 1) * REACH);
  const ends = new THREE.BufferAttribute(new Float32Array(FLAKES * 6), 3);
  const geometry = new THREE.BufferGeometry().setAttribute('position', ends);
  const material = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.visible = false;
  // Snow is also drawn as round flakes, bigger the nearer they pass.
  const dot = document.createElement('canvas');
  dot.width = dot.height = 32;
  const g = dot.getContext('2d')!;
  const soft = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  soft.addColorStop(0, 'rgba(255,255,255,1)');
  soft.addColorStop(0.6, 'rgba(255,255,255,0.8)');
  soft.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = soft;
  g.fillRect(0, 0, 32, 32);
  const heads = new THREE.BufferAttribute(new Float32Array(FLAKES * 3), 3);
  const flakeMaterial = new THREE.PointsMaterial({ size: 0.09, map: new THREE.CanvasTexture(dot), transparent: true, depthWrite: false });
  const flakes = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', heads), flakeMaterial);
  flakes.frustumCulled = false;
  const group = new THREE.Group().add(lines, flakes);
  const before = new THREE.Vector3(), moved = new THREE.Vector3(), path = new THREE.Vector3();
  let last = 0, clock = 0;

  return {
    object: group,
    /** Call every frame. amount is 0 (none) to 1; camera is its place in the world. */
    update(camera: THREE.Vector3, amount: number, snow: boolean, light: number, murk = 0) {
      const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      moved.subVectors(camera, before);
      before.copy(camera);
      group.visible = lines.visible = amount > 0;
      flakes.visible = snow;
      if (!group.visible || !dt) return;
      if (moved.lengthSq() > 100 * 100) moved.set(0, 0, 0); // Moved to a new start.
      clock += dt;
      group.position.copy(camera);
      flakeMaterial.color.setScalar(Math.max(0.3, light * 0.93));
      // Falling snow is the round flakes (soft points); its lines are one pixel wide and, with the aircraft at rest, a few millimetres long: hard white specks.
      // They fade in as the motion turns them into streaks (about 4 to 12 m/s).
      const speed = moved.length() / dt, streaks = snow ? Math.min(1, Math.max(0, (speed - 4) / 8)) : 1;
      // Inside cloud the fall is all there is to see: the streaks are brighter and longer against the murk.
      material.opacity = (snow ? 0.85 : 0.35 + 0.3 * murk) * amount * streaks;
      material.color.setScalar(Math.max(0.25, light)).multiply(new THREE.Color(snow ? '#ffffff' : '#b9c6d6'));
      const fall = snow ? 1.3 : 9;
      for (let i = 0; i < FLAKES; i++) {
        const k = i * 3, flutter = snow ? Math.sin(clock * 1.7 + i) * 0.6 : 0;
        // Where it is relative to the camera: carried down and past.
        at[k] = wrap(at[k] - moved.x + flutter * dt);
        at[k + 1] = wrap(at[k + 1] - moved.y - fall * dt);
        at[k + 2] = wrap(at[k + 2] - moved.z + (snow ? Math.cos(clock * 1.3 + i * 2) * 0.6 * dt : 0));
        // The line runs back along the last thirtieth of a second of its apparent motion.
        path.set(flutter, -fall, 0).multiplyScalar(dt).sub(moved).multiplyScalar((0.033 * (1 + 1.2 * murk)) / dt);
        const least = snow ? 0.05 : 0.3;
        if (path.length() < least) path.set(0, -least, 0);
        path.clampLength(least, 2.5 + 2 * murk);
        // Nothing falls inside the cabin.
        const inside = at[k] ** 2 + at[k + 1] ** 2 + at[k + 2] ** 2 < 16;
        if (inside) path.set(0, 0, 0);
        heads.array.set(inside ? [0, -REACH * 9, 0] : [at[k], at[k + 1], at[k + 2]], i * 3);
        ends.array.set([at[k], at[k + 1], at[k + 2], at[k] - path.x, at[k + 1] - path.y, at[k + 2] - path.z], i * 6);
      }
      ends.needsUpdate = true;
      heads.needsUpdate = true;
    },
  };
}
