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
  /** Ground speed, knots. Unknown counts as fast (the old one-moment way). */
  gsKts?: number;
  /** A sink (feet a minute) above which a touchdown is a crash, for this aircraft. */
  hardFpm?: number;
  /** The ground under the aircraft is water. */
  water?: boolean;
}

/**
 * What counts as a crash is kept forgiving, as in a relaxed sim: only clearly destructive events. Everything else (a firm or bad
 * landing, a bounce, a wheel or wing touching the grass, a scrape of the tail or nose at walking pace, taxiing into a bank, a
 * stop or a skid) is simply flown on.
 */
/** Nose down or tail up further than this (degrees), at the ground and at speed, is a nose-over or a tail strike. */
export const NOSE_OVER = 35, TAIL_OVER = 35;
/** A bank steeper than this (degrees), with a wing reaching the ground, at speed, is a cartwheel. */
export const CARTWHEEL_ROLL = 55;
/** Below this speed (knots, all movements counted) a contact is a bump, not a crash. */
export const SLOW_KTS = 60;
/** A sink faster than this (feet a minute) at touchdown breaks the aircraft when the aircraft does not say (see Aircraft.hardFpm). */
export const HARD_FPM = 1800;
/** A water landing at more than this ground speed (knots) is a crash, wheels being no float. */
export const WATER_KTS = 40;
/** The wheels have been down this long (seconds) when the aircraft is taken as rolling, not landing. */
export const ROLLING_S = 3;

/** How fast the aircraft is closing on the ground, in all directions (knots). */
export const speedKts = (s: Pick<Impact, 'vsFpm' | 'gsKts'>) => Math.hypot(s.gsKts ?? 0, s.vsFpm / 101.27);

/** Why the flight has ended, or null. The verdict of one moment; `createCrashWatch` adds the patience the page needs. */
export function crashReason(s: Impact): string | null {
  if (!Number.isFinite(s.aglFt)) return 'The flight model lost control.';
  if (s.aglFt > s.groundHeightFt + 8) return null;
  // How far the reference point is above where it sits parked: the wheels are on the ground at 0.
  const h = s.aglFt - s.groundHeightFt;
  const touching = s.onGround ?? h < 1;
  const sink = Math.min(s.vsFpm, s.sinkFpm ?? s.vsFpm);
  const gs = s.gsKts ?? Infinity, fast = speedKts({ vsFpm: sink, gsKts: s.gsKts ?? 0 }) > SLOW_KTS || gs === Infinity;
  if (sink < -(s.hardFpm ?? HARD_FPM) && (touching || h < 1 || s.aglFt < 0)) return 'You hit the ground too hard.';
  // Wheels are no floats. Rolling on a water lane after a take-off run does not count, only touching down on it.
  if (s.water && touching && gs > WATER_KTS && (s.onGroundS ?? 0) < ROLLING_S) return 'You landed on the water.';
  // A belly on the ground at speed (a gear-up landing) is destructive; at walking pace it is a scrape.
  if (h < 0.5 && s.gearPos < 0.9 && fast) return 'You touched down with the gear up.';
  if (Math.abs(s.roll) > CARTWHEEL_ROLL && gs > SLOW_KTS / 1.5) {
    // A wing far above the ground is not a strike, whatever the bank: it has to reach down to it.
    const drop = s.wingReachFt === undefined ? Infinity : s.wingReachFt * Math.sin((Math.abs(s.roll) * Math.PI) / 180) - (s.wingClearFt ?? 0) + 0.5;
    if (h < drop) return 'A wing hit the ground.';
  }
  // An attitude is only a strike at the ground, and only a steep one at speed: a nose or tail scraped at walking pace is nothing.
  if (s.pitch < -NOSE_OVER && (touching || h < 2) && fast) return 'You hit the ground nose first.';
  if (s.pitch > TAIL_OVER && (touching || h < 2) && fast) return 'The tail hit the ground.';
  // The body in the ground: a dive, a mountain, a cliff. Slowly (taxiing into a bank) it is only stuck, see `stuck`.
  if (s.aglFt < 0 && fast) return 'You hit the ground.';
  return null;
}

/** In the ground but too slowly for a crash: soft ground, a bank at taxi speed, a start placed a little low. The page lifts such an aircraft out. */
export function stuck(s: Impact): boolean {
  return Number.isFinite(s.aglFt) && s.aglFt < -1 && crashReason(s) === null;
}

