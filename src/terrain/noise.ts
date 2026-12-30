import * as THREE from 'three';

/** A square of soft noise that repeats without seams, from coarse clumps down to single specks. */
export function noiseField(size: number, coarsest: number, seed = 5): Float32Array {
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out = new Float32Array(size * size);
  let weight = 1, total = 0;
  for (let cells = coarsest; cells <= size; cells *= 2) {
    const grid = Array.from({ length: cells * cells }, random);
    const at = (x: number, y: number) => grid[(y % cells) * cells + (x % cells)];
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const x = (i / size) * cells, y = (j / size) * cells;
        const xi = Math.floor(x), yi = Math.floor(y);
        const u = (x - xi) ** 2 * (3 - 2 * (x - xi)), v = (y - yi) ** 2 * (3 - 2 * (y - yi));
        const top = at(xi, yi) + (at(xi + 1, yi) - at(xi, yi)) * u;
        const bottom = at(xi, yi + 1) + (at(xi + 1, yi + 1) - at(xi, yi + 1)) * u;
        out[j * size + i] += (top + (bottom - top) * v) * weight;
      }
    }
    total += weight;
    weight *= 0.75;
  }
  return out.map(v => v / total);
}

/** A tiling grey texture whose red channel averages one half. */
export function noiseTexture(size = 256, coarsest = 8) {
  const field = noiseField(size, coarsest);
  const mean = field.reduce((a, b) => a + b, 0) / field.length;
  const data = new Uint8Array(size * size * 4);
  field.forEach((v, i) => data.fill(Math.max(0, Math.min(255, Math.round((0.5 + (v - mean) * 1.8) * 255))), i * 4, i * 4 + 4));
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
