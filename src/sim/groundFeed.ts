/**
 * The ground height the flight model is given, and whether it can be trusted just now.
 *
 * The page reads the terrain under the aircraft each frame. Real terrain changes under a moving aircraft no faster than its
 * slope allows (75 degrees at the very steepest). Anything quicker is not terrain but the data changing: the first tile of
 * a new place arriving, a tile edge, a start placed by the airport's listed height. Handed straight to the flight model such
 * a step puts the aircraft inside the ground in one physics step (and the wheels then throw it into the air). So a reading
 * that jumps is held apart, and the flight model keeps the height it had, until the readings have been steady for a while;
 * only then is the new height taken up. Until then the ground is "unsure" and a crash has to be a wheel on the ground.
 */

/** Steepest terrain taken as real: rise over run. */
export const MAX_SLOPE = 3.5;
/** A change in one frame allowed on top of the slope, metres (a stationary aircraft sees the ground settle a little). */
export const STEADY_M = 0.4;
/** How long the readings must be steady before a jump is believed, seconds. */
export const STEADY_S = 1;
/** On the ground a believed jump is taken up this slowly (metres a second), so that the wheels are not thrown. */
export const SETTLE_MPS = 0.5;

const M = 0.3048;

export function createGroundFeed() {
  let applied: number | null = null, read: number | null = null;
  /** Seconds the readings have been steady since the last jump; null when they are not in doubt. */
  let steady: number | null = null;
  let gap = 0;
  return {
    /** The aircraft is somewhere new: the height it was placed at is taken as it stands. */
    snap(ft: number) { applied = read = ft; steady = null; gap = 0; },
    /**
     * One frame. `ft` is the terrain height read under the aircraft, null while its tile is not loaded. `airborne`: no wheel
     * is on the ground. Returns the height (feet) to give the flight model, or null for no change.
     */
    update(ft: number | null, dt: number, groundFps: number, airborne: boolean): number | null {
      if (ft === null) {
        gap += dt;
        // What the height turns out to be, when the tile comes, is a change of the data, however the aircraft has moved.
        steady = 0;
        return null;
      }
      const limit = (MAX_SLOPE * groundFps * M * Math.max(dt, gap + dt) + STEADY_M) / M;
      const jumped = read !== null && Math.abs(ft - read) > limit;
      const fresh = gap > 0;
      gap = 0;
      read = ft;
      if (applied === null) { applied = ft; return ft; }
      if (jumped || fresh) steady = 0;
      else if (steady !== null) steady += dt;
      if (steady === null) { applied = ft; return applied; }
      if (steady < STEADY_S) return null;
      // Believed: in the air the aircraft is simply where it is over that ground; on the wheels the ground comes up gently.
      if (airborne) { applied = ft; steady = null; return applied; }
      const step = (SETTLE_MPS * dt) / M, change = ft - applied;
      if (Math.abs(change) <= step) { applied = ft; steady = null; } else applied += Math.sign(change) * step;
      return applied;
    },
    /** Whether the ground is in doubt: a reading that jumped, a tile that was missing, or a height not yet taken up. */
    get unsure() { return steady !== null; },
    get applied() { return applied; },
    get read() { return read; },
  };
}
