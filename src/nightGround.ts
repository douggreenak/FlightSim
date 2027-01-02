/**
 * The colour of the ground at night. It is lit by what the night has: starlight (cool and neutral), the moon (whiter, and stronger the
 * higher and fuller it is), and a little green from the northern lights. The aurora is the weakest of the three on the ground (it is
 * bright in the sky, but gives the land only a faint cast), so its share is capped.
 */

export type Rgb = [number, number, number];

/** The cast of starlit ground: cool and near neutral (the old look was a saturated teal). */
export const STARLIGHT: Rgb = [0.93, 0.99, 1.09];
/** The cast of moonlit ground: a little warmer and whiter than starlight. */
export const MOONLIGHT: Rgb = [0.98, 1.0, 1.04];
/** The most that the aurora adds on the ground, as a share (about 1 to 3 per cent of the green). */
export const AURORA_GROUND_CAP = 0.035;

/** Divides by the brightness, so that a cast changes hue and not how bright the ground is. */
function keepBrightness(c: Rgb): Rgb {
  const y = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  return [c[0] / y, c[1] / y, c[2] / y];
}

/**
 * The night cast of the ground: `moon` is how much moonlight there is (0 to 1: the lit share of the face times how high it stands), `aurora`
 * how strong the northern lights are (0 to about 0.8). Brightness-preserving, so multiplying a grey by it gives the same grey in another tint.
 */
export function nightCast(moon: number, aurora: number): Rgb {
  const m = Math.max(0, Math.min(1, moon)) * 0.7;
  const a = Math.min(AURORA_GROUND_CAP, Math.max(0, aurora) * AURORA_GROUND_CAP / 0.8);
  const c: Rgb = [
    STARLIGHT[0] + (MOONLIGHT[0] - STARLIGHT[0]) * m,
    STARLIGHT[1] + (MOONLIGHT[1] - STARLIGHT[1]) * m + a,
    STARLIGHT[2] + (MOONLIGHT[2] - STARLIGHT[2]) * m,
  ];
  return keepBrightness(c);
}
