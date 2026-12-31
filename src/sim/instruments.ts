/** Height an altimeter shows when its setting differs from the real pressure (inHg). */
export const indicatedAltitude = (trueFt: number, setting: number, actual: number) => trueFt + (setting - actual) * 1000;

/** Wind between a surface report and the wind aloft, blending from 2000 to 6000 ft above ground. */
export function windAt(aglFt: number, surface: [number, number], aloft: [number, number] | null): [number, number] {
  if (!aloft) return surface;
  const t = Math.max(0, Math.min(1, (aglFt - 2000) / 4000));
  const turn = ((aloft[0] - surface[0] + 540) % 360) - 180;
  return [(surface[0] + turn * t + 360) % 360, surface[1] + (aloft[1] - surface[1]) * t];
}

export interface Calibration { min: number; centre: number; max: number }

/** Rescales a joystick axis so its real travel covers -1 to 1. */
export function calibrate(v: number, c?: Calibration): number {
  if (!c) return v;
  const span = v < c.centre ? c.centre - c.min : c.max - c.centre;
  return span < 0.1 ? v : Math.max(-1, Math.min(1, (v - c.centre) / span));
}

/** Course over the ground from the east and north speeds; the heading while hardly moving. */
export function trackOf(east: number, north: number, heading: number): number {
  return Math.hypot(east, north) < 3 ? heading : (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
}
