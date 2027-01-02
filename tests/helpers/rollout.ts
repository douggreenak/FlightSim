import { FIELD_FT, RUNWAY, clamp, fdmFor, modern, run, turn, type Ctx, type Result } from './crashHarness';
import { STEP, type Controls } from '../../src/sim/fdm';
import { AIRCRAFT, type Aircraft } from '../../src/sim/aircraft';
import type { Autobrake } from '../../src/sim/brakes';

export interface Landing {
  aircraft: Aircraft['id'];
  /** Speed held on the approach, knots indicated. */
  kts?: number;
  flaps?: number;
  /** Pedals: 'none', 'max' (held down the whole roll) or a fraction. */
  brake?: 'none' | 'max' | number;
  autobrake?: Autobrake;
  reverse?: boolean;
  /** Keep the thrust levers a little above idle so that the ground spoilers stay down. */
  noSpoilers?: boolean;
  /** The runway's share of the dry friction. */
  surface?: number;
  /** Properties set after the reset (weights, fuel). */
  set?: Record<string, number>;
  /** The roll ends when the ground speed falls below this (knots): 1 for a stop; a jet with no brakes coasts on at idle thrust, so those runs end at a walking pace. */
  stopKts?: number;
  /** Headwind (knots, from the runway heading). */
  headwind?: number;
}
export interface Roll {
  /** Ground speed at touchdown, knots. */
  kts: number; ias: number; sinkFpm: number; weightLbs: number;
  /** Feet and metres from the first wheel on the ground to a stop (ground speed under 1 knot), and the seconds. */
  ft: number; m: number; seconds: number;
  /** Feet from the threshold point (where the approach started flying level over the runway end is not modelled): distance flown before touchdown from the start of the run. */
  finalKts: number;
  /** Metres rolled from touchdown when the ground speed first fell to 100, 60 and 30 knots. */
  at: Record<number, number>;
  /** Metres flown from 50 ft above the runway to the wheels touching, and so the whole distance from the 50 ft point to a stop. */
  airM: number; totalM: number;
  crash: string | null;
  peakDecelG: number; meanDecelG: number; brakeTempC: number; final: Result['final'];
}

/** Flies an approach from 300 ft over the field, flares, lands and rolls out to a stop. */
export async function land(o: Landing): Promise<Roll> {
  const id = o.aircraft, fdm = await fdmFor(id), a = AIRCRAFT[id], jet = id === 'b738max';
  const kts = o.kts ?? (jet ? 145 : 65), flaps = o.flaps ?? (jet ? 0.875 : 1);
  let trim = a.approach.trim, theta: number | null = null, thr = a.approach.throttle, set = false;
  type Touch = { dist: number; t: number; kts: number; ias: number; vs: number; lbs: number };
  let td = null as Touch | null;
  const at: Record<number, number> = {}; let fifty = null as number | null; let peak = 0, lastKts = 0, lastT = 0, tempC = 0;
  const pilot = (x: Ctx): Controls => {
    const s = x.state;
    if (!set) {
      set = true;
      for (const [k, v] of Object.entries(o.set ?? {})) fdm.set(k, v);
    }
    fdm.setSurface(o.surface ?? 1);
    const c: Controls = { ...x.c, brake: 0, flaps, gear: 1, autobrake: o.autobrake ?? 0 };
    if (s.onGround) {
      if (!td) { td = { dist: x.distM, t: x.t, kts: s.groundKts, ias: s.ias, vs: s.vsFpm, lbs: s.weightLbs }; lastKts = s.groundKts; lastT = x.t; }
      if (x.t - lastT >= 0.5) { peak = Math.max(peak, (lastKts - s.groundKts) * 0.5144 / (x.t - lastT) / 9.80665); lastKts = s.groundKts; lastT = x.t; }
      tempC = s.brakeTempC;
      for (const k of [100, 60, 30]) if (at[k] === undefined && s.groundKts < k) at[k] = x.distM - td.dist;
      if (process.env.PROBE && Math.floor(x.t * 2) !== Math.floor((x.t - STEP) * 2) && Math.floor(x.t) % 5 === 0) process.stderr.write(`t ${x.t.toFixed(1)} kt ${s.groundKts.toFixed(0)} spoil ${s.groundSpoilerPos.toFixed(2)} mu ${s.brakeMu.toFixed(2)} thr ${fdm.get('propulsion/engine[0]/thrust-lbs').toFixed(0)} aero ${fdm.get('forces/fbx-aero-lbs').toFixed(0)} gear ${fdm.get('forces/fbx-gear-lbs').toFixed(0)} nz ${s.load.toFixed(2)}\n`);
      const rudder = clamp(-0.05 * turn(s.headingTrue, 38) - 2 * s.yawRate / 57.3, -1, 1);
      const pedal = o.brake === 'max' ? 1 : typeof o.brake === 'number' ? o.brake : 0;
      // The pilot's hand comes down on the levers once the wheels are on, at idle, and on the brakes a moment later.
      const braking = x.t - td.t > 1.5;
      return fdm.assist({ ...c, flaps: jet ? flaps : 0, throttle: o.noSpoilers ? 0.07 : 0, brake: s.groundKts > 1 && braking ? pedal : s.groundKts > 1 ? 0 : 1, elevator: jet ? 0 : 0.5, rudder, reverse: o.reverse ? 1 : 0 });
    }
    const h = s.aglFt - a.groundHeightFt;
    if (fifty === null && h < 50) fifty = x.distM;
    const want0 = h < 30 ? clamp(-(h * 12 + 60), -700, -60) : -700;
    theta = clamp((theta ?? s.pitch) + 0.0004 * (want0 - s.vsFpm) * STEP, -10, 25);
    const w = clamp(theta + 0.003 * (want0 - s.vsFpm), -15, 28), error = w - s.pitch;
    trim = clamp(trim - 0.02 * error * STEP, -1, 1);
    thr = clamp(thr + 0.02 * (kts - s.ias) * STEP, 0.05, 1);
    const aileron = clamp(-0.03 * s.roll - 0.02 * s.rollRate, -0.5, 0.5);
    return { ...c, trim, elevator: clamp(-0.06 * error + 0.05 * s.pitchRate, -1, 1), throttle: h < 25 ? 0 : clamp(thr + 0.03 * (kts - s.ias), 0, 1), rudder: 0, aileron };
  };
  const start = { ...RUNWAY, altFt: FIELD_FT + 300, approach: true };
  const r = await run({
    name: 'landing', aircraft: id, start, seconds: 400, ground: () => FIELD_FT, pilot,
    wind: o.headwind ? [38, o.headwind] : undefined,
    done: x => !!td && x.state.onGround && x.state.groundKts < (o.stopKts ?? 1) && x.t > td.t + 3,
  }, modern());
  if (!td) throw new Error('never touched down');
  const f = r.final!, cosLat = Math.cos((RUNWAY.lat * Math.PI) / 180);
  const dist = Math.hypot((f.lat - RUNWAY.lat) * 111320, (f.lon - RUNWAY.lon) * 111320 * cosLat);
  const m = dist - td.dist, seconds = r.endT - td.t;
  return {
    kts: td.kts, ias: td.ias, sinkFpm: td.vs, weightLbs: td.lbs, m, ft: m / 0.3048, seconds, finalKts: f.groundKts, at, airM: td.dist - (fifty ?? td.dist), totalM: m + td.dist - (fifty ?? td.dist), crash: r.crash?.reason ?? null,
    peakDecelG: peak, meanDecelG: (td.kts * 0.5144) / seconds / 9.80665, brakeTempC: tempC, final: f,
  };
}
