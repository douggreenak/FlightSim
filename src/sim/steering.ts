/**
 * Nose-wheel steering driven by the rudder.
 *
 * The Cessna's nose wheel is steered by the rudder pedals through a linkage; the 737's through the pedals (a few
 * degrees) and the tiller (much more). Either way, taxiing is done with the rudder axis: full nose-wheel
 * authority at walking pace, fading away as the aerodynamic rudder takes over, and only a small blend left
 * through the take-off and landing roll to help hold the centreline. None in the air.
 */

export interface SteerSpec {
  /** The most the flight model's nose wheel can turn (the gear's max_steer), in degrees. */
  maxDeg: number;
  /** Nose-wheel angle at full rudder when taxiing, in degrees. The 737's is the tiller-assisted angle. */
  taxiDeg: number;
  /** Ground speed in knots up to which the rudder has full authority over the nose wheel. */
  fullKts: number;
  /** Speed at which the authority has faded to `keep`. */
  blendKts: number;
  /** Speed at which it has faded to nothing: the aerodynamic rudder looks after the rest. */
  endKts: number;
  /** Share of the taxi authority kept in the take-off and landing roll, between `blendKts` and `endKts`. */
  keep: number;
}

const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** How much of the taxi nose-wheel angle the rudder commands at this ground speed: 1 down to 0, smoothly. */
export function steerGain(kts: number, s: SteerSpec): number {
  const v = Math.abs(kts);
  if (v <= s.fullKts) return 1;
  if (v <= s.blendKts) return 1 - (1 - s.keep) * smooth((v - s.fullKts) / (s.blendKts - s.fullKts));
  return s.keep * (1 - smooth((v - s.blendKts) / (s.endKts - s.blendKts)));
}

/**
 * The nose-wheel command for the flight model, -1 to 1 of its travel (positive to the right).
 * `rudder` is the pedal position, -1 to 1; the wheel is not steered unless it is on the ground.
 */
export function nosewheelCommand(rudder: number, kts: number, noseOnGround: boolean, s: SteerSpec): number {
  if (!noseOnGround) return 0;
  return Math.max(-1, Math.min(1, rudder)) * steerGain(kts, s) * Math.min(1, s.taxiDeg / s.maxDeg);
}

/** Moves `from` towards `to` by at most `rate` per second over `dt`, so that the wheel never snaps. */
export function slew(from: number, to: number, rate: number, dt: number): number {
  const d = rate * dt;
  return from + Math.max(-d, Math.min(d, to - from));
}

/** How fast the nose wheel follows its command: about a third of a second from centre to full lock. */
export const STEER_RATE = 3;