/** What the page shows about a crash, so that a report of a false one can be diagnosed from a screenshot. */
export interface CrashNumbers {
  aglFt: number; altFt: number; groundFt: number; mapFt: number | null; vsFpm: number; sinkFpm: number; pitch: number; roll: number; gearPos: number;
  onGround: boolean; unsure: boolean; sinceStartS: number; gs: number;
}
/** `crash` is the end of a flight (or the notice that it was a hard one); `stuck` is an aircraft to lift out of the ground, quietly. */
export interface CrashReport { reason: string; numbers: CrashNumbers; kind?: 'crash' | 'stuck' }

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
/** How long an aircraft must have been in the ground at walking pace to be lifted out, seconds. */
const STUCK_S = 0.5;

/**
 * Crash judgement over time. A hard touchdown counts at once; every other contact must last a tenth of a second (a glitch of
 * the ground height lasts a step or two); nothing counts in the first second after a start; and while the ground under an
 * aircraft in the air is in doubt (a tile just arrived, or the height jumped) only a wheel on the ground counts.
 */
export function createCrashWatch() {
  let age = 0, held = 0, heldReason = '', down = 0, lastAgl = Infinity, buried = 0;
  const recent: number[] = [];
  return {
    /** After a crash the flight goes on: nothing counts for a few seconds while the aircraft is put back on the ground. */
    hold(seconds: number) { age = Math.min(age, GRACE_S - seconds); held = buried = 0; heldReason = ''; recent.length = 0; },
    reset() { age = held = down = buried = 0; lastAgl = Infinity; heldReason = ''; recent.length = 0; },
    step(s: Impact, dt: number, extra: { groundFt: number; mapFt: number | null; altFt: number; unsure: boolean; gs: number; water?: boolean }): CrashReport | null {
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
        return { reason: lastAgl < 50 ? 'You hit the ground.' : 'The flight model lost control.', numbers: { ...numbers, aglFt: lastAgl }, kind: 'crash' };
      }
      lastAgl = s.aglFt;
      const seen: Impact = { ...s, sinkFpm, onGroundS: down, gsKts: extra.gs, water: extra.water };
      const reason = age < GRACE_S || (extra.unsure && !s.onGround) ? null : crashReason(seen);
      // In the ground but slow: not a crash, yet the aircraft cannot stay there.
      buried = age >= GRACE_S && !extra.unsure && stuck(seen) ? buried + dt : 0;
      if (buried > STUCK_S) { buried = 0; return { reason: 'The aircraft was stuck in the ground.', numbers, kind: 'stuck' }; }
      if (reason === null) { held = 0; heldReason = ''; return null; }
      held = reason === heldReason ? held + dt : dt;
      heldReason = reason;
      return reason === 'You hit the ground too hard.' || s.aglFt < -DEEP_FT || held >= SUSTAIN_S ? { reason, numbers, kind: 'crash' } : null;
    },
  };
}

/** How long a start waits for the elevation data under it, in ms: briefly for a start from the list, much longer for a link or a paused start, so that the same link always starts at the same height. */
export const GROUND_HOLD_MS = 3000, GROUND_HOLD_LINK_MS = 15000;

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

/** A requested height this close above the ground (feet), or under it, means "on the ground here": the aircraft is set down at ground level. */
export const START_ON_GROUND_FT = 25;

/**
 * The height to start at, given the height asked for and the ground under the start (both feet above sea level): null when the
 * request is at or under the ground, which puts the aircraft on the ground there (the same as a start on a runway), otherwise
 * `safeStartAlt`. The same request over the same ground always gives the same answer, whatever the time of day.
 */
export function spawnAlt(altFt: number, groundFt: number): number | null {
  if (!Number.isFinite(groundFt)) return altFt;
  return altFt <= groundFt + START_ON_GROUND_FT ? null : safeStartAlt(altFt, groundFt);
}

/**
 * The ground a start in the air must clear (metres): the highest of the readings that are known, the coarse elevation picture
 * and the fine one, since on a mountainside the coarse one can lie well below the slope under the aircraft. Null when none is known.
 */
export function startGround(...readings: (number | null | undefined)[]): number | null {
  const known = readings.filter((h): h is number => typeof h === 'number' && Number.isFinite(h));
  return known.length ? Math.max(...known) : null;
}
