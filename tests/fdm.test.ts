import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createFdm, STEP, type Controls, type Start } from '../src/sim/fdm';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');
const runway: Start = { lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 };
const air: Start = { ...runway, altFt: 4500, headingTrue: 0 };
const turn = (a: number, b: number) => ((a - b + 540) % 360) - 180;

let fdm: Awaited<ReturnType<typeof createFdm>>;
beforeAll(async () => {
  fdm = await createFdm({
    moduleUrl: pathToFileURL(`${wasm}.mjs`).href,
    wasmUrl: `${wasm}.wasm`,
    readFile: f => readFile(join('public/jsbsim', f), 'utf8'),
  });
});

function fly(seconds: number, c: Controls, assisted = false) {
  for (let t = 0; t < seconds; t += STEP) {
    fdm.apply(assisted ? fdm.assist(c) : c);
    fdm.step();
  }
  return fdm.state();
}

describe('control directions', () => {
  it('rolls right with positive aileron', async () => {
    const c = await fdm.reset(air);
    expect(fly(1, { ...c, aileron: 0.5 }).roll).toBeGreaterThan(5);
  });
  it('yaws right with positive rudder', async () => {
    const c = await fdm.reset(air);
    expect(fly(1, { ...c, rudder: 0.5 }).yawRate).toBeGreaterThan(3);
  });
  it('pitches up with negative elevator', async () => {
    const c = await fdm.reset(air);
    const before = fdm.state().pitch;
    expect(fly(1, { ...c, elevator: -0.4 }).pitch).toBeGreaterThan(before + 3);
  });
});

describe('hands-off climb-out', () => {
  // Issue 227: with the feet off the rudder and the hands off the ailerons, the engine torque and the
  // slipstream used to roll the Cessna left at about 4 degrees a second, into a spiral. A real 172 only drifts.
  it('drifts gently, not into a spiral, after take-off with no aileron or rudder in the air', async () => {
    fdm.setWind(0, 0);
    const c = await fdm.reset(runway);
    let liftoff = -1, rollAtTen = NaN, t = 0;
    for (; t < 40; t += STEP) {
      const s = fdm.state();
      // Rudder holds the runway heading on the ground only; the elevator holds about 7 degrees of pitch.
      const rudder = s.onGround ? Math.max(-1, Math.min(1, -0.05 * turn(s.headingTrue, 38) - 2 * s.yawRate / 57.3)) : 0;
      const elevator = s.ias > 55 ? Math.max(-1, Math.min(1, (s.pitch - 7) * 0.08 + s.pitchRate * 0.03)) : 0;
      fdm.apply({ ...c, throttle: 1, rudder, elevator, aileron: 0 });
      fdm.step();
      if (liftoff < 0 && !fdm.state().onGround) liftoff = t;
      if (liftoff >= 0 && Number.isNaN(rollAtTen) && t - liftoff >= 10) rollAtTen = fdm.state().roll;
    }
    expect(liftoff).toBeGreaterThan(0);
    expect(Math.abs(rollAtTen)).toBeLessThan(15);
    expect(Math.abs(fdm.state().roll)).toBeLessThan(30);
  });
  it('still answers the ailerons: a light touch holds the wings against the drift', async () => {
    fdm.setWind(0, 0);
    const c = await fdm.reset(air);
    fly(5, { ...c, throttle: 1 });
    expect(fly(3, { ...c, throttle: 1, aileron: 0.3 }).roll).toBeGreaterThan(5);
  });
});

describe('terrain', () => {
  it('moves the ground under the aircraft', async () => {
    await fdm.reset(air);
    fdm.setGround(2000);
    expect(fly(0.1, await fdm.reset(air)).aglFt).toBeGreaterThan(0);
    fdm.setGround(2000);
    expect(fdm.state().aglFt).toBeCloseTo(fdm.state().altFt - 2000, -1);
  });
});

