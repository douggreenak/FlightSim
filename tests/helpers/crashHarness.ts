import { STEP, type Controls, type Start } from '../../src/sim/fdm';
import { AIRCRAFT, type Aircraft } from '../../src/sim/aircraft';
import { createFlightGuard } from '../../src/sim/flightGuard';
import type { CrashReport } from '../../src/sim/crash';
import { load } from './testPilot';

export type Fdm = Awaited<ReturnType<typeof load>>;
export const FIELD_FT = 439;
export const M_TO_FT = 1 / 0.3048;
export const RUNWAY: Start = { lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: FIELD_FT };

export interface Ctx {
  t: number; state: ReturnType<Fdm['state']>; /** Metres flown over the ground since the start of the run. */ distM: number; c: Controls;
}
export interface Scenario {
  name: string; aircraft: Aircraft['id']; start: Start; seconds: number;
  /** Ground height in feet under the aircraft, or null while the tile is not loaded. */
  ground: (ctx: Ctx) => number | null;
  pilot: (ctx: Ctx) => Controls;
  wind?: [number, number];
  /** Frame length in seconds (default 1/60). A long frame is a dropped frame or a tab brought back. */
  frame?: number;
  /** The run stops here with no crash when true (for example once parked after landing). */
  done?: (ctx: Ctx) => boolean;
  /** As the page does by default: a crash puts the aircraft back on the ground where it is, and the flight goes on. */
  keepFlying?: boolean;
}
/** How the page turns ground heights and physics steps into a verdict, so that the harness can run the old code and the new. */
export interface Guard {
  frame(fdm: Fdm, groundFt: number | null, dt: number): void;
  after(fdm: Fdm, t: number): { reason: string; numbers?: CrashReport['numbers']; kind?: 'crash' | 'stuck' } | null;
  /** Called when the run starts at a new place. */
  reset(fdm: Fdm, start: Start): void;
  /** Puts the aircraft level on the ground where it is, at rest. */
  recover?(fdm: Fdm): void;
}

/** What the page did before the false-crash work: the raw ground height every frame, and the one-moment rules as they were. */
function legacyReason(s: { aglFt: number; vsFpm: number; pitch: number; roll: number; gearPos: number; groundHeightFt: number }): string | null {
  if (!Number.isFinite(s.aglFt)) return 'The flight model lost control.';
  if (s.aglFt > s.groundHeightFt + 8) return null;
  if (s.vsFpm < -1000) return 'You hit the ground too hard.';
  if (s.aglFt < s.groundHeightFt + 0.5 && s.gearPos < 0.9) return 'You touched down with the gear up.';
  if (Math.abs(s.roll) > 30) return 'A wing hit the ground.';
  if (s.pitch < -12) return 'You hit the ground nose first.';
  if (s.pitch > 25) return 'The tail hit the ground.';
  if (s.aglFt < 0) return 'You hit the ground.';
  return null;
}
export const legacy: Guard = {
  frame: (fdm, g) => { if (g !== null) fdm.setGround(g); },
  after: fdm => { const r = legacyReason(fdm.impact()); return r ? { reason: r } : null; },
  reset: () => {},
};
/** What the page does now. */
export function modern(): Guard {
  let guard: ReturnType<typeof createFlightGuard>;
  return {
    reset: (fdm, start) => { guard = createFlightGuard(fdm, STEP); guard.reset(start); },
    frame: (_fdm, g, dt) => guard.frame(g, dt),
    after: () => guard.step(),
    recover: () => guard.recover(),
  };
}
export interface Result {
  name: string; crash: { t: number; reason: string; agl: number; vs: number; pitch: number; roll: number; altFt: number; groundFt: number } | null;
  minAgl: number; maxSink: number; touchdownVs: number | null; endT: number;
  /** With `keepFlying`: every crash notice (time and reason) and every quiet lift out of the ground. */
  crashes: { t: number; reason: string }[]; lifts: number;
  /** The state at the end of the run. */
  final: ReturnType<Fdm['state']> | null;
}

const fdms = new Map<string, Fdm>();
export async function fdmFor(id: Aircraft['id']) {
  if (!fdms.has(id)) fdms.set(id, await load(AIRCRAFT[id]));
  return fdms.get(id)!;
}

