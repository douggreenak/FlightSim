import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { N1_TAKEOFF, engineVoices, fanBladePassHz, fanBlur, fanBlurRpm, fanDrawnRpm, fanRpm, propAngle, propLook, windmillRpm } from '../src/sim/engineSpeed';
import { createFdm, STEP, type Controls } from '../src/sim/fdm';
import { jetValues, type Motion } from '../src/motion';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');
const assets = { moduleUrl: pathToFileURL(`${wasm}.mjs`).href, wasmUrl: `${wasm}.wasm`, readFile: (f: string) => readFile(join('public/jsbsim', f), 'utf8') };
const start = { lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 };

describe('737 fan speed', () => {
  it('is 3856 rpm at 100% N1, and the blades pass at the buzz-saw rate at take-off', () => {
    expect(fanRpm(100)).toBeCloseTo(3856, 0);
    expect(fanRpm(22)).toBeCloseTo(848, 0);
    expect(fanBladePassHz(95.5)).toBeGreaterThan(1000);
    expect(fanBladePassHz(22)).toBeGreaterThan(240);
    expect(fanBladePassHz(22)).toBeLessThan(270);
  });
  it('is drawn turning: true when windmilling, slowly at idle, faster at take-off, never aliased at 60 pictures a second', () => {
    expect(fanDrawnRpm(0)).toBe(0);
    expect(fanDrawnRpm(1)).toBeCloseTo(fanRpm(1), 5);
    for (let n = 0; n < 104; n += 0.5) expect(fanDrawnRpm(n + 0.5)).toBeGreaterThanOrEqual(fanDrawnRpm(n));
    const idle = fanDrawnRpm(22), takeoff = fanDrawnRpm(95.5);
    expect(idle).toBeGreaterThan(60);
    expect(takeoff).toBeGreaterThan(idle * 1.3);
    // Under half the gap between two of the 18 blades (20 degrees apart, so 10 degrees) a picture at 60 Hz, at every N1 to beyond the limit.
    for (let n = 0; n <= 110; n += 0.5) expect((fanDrawnRpm(n) * 6) / 60).toBeLessThanOrEqual(10);
  });
  it('gives each engine its own fan speed in the drawn model', () => {
    const m = { aileron: 0, elevator: 0, rudder: 0, flaps: 0, flapLever: 0, speedbrake: 0, groundSpoilers: 0, speedbrakeLever: 0, gearLever: 1, gear: 1, throttle: 0, mixture: 0, trim: 0, reverser: 0, flex: 0, rpm: 22, fuelLbs: 0, clock: 12, dt: 0, n1s: [22, 0] } as Motion;
    const v = jetValues(m);
    expect(v['engines/engine[0]/n1']).toBeCloseTo(fanDrawnRpm(22) / 5, 6);
    expect(v['engines/engine[1]/n1']).toBe(0);
    expect(jetValues({ ...m, n1s: undefined })['engines/engine[1]/n1']).toBeCloseTo(fanDrawnRpm(22) / 5, 6);
  });
});

describe('propeller look', () => {
  it('shows blades when slow and a blurred disc when fast, with both while changing over', () => {
    expect(propLook(0)).toEqual({ blades: true, disc: 0 });
    expect(propLook(200).blades).toBe(true);
    expect(propLook(200).disc).toBeGreaterThan(0);
    expect(propLook(700)).toEqual({ blades: false, disc: 1 });
    expect(propLook(2400).disc).toBe(1);
  });
  it('turns at the true rate when slow, with steps that do not depend on the frame rate', () => {
    const at60 = Array.from({ length: 60 }).reduce<number>(a => propAngle(a, 150, 1 / 60), 0);
    const at30 = Array.from({ length: 30 }).reduce<number>(a => propAngle(a, 150, 1 / 30), 0);
    expect(at60).toBeCloseTo(Math.PI, 3);
    expect(at30).toBeCloseTo(at60, 3);
  });
  it('never steps more than 80 degrees, whatever the picture rate, so that two blades cannot seem to run backwards', () => {
    expect(propAngle(0, 2400, 0.1)).toBeCloseTo((80 * Math.PI) / 180, 5);
    expect(propAngle(1, 300, 0)).toBe(1);
  });
  it('windmills with airspeed only above 50 knots', () => {
    expect(windmillRpm(40)).toBe(0);
    expect(windmillRpm(80)).toBeCloseTo(480, 0);
    expect(windmillRpm(100)).toBeCloseTo(800, 0);
    expect(windmillRpm(400)).toBe(1400);
  });
});

