/** The air as something to fly through: how warm it is, and how rough. */

/** Typical daily low and high at Fairbanks, °C, January to December. */
const NORMALS: [number, number][] = [
  [-27, -17], [-25, -12], [-19, -3], [-6, 7], [4, 17], [10, 22],
  [12, 23], [9, 19], [2, 13], [-8, 0], [-21, -12], [-25, -15],
];

/** A usual temperature for the month and local hour: coldest near 4 in the morning, warmest near 4 in the afternoon. */
export function usualTempC(month: number, hour: number): number {
  const [low, high] = NORMALS[month - 1];
  return Math.round((low + high) / 2 - ((high - low) / 2) * Math.cos(((hour - 4) / 24) * Math.PI * 2));
}

export interface Roughness {
  /** Typical size of the gusts, ft/s: across the ground, and up and down. */
  across: number; upDown: number;
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const FPS = 1.68781;

export function roughness(of: {
  windKts: number; gustKts: number; aglFt: number; sunElevation: number; tempC: number;
  /** Height above the ground of the cloud base, or null. Cover is 0 to 1. */
  baseAglFt: number | null; cover: number;
  /** How much the ground rises and falls within a few miles, in feet; wind across it makes waves and rotors. */
  reliefFt?: number;
}): Roughness {
  // Wind tumbling over trees and hills, dying away with height.
  const low = 0.25 + 0.75 * clamp(1 - of.aglFt / 3000);
  const mechanical = 0.11 * of.windKts * FPS * low;
  const gusting = 0.5 * Math.max(0, of.gustKts - of.windKts) * FPS * low;
  // Sun on warm ground sends air up in bubbles, as far as the cloud they make.
  const sunny = clamp((of.sunElevation - 10) / 30) * clamp(of.tempC / 15) * (of.cover >= 0.9 ? 0.2 : 1);
  const top = of.baseAglFt ?? 5000;
  const thermals = 4 * sunny * clamp((top + 300 - of.aglFt) / 600);
  // On and just above the ground the air cannot move up and down.
  const clear = clamp(of.aglFt / 60);
  // Wind across mountains sets the air moving in waves and rotors, strongest low over and behind the ridges.
  const wave = 0.1 * of.windKts * FPS * clamp((of.reliefFt ?? 0) / 2500) * clamp(1.25 - of.aglFt / 8000);
  return {
    across: Math.max(mechanical, gusting) + 0.4 * thermals + 0.4 * wave,
    upDown: (0.45 * Math.max(mechanical, gusting) + thermals + wave) * clear,
  };
}

/** A seeded stream of numbers, 0 to 1 (exclusive), the same every run. */
function stream(seed: number) {
  let s = Math.abs(Math.floor(seed)) % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** The aircraft's own surroundings, which set how big and how quick the gusts seem to it. */
export interface Flying {
  /** True airspeed, ft/s: a gust of a given length in the air lasts that length divided by this. */
  tasFps: number;
  /** Height above the ground, ft: near the ground the gusts are smaller in length. */
  aglFt: number;
  /** Wingspan, ft: gusts shorter than the wing are averaged out across it. */
  spanFt: number;
}

/** The shortest and longest a gust lasts, in seconds. */
const LASTS: [number, number] = [1.5, 30];
/** How slowly the roughness itself comes and goes, as patches of rougher and smoother air, in seconds. */
const PATCH = 70;

/**
 * Turbulence as the aircraft meets it. The gusts have the Dryden shape used for flight simulators:
 * a steady stream of random numbers smoothed by two lags as long as the gust takes to pass
 * (its length divided by the speed: hundreds of metres, so seconds), which puts nearly all the
 * power below one cycle a second. The lags are exact for any time step, so the gusts are the same
 * at any frame rate, and the same every run for a given seed.
 * On top of that lies the patchiness of real air (rough here, smooth a minute later) and a small
 * chatter, a fraction of the size of the gusts: only moderate and severe air has much, and a big
 * wing averages most of it out.
 */
export function createGusts(seed = 1) {
  const random = stream(seed);
  const bell = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  // Three axes, each with the two gust lags (g), two lags that take the edge off (e) and two of chatter (c).
  const axis = () => ({ g1: 0, g2: 0, e1: 0, e2: 0, c1: 0, c2: 0 });
  const axes = { north: axis(), east: axis(), down: axis() };
  const now = { north: 0, east: 0, down: 0 };
  let patch = 0;
  const SQRT3 = Math.sqrt(3);
  return (dt: number, { across, upDown }: Roughness, flying: Flying = { tasFps: 170, aglFt: 1500, spanFt: 36 }) => {
    // Gust lengths after the military standard: about the height near the ground, up to 1750 ft (half a kilometre) above 2000 ft.
    const h = Math.max(50, flying.aglFt);
    const along = Math.min(2500, Math.max(600, h / Math.pow(0.177 + 0.000823 * h, 1.2)));
    const up = Math.min(800, Math.max(250, h));
    const speed = Math.max(flying.tasFps, 60);
    const lasts = (length: number) => Math.min(LASTS[1], Math.max(LASTS[0], length / speed));
    // Patches: slow, and their mean square is one.
    const slow = Math.exp(-dt / PATCH);
    patch = patch * slow + Math.sqrt(1 - slow * slow) * bell();
    const patchy = Math.min(1.9, Math.max(0.35, 1 + 0.5 * patch)) / Math.sqrt(1.25);
    // Chatter: small, and what a wing across the gust does not average out.
    const wingSmooths = 36 / Math.max(36, flying.spanFt);
    const chatter = (size: number) => size * wingSmooths * (0.04 + 0.1 * Math.min(1, Math.max(0, (size - 3) / 7)));
    const edge = Math.max(0.25, 0.5 * flying.spanFt / speed), chat = 0.15;
    const lag = (value: number, to: number, seconds: number) => to + (value - to) * Math.exp(-dt / seconds);
    const step = (a: ReturnType<typeof axis>, size: number, seconds: number) => {
      const keep = Math.exp(-dt / seconds), own = Math.sqrt(1 - keep * keep);
      a.g1 = a.g1 * keep + own * bell();
      a.g2 = a.g2 * keep + (1 - keep) * a.g1;
      // (1 + sqrt(3) T s) / (1 + T s)^2 on white noise, which has a mean square of two.
      const gust = (SQRT3 * a.g1 + (1 - SQRT3) * a.g2) / Math.SQRT2;
      a.e1 = lag(a.e1, gust, edge);
      a.e2 = lag(a.e2, a.e1, edge);
      const near = Math.exp(-dt / chat);
      a.c1 = a.c1 * near + Math.sqrt(1 - near * near) * bell();
      a.c2 = a.c2 * near + (1 - near) * a.c1;
      return (size * a.e2 + chatter(size) * Math.SQRT2 * a.c2) * patchy;
    };
    now.north = step(axes.north, across * 0.7, lasts(along));
    now.east = step(axes.east, across * 0.7, lasts(along));
    now.down = step(axes.down, upDown, lasts(up));
    return now;
  };
}
