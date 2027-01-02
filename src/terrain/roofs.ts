/** Roof colours read from the aerial picture lying under a building. */

export type Rgb = [number, number, number];

/** Samples along each side of the footprint; the middle 70% of the box is read, to stay clear of walls and their shadows. */
const SAMPLES = 5, SAMPLES_BIG = 9, SHARE = 0.7;
/** From this many square metres a roof is read for its own tone (more points, the middle of the range, a little more contrast), so that the big roofs of a town differ. */
export const BIG_ROOF_M2 = 1200;
/** Most colour a roof is let keep: aerial pictures are hazy, and very bright or saturated roofs are mostly tree leaves and cars. */
const MAX_SATURATION = 0.4, MAX_BLUE_SATURATION = 0.13, MIN_LIGHT = 40, MAX_LIGHT = 215;
/** The picture is already lit by the sun and the box is lit again, so a roof is painted this much darker than it was seen. */
const DARKEN = 0.8;

/**
 * The colour of the roof of a building, 0-255, or null where the picture shows no roof (it is leaves, or too few pixels).
 *
 * `picture` is RGBA, `size` pixels a side, north at the top; `u` and `v` are the building's middle on it (0-1, v down).
 * `width` and `depth` are metres, `angle` is radians anticlockwise from east, `pixelM` is metres to a pixel.
 * Takes the lighter half of the pixels found inside the footprint, so that shade and dark treetops do not count.
 */
export function roofColour(picture: ArrayLike<number>, size: number, pixelM: number, u: number, v: number,
  width: number, depth: number, angle: number): Rgb | null {
  const c = Math.cos(angle), s = Math.sin(angle);
  // A building smaller than a pixel or two reads one pixel; a big one is read at a few points spread over its roof.
  const big = width * depth >= BIG_ROOF_M2;
  const n = Math.max(1, Math.min(big ? SAMPLES_BIG : SAMPLES, Math.round(Math.min(width, depth) / pixelM / (big ? 1.2 : 1.5))));
  const found: { light: number; r: number; g: number; b: number }[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const a = n === 1 ? 0 : ((i / (n - 1)) - 0.5) * width * SHARE, b = n === 1 ? 0 : ((j / (n - 1)) - 0.5) * depth * SHARE;
      const east = a * c - b * s, north = a * s + b * c;
      const x = Math.floor((u + east / pixelM / size) * size), y = Math.floor((v - north / pixelM / size) * size);
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const k = (y * size + x) * 4;
      const r = picture[k], g = picture[k + 1], bl = picture[k + 2];
      // Leaves: clearly greener than red and blue. Roofs are grey, brown, red, white or blue.
      if (g > r * 1.1 && g > bl * 1.06) continue;
      found.push({ light: 0.299 * r + 0.587 * g + 0.114 * bl, r, g, b: bl });
    }
  }
  const need = Math.max(1, Math.ceil(n * n * 0.4));
  if (found.length < need) return null;
  found.sort((p, q) => q.light - p.light);
  // A small roof takes its lighter half (shade and treetops do not count); a big one the middle of its range, which keeps its own tone.
  const top = big && found.length >= 4 ? found.slice(Math.floor(found.length * 0.15), Math.ceil(found.length * 0.7)) : found.slice(0, Math.max(1, Math.ceil(found.length / 2)));
  let r = 0, g = 0, b = 0;
  for (const p of top) { r += p.r; g += p.g; b += p.b; }
  r /= top.length; g /= top.length; b /= top.length;
  const light = 0.299 * r + 0.587 * g + 0.114 * b;
  // Pull the saturation back toward grey, and the brightness into a range roofs have.
  const sat = (k: number) => {
    const rr = light + (r - light) * k, gg = light + (g - light) * k, bb = light + (b - light) * k;
    const high = Math.max(rr, gg, bb);
    return high > 0 ? (high - Math.min(rr, gg, bb)) / high : 0;
  };
  // Blue and violet roofs of the picture (painted metal, and the blue cast of haze on grey membrane) came out as the loudest
  // colour in town: they are held to a much lower saturation than warm roofs, which are mostly brown, red and grey in fact.
  const bluish = b > g * 1.02 && b > r * 1.0;
  const limit = bluish ? MAX_BLUE_SATURATION : MAX_SATURATION;
  let keep = 1;
  while (keep > 0.05 && sat(keep) > limit) keep -= 0.05;
  // Aerial pictures are hazy and flat: a big roof's tone is stretched about the middle grey, so that dark tar, pale membrane and rust read apart.
  const toned = big ? 120 + (light - 120) * 1.3 : light;
  const target = Math.max(MIN_LIGHT, Math.min(MAX_LIGHT, toned));
  const fix = light > 0 ? (target / light) * DARKEN : 1;
  const out = (x: number) => Math.round(Math.max(0, Math.min(255, (light + (x - light) * keep) * fix)));
  return [out(r), out(g), out(b)];
}

/** A wall colour from the palette, leaning a little toward the roof beside it, with the roof's colour mostly taken out. */
export function wallTint(wall: Rgb, roof: Rgb, lean = 0.3): Rgb {
  const grey = 0.299 * roof[0] + 0.587 * roof[1] + 0.114 * roof[2];
  const pale = roof.map(x => grey + (x - grey) * 0.5);
  return wall.map((x, i) => Math.round(x + (pale[i] - x) * lean)) as Rgb;
}
