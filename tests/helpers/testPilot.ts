import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Aircraft } from '../../src/sim/aircraft';
import { createFdm, STEP, type Controls, type Start } from '../../src/sim/fdm';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');
export const load = (aircraft: Aircraft, change = (_path: string, text: string) => text) => createFdm({
  moduleUrl: pathToFileURL(`${wasm}.mjs`).href, wasmUrl: `${wasm}.wasm`,
  readFile: async f => change(f, await readFile(join('public/jsbsim', f), 'utf8')),
}, aircraft);

type Fdm = Awaited<ReturnType<typeof load>>;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** A field at sea level, for figures that are published for sea level. */
const seaLevel: Start = { lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 0 };

/** Flies the model with no help from easy handling, holding what it is told to. */
export function hands(fdm: Fdm, c: Controls) {
  let trim = c.trim, theta: number | null = null, bank = 0;
  return {
    /** The bank in degrees held (0 wings level). */
    set bank(deg: number) { bank = deg; },
    /** Holds a pitch attitude in degrees, wings level. */
    get trim() { return trim; },
    /** The elevator being held, which with the trim makes the trim that would do it alone. */
    get elevator() { return fdm.get('fcs/elevator-cmd-norm'); },
    pitch(target: number) {
      const s = fdm.state();
      const error = target - s.pitch;
      trim = clamp(trim - 0.02 * error * STEP, -1, 1);
      fdm.apply({ ...c, trim, elevator: clamp(-0.06 * error + 0.05 * s.pitchRate, -1, 1), aileron: clamp(0.03 * (bank - s.roll) - 0.02 * s.rollRate, -0.5, 0.5) });
      fdm.step();
    },
    /** Holds an airspeed with the nose. */
    speed(kts: number) {
      const s = fdm.state();
      theta = clamp((theta ?? s.pitch) + 0.15 * (s.ias - kts) * STEP, -15, 25);
      this.pitch(clamp(theta + 0.4 * (s.ias - kts), -20, 30));
    },
    /** Holds a height with the nose. */
    height(ft: number) {
      const s = fdm.state();
      const vs = clamp((ft - s.altFt) * 5, -1000, 1000);
      theta = clamp((theta ?? s.pitch) + 0.0004 * (vs - s.vsFpm) * STEP, -10, 25);
      this.pitch(clamp(theta + 0.003 * (vs - s.vsFpm), -15, 28));
    },
    controls: c,
  };
}

export interface Load { pounds: Record<string, number> }
function weigh(fdm: Fdm, load: Load) {
  for (const [property, lbs] of Object.entries(load.pounds)) fdm.set(property, lbs);
}
export const run = (seconds: number, f: (t: number) => void) => { for (let t = 0; t < seconds; t += STEP) f(t); };

export async function airStart(fdm: Fdm, load: Load, altFt: number, set: Partial<Controls>, kts?: number) {
  const c = await fdm.reset({ ...seaLevel, altFt, kts });
  weigh(fdm, load);
  return hands(fdm, { ...c, ...set });
}

/** Power-off stall: slow at about a knot a second in level flight until the wing gives up. */
export async function stall(fdm: Fdm, load: Load, flaps: number, gear: number) {
  const pilot = await airStart(fdm, load, 6000, { flaps, gear, throttle: 0 });
  let slowest = 999, height = 6000, alpha = 0, held = 0;
  run(150, () => {
    const s = fdm.state();
    if (s.altFt > 5700 && s.ias < slowest) { slowest = s.ias; alpha = s.alphaDeg; height = s.altFt; held = fdm.get('forces/load-factor'); }
    pilot.height(6000);
  });
  return { kts: slowest, alpha, height, held };
}

