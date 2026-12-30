/**
 * How the 737 MAX's twelve spoilers move.
 *
 * Each wing has four flight spoilers, which help the ailerons once the control
 * wheel is turned beyond about ten degrees and serve as speed brakes, and two
 * ground spoilers, inboard and outboard of them, which only rise on the ground
 * to dump the lift and put weight on the wheels for braking.
 */

/** Spoiler angles in degrees for one wing, from the root outwards. */
export type WingSpoilers = [groundIn: number, flightIn1: number, flightIn2: number, flightOut1: number, flightOut2: number, groundOut: number];

const FLIGHT_IN = 38, FLIGHT_OUT = 33, GROUND = 60;
/** How much wheel movement the spoilers ignore. */
const WHEEL_SLACK = 0.12;

const clamp = (x: number, max: number) => Math.min(max, Math.max(0, x));

export interface SpoilerState {
  /** Control wheel, -1 full left to 1 full right. */
  wheel: number;
  /** Speed brake panels, 0 flush to 1 fully up. */
  brake: number;
  /** Ground spoiler panels, 0 flush to 1 fully up. */
  ground: number;
}

export function spoilerAngles({ wheel, brake, ground }: SpoilerState): { left: WingSpoilers; right: WingSpoilers } {
  const roll = clamp((Math.abs(wheel) - WHEEL_SLACK) / (1 - WHEEL_SLACK), 1);
  const wing = (side: -1 | 1): WingSpoilers => {
    // They rise on the wing that is going down, and give way a little on the other.
    const helping = Math.sign(wheel) === side ? roll : -roll;
    const flight = (max: number) => Math.max(ground * max, clamp(brake * max + helping * max, max));
    const inboard = flight(FLIGHT_IN), outboard = flight(FLIGHT_OUT);
    return [ground * GROUND, inboard, inboard, outboard, outboard, ground * GROUND];
  };
  return { left: wing(-1), right: wing(1) };
}

/**
 * Whether the ground spoilers should be up. As on the real aircraft they deploy
 * by themselves when the wheels are on the ground with the thrust levers at
 * idle at speed, landing or abandoning a take-off, and stow when thrust is added.
 */
export function groundSpoilers(up: boolean, onGround: boolean, throttle: number, groundKts: number): boolean {
  if (throttle > 0.15) return false;
  return up || (onGround && throttle < 0.05 && groundKts > 60);
}
