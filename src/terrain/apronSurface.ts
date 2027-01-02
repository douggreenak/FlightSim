import * as THREE from 'three';
import { noiseField } from './noise';

/** Metres of apron one picture covers before it repeats (the fragment shader breaks the repeat up with a slow tint over the whole apron). */
export const APRON_TILE_M = 24;
const SIZE = 512;

/**
 * Worn airline ramp: asphalt with its stones, sealed cracks wandering across it, soft dark stains where aircraft and vehicles drip, darker
 * rubber-and-oil smears along the wheel tracks, and a couple of repair patches of a slightly different tone. It repeats without seams.
 * This replaces the plain concrete speckle whose joints, drawn every 8 m, read as a tiled grid from the air.
 */
export function apronBytes(size = SIZE): Uint8ClampedArray {
  const stone = noiseField(size, Math.min(256, size), 13), stain = noiseField(size, 4, 29), blot = noiseField(size, 8, 37), grit = noiseField(size, size, 71);
  const out = new Uint8ClampedArray(size * size * 4);
  let spark = 7;
  for (let i = 0; i < size * size; i++) {
    spark = (spark * 16807) % 2147483647;
    // Asphalt, a shade lighter than the runway's: aged, bleached by sun and de-icing salt.
    let v = 96 + (stone[i] - 0.5) * 22 + (stain[i] - 0.5) * 20 + (grit[i] - 0.5) * 14 + (spark / 2147483647 - 0.5) * 9;
    // Oil and fuel stains: soft, dark, irregular, in a few places only.
    const oil = Math.max(0, (blot[i] - 0.6) / 0.22);
    v -= Math.min(1, oil) * 15;
    out.set([v, v + 1, v + 4, 255], i * 4);
  }
  return out;
}

/** The ramp's picture as a texture: canvas-drawn cracks and smears over `apronBytes`, mipmapped so that fine cracks do not sparkle from a distance. */
export function apronTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  const image = g.createImageData(SIZE, SIZE);
  image.data.set(apronBytes(SIZE));
  g.putImageData(image, 0, 0);
  let seed = 19;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const wrapped = (draw: (dx: number, dy: number) => void) => { for (const dx of [0, SIZE, -SIZE]) for (const dy of [0, SIZE, -SIZE]) draw(dx, dy); };
  // Repair patches: a rectangle of fresher, slightly darker or lighter asphalt with a thin seam of tar round it.
  for (let k = 0; k < 3; k++) {
    const w = 60 + random() * 90, h = 40 + random() * 70, x = random() * SIZE, y = random() * SIZE, tone = random() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.07)';
    wrapped((dx, dy) => {
      g.fillStyle = tone; g.fillRect(x + dx, y + dy, w, h);
      // Its seam is a hairline, broken: a full rectangle of dark line reads as a paving slab from the air.
      g.strokeStyle = 'rgba(14,15,18,0.16)'; g.lineWidth = 1; g.setLineDash([34, 22]); g.strokeRect(x + dx, y + dy, w, h); g.setLineDash([]);
    });
  }
  // Wheel-track smears: two long, soft, dark bands where tugs and trolleys run, slightly curved.
  for (let k = 0; k < 4; k++) {
    const y0 = random() * SIZE, bend = (random() - 0.5) * 60, width = 5 + random() * 8;
    wrapped((dx, dy) => {
      g.strokeStyle = `rgba(18,18,20,${0.09 + random() * 0.05})`; g.lineWidth = width; g.lineCap = 'round';
      g.beginPath(); g.moveTo(-20 + dx, y0 + dy); g.bezierCurveTo(SIZE * 0.3 + dx, y0 + bend + dy, SIZE * 0.7 + dx, y0 - bend + dy, SIZE + 20 + dx, y0 + dy); g.stroke();
    });
  }
  // Round oil drips: a dark core with a soft halo.
  for (let k = 0; k < 9; k++) {
    const x = random() * SIZE, y = random() * SIZE, r = 6 + random() * 14;
    wrapped((dx, dy) => {
      const fade = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      fade.addColorStop(0, `rgba(10,10,12,${0.16 + random() * 0.16})`); fade.addColorStop(1, 'rgba(10,10,12,0)');
      g.fillStyle = fade; g.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
    });
  }
  // Sealed cracks: meandering lines across and along, a few with a branch, ending where they began so that the tile repeats.
  for (let k = 0; k < 6; k++) {
    const across = k % 2 === 0, start = random() * SIZE;
    let off = 0;
    const path: [number, number][] = [];
    for (let i = 0; i <= SIZE; i += 12) {
      off = i >= SIZE - 36 ? off * 0.5 : off + (random() - 0.5) * 11;
      path.push(across ? [i, start + off] : [start + off, i]);
    }
    wrapped((dx, dy) => {
      g.strokeStyle = `rgba(12,13,16,${0.38 + random() * 0.2})`; g.lineWidth = 1 + random() * 1.2;
      g.beginPath();
      path.forEach(([px, py], i) => (i ? g.lineTo(px + dx, py + dy) : g.moveTo(px + dx, py + dy)));
      g.stroke();
      // A branch.
      const [bx, by] = path[Math.floor(path.length / 2)];
      g.lineWidth = 0.8;
      g.beginPath(); g.moveTo(bx + dx, by + dy); g.lineTo(bx + (across ? 10 : 26) + dx, by + (across ? 26 : 10) + dy); g.lineTo(bx + (across ? 24 : 40) + dx, by + (across ? 44 : 22) + dy); g.stroke();
    });
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  return t;
}

/**
 * Breaks up the repeat of a picture laid over a big flat area: the colour is multiplied by a slow value noise of the position on the ground
 * (patches of 40 m and of 9 m, plus or minus `amount`), so that no two parts of an apron look like copies of each other.
 */
export function varied<M extends THREE.Material>(material: M, amount = 0.16, stains = 0): M {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.vertexShader = 'varying vec2 vGround;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vGround = (modelMatrix * vec4(transformed, 1.0)).xz;`);
    shader.fragmentShader = `varying vec2 vGround;
      float gh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float gn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gh(i), gh(i + vec2(1.0, 0.0)), f.x), mix(gh(i + vec2(0.0, 1.0)), gh(i + vec2(1.0, 1.0)), f.x), f.y); }
    ` + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      diffuseColor.rgb *= 1.0 + ${amount.toFixed(3)} * ((gn(vGround / 40.0) - 0.5) * 2.0 + (gn(vGround / 9.0 + 7.3) - 0.5));
      ${stains > 0 ? `// Large, low stains: a slow drift of tone over 200 m, and soft dark patches where fuel and oil have soaked in, 60 to 90 m across.
      diffuseColor.rgb *= 1.0 + ${stains.toFixed(3)} * ((gn(vGround / 210.0 + 3.1) - 0.5) * 1.2 - 1.6 * smoothstep(0.6, 0.85, gn(vGround / 70.0 + 17.0)) * (0.6 + 0.4 * gn(vGround / 23.0)));` : ''}`);
  };
  material.customProgramCacheKey = () => `${key}-varied-${amount}-${stains}`;
  return material;
}
