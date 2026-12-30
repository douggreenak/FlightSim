import { angleDiff, wrap360 } from '../nav/geo';
import type { VorReading } from '../nav/vor';
import type { Controls, FlightState } from './fdm';

export interface Modes {
  /** Magnetic heading to hold. */
  hdg: number | null;
  /** Track the NAV 1 course. Takes priority over heading once a signal is received. */
  nav: boolean;
  alt: number | null;
  spd: number | null;
}

export interface NavInput { reading: VorReading; course: number }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Heading, VOR, altitude and speed holds for the 737. */
export function createAutopilot() {
  const modes: Modes = { hdg: null, nav: false, alt: null, spd: null };
  let pitchBias: number | null = null, drift = 0, heading: number | null = null, power: number | null = null;

  function reset() {
    Object.assign(modes, { hdg: null, nav: false, alt: null, spd: null });
    pitchBias = heading = power = null;
    drift = 0;
  }

  /** Returns the controls to fly with. Call once per physics step. */
  function fly(c: Controls, s: FlightState, headingMag: number, nav: NavInput, dt: number): Controls {
    const out = { ...c };
    const airborne = s.aglFt > 100;

    if (airborne && (modes.nav || modes.hdg !== null)) {
      let target = modes.hdg ?? heading ?? headingMag;
      if (modes.nav && nav.reading.flag !== 'OFF') {
        const { needle } = nav.reading;
        // Learn the wind correction only when close to the course.
        if (Math.abs(needle) < 0.3) drift = clamp(drift + needle * 1.5 * dt, -20, 20);
        heading = wrap360(nav.course + clamp(needle * 60, -45, 45) + drift);
        target = heading;
      } else if (modes.nav && heading !== null) target = heading; // Over the station: hold on.
      const bank = clamp(angleDiff(target, headingMag) * 1.5, -25, 25);
      out.aileron = clamp(0.04 * (bank - s.roll) - 0.02 * s.rollRate, -0.6, 0.6);
    }

    if (airborne && modes.alt !== null) {
      const vs = clamp((modes.alt - s.altFt) * 6, -1800, 2000);
      const error = vs - s.vsFpm;
      pitchBias = clamp((pitchBias ?? s.pitch) + error * 0.0006 * dt, -8, 15);
      const pitch = clamp(pitchBias + error * 0.002, -8, 15);
      out.elevator = clamp(-0.08 * (pitch - s.pitch) + 0.08 * s.pitchRate, -0.7, 0.7);
      c.trim = out.trim = clamp(c.trim + out.elevator * 0.08 * dt, -0.6, 0.6);
    } else pitchBias = null;

    if (modes.spd !== null) {
      const error = modes.spd - s.ias;
      power = clamp((power ?? c.throttle) + error * 0.004 * dt, 0, 1);
      // Keep the thrust levers where the autothrottle has put them.
      c.throttle = out.throttle = clamp(power + error * 0.03, 0, 1);
    } else power = null;

    return out;
  }

  return { modes, fly, reset };
}