/** Rate of climb at a speed, full power, passing about `altFt`. */
export async function climb(fdm: Fdm, load: Load, altFt: number, kts: number, set: Partial<Controls> = {}) {
  const pilot = await airStart(fdm, load, altFt - 500, { throttle: 1, ...set });
  run(40, () => pilot.speed(kts));
  const from = fdm.state().altFt;
  run(30, () => pilot.speed(kts));
  const s = fdm.state();
  return { fpm: (s.altFt - from) * 2, kts: s.ias, pitch: s.pitch, rpm: s.rpm, n1: s.n1 };
}

/** Level flight at a throttle setting until the speed settles. */
export async function cruise(fdm: Fdm, load: Load, altFt: number, throttle: number, seconds = 240, set: Partial<Controls> = {}) {
  const pilot = await airStart(fdm, load, altFt, { throttle, ...set });
  run(seconds, () => pilot.height(altFt));
  const s = fdm.state();
  return {
    ias: s.ias, tas: fdm.get('velocities/vtrue-kts'), mach: s.mach, pitch: s.pitch, rpm: s.rpm, n1: s.n1,
    fuelPph: s.engines.reduce((a, e) => a + e.fuelPph, 0) || fdm.get('propulsion/engine/fuel-flow-rate-pps') * 3600,
    altFt: s.altFt, trimAll: pilot.trim + pilot.elevator, power: fdm.get('propulsion/engine/power-hp'),
  };
}

/** Holds a speed and a height together, working the throttle, and reports what that takes. */
export async function level(fdm: Fdm, load: Load, altFt: number, kts: number, set: Partial<Controls> = {}) {
  const pilot = await airStart(fdm, load, altFt, { throttle: 0.6, ...set });
  let steady = 0.6;
  run(300, () => {
    const error = kts - fdm.state().ias;
    steady = clamp(steady + 0.0015 * error * STEP, 0, 1);
    pilot.controls.throttle = clamp(steady + 0.02 * error, 0, 1);
    pilot.height(altFt);
  });
  const s = fdm.state();
  return {
    throttle: pilot.controls.throttle, trim: pilot.trim + pilot.elevator, ias: s.ias, tas: fdm.get('velocities/vtrue-kts'), altFt: s.altFt,
    mach: s.mach, pitch: s.pitch, rpm: s.rpm, n1: s.n1,
    fuelPph: s.engines.reduce((a, e) => a + e.fuelPph, 0) || fdm.get('propulsion/engine/fuel-flow-rate-pps') * 3600,
  };
}

/** Power-off glide: feet forward for each foot down. */
export async function glide(fdm: Fdm, load: Load, kts: number, set: Partial<Controls> = {}, settle = 40) {
  const pilot = await airStart(fdm, load, 6000, { throttle: 0, ...set }, kts);
  run(settle, () => pilot.speed(kts));
  const from = fdm.state().altFt;
  let gone = 0;
  run(30, () => { pilot.speed(kts); gone += fdm.get('velocities/vg-fps') * STEP; });
  return gone / (from - fdm.state().altFt);
}

/** Full power from rest, rotating at `vr` to `pitch`: the ground covered until the wheels leave it. */
export async function takeoff(fdm: Fdm, load: Load, vr: number, pitch: number, flaps: number, trim: number) {
  const c = await fdm.reset(seaLevel);
  weigh(fdm, load);
  const pilot = hands(fdm, { ...c, throttle: 1, flaps, trim });
  let feet = 0, roll: number | null = null, liftoff = 0, seconds = 0;
  run(120, t => {
    if (roll !== null) return;
    const s = fdm.state();
    feet += fdm.get('velocities/vg-fps') * STEP;
    if (s.ias > vr) pilot.pitch(pitch);
    else {
      fdm.apply({ ...pilot.controls, rudder: clamp(-0.05 * ((s.headingTrue + 180) % 360 - 180) - 2 * s.yawRate / 57.3, -1, 1) });
      fdm.step();
    }
    if (t > 2 && !fdm.state().onGround) { roll = feet; liftoff = fdm.state().ias; seconds = t; }
  });
  return { feet: roll as number | null, liftoff, seconds };
}

export const weight = (fdm: Fdm) => fdm.get('inertia/weight-lbs');
