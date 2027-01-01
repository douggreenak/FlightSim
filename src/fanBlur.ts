import * as THREE from 'three';
import { fanBlur, fanBlurRpm } from './sim/engineSpeed';

/**
 * The 737's fans at power. The model's fan is eighteen real blades, which the flight model's N1 turns at most 90 rpm
 * (faster would alias on a screen: see `fanDrawnRpm`), and so at take-off power they seem to stand still. Over each fan
 * goes a translucent disc, a picture of the blur of a turning fan (slow broad arms, fine rings, a darker hub) that turns at
 * its own, steady speed, and comes in as N1 rises (`fanBlur`); the spinner and its white spiral stay the model's, turning.
 */

/** The fans' centres and the plane just in front of their blades (their leading edges reach z = -4.25) in the model's own coordinates (from its two fan nodes), and the blade tips' radius. */
const FANS = [[-5.1438, -1.2852, -4.27], [5.1438, -1.2852, -4.27]] as const;
const TIP = 0.876, HUB = 0.235;

/** The blur picture: 0 at the centre to 1 at the rim across, a few broad spiral arms, fine concentric streaks. */
export function blurPicture(size = 256): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const image = g.createImageData(size, size);
  // Fine rings: the streaks a fan leaves in a photograph; a fixed pseudo-random set.
  const rings = new Float32Array(128);
  let seed = 17;
  for (let i = 0; i < rings.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; rings[i] = seed / 0x7fffffff; }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size * 2 - 1, dy = (y + 0.5) / size * 2 - 1, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
      const at = (y * size + x) * 4;
      if (r > 1 || r < HUB / TIP * 0.9) { image.data[at + 3] = 0; continue; }
      // Three arms that sweep back as they go out, like the blades; soft, so that they never alias.
      const arm = 0.5 + 0.5 * Math.cos(3 * (a + 2.4 * r * r));
      const ring = rings[Math.min(rings.length - 1, Math.floor(r * rings.length))];
      // Denser toward the tips, where the blades move fastest and cover most of the ring.
      const body = 0.55 + 0.3 * r;
      const alpha = Math.max(0, Math.min(1, (body + 0.18 * (arm - 0.5) + 0.14 * (ring - 0.5))
        * Math.min(1, (r - HUB / TIP * 0.9) / 0.07) * Math.min(1, (1 - r) / 0.03)));
      // Grey-blue metal with lighter arms and a darker mottle, as a blur of blades against the dark duct behind.
      const tone = 0.32 + 0.42 * arm + 0.16 * ring;
      image.data[at] = 58 + 150 * tone; image.data[at + 1] = 64 + 150 * tone; image.data[at + 2] = 74 + 150 * tone;
      image.data[at + 3] = Math.round(alpha * 255);
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

/** A blur disc in front of each fan of a loaded 737 (`root` is the model's scene). Low tier: skip it (`enabled` false). */
export function createFanBlurs(root: THREE.Object3D) {
  const map = new THREE.CanvasTexture(blurPicture());
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const materials = FANS.map(() => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0 }));
  const discs = FANS.map(([x, y, z], i) => {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(TIP, 40), materials[i]);
    disc.position.set(x, y, z);
    // The fan faces forward, along -z.
    disc.rotation.y = Math.PI;
    disc.renderOrder = 3;
    disc.visible = false;
    disc.frustumCulled = false;
    root.add(disc);
    return disc;
  });
  let angle = 0;
  const tint = new THREE.Color();
  return {
    discs,
    /** Call each frame: N1 of each fan in percent, the time step, and how dark it is (0 day to 1 night or murk). */
    update(n1: readonly [number, number], dt: number, dark: number) {
      angle = (angle + (fanBlurRpm(Math.max(n1[0], n1[1])) / 60) * Math.PI * 2 * Math.min(dt, 0.05)) % (Math.PI * 2);
      discs.forEach((disc, i) => {
        const blur = fanBlur(n1[i]);
        disc.visible = blur > 0.01;
        materials[i].opacity = 0.93 * blur;
        // Lit by the day's light, dim at night: the fan is in the dark of the duct.
        materials[i].color.copy(tint.setScalar(1 - 0.82 * dark));
        disc.rotation.z = i === 0 ? angle : -angle;
      });
    },
    dispose() {
      map.dispose();
      for (const m of materials) m.dispose();
      for (const d of discs) { d.geometry.dispose(); d.removeFromParent(); }
    },
  };
}
