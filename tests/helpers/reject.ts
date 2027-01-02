import { FIELD_FT, RUNWAY, clamp, fdmFor, modern, run, turn, type Ctx } from './crashHarness';
import type { Controls } from '../../src/sim/fdm';
import type { Autobrake } from '../../src/sim/brakes';

export interface Reject {
  /** Speed at which the thrust levers are brought back, knots indicated. */
  v1: number;
  brake?: 'max' | 'none';
  autobrake?: Autobrake;
  reverse?: boolean;
  /** Properties set after the reset (weights). */
  set?: Record<string, number>;
  surface?: number;
  flaps?: number;
}
/** Accelerates at full thrust to `v1`, then rejects: metres from the start of the roll to V1, and from V1 to a stop. */
export async function rejectedTakeoff(o: Reject) {
  const fdm = await fdmFor('b738max');
  let set = false, rejectAt: { m: number; t: number; kts: number } | null = null, top = 0;
  const pilot = (x: Ctx): Controls => {
    const s = x.state;
    if (!set) { set = true; for (const [k, v] of Object.entries(o.set ?? {})) fdm.set(k, v); }
    fdm.setSurface(o.surface ?? 1);
    const rudder = clamp(-0.05 * turn(s.headingTrue, 38) - 2 * s.yawRate / 57.3, -1, 1);
    const c: Controls = { ...x.c, flaps: o.flaps ?? 0.375, trim: 0, autobrake: o.autobrake ?? 0, gear: 1 };
    if (!rejectAt && s.ias >= o.v1) rejectAt = { m: x.distM, t: x.t, kts: s.groundKts };
    if (!rejectAt) return fdm.assist({ ...c, throttle: 1, brake: 0, rudder });
    top = Math.max(top, s.groundKts);
    // A second to bring the thrust levers back and press the pedals.
    const after = x.t - rejectAt.t;
    return fdm.assist({ ...c, throttle: 0, brake: after > 1 && o.brake === 'max' ? 1 : 0, rudder, reverse: o.reverse && after > 2 ? 1 : 0 });
  };
  const r = await run({
    name: 'reject', aircraft: 'b738max', start: { ...RUNWAY, groundElevFt: FIELD_FT }, seconds: 200, ground: () => FIELD_FT, pilot,
    done: x => !!rejectAt && x.state.groundKts < 1 && x.t > rejectAt.t + 3,
  }, modern());
  if (!rejectAt) throw new Error('never reached V1');
  const f = r.final!, cosLat = Math.cos((RUNWAY.lat * Math.PI) / 180);
  const dist = Math.hypot((f.lat - RUNWAY.lat) * 111320, (f.lon - RUNWAY.lon) * 111320 * cosLat);
  return { toV1M: (rejectAt as { m: number }).m, stopM: dist - (rejectAt as { m: number }).m, seconds: r.endT - (rejectAt as { t: number }).t, peakKts: top, crash: r.crash?.reason ?? null, tempC: f.brakeTempC, weightLbs: f.weightLbs };
}
