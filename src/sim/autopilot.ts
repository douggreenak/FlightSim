import { angleDiff, wrap360 } from '../nav/geo';
import { isFrontLoc, type VorReading } from '../nav/vor';
import type { Controls, FlightState } from './fdm';

export interface Modes {
  /** Magnetic heading to hold. */
  hdg: number | null;
  /** Track the NAV 1 course. Takes priority over heading once a signal is received. */
  nav: boolean;
  /** Follow an ILS localizer and glide slope tuned on NAV 1. */
  app: boolean;
  alt: number | null;
  spd: number | null;
}

export interface NavInput { reading: VorReading; course: number }

/** What the autopilot steers by: the GPS course if followed, until APP picks up the localizer. */
export function navSource(app: boolean, nav1: NavInput, gps: NavInput | null): NavInput {
  return gps && !(app && isFrontLoc(nav1.reading)) ? gps : nav1;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** How hard each aircraft's autopilot works its controls. */
const HANDLING = {
  // The 737's flight director.
  jet: { bank: 25, aileron: 0.04, damp: 0.02, aileronMax: 0.6, level: 0, climb: 2000, sink: 1800, noseUp: 15, learn: 0.0006, lead: 0.002, elevator: 0.08, pitchDamp: 0.08, trim: 0.08, trimMax: 0.6 },
  // The Cessna's KAP 140: standard rate turns and 500 feet a minute.
  light: { bank: 20, aileron: 0.02, damp: 0.006, aileronMax: 0.3, level: 0.004, climb: 500, sink: 500, noseUp: 12, learn: 0.002, lead: 0.004, elevator: 0.05, pitchDamp: 0.04, trim: 0.05, trimMax: 0.8 },
};

/** Heading, VOR, altitude and speed holds. */
export function createAutopilot(type: keyof typeof HANDLING = 'jet') {
  let gain = HANDLING[type], trimBias = 0;
  const modes: Modes = { hdg: null, nav: false, app: false, alt: null, spd: null };
  let captured = false;
  /** What the autopilot is steering for, in degrees of bank and pitch: the flight director's bars. */
  const command: { roll: number | null; pitch: number | null } = { roll: null, pitch: null };
  let pitchBias: number | null = null, drift = 0, heading: number | null = null, power: number | null = null;

  function reset(next?: keyof typeof HANDLING) {
    if (next) gain = HANDLING[next];
    trimBias = 0;
    Object.assign(modes, { hdg: null, nav: false, app: false, alt: null, spd: null });
    captured = false;
    pitchBias = heading = power = null;
    drift = 0;
    command.roll = command.pitch = null;
  }

  /** Returns the controls to fly with. Call once per physics step. */
  function fly(c: Controls, s: FlightState, headingMag: number, nav: NavInput, dt: number): Controls {
    const out = { ...c };
    const airborne = s.aglFt > 100;
    command.roll = command.pitch = null;

    const ils = modes.app && isFrontLoc(nav.reading);
    const lateral = modes.nav || ils;
    if (airborne && (lateral || modes.hdg !== null)) {
      let target = modes.hdg ?? heading ?? headingMag;
      if (lateral && nav.reading.flag !== 'OFF') {
        const { needle } = nav.reading;
        // Learn the wind correction only when close to the course.
        if (Math.abs(needle) < 0.3) drift = clamp(drift + needle * 1.5 * dt, -20, 20);
        // A localizer is four times as sensitive as a VOR radial.
        heading = wrap360(nav.course + clamp(needle * (ils ? 30 : 60), ils ? -30 : -45, ils ? 30 : 45) + drift);
        target = heading;
      } else if (lateral && heading !== null) target = heading; // Over the station: hold on.
      const bank = clamp(angleDiff(target, headingMag) * 1.5, -gain.bank, gain.bank);
      command.roll = bank;
      // A propeller's torque needs a little aileron held against it, learnt as it goes.
      trimBias = clamp(trimBias + gain.level * (bank - s.roll) * dt, -0.15, 0.15);
      out.aileron = clamp(trimBias + gain.aileron * (bank - s.roll) - gain.damp * s.rollRate, -gain.aileronMax, gain.aileronMax);
    }

    // The glide slope is picked up as the aircraft meets it, then replaces altitude hold.
    const glide = ils ? nav.reading.glide ?? null : null;
    captured = modes.app && (captured || (glide !== null && Math.abs(glide) < 0.3));
    if (captured) modes.alt = null;
    if (airborne && (modes.alt !== null || (captured && glide !== null))) {
      const vs = captured && glide !== null
        ? clamp(-s.groundKts * 5.3 + glide * 900, -1400, 200)
        : clamp((modes.alt! - s.altFt) * 6, -gain.sink, gain.climb);
      const error = vs - s.vsFpm;
      pitchBias = clamp((pitchBias ?? s.pitch) + error * gain.learn * dt, -8, gain.noseUp);
      const pitch = clamp(pitchBias + error * gain.lead, -8, gain.noseUp);
      command.pitch = pitch;
      out.elevator = clamp(-gain.elevator * (pitch - s.pitch) + gain.pitchDamp * s.pitchRate, -0.7, 0.7);
      c.trim = out.trim = clamp(c.trim + out.elevator * gain.trim * dt, -gain.trimMax, gain.trimMax);
    } else pitchBias = null;

    if (modes.spd !== null) {
      const error = modes.spd - s.ias;
      power = clamp((power ?? c.throttle) + error * 0.004 * dt, 0, 1);
      // Keep the thrust levers where the autothrottle has put them.
      c.throttle = out.throttle = clamp(power + error * 0.03, 0, 1);
    } else power = null;

    return out;
  }

  return { modes, command, fly, reset };
}
