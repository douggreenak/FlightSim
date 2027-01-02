/**
 * The cloud puff pictures as bytes: pure number crunching (no three.js, no page), so that it also runs in a worker (work/jobs.ts).
 * clouds.ts uses it and re-exports it.
 */

/** How many different puff pictures there are. */
export const VARIANTS = 12;

/** Pixels along one side of a puff picture. */
export const SIDE = 256;

/**
 * Eight ragged puffs side by side, as bytes: the surface's lean in red (left to right) and green (down to up), how
 * thick the puff is in blue (0 at the rim, 255 in the core) and its shape in alpha. Made from the same
 * heap of rounded lobes as before, whose density is also read as a height, so that each puff is a dome.
 * Without `rich` (Low graphics, which light the puffs the plain way) there is only a shade, in red, and no blurring.
 */
export function puffPixels(rich = true): Uint8Array {
  const side = SIDE, wide = side * VARIANTS;
  const out = new Uint8Array(wide * side * 4);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // The same lattice points are asked for over and over, so each is worked out once.
  const lattice = new Float64Array(512 * 512).fill(-1);
  const hash = (x: number, y: number) => {
    const cached = x >= 0 && y >= 0 && x < 512 && y < 512, at = y * 512 + x;
    if (cached && lattice[at] >= 0) return lattice[at];
    const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453, h = v - Math.floor(v);
    if (cached) lattice[at] = h;
    return h;
  };
  const noise = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), u = (x - i) ** 2 * (3 - 2 * (x - i)), v = (y - j) ** 2 * (3 - 2 * (y - j));
    const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
    return top + (hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u - top) * v;
  };
  const alpha = new Float32Array(side * side), blur = new Float32Array(side * side), thick = new Float32Array(side * side), tmp = new Float32Array(side * side);
  /** A box blur, twice over, on a square picture (edges held): close enough to a soft one. Running sums, so the cost does not grow with the radius. */
  const soften = (field: Float32Array, radius: number) => {
    const width = 2 * radius + 1;
    for (let pass = 0; pass < 2; pass++) {
      for (const [from, to, across] of [[field, tmp, true], [tmp, field, false]] as const) {
        const step = across ? 1 : side, line = across ? side : 1;
        for (let n = 0; n < side; n++) {
          const start = n * line, at = (i: number) => from[start + Math.max(0, Math.min(side - 1, i)) * step];
          let total = 0;
          for (let k = -radius; k <= radius; k++) total += at(k);
          for (let i = 0; i < side; i++) {
            to[start + i * step] = total / width;
            total += at(i + radius + 1) - at(i - radius);
          }
        }
      }
    }
  };
  for (let k = 0; k < VARIANTS; k++) {
    // A heap of rounded lobes, whose edges noise then breaks up.
    // Three families of silhouette so that the pictures do not all read as the same ball: round heaps, wide flat spreads with a few small
    // tops, and narrow towers with a cauliflower head (the picture's top is negative y).
    const family = k % 3, count = 9 + Math.floor(random() * 6);
    const lobes = Array.from({ length: count }, (_, n) => {
      if (family === 1) return { x: (random() - 0.5) * 1.1, y: 0.12 + (random() - 0.5) * 0.36 - (n < 3 ? 0.2 : 0), r: 0.17 + random() * 0.2 };
      if (family === 2) return { x: (random() - 0.5) * 0.5, y: 0.45 - (n / count) * 1.0 + (random() - 0.5) * 0.2, r: 0.16 + random() * 0.17 + (n < 4 ? 0.08 : 0) };
      return { x: (random() - 0.5) * 0.95, y: (random() - 0.5) * 0.8, r: 0.22 + random() * 0.26 };
    }).map(l => ({ ...l, reach: 1 / (l.r * 1.25) ** 2 }));
    for (let py = 0; py < side; py++) {
      for (let px = 0; px < side; px++) {
        const x = (px / side) * 2 - 1, y = (py / side) * 2 - 1;
        const wx = x + (noise(px / 23 + k * 17, py / 23) - 0.5) * 0.24, wy = y + (noise(px / 23, py / 23 + k * 29) - 0.5) * 0.24;
        // The nearest lobe, in units of its own radius.
        let near = Infinity;
        for (const l of lobes) near = Math.min(near, ((wx - l.x) ** 2 + (wy - l.y) ** 2) * l.reach);
        const dense = Math.max(0, 1 - Math.sqrt(near));
        const wisp = noise(px / 9 + k * 5, py / 9) * 0.6 + noise(px / 4, py / 4 + k * 3) * 0.4;
        const edge = Math.max(0, 1 - Math.sqrt(x * x + y * y)) * 4;
        const a = Math.max(0, Math.min(1, (dense * 1.9 + (wisp - 0.55) * 0.55) * Math.min(1, edge)));
        const at = py * side + px;
        alpha[at] = a;
        // Lobe tops are high, and the wisps add a little roughness.
        blur[at] = thick[at] = Math.max(0, dense) * 0.8 + a * 0.25 + (wisp - 0.5) * 0.05 * a;
      }
    }
    if (!rich) {
      for (let py = 0; py < side; py++) {
        for (let px = 0; px < side; px++) {
          const at = py * side + px, y = (py / side) * 2 - 1, wisp = noise(px / 9 + k * 5, py / 9) * 0.6 + noise(px / 4, py / 4 + k * 3) * 0.4;
          // Each lobe is lit from above; the picture's top row is the top of the puff.
          const o = ((side - 1 - py) * wide + k * side + px) * 4;
          out[o] = out[o + 1] = out[o + 2] = Math.round(255 * Math.max(0.55, Math.min(1, 0.86 - y * 0.22 + (wisp - 0.5) * 0.2)));
          out[o + 3] = Math.round(255 * alpha[at]);
        }
      }
      continue;
    }
    soften(blur, 4);
    soften(thick, 9);
    for (let py = 0; py < side; py++) {
      for (let px = 0; px < side; px++) {
        const at = py * side + px, left = blur[py * side + Math.max(0, px - 1)], right = blur[py * side + Math.min(side - 1, px + 1)];
        const above = blur[Math.max(0, py - 1) * side + px], below = blur[Math.min(side - 1, py + 1) * side + px];
        // The surface leans away from where it is higher; a lean toward the top of the picture is up.
        let nx = (left - right) * 9, ny = (below - above) * 9;
        const length = Math.sqrt(nx * nx + ny * ny);
        if (length > 0.97) { nx *= 0.97 / length; ny *= 0.97 / length; }
        // The picture's top row is the top of the puff.
        const o = ((side - 1 - py) * wide + k * side + px) * 4;
        out[o] = Math.round(255 * (nx * 0.5 + 0.5));
        out[o + 1] = Math.round(255 * (ny * 0.5 + 0.5));
        out[o + 2] = Math.round(255 * Math.max(0, Math.min(1, thick[at] * 1.9 * Math.min(1, alpha[at] * 3))));
        out[o + 3] = Math.round(255 * alpha[at]);
      }
    }
  }
  return out;
}
