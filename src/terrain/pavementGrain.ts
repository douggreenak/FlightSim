import * as THREE from 'three';
import { noiseField } from './noise';

/** Side in pixels of the asphalt micro-relief tile, which covers about 3 m of pavement (1.2 cm a pixel). */
export const GRAIN_SIZE = 256;

/**
 * A tileable picture of asphalt's surface close to: the slope of the stones (red is east, green is south, each 0.5 when flat) and
 * the grain's own light and dark (blue, 0.5 on average). Made from seeded noise, so it wraps at the edges and never changes.
 */
export function grainBytes(size = GRAIN_SIZE): Uint8Array {
  // A height of stones (fine aggregate with a few larger ones) and a little swell under it.
  const stone = noiseField(size, Math.min(64, size), 91), chips = noiseField(size, Math.min(128, size), 92), swell = noiseField(size, 8, 93);
  const height = new Float32Array(size * size);
  for (let i = 0; i < height.length; i++) height[i] = (stone[i] - 0.5) * 1.0 + (chips[i] - 0.5) * 0.9 + (swell[i] - 0.5) * 0.35;
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  const out = new Uint8Array(size * size * 4);
  const mean = height.reduce((a, b) => a + b, 0) / height.length;
  const spread = Math.sqrt(height.reduce((a, b) => a + (b - mean) ** 2, 0) / height.length) || 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Slope from the neighbours, scaled so that a typical stone edge tilts the surface by about a fifth.
      const sx = ((at(x + 1, y) - at(x - 1, y)) / spread) * 0.35, sy = ((at(x, y + 1) - at(x, y - 1)) / spread) * 0.35;
      const grain = (height[y * size + x] - mean) / spread;
      out.set([
        Math.round(255 * Math.max(0, Math.min(1, 0.5 + sx * 0.5))), Math.round(255 * Math.max(0, Math.min(1, 0.5 + sy * 0.5))),
        Math.round(255 * Math.max(0, Math.min(1, 0.5 + grain * 0.2))), 255,
      ], (y * size + x) * 4);
    }
  }
  return out;
}

let tile: THREE.DataTexture | null = null;

/** The micro-relief picture as a texture shared by every pavement: repeating, mipmapped and filtered trilinear. Made on first use. */
export function pavementGrain(): THREE.DataTexture {
  if (!tile) {
    tile = new THREE.DataTexture(grainBytes(), GRAIN_SIZE, GRAIN_SIZE);
    tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
    tile.magFilter = THREE.LinearFilter;
    tile.minFilter = THREE.LinearMipmapLinearFilter;
    tile.generateMipmaps = true;
    tile.anisotropy = 8;
    tile.needsUpdate = true;
  }
  return tile;
}
