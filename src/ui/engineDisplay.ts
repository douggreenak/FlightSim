/** What the 737's engine display shows besides the flight model's own numbers: cautions, and engine figures the model does not report. */
import type { FlightState } from '../sim/fdm';

export interface Message {
  text: string;
  /** Warnings and cautions light the master caution; advisories are only listed. */
  level: 'warning' | 'caution' | 'advisory';
}

type Inputs = Pick<FlightState, 'fuelLbs' | 'onGround' | 'aglFt' | 'gearPos' | 'flapsNorm' | 'ias' | 'alphaDeg' | 'engines' | 'parked' | 'speedbrakePos' | 'groundSpoilerPos'> & Partial<Pick<FlightState, 'autobrake' | 'autobrakeOn' | 'brakeTempC'>> & { mach?: number };

/** Total fuel below which the low fuel caution comes on, in pounds. */
export const LOW_FUEL_LBS = 2000;

/** The messages to show, most urgent first, from the state of the aircraft. */
export function messages(s: Inputs): Message[] {
  const out: Message[] = [];
  const airborne = !s.onGround && s.aglFt > 5;
  if (airborne && s.ias > 25 && s.alphaDeg > 12) out.push({ text: 'STALL', level: 'warning' });
  // Vmo is 340 knots and Mmo 0.82: whichever is reached first.
  if (s.ias > 340 || (s.mach ?? 0) > 0.82) out.push({ text: 'OVERSPEED', level: 'warning' });
  // The landing configuration warning: low, with flaps for landing and the wheels still up.
  if (airborne && s.aglFt < 1000 && s.flapsNorm > 0.55 && s.gearPos < 0.99) out.push({ text: 'CONFIG GEAR NOT DOWN', level: 'warning' });
  s.engines.forEach((e, i) => {
    if (airborne && e.n2 < 40) out.push({ text: `ENG ${i + 1} FAIL`, level: 'caution' });
  });
  if (s.fuelLbs < LOW_FUEL_LBS) out.push({ text: 'LOW FUEL', level: 'caution' });
  if (s.speedbrakePos > 0.01 || s.groundSpoilerPos > 0.01) out.push({ text: 'SPEEDBRAKES EXTENDED', level: 'advisory' });
  if (s.brakeTempC !== undefined && s.brakeTempC > 750) out.push({ text: 'BRAKE TEMP', level: 'caution' });
  if (s.autobrake && s.onGround) out.push({ text: s.autobrakeOn ? 'AUTO BRAKE ON' : 'AUTO BRAKE ARMED', level: 'advisory' });
  if (s.parked && s.onGround) out.push({ text: 'PARKING BRAKE SET', level: 'advisory' });
  return out;
}

const ORDER = { warning: 0, caution: 1, advisory: 2 };

/** The flight model's messages and those of the systems layer together, most urgent first (stable within a level). */
export function allMessages(s: Inputs, extra: Message[] = []): Message[] {
  if (!extra.length) return messages(s);
  const seen = new Set<string>();
  return [...messages(s), ...extra].filter(m => !seen.has(m.text) && seen.add(m.text)).sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}

/** Whether the master caution is lit. */
export const masterCaution = (list: Message[]) => list.some(m => m.level !== 'advisory');

/** A small slow drift for the last digits of a figure, as a live reading has: it never settles on one value. */
export function wobble(t: number, seed: number, amount: number): number {
  return amount * (0.6 * Math.sin(1.7 * t + seed) + 0.4 * Math.sin(4.3 * t + 2.1 * seed));
}

/** Engine figures the flight model does not report, estimated from core speed N2 and fan speed N1. */
export function engineFigures(n1: number, n2: number) {
  const running = n2 > 10;
  return {
    oilPsi: running ? 25 + 0.32 * n2 : 0,
    oilC: running ? 40 + 0.65 * n2 : 15,
    /** Vibration in the cockpit's arbitrary units, 0 to 5. */
    vib: running ? 0.15 + 0.006 * n1 : 0,
    /** Hydraulic pressure of the system this engine drives, psi. */
    hydPsi: n2 > 40 ? 3000 : 0,
  };
}
