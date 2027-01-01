/**
 * The light that is not the sun's direct beam on a cloud: the sky's glow in twilight, the moon and stars at night,
 * and the glare of a town on the underside of cloud above it. Plain numbers (linear light), so that it can be tested;
 * `src/clouds.ts` reads them as uniforms. The sun's own colour and strength come from `cloudSunlight` in `src/sky.ts`.
 */
import type { LatLon } from './nav/geo';

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
type RGB = [number, number, number];
const mixRgb = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

export interface CloudAmbient {
  /** Light on surfaces that face up and are in shade (blue-violet at dusk, blue-grey by moonlight and starlight). */
  top: RGB;
  /** Light on the undersides from the sky below and round them: a dim grey-blue at night and in twilight (never red). */
  under: RGB;
  /** The warm glow of the bright horizon under the sun in twilight, pink to orange; the shader puts it on the undersides and the sides toward the sun. */
  warm: RGB;
  /** The colour of the sun's light scattered forward through a thin edge (the rim and the silver lining), 0 once the sun is gone. */
  rim: RGB;
}

/**
 * Ambient light on cloud, for the sun's elevation in degrees (`sunColour`/`strength` as `cloudSunlight` gives them for the layer),
 * and the Moon's lit fraction and elevation. The daytime sky light is added by the cloud shader from the sky's own colours.
 */
export function cloudAmbient(sunElevation: number, sunColour: RGB, sunStrength: number, moonLit: number, moonElevation: number): CloudAmbient {
  // Twilight sky light: strong at the horizon, gone by about 14 degrees below it.
  const twilight = smooth(-14, -0.5, sunElevation) * (1 - smooth(1, 9, sunElevation));
  const top = mixRgb([0.085, 0.09, 0.165], [0.11, 0.125, 0.225], smooth(-8, 0, sunElevation));
  // The warm glow under the sun's horizon lights the undersides, pink when the sun is a little below, orange when it is at the horizon.
  const warm = mixRgb([0.62, 0.22, 0.34], [0.95, 0.42, 0.24], smooth(-5, 1, sunElevation));
  // Night: a faint blue sky, and the Moon adds to it when it is up (a full moon high in the sky is about 40 times the stars).
  const moon = moonLit * smooth(-2, 25, moonElevation);
  const nightTop: RGB = [0.018 + 0.07 * moon, 0.026 + 0.085 * moon, 0.048 + 0.125 * moon];
  const dusk = smooth(-14, -0.5, sunElevation);
  const topOut = mixRgb(nightTop, top.map(v => v * twilight) as RGB, Math.min(1, dusk * 1.2));
  const glow = smooth(-8, -0.5, sunElevation) * (1 - smooth(0, 8, sunElevation));
  const underBase = mixRgb([nightTop[0] * 0.8, nightTop[1] * 0.85, nightTop[2] * 0.9], top.map(v => v * twilight * 0.62) as RGB, Math.min(1, dusk * 1.2));
  const warmOut = warm.map(v => v * 0.78 * glow) as RGB;
  const r = Math.sqrt(clamp01(sunStrength));
  return { top: topOut, under: underBase, warm: warmOut, rim: [sunColour[0] * r, sunColour[1] * r, sunColour[2] * r] };
}

/** Towns whose lamps light the cloud above them at night: a centre and the distance (metres) at which the glare has faded to a third. */
export const TOWNS: { name: string; at: LatLon; reach: number; strength: number }[] = [
  { name: 'Fairbanks', at: { lat: 64.84, lon: -147.72 }, reach: 12000, strength: 1 },
  { name: 'North Pole', at: { lat: 64.75, lon: -147.35 }, reach: 5000, strength: 0.45 },
  { name: 'Anchorage', at: { lat: 61.2, lon: -149.85 }, reach: 22000, strength: 1.5 },
  { name: 'Wasilla', at: { lat: 61.58, lon: -149.44 }, reach: 8000, strength: 0.6 },
  { name: 'Eielson', at: { lat: 64.67, lon: -147.1 }, reach: 4500, strength: 0.4 },
  { name: 'Delta Junction', at: { lat: 64.04, lon: -145.73 }, reach: 3500, strength: 0.3 },
  { name: 'Nenana', at: { lat: 64.56, lon: -149.09 }, reach: 2500, strength: 0.2 },
  { name: 'Healy', at: { lat: 63.86, lon: -148.97 }, reach: 2500, strength: 0.2 },
  { name: 'Talkeetna', at: { lat: 62.32, lon: -150.1 }, reach: 2500, strength: 0.2 },
  { name: 'Fort Yukon', at: { lat: 66.57, lon: -145.25 }, reach: 2200, strength: 0.2 },
];

/** The town whose glare matters most at a point, as metres east and north of it, or null when none is within 60 km. */
export function nearestTown(at: LatLon): { index: number; east: number; north: number; reach: number; strength: number } | null {
  const k = 111320, kx = k * Math.cos((at.lat * Math.PI) / 180);
  let best: { index: number; east: number; north: number; reach: number; strength: number; score: number } | null = null;
  TOWNS.forEach((t, index) => {
    const east = (t.at.lon - at.lon) * kx, north = (t.at.lat - at.lat) * k, d = Math.hypot(east, north);
    if (d > 60000) return;
    const score = t.strength * Math.exp(-((d / t.reach) ** 2));
    if (!best || score > best.score) best = { index, east, north, reach: t.reach, strength: t.strength, score };
  });
  return best;
}
