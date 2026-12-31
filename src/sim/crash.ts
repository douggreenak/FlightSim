export interface Impact {
  aglFt: number; vsFpm: number; pitch: number; roll: number; gearPos: number; groundHeightFt: number;
}

/** Why the flight has ended, or null. Called after every physics step. */
export function crashReason(s: Impact): string | null {
  if (!Number.isFinite(s.aglFt)) return 'The flight model lost control.';
  if (s.aglFt > s.groundHeightFt + 8) return null;
  if (s.vsFpm < -1000) return 'You hit the ground too hard.';
  // The wheels are what should be touching.
  if (s.aglFt < s.groundHeightFt + 0.5 && s.gearPos < 0.9) return 'You touched down with the gear up.';
  if (Math.abs(s.roll) > 30) return 'A wing hit the ground.';
  if (s.pitch < -12) return 'You hit the ground nose first.';
  if (s.pitch > 25) return 'The tail hit the ground.';
  if (s.aglFt < 0) return 'You hit the ground.';
  return null;
}

/** Below this above the ground (feet) a start in the air is not safe: the elevation data is coarse in the mountains. */
export const START_MARGIN_FT = 500;
/** Where a start in the air is lifted to above the ground (feet). */
export const START_LIFT_FT = 1000;

/**
 * The altitude (feet, sea level) to start in the air at. A link such as alt=2000 over higher ground would start the aircraft
 * inside the mountain, crashed and upside down; that is lifted to a safe height above the ground (groundFt) instead.
 */
export function safeStartAlt(altFt: number, groundFt: number): number {
  if (!Number.isFinite(groundFt)) return altFt;
  return altFt < groundFt + START_MARGIN_FT ? groundFt + START_LIFT_FT : altFt;
}
