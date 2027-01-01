export interface Impact {
  aglFt: number; vsFpm: number; pitch: number; roll: number; gearPos: number; groundHeightFt: number;
  /** A wheel is on the ground (the flight model's own word for it). Without it, contact is judged from the height. */
  onGround?: boolean;
  /** The fastest sink (negative, feet a minute) of the last moment, when it is kept: a strut slows the aircraft within a step of touching. */
  sinkFpm?: number;
  /** How long the wheels have been on the ground without a break, seconds: an aircraft that has been rolling for a while did not just land. */
  onGroundS?: number;
  /** How far out the lowest wing point reaches, and how high it is above the ground when parked (feet): a bank only strikes when the wing can reach the ground. */
  wingReachFt?: number; wingClearFt?: number;
}

/** Nose down further than this, at the ground, is a strike; further than NOSE_OVER even while rolling is a nose-over (degrees). */
export const NOSE_DOWN = 12, NOSE_OVER = 25;
/** The wheels have been down this long (seconds) when the aircraft is taken as rolling, not landing. */
export const ROLLING_S = 1.5;
/** A sink faster than this (feet a minute) at touchdown breaks the aircraft. */
export const HARD_FPM = 1000;

/** Why the flight has ended, or null. The verdict of one moment; `createCrashWatch` adds the patience the page needs. */
export function crashReason(s: Impact): string | null {
  if (!Number.isFinite(s.aglFt)) return 'The flight model lost control.';
  if (s.aglFt > s.groundHeightFt + 8) return null;
  // How far the reference point is above where it sits parked: the wheels are on the ground at 0.
  const h = s.aglFt - s.groundHeightFt;
  const touching = s.onGround ?? h < 1;
  const sink = Math.min(s.vsFpm, s.sinkFpm ?? s.vsFpm);
  if (sink < -HARD_FPM && (touching || h < 1 || s.aglFt < 0)) return 'You hit the ground too hard.';
  // The wheels are what should be touching.
  if (h < 0.5 && s.gearPos < 0.9) return 'You touched down with the gear up.';
  if (Math.abs(s.roll) > 30) {
    // A wing far above the ground is not a strike, whatever the bank: it has to reach down to it.
    const drop = s.wingReachFt === undefined ? Infinity : s.wingReachFt * Math.sin((Math.abs(s.roll) * Math.PI) / 180) - (s.wingClearFt ?? 0) + 0.5;
    if (h < drop) return 'A wing hit the ground.';
  }
  // An attitude is only a strike at the ground: nose or tail a hand's breadth above it is still flying.
  // Braking hard pitches the nose down on its strut, and a nose wheel that has rolled a while did not strike first: only the touchdown itself counts.
  const rolling = (s.onGroundS ?? 0) > ROLLING_S;
  if (s.pitch < -NOSE_DOWN && (touching || h < 2) && (!rolling || s.pitch < -NOSE_OVER)) return 'You hit the ground nose first.';
  if (s.pitch > 25 && (touching || h < 2)) return 'The tail hit the ground.';
  if (s.aglFt < 0) return 'You hit the ground.';
  return null;
}

/** What the page shows about a crash, so that a report of a false one can be diagnosed from a screenshot. */
export interface CrashNumbers {
  aglFt: number; altFt: number; groundFt: number; mapFt: number | null; vsFpm: number; sinkFpm: number; pitch: number; roll: number; gearPos: number;
  onGround: boolean; unsure: boolean; sinceStartS: number; gs: number;
}
export interface CrashReport { reason: string; numbers: CrashNumbers }

const n = (v: number | null, digits = 0) => (v === null || !Number.isFinite(v) ? '?' : v.toFixed(digits));
/** The numbers behind a crash on one line. */
export function crashLine(c: CrashNumbers): string {
  return `agl ${n(c.aglFt, 1)} ft, ground ${n(c.groundFt)} ft (map ${n(c.mapFt)}), alt ${n(c.altFt)} ft, vs ${n(c.vsFpm)} (worst ${n(c.sinkFpm)}) fpm, ` +
    `pitch ${n(c.pitch, 1)}, roll ${n(c.roll, 1)}, gear ${n(c.gearPos, 2)}, ${c.onGround ? 'wheels down' : 'in the air'}, ${n(c.gs)} kt, ${n(c.sinceStartS, 1)} s since start${c.unsure ? ', ground unsure' : ''}`;
}

/** No crash is declared in the first moments of a flight: what is under the aircraft has not been read yet. */
export const GRACE_S = 1;
/** How long a contact other than a hard touchdown must last to count, seconds. */
export const SUSTAIN_S = 0.1;
/** Further below the ground than this (feet) needs no patience: the ground has been judged steady by then. */
const DEEP_FT = 2;
/** The look back for the fastest sink, seconds. */
const LOOK_BACK_S = 0.3;

/**
 * Crash judgement over time. A hard touchdown counts at once; every other contact must last a tenth of a second (a glitch of
 * the ground height lasts a step or two); nothing counts in the first second after a start; and while the ground under an
 * aircraft in the air is in doubt (a tile just arrived, or the height jumped) only a wheel on the ground counts.
 */
export function createCrashWatch() {
  let age = 0, held = 0, heldReason = '', down = 0, lastAgl = Infinity;
  const recent: number[] = [];
  return {
    reset() { age = held = down = 0; lastAgl = Infinity; heldReason = ''; recent.length = 0; },
    step(s: Impact, dt: number, extra: { groundFt: number; mapFt: number | null; altFt: number; unsure: boolean; gs: number }): CrashReport | null {
      age += dt;
      down = s.onGround ? down + dt : 0;
      recent.push(s.vsFpm);
      if (recent.length > Math.ceil(LOOK_BACK_S / dt)) recent.shift();
      const sinkFpm = Math.min(...recent);
      const numbers: CrashNumbers = {
        aglFt: s.aglFt, altFt: extra.altFt, groundFt: extra.groundFt, mapFt: extra.mapFt, vsFpm: s.vsFpm, sinkFpm, pitch: s.pitch, roll: s.roll,
        gearPos: s.gearPos, onGround: !!s.onGround, unsure: extra.unsure, sinceStartS: age, gs: extra.gs,
      };
      if (!Number.isFinite(s.aglFt)) {
        // Thrown into the ground the flight model gives up: that is a crash at the ground if it was low, not a loss of control.
        return { reason: lastAgl < 50 ? 'You hit the ground.' : 'The flight model lost control.', numbers: { ...numbers, aglFt: lastAgl } };
      }
      lastAgl = s.aglFt;
      const reason = age < GRACE_S || (extra.unsure && !s.onGround) ? null : crashReason({ ...s, sinkFpm, onGroundS: down });
      if (reason === null) { held = 0; heldReason = ''; return null; }
      held = reason === heldReason ? held + dt : dt;
      heldReason = reason;
      return reason === 'You hit the ground too hard.' || s.aglFt < -DEEP_FT || held >= SUSTAIN_S ? { reason, numbers } : null;
    },
  };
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
