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
  return { across: Math.max(mechanical, gusting) + 0.4 * thermals, upDown: (0.45 * Math.max(mechanical, gusting) + thermals) * clear };
}

/** Gusts that wander as real ones do: each moment near the last, averaging nothing. */
export function createGusts(seed = 1) {
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bell = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  const now = { north: 0, east: 0, down: 0 };
  return (dt: number, { across, upDown }: Roughness) => {
    const step = (value: number, size: number, seconds: number) => {
      const keep = Math.exp(-dt / seconds);
      return value * keep + size * Math.sqrt(1 - keep * keep) * bell();
    };
    now.north = step(now.north, across * 0.7, 1.8);
    now.east = step(now.east, across * 0.7, 1.8);
    now.down = step(now.down, upDown, 1.1);
    return now;
  };
}