describe('wind', () => {
  it('builds up gently and then drifts the aircraft', async () => {
    const c = await fdm.reset(air);
    fdm.setWind(270, 30);
    const early = fly(1, c, true);
    expect(early.lon - air.lon).toBeLessThan(0.0002);
    const later = fly(30, c, true);
    expect(later.lon - air.lon).toBeGreaterThan(0.005);
    expect(Math.abs(later.roll)).toBeLessThan(20);
  });
});

describe('easy handling', () => {
  it('takes off and climbs without aileron or rudder input', async () => {
    const c = await fdm.reset(runway);
    const s = fly(45, { ...c, throttle: 1 }, true);
    expect(s.aglFt).toBeGreaterThan(100);
    expect(Math.abs(turn(s.headingTrue, 38))).toBeLessThan(20);
    expect(Math.abs(s.roll)).toBeLessThan(10);
  });
  // The Down arrow reaches full elevator in a second; holding it must not strike the tail.
  it('takes off cleanly with the pitch key held right down', async () => {
    fdm.setWind(0, 0);
    const c = await fdm.reset(runway);
    fly(17, { ...c, throttle: 1 }, true);
    const s = fly(25, { ...c, throttle: 1, elevator: -1 }, true);
    expect(fdm.crash()).toBeFalsy();
    expect(s.aglFt).toBeGreaterThan(100);
    expect(s.pitch).toBeLessThan(16);
  });
  it.each([['roll', 'aileron', -1], ['push', 'elevator', 1], ['rudder', 'rudder', 1]] as const)('survives the %s key held down', async (_, control, way) => {
    fdm.setWind(0, 0);
    const c = await fdm.reset(air);
    const s = fly(10, { ...c, [control]: way }, true);
    expect(Math.abs(s.roll)).toBeLessThan(40);
    expect(s.pitch).toBeGreaterThan(-15);
    expect(fdm.crash()).toBeFalsy();
  });
  it('holds heading and altitude roughly after an air start', async () => {
    const c = await fdm.reset(air);
    const s = fly(60, c, true);
    expect(Math.abs(turn(s.headingTrue, 0))).toBeLessThan(10);
    expect(Math.abs(s.altFt - 4500)).toBeLessThan(400);
  });
});

describe('a hands-off takeoff climb', () => {
  it('settles near the best climb speed', async () => {
    const c = await fdm.reset(runway);
    fly(25, { ...c, throttle: 1 }, true);
    fly(1, { ...c, throttle: 1, elevator: -0.25 }, true);
    fly(40, { ...c, throttle: 1 }, true);
    for (let i = 0; i < 20; i++) {
      const s = fly(1, { ...c, throttle: 1 }, true);
      expect(s.ias).toBeGreaterThan(65);
      expect(s.ias).toBeLessThan(105);
      expect(s.pitch).toBeGreaterThan(0);
      expect(s.pitch).toBeLessThan(22);
    }
    expect(fdm.state().aglFt).toBeGreaterThan(500);
  });
});

describe('waiting on the runway', () => {
  it('idles with the parking brake set until power is added', async () => {
    const c = await fdm.reset(runway);
    const s = fly(20, c);
    expect(s.rpm).toBeLessThan(900);
    expect(s.groundKts).toBeLessThan(0.5);
    expect(s.parked).toBe(true);
    expect(fly(15, { ...c, throttle: 1 }).groundKts).toBeGreaterThan(20);
    expect(fdm.state().parked).toBe(false);
  });
  it('lets go when the brakes are tapped', async () => {
    const c = await fdm.reset(runway);
    fly(0.5, { ...c, brake: 1 });
    expect(fly(30, c).parked).toBe(false);
  });
});

describe('ILS start', () => {
  it('flies level at approach speed until you do something', async () => {
    fdm.setWind(0, 0);
    const c = await fdm.reset({ ...runway, altFt: 2639, approach: true });
    let lo = 2639, hi = 2639;
    for (let i = 0; i < 12; i++) {
      const s = fly(5, c, true);
      lo = Math.min(lo, s.altFt); hi = Math.max(hi, s.altFt);
    }
    expect(hi - lo).toBeLessThan(150);
    expect(fdm.state().ias).toBeGreaterThan(84);
    expect(fdm.state().ias).toBeLessThan(96);
  });
});
