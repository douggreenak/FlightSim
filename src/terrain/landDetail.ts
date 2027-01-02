import * as THREE from 'three';
import { noiseField } from './noise';

/** Side in pixels of the land-cover detail texture (it is 256 KB, a third more with mipmaps; made at start, nothing is downloaded). */
export const LAND_SIZE = 256;

/** A small seeded random generator, 0 to 1. */
function generator(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Pixel of a square that wraps at the edges, so every pattern drawn on it tiles. */
const wrap = (i: number, size: number) => ((i % size) + size) % size;

/** Scales a field to a mean of one half and a standard deviation of `spread`, then to 0..255 bytes. */
function toBytes(field: Float32Array, spread: number): Uint8Array {
  const mean = field.reduce((a, b) => a + b, 0) / field.length;
  const variance = field.reduce((a, b) => a + (b - mean) ** 2, 0) / field.length;
  const k = spread / Math.sqrt(Math.max(variance, 1e-9));
  return Uint8Array.from(field, v => Math.max(0, Math.min(255, Math.round((0.5 + (v - mean) * k) * 255))));
}

/**
 * Blades and needles: thin strokes in every direction, light and dark, drawn onto a wrapping square over soft clumps. Each stroke is laid
 * with its weight shared between the pixels it crosses (not rounded to one), so that it stays a clean, narrow line and a close-up read
 * shows sharp blades instead of soft dots. A few lean over in an arc, as grass does, and the dark ones are shadow between the blades.
 */
export function grassField(size = LAND_SIZE): Float32Array {
  const random = generator(101);
  const out = new Float32Array(size * size);
  const clumps = noiseField(size, 8, 31);
  for (let i = 0; i < out.length; i++) out[i] = (clumps[i] - 0.5) * 0.5;
  const splat = (x: number, y: number, v: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) out[wrap(yi + j, size) * size + wrap(xi + i, size)] += v * (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
  };
  for (let n = 0; n < size * size / 6; n++) {
    // Short strokes (a few pixels): longer ones, seen from a few metres up, read as brush strokes and swirls, not as grass.
    const x0 = random() * size, y0 = random() * size, a = random() * Math.PI * 2, len = 2.5 + random() * 5, bend = (random() - 0.5) * 0.06;
    const tone = random() < 0.5 ? -1 : 1, bright = (0.55 + random() * 0.45) * tone;
    for (let t = 0; t <= len; t += 0.5) {
      // A blade is widest near the foot and thin at the tip.
      const turn = a + bend * t;
      const x = x0 + Math.cos(turn) * t, y = y0 + Math.sin(turn) * t;
      splat(x, y, bright * Math.sin(Math.min(1, t / len) * Math.PI * 0.85 + 0.2) * 0.42);
    }
  }
  return out;
}

/** Pebbles: cells of one jittered point each, lit from the upper left, with dark seams between. */
export function gravelField(size = LAND_SIZE): Float32Array {
  const random = generator(202);
  const cells = 22, cell = size / cells;
  // Each cell holds one stone: its place inside the cell (0..1 each way) and its tone.
  const stones = Array.from({ length: cells * cells }, () => [0.15 + random() * 0.7, 0.15 + random() * 0.7, 0.3 + random() * 0.7]);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      let d1 = 1e9, d2 = 1e9, tone = 0.5, px = 0, py = 0;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          // A neighbour past the edge is the same stone as on the other side, moved a whole square over.
          const p = stones[wrap(cy + j, cells) * cells + wrap(cx + i, cells)];
          const dx = (cx + i + p[0]) * cell - x, dy = (cy + j + p[1]) * cell - y;
          const d = Math.hypot(dx, dy);
          if (d < d1) { d2 = d1; d1 = d; tone = p[2]; px = dx; py = dy; } else if (d < d2) d2 = d;
        }
      }
      // Rounded lit dome, per-stone tone, dark seam where two stones meet.
      const seam = Math.min(1, (d2 - d1) / (cell * 0.18));
      const dome = 1 - Math.min(1, d1 / (cell * 0.62)) ** 2;
      out[y * size + x] = (tone - 0.5) * 0.9 + dome * 0.35 + (-px - py) / (cell * 4) * dome * 0.6 + (seam - 1) * 0.9;
    }
  }
  return out;
}

/** Lichen, moss and heath: pale blotches with ragged edges on a darker mat, with fine speckle. */
export function mossField(size = LAND_SIZE): Float32Array {
  const base = noiseField(size, 4, 77), fine = noiseField(size, 32, 78);
  const out = new Float32Array(size * size);
  for (let i = 0; i < out.length; i++) {
    const blot = Math.max(0, Math.min(1, (base[i] - 0.42) / 0.14));
    out[i] = (blot * blot * (3 - 2 * blot) - 0.5) * 0.8 + (fine[i] - 0.5) * 1.1;
  }
  return out;
}

/** Wind ripples in sand and drifts of snow: long low ridges, finer across than along. */
export function rippleField(size = LAND_SIZE): Float32Array {
  const random = generator(404);
  const out = new Float32Array(size * size);
  const along = noiseField(size, 4, 55);
  // Ridge lines are rows of a wrapping sine bent by soft noise; the bend is smooth so no row breaks.
  const turns = 14;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const bend = (along[y * size + x] - 0.5) * 3.4;
      const phase = (y / size) * turns * Math.PI * 2 + bend * 2;
      out[y * size + x] = Math.sin(phase) * 0.35 + (along[wrap(y + 61, size) * size + wrap(x + 113, size)] - 0.5) * 0.9 + (random() - 0.5) * 0.08;
    }
  }
  return out;
}

/**
 * The land-cover detail: four seamless 256 pixel patterns in the channels of one texture, each averaging mid grey, to modulate
 * the ground by what grows or lies on it. R is grass (blades), G gravel (pebbles), B tundra, moss and forest floor, A sand ripples and snow drifts.
 * Made from seeded noise when the page starts (no files), so what it holds never changes between flights.
 */
export function landDetailBytes(size = LAND_SIZE): Uint8Array {
  const channels = [toBytes(grassField(size), 0.17), toBytes(gravelField(size), 0.18), toBytes(mossField(size), 0.17), toBytes(rippleField(size), 0.16)];
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) for (let c = 0; c < 4; c++) out[i * 4 + c] = channels[c][i];
  return out;
}

/** The detail texture as the ground shader reads it: repeating, mipmapped and filtered trilinear, with this much anisotropic filtering. */
export function landDetailTexture(anisotropy = 8, size = LAND_SIZE) {
  const t = new THREE.DataTexture(landDetailBytes(size), size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}
