/**
 * The camera's lens and its floor: the numbers behind the field of view and the rule that the camera stays above the ground.
 * Plain functions with no graphics in them, so that tests can hold them to their word.
 */

const rad = Math.PI / 180, deg = 180 / Math.PI;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** The shape every default is written for: the horizontal angle a default names is the one on a 16:9 screen. */
export const REFERENCE_ASPECT = 16 / 9;
/** The widest the picture may be across before a flat (rectilinear) picture stretches its edges too much. */
export const MAX_HORIZONTAL_DEG = 112;
/** The narrowest, so that a 4:3 screen or a tall window still has some width to it. */
export const MIN_HORIZONTAL_DEG = 64;
/** The most the picture may show top to bottom: a phone held upright is the case that asks for it. */
export const MAX_VERTICAL_DEG = 100;

/** Horizontal angle (degrees) of a picture with this vertical angle and shape. */
export const horizontalFov = (verticalDeg: number, aspect: number) => 2 * Math.atan(Math.tan(verticalDeg * rad / 2) * aspect) * deg;
/** Vertical angle (degrees) of a picture with this horizontal angle and shape. */
export const verticalOf = (horizontalDeg: number, aspect: number) => 2 * Math.atan(Math.tan(horizontalDeg * rad / 2) / aspect) * deg;

/**
 * The vertical field of view for a screen of this shape, from the horizontal angle wanted on a 16:9 screen.
 *
 * What the eye sees up and down stays as it is on a 16:9 screen, so a wider screen shows more to the sides, as a
 * wider window would. Past MAX_HORIZONTAL_DEG (a 32:9 monitor) the width stops growing, so the edges are not stretched;
 * below MIN_HORIZONTAL_DEG (4:3, or a narrow window) the height grows to keep some width.
 */
export function verticalFov(horizontalAt16x9Deg: number, aspect: number): number {
  const a = clamp(aspect, 0.2, 10);
  const wanted = clamp(horizontalAt16x9Deg, 20, 140);
  let v = verticalOf(wanted, REFERENCE_ASPECT);
  const across = horizontalFov(v, a);
  const limit = clamp(across, Math.min(wanted, MIN_HORIZONTAL_DEG), MAX_HORIZONTAL_DEG);
  if (limit !== across) v = verticalOf(limit, a);
  return Math.min(MAX_VERTICAL_DEG, v);
}

/**
 * The horizontal angle the player's own setting asks for, in the same terms: the setting is the width on a 16:9 screen
 * for the cockpit view, and the other views widen or narrow in step with it (`own` is that view's usual width).
 */
export function scaledHorizontal(own: number, setting: number | null, cockpitUsual: number): number {
  if (setting === null) return own;
  return 2 * Math.atan(Math.tan(own * rad / 2) * Math.tan(setting * rad / 2) / Math.tan(cockpitUsual * rad / 2)) * deg;
}

/** The ends of the field of view setting, in degrees across on a 16:9 screen. */
export const FOV_RANGE = { min: 50, max: 110 } as const;
export const clampFov = (deg: number) => clamp(Math.round(deg), FOV_RANGE.min, FOV_RANGE.max);
/** Reads a saved setting: a number in range, or null for the aircraft's own. */
export function readFov(stored: string | null | undefined): number | null {
  if (stored === null || stored === undefined || stored === '') return null;
  const v = Number(stored);
  return Number.isFinite(v) && v > 0 ? clampFov(v) : null;
}

/** How close to the ground the camera may come, in metres, outside and in the cockpit (where the eye already stands above the wheels). */
export const CLEARANCE_M = { outside: 1.5, inside: 1.0 } as const;
/** The distance over which the camera eases onto its floor. */
export const SOFT_M = { outside: 1.2, inside: 0.3 } as const;

/**
 * The camera's height after keeping it above a floor (the ground or the pavement) by `clearance` metres.
 *
 * Above `clearance + soft` nothing changes. Below it, the height eases onto the floor with a curve that is smooth where it
 * starts (no pop as the camera dips) and never lets the camera under `floor + clearance`, however far it is dragged down.
 */
export function aboveGround(y: number, floor: number | null, clearance: number, soft: number): number {
  if (floor === null || !Number.isFinite(floor) || !Number.isFinite(y)) return y;
  const d = y - floor - clearance;
  if (d >= soft) return y;
  const lifted = d <= -soft ? 0 : ((d + soft) * (d + soft)) / (4 * soft);
  return floor + clearance + lifted;
}