describe('engine sound follows engine speed', () => {
  it('is silent with the engine stopped, piston or jet', () => {
    const p = engineVoices({ rpm: 0, jet: false }), j = engineVoices({ rpm: 0, jet: true });
    expect(p.engine + p.prop + p.roar).toBe(0);
    expect(j.whine + j.roar).toBe(0);
  });
  it('fires four cylinders twice a turn, so the firing tone is rpm over 30', () => {
    expect(engineVoices({ rpm: 2400, jet: false }).firingHz).toBe(80);
    expect(engineVoices({ rpm: 700, jet: false }).firingHz).toBeCloseTo(23.3, 1);
  });
  it('gets louder and higher with power', () => {
    const a = engineVoices({ rpm: 700, jet: false }), b = engineVoices({ rpm: 2400, jet: false });
    expect(b.engine).toBeGreaterThan(a.engine);
    expect(b.filterHz).toBeGreaterThan(a.filterHz);
    const i = engineVoices({ rpm: 22, jet: true }), t = engineVoices({ rpm: 95, jet: true });
    expect(t.roar).toBeGreaterThan(i.roar * 3);
    expect(t.whineHz).toBeGreaterThan(i.whineHz * 3.5);
    expect(t.whine).toBeGreaterThan(i.whine);
  });
});

describe('Cessna engine in the flight model', () => {
  it('idles at 600 to 720 rpm, about 2300 to 2450 at full power standing still, stops in a few seconds and starts again on the starter', async () => {
    const fdm = await createFdm(assets);
    const c: Controls = await fdm.reset(start);
    const run = (secs: number, throttle: number, mixture: number) => { for (let t = 0; t < secs; t += STEP) { fdm.apply({ ...c, throttle, mixture, brake: 1 }); fdm.step(); } return fdm.state().rpm; };
    const idle = run(3, 0, 1);
    expect(idle).toBeGreaterThan(600);
    expect(idle).toBeLessThan(720);
    const full = run(8, 1, 1);
    expect(full).toBeGreaterThan(2300);
    expect(full).toBeLessThan(2450);
    run(4, 0, 1);
    expect(run(8, 0, 0)).toBe(0);
    // Enriching the mixture cranks the engine, which fires and settles at idle.
    run(5, 0.1, 1);
    const again = run(5, 0, 1);
    expect(again).toBeGreaterThan(600);
    expect(again).toBeLessThan(760);
  }, 60000);

  it('windmills in the airstream after the engine stops in flight', async () => {
    const fdm = await createFdm(assets);
    const c: Controls = await fdm.reset({ ...start, altFt: 4500 });
    for (let t = 0; t < 14; t += STEP) { fdm.apply({ ...c, throttle: 0, mixture: 0 }); fdm.step(); }
    const s = fdm.state();
    expect(s.ias).toBeGreaterThan(60);
    expect(s.rpm).toBeGreaterThan(300);
    expect(s.rpm).toBeLessThan(1400);
  }, 60000);
});

describe('737 MAX engine in the flight model', () => {
  it('idles near N1 22 and N2 58.5, takes off near 95% N1, and spools at airliner rates', async () => {
    const fdm = await createFdm(assets, AIRCRAFT.b738max);
    const c: Controls = await fdm.reset(start);
    let t = 0;
    const run = (secs: number, throttle: number) => { for (let k = 0; k < secs; k += STEP, t += STEP) { fdm.apply({ ...c, throttle, brake: 1 }); fdm.step(); } return fdm.state().engines[0]; };
    const idle = run(4, 0);
    expect(idle.n1).toBeGreaterThan(20);
    expect(idle.n1).toBeLessThan(25);
    expect(idle.n2).toBeGreaterThan(58);
    expect(idle.n2).toBeLessThan(62);
    let to = -1;
    const t0 = t;
    for (let k = 0; k < 20 && to < 0; k += STEP) { const e = run(STEP, 1); if (e.n1 >= 90) to = t - t0; }
    // A LEAP spools from ground idle to take-off thrust in 5 to 10 seconds.
    expect(to).toBeGreaterThan(5);
    expect(to).toBeLessThan(10);
    const full = run(8, 1);
    expect(full.n1).toBeGreaterThan(93);
    expect(full.n1).toBeLessThan(97);
    expect(full.n2).toBeGreaterThan(96);
    expect(fdm.get('propulsion/engine[0]/thrust-lbs')).toBeGreaterThan(26000);
    // And back to idle in about 7 seconds.
    const back = t;
    let down = -1;
    for (let k = 0; k < 20 && down < 0; k += STEP) { const e = run(STEP, 0); if (e.n1 <= 23) down = t - back; }
    expect(down).toBeGreaterThan(4);
    expect(down).toBeLessThan(10);
  }, 60000);

  it('draws the fan as crisp blades at idle and a turning blur at power', () => {
    expect(fanBlur(0)).toBe(0);
    expect(fanBlur(22)).toBeLessThan(0.15);
    expect(fanBlur(N1_TAKEOFF)).toBeGreaterThan(0.99);
    for (let n = 0; n < 110; n += 0.5) expect(fanBlur(n + 0.5)).toBeGreaterThanOrEqual(fanBlur(n));
  });

  it('turns the blur\'s three arms by under a quarter of their gap a picture at 60 Hz', () => {
    for (let n = 0; n <= 110; n += 0.5) expect((fanBlurRpm(n) * 6) / 60).toBeLessThanOrEqual(30);
    expect(fanBlurRpm(N1_TAKEOFF)).toBeGreaterThan(fanDrawnRpm(N1_TAKEOFF));
  });
});