export async function run(s: Scenario, guard: Guard): Promise<Result> {
  const fdm = await fdmFor(s.aircraft);
  fdm.setWind(...(s.wind ?? [0, 0]));
  let c = await fdm.reset(s.start);
  fdm.setGround(s.start.groundElevFt);
  guard.reset(fdm, s.start);
  const cosLat = Math.cos((s.start.lat * Math.PI) / 180);
  const frame = s.frame ?? 1 / 60;
  const out: Result = { name: s.name, crash: null, minAgl: Infinity, maxSink: 0, touchdownVs: null, endT: 0, crashes: [], lifts: 0, final: null };
  let behind = 0, t = 0, wasGround = fdm.state().onGround;
  const ctx = (): Ctx => {
    const st = fdm.state();
    return { t, state: st, c, distM: Math.hypot((st.lat - s.start.lat) * 111320, (st.lon - s.start.lon) * 111320 * cosLat) };
  };
  while (t < s.seconds) {
    const before = ctx();
    guard.frame(fdm, s.ground(before), frame);
    for (behind += frame; behind >= STEP; behind -= STEP, t += STEP) {
      const now = ctx();
      c = s.pilot(now);
      fdm.apply(c);
      fdm.step();
      const st = fdm.state();
      out.minAgl = Math.min(out.minAgl, st.aglFt);
      out.maxSink = Math.min(out.maxSink, st.vsFpm);
      if (!wasGround && st.onGround && out.touchdownVs === null) out.touchdownVs = Math.min(0, now.state.vsFpm);
      wasGround = st.onGround;
      const verdict = guard.after(fdm, t);
      if (verdict && s.keepFlying && guard.recover) {
        if (verdict.kind === 'stuck') out.lifts++; else out.crashes.push({ t, reason: verdict.reason });
        guard.recover(fdm);
        if (AIRCRAFT[s.aircraft].retractableGear) c = { ...c, gear: 1 };
      } else if (verdict) {
        const reason = verdict.reason;
        out.crash = { t, reason, agl: st.aglFt, vs: st.vsFpm, pitch: st.pitch, roll: st.roll, altFt: st.altFt, groundFt: st.altFt - st.aglFt };
        out.endT = t;
        out.final = fdm.state();
        return out;
      }
      if (s.done?.(ctx())) { out.endT = t; out.final = fdm.state(); return out; }
    }
  }
  out.endT = t;
  out.final = fdm.state();
  return out;
}

// ---- Pilots ----
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const turn = (a: number, b: number) => ((a - b + 540) % 360) - 180;

/** Takeoff roll, rotation, climb-out. Uses the page's easy-handling assist. */
export const takeoffPilot = (fdm: Fdm, id: Aircraft['id'], rotateKts: number, heading = 38) => (x: Ctx): Controls => {
  const s = x.state, jet = id === 'b738max';
  const c: Controls = { ...x.c, throttle: 1, brake: 0, flaps: jet ? 3 / 8 : 0, trim: jet ? 0.0 : 0.05 };
  const rudder = s.onGround ? clamp(-0.05 * turn(s.headingTrue, heading) - 2 * s.yawRate / 57.3, -1, 1) : 0;
  let elevator = 0;
  if (s.ias > rotateKts) elevator = -0.6;
  if (!s.onGround && s.pitch > (jet ? 13 : 9)) elevator = 0.1;
  const gear = jet && !s.onGround && s.aglFt > 40 && s.vsFpm > 200 ? 0 : x.c.gear;
  return fdm.assist({ ...c, elevator, rudder, gear });
};

/**
 * Holds a sink rate (a function of the moment), hand-flown: the pitch target follows the sink rate error, the elevator holds
 * the pitch, the throttle holds the speed. With `rollout` it lands and brakes on touching down.
 */
export const sinkPilot = (fdm: Fdm, id: Aircraft['id'], target: (x: Ctx) => number, opts: { heading?: number; rollout?: boolean; goAround?: boolean } = {}) => {
  const jet = id === 'b738max', kts = jet ? 145 : 80, a = AIRCRAFT[id], heading = opts.heading ?? 38;
  let trim = a.approach.trim, theta: number | null = null, thr = a.approach.throttle, down = 0;
  return (x: Ctx): Controls => {
    const s = x.state;
    const c: Controls = { ...x.c, brake: 0, flaps: a.approach.flaps, gear: 1 };
    if (s.onGround && opts.rollout) {
      const rudder = clamp(-0.05 * turn(s.headingTrue, heading) - 2 * s.yawRate / 57.3, -1, 1);
      return fdm.assist({ ...c, throttle: 0, brake: s.groundKts > 5 ? 0.5 : 1, elevator: 0, rudder, reverse: jet ? 1 : 0 });
    }
    if (s.onGround) down += STEP; else down = 0;
    const want0 = target(x);
    theta = clamp((theta ?? s.pitch) + 0.0004 * (want0 - s.vsFpm) * STEP, -10, 25);
    const want = clamp(theta + 0.003 * (want0 - s.vsFpm), -15, 28), error = want - s.pitch;
    trim = clamp(trim - 0.02 * error * STEP, -1, 1);
    thr = clamp(thr + 0.02 * (kts - s.ias) * STEP, 0.05, 1);
    const aileron = clamp(-0.03 * s.roll - 0.02 * s.rollRate, -0.5, 0.5);
    return { ...c, trim, elevator: clamp(-0.06 * error + 0.05 * s.pitchRate, -1, 1), throttle: clamp(thr + 0.03 * (kts - s.ias), 0, 1), rudder: 0, aileron };
  };
};
export const landingPilot = (fdm: Fdm, id: Aircraft['id'], sinkFpm: number, heading = 38) =>
  sinkPilot(fdm, id, () => -Math.abs(sinkFpm), { heading, rollout: true });
/** Holds a height above the ground (the field) in the air. */
export const heightPilot = (fdm: Fdm, id: Aircraft['id'], aglFt: number, groundFt = FIELD_FT) =>
  sinkPilot(fdm, id, x => clamp((aglFt - (x.state.altFt - groundFt)) * 6, -500, 500));
export { turn, clamp };
