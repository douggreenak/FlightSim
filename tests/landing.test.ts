import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT, type Aircraft } from '../src/sim/aircraft';
import { crashReason } from '../src/sim/crash';
import { createFdm, STEP, type Controls } from '../src/sim/fdm';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');
const load = (a: Aircraft) => createFdm({
  moduleUrl: pathToFileURL(`${wasm}.mjs`).href, wasmUrl: `${wasm}.wasm`,
  readFile: f => readFile(join('public/jsbsim', f), 'utf8'),
}, a);
const start = { lat: 64.75, lon: -147.95, headingTrue: 38, groundElevFt: 439 };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Glides down at approach speed, flares, and brakes to a stop. */
async function land(a: Aircraft, flareAt: number, sinkFpm: number, speed: number, gear = 1) {
  const fdm = await load(a);
  const c: Controls = { ...(await fdm.reset({ ...start, altFt: 1239 })), gear, flaps: 1 };
  let touched = false, nose = 0, power = c.throttle;
  for (let t = 0; t < 200; t += STEP) {
    const s = fdm.state(), flare = s.aglFt < flareAt;
    const error = (flare ? -120 : sinkFpm) - s.vsFpm;
    nose = clamp(nose + error * 0.0008 * STEP, -10, 15);
    const pitch = clamp(nose + error * 0.004 + (a.jet ? 2 : 0), -10, a.jet ? 9 : 10);
    c.elevator = touched ? 0 : clamp(-0.09 * (pitch - s.pitch) + 0.06 * s.pitchRate, -0.8, 0.8);
    power = clamp(power + (speed - s.ias) * 0.01 * STEP, 0, 1);
    c.throttle = touched || flare ? 0 : clamp(power + (speed - s.ias) * 0.03, 0, 1);
    if (touched) Object.assign(c, { brake: 1, speedbrake: 1 });
    fdm.apply(fdm.assist(c));
    fdm.step();
    const reason = fdm.crash();
    if (reason) return { reason, state: fdm.state() };
    touched ||= s.aglFt < a.groundHeightFt + 0.3;
    if (touched && s.groundKts < 2) break;
  }
  return { reason: null, state: fdm.state() };
}

async function dive(a: Aircraft) {
  const fdm = await load(a);
  const c = await fdm.reset({ ...start, altFt: 2000 });
  for (let t = 0; t < 30; t += STEP) {
    fdm.apply({ ...c, elevator: 0.5, throttle: 1 });
    fdm.step();
    const reason = fdm.crash();
    if (reason) return { reason, aglFt: fdm.state().aglFt };
  }
  return { reason: null, aglFt: fdm.state().aglFt };
}

describe.each([[AIRCRAFT.c172, 20, -450, 65], [AIRCRAFT.b738max, 40, -700, 145]] as const)('%#: landing', (a, flare, sink, speed) => {
  it('lands and rolls to a stop without counting as a crash', async () => {
    const { reason, state } = await land(a, flare, sink, speed);
    expect(reason).toBeNull();
    expect(state.groundKts).toBeLessThan(2);
  });
  it('ends the flight at once on flying into the ground', async () => {
    const { reason, aglFt } = await dive(a);
    expect(reason).not.toBeNull();
    expect(aglFt).toBeGreaterThan(-20);
  });
});

describe('gear', () => {
  it('counts a gear-up landing', async () => {
    expect((await land(AIRCRAFT.b738max, 40, -700, 145, 0)).reason).toMatch(/gear up/);
  });
  it('does not mind normal attitudes on the ground or steep ones high up', () => {
    const s = { aglFt: 4.5, vsFpm: 0, pitch: 3, roll: 0, gearPos: 1, groundHeightFt: 4.5 };
    expect(crashReason(s)).toBeNull();
    expect(crashReason({ ...s, aglFt: 3000, roll: 120, vsFpm: -5000 })).toBeNull();
  });
});

describe('reverse thrust', () => {
  it('slows the 737 sooner, and stows itself at taxi speed', async () => {
    const roll = async (reverse: number) => {
      const fdm = await load(AIRCRAFT.b738max);
      const c = await fdm.reset(start);
      // Get moving, then close the throttles and coast.
      for (let t = 0; t < 30; t += STEP) { fdm.apply(fdm.assist({ ...c, throttle: 0.8, brake: 0 })); fdm.step(); }
      const from = fdm.state().groundKts;
      for (let t = 0; t < 8; t += STEP) { fdm.apply(fdm.assist({ ...c, throttle: 0, brake: 0, reverse })); fdm.step(); }
      return { from, to: fdm.state().groundKts, pos: fdm.state().reverserPos };
    };
    const without = await roll(0), withIt = await roll(1);
    expect(without.from).toBeGreaterThan(60);
    expect(withIt.to).toBeLessThan(without.to - 5);
    expect(withIt.pos).toBe(withIt.to > 30 ? 1 : 0);
  });
});
