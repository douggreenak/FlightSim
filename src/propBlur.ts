import * as THREE from 'three';

/**
 * The blur of the Cessna's turning propeller: a flat translucent disc of the prop's size, drawn in code in place of the
 * model's own disc (whose picture, lit like a painted surface, read as a glowing green-yellow ball from close up and
 * a dark smudge from afar). It has the look of a real two-blade propeller at speed: a clear hub round the spinner and a
 * grey-brown body that thins out toward the tips and fades away at the rim, with no edge line of its own (a tip band was
 * drawn here once, and from the side it read as a thin yellow ring floating round the propeller). It is the same all the
 * way round, so nothing aliases.
 */

/**
 * The propeller's centre in the model's own coordinates, and its radius (75 inches across). This is the position of the model's
 * own `disc` node, which is where the blades turn: the blades' mesh lies 10.7 cm behind the `propeller` node's origin (which is
 * 11 cm ahead of this, at the spinner's middle), and a blur drawn at that origin floated ahead of the propeller, detached from
 * the spinner's base when seen from the side.
 */
const CENTRE = [0.00119, -0.05108, -1.82239] as const;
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
      // The rim fades out over its last fifth instead of ending on a line.
      const o = smooth(HUB, HUB + 0.1, r) * (1 - smooth(0.8, 1.0, r));
      // Most of the blade's area is in the middle of its length; the chord narrows toward the tip.
      const body = 0.5 * smooth(0.13, 0.32, r) * (1 - 0.35 * smooth(0.5, 0.9, r));
      const a = o * body;
      // A mid grey haze with a little warmth (it must read against dark ground and bright sky alike), a shade deeper toward the middle.
      const warm = 1 - smooth(0.2, 0.8, r);
      image.data[at] = 128 - 10 * warm; image.data[at + 1] = 124 - 12 * warm; image.data[at + 2] = 118 - 14 * warm;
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
