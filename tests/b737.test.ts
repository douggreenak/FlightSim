import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import data from '../public/data/navaids.json';
import { angleDiff, destination, wrap360 } from '../src/nav/geo';
import { readVor, type Navaid } from '../src/nav/vor';
import { AIRCRAFT } from '../src/sim/aircraft';
import { createAutopilot } from '../src/sim/autopilot';
import { createFdm, STEP, type Controls, type Start } from '../src/sim/fdm';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');
const runway: Start = { lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 };
const air: Start = { ...runway, altFt: 8000, headingTrue: 0 };
const VAR = 14.5;

let fdm: Awaited<ReturnType<typeof createFdm>>;
beforeAll(async () => {
  fdm = await createFdm({
    moduleUrl: pathToFileURL(`${wasm}.mjs`).href,
    wasmUrl: `${wasm}.wasm`,
    readFile: f => readFile(join('public/jsbsim', f), 'utf8'),
  }, AIRCRAFT.b738max);
});

function fly(seconds: number, c: Controls, assisted = false) {
  for (let t = 0; t < seconds; t += STEP) {
    fdm.apply(assisted ? fdm.assist(c) : c);
    fdm.step();
  }
  return fdm.state();
}

describe('737 handling', () => {
  it('responds the right way to the controls', async () => {
    let c = await fdm.reset(air);
    expect(fly(2, { ...c, aileron: 0.5 }).roll).toBeGreaterThan(5);
    c = await fdm.reset(air);
    expect(fly(2, { ...c, rudder: 0.5 }).yawRate).toBeGreaterThan(1);
    c = await fdm.reset(air);
    const pitch = fdm.state().pitch;
    expect(fly(2, { ...c, elevator: -0.4 }).pitch).toBeGreaterThan(pitch + 2);
  });

  it('takes off with a pull on the column and easy handling', async () => {
    const c = await fdm.reset(runway);
    const roll = fly(28, { ...c, throttle: 1, flaps: 0.375 }, true);
    expect(roll.ias).toBeGreaterThan(130);
    const s = fly(20, { ...c, throttle: 1, flaps: 0.375, elevator: -0.35 }, true);
    expect(s.aglFt).toBeGreaterThan(200);
    expect(Math.abs(angleDiff(s.headingTrue, 38))).toBeLessThan(15);
  });

  it('retracts the gear', async () => {
    const c = await fdm.reset(runway);
    expect(fdm.state().gearPos).toBe(1);
    await fdm.reset(air);
    expect(fly(1, { ...c, gear: 0, throttle: 0.5 }).gearPos).toBeLessThan(0.1);
  });
});

describe('autopilot', () => {
  async function engage(seconds: number, set: (m: ReturnType<typeof createAutopilot>['modes']) => void,
    start = air, station?: Navaid, course = 0, wind = 0) {
    const c = await fdm.reset(start);
    fdm.setWind(270, wind);
    const ap = createAutopilot();
    set(ap.modes);
    for (let t = 0; t < seconds; t += STEP) {
      const s = fdm.state();
      const reading = readVor(station, s, course);
      fdm.apply(ap.fly(c, s, wrap360(s.headingTrue - VAR), { reading, course }, STEP));
      fdm.step();
    }
    return { s: fdm.state(), controls: c };
  }

  it('turns to a heading and holds altitude', async () => {
    const { s } = await engage(120, m => Object.assign(m, { hdg: 90, alt: 8000 }));
    expect(Math.abs(angleDiff(s.headingTrue - VAR, 90))).toBeLessThan(3);
    expect(Math.abs(s.altFt - 8000)).toBeLessThan(100);
  });

  it('climbs to a new altitude at a set speed', async () => {
    const { s } = await engage(240, m => Object.assign(m, { hdg: 0, alt: 10000, spd: 250 }));
    expect(Math.abs(s.altFt - 10000)).toBeLessThan(150);
    expect(Math.abs(s.ias - 250)).toBeLessThan(10);
  });

  it('flies the Fairbanks ILS down to 200 feet', async () => {
    const ils = data.navaids.find(n => n.id === 'I-CNA')! as Navaid;
    const course = ils.ils!.course;
    const at = destination({ lat: 64.8032, lon: -147.885 }, course + 180 + 1.5, 8);
    const c = await fdm.reset({ ...runway, ...at, headingTrue: course, altFt: 2600, approach: true });
    const ap = createAutopilot();
    Object.assign(ap.modes, { app: true, alt: 2600, spd: 145 });
    for (let t = 0; t < 200 && fdm.state().aglFt > 200; t += STEP) {
      const s = fdm.state();
      const reading = readVor(ils, s, 0);
      fdm.apply(ap.fly(c, s, wrap360(s.headingTrue - VAR), { reading, course: wrap360(course - VAR) }, STEP));
      fdm.step();
    }
    const s = fdm.state(), reading = readVor(ils, s, 0);
    expect(s.aglFt).toBeLessThanOrEqual(200);
    expect(Math.abs(reading.needle)).toBeLessThan(0.3);
    expect(Math.abs(reading.glide!)).toBeLessThan(0.5);
    expect(fdm.crash()).toBeNull();
  });

  it('intercepts a VOR radial and tracks it in a crosswind', async () => {
    const fai = data.navaids.find(n => n.id === 'FAI')! as Navaid;
    // South of the 270 radial, flying outbound with a north-westerly offset.
    const from = destination(fai, wrap360(262 + 21), 15);
    const start = { ...air, ...from, headingTrue: wrap360(270 + VAR) };
    const { s } = await engage(200, m => Object.assign(m, { nav: true, alt: 8000, spd: 230 }), start, fai, 270, 20);
    const reading = readVor(fai, s, 270);
    expect(reading.flag).toBe('FROM');
    expect(Math.abs(reading.needle)).toBeLessThan(0.2);
  });
});
