import * as THREE from 'three';

/**
 * The blur of the Cessna's turning propeller: a flat translucent disc of the prop's size, drawn in code in place of the
 * model's own disc (whose picture, lit like a painted surface, read as a glowing green-yellow ball from close up and
 * a dark smudge from afar). It has the look of a real two-blade propeller at speed: a clear hub round the spinner, a
 * grey-brown body thinner toward the tips, a faint warm haze at the tips. It is the same all the way round, so nothing aliases.
 */

/** The propeller's centre in the model's own coordinates (its node's position), and its radius (75 inches across). */
const CENTRE = [0.00688, -0.0497, -1.9338] as const;
const RADIUS = 0.95, HUB = 0.13;

/** The blur picture: the radius from 0 at the middle to 1 at the rim; the alpha carries the shape. */
export function propPicture(size = 256): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const image = g.createImageData(size, size);
  const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size * 2 - 1, dy = (y + 0.5) / size * 2 - 1, r = Math.hypot(dx, dy);
      const at = (y * size + x) * 4;
      const o = smooth(HUB, HUB + 0.1, r) * (1 - smooth(0.93, 1.0, r));
      // Most of the blade's area is in the middle of its length; the chord narrows toward the tip and the disc fades out softly at its rim.
      const body = 0.4 * smooth(0.13, 0.32, r) * (1 - 0.45 * smooth(0.5, 0.95, r));
      // The yellow tips smear into a faint warm haze, not a ring: wide and low, so that no hard hoop shows.
      const tip = smooth(0.6, 0.85, r) * (1 - smooth(0.85, 0.97, r));
      const a = o * body * (1 - 0.35 * smooth(0.85, 0.97, r)) + o * tip * 0.012;
      // Tones: a mid grey haze (it must read against dark ground and bright sky alike), a little warm at the tips.
      const k = tip * 0.25;
      image.data[at] = 128 + 70 * k; image.data[at + 1] = 128 + 48 * k; image.data[at + 2] = 124 - 50 * k;
      image.data[at + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(image, 0, 0);
  return canvas;
}

/** A blur disc on the Cessna's outside model (`root` is its scene): call `update` each frame. */
export function createPropBlur(root: THREE.Object3D) {
  const map = new THREE.CanvasTexture(propPicture());
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0 });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(RADIUS, 48), material);
  disc.position.set(...CENTRE);
  disc.renderOrder = 3;
  disc.visible = false;
  disc.frustumCulled = false;
  root.add(disc);
  const tint = new THREE.Color();
  return {
    disc,
    /** `share` is how much of the blur is drawn (`propLook(rpm).disc`), `dark` 0 in daylight to 1 at night or in murk. */
    update(share: number, dark: number) {
      disc.visible = share > 0.01;
      material.opacity = Math.min(1, share * 0.9);
      material.color.copy(tint.setScalar(1 - 0.78 * dark));
    },
    dispose() {
      map.dispose(); material.dispose(); disc.geometry.dispose(); disc.removeFromParent();
    },
  };
}
