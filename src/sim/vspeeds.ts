/**
 * Reference speeds for the 737 MAX 8, from its weight. These are approximate: the
 * speeds are taken at 150,000 lb and scaled with the square root of the weight, as
 * stall speed is. They are for the look of the flight display, not for a real checklist.
 */
export const EMPTY_LBS = 99400, PAYLOAD_LBS = 28000;
const REFERENCE_LBS = 150000;

export const weightLbs = (fuelLbs: number) => EMPTY_LBS + PAYLOAD_LBS + Math.max(0, fuelLbs);

export interface VSpeeds {
  /** Take-off: decision, rotate and climb-out speeds. */
  v1: number; vr: number; v2: number;
  /** Final approach speeds with flaps 30 and flaps 40. */
  vref30: number; vref40: number;
  /** The slowest speed to fly with each flap setting, as the flaps are drawn in: [knots, setting]. */
  manoeuvre: [number, string][];
}

export function vSpeeds(weight: number): VSpeeds {
  const k = Math.sqrt(Math.max(90000, Math.min(180000, weight)) / REFERENCE_LBS);
  const round = (v: number) => Math.round(v * k);
  const vref40 = round(138);
  // Each flap setting's manoeuvring speed is a fixed margin over the flaps 40 reference speed.
  const manoeuvre: [number, string][] = [[80, 'UP'], [60, '1'], [40, '5'], [20, '15'], [10, '25']].map(([over, name]) => [vref40 + (over as number), name as string]);
  return { v1: round(138), vr: round(145), v2: round(155), vref30: round(143), vref40, manoeuvre };
}

/**
 * Where the flight director's bars are from their cross-hairs, in degrees of bank and pitch still to
 * make: positive is to the right, and up. Null for a bar when nothing is being steered for.
 */
export function flightDirector(command: { roll: number | null; pitch: number | null }, roll: number, pitch: number) {
  return {
    roll: command.roll === null ? null : command.roll - roll,
    pitch: command.pitch === null ? null : command.pitch - pitch,
  };
}
