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
