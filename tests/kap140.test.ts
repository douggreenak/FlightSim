import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { angleDiff, wrap360, destination, bearingTrue, distanceNm } from '../src/nav/geo';
import { createAutopilot, type NavInput } from '../src/sim/autopilot';
import { createFdm, STEP, type Controls, type Start } from '../src/sim/fdm';
import { AIRCRAFT } from '../src/sim/aircraft';
import { readVor, type Navaid } from '../src/nav/vor';
import data from '../public/data/navaids.json';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');
const air: Start = { lat: 64.6, lon: -147.9, headingTrue: 0, groundElevFt: 439, altFt: 4500 };

let fdm: Awaited<ReturnType<typeof createFdm>>;
beforeAll(async () => {
  fdm = await createFdm({
    moduleUrl: pathToFileURL(`${wasm}.mjs`).href,
    wasmUrl: `${wasm}.wasm`,
    readFile: f => readFile(join('public/jsbsim', f), 'utf8'),
  });
});

const none: NavInput = { reading: { flag: 'OFF', needle: 0 } as NavInput['reading'], course: 0 };
const pilot = createAutopilot('light');

/** Flies the Cessna on its autopilot, hands off. */
function fly(c: Controls, seconds: number, nav: () => NavInput = () => none, watch: (t: number) => void = () => {}) {
  for (let i = 0; i < seconds / STEP; i++) {
    const s = fdm.state();
    fdm.apply(pilot.fly(c, s, s.headingTrue, nav(), STEP));
    fdm.step();
    if (i % 120 === 0) watch(i * STEP);
  }
  return fdm.state();
}

describe('the Cessna autopilot', () => {
  it('turns to a heading and holds it and the altitude', async () => {
    const c = await fdm.reset(air);
    pilot.reset();
    Object.assign(pilot.modes, { hdg: 90, alt: 4500 });
    fly(c, 90);
    fly(c, 60, undefined, () => {
      const s = fdm.state();
      expect(Math.abs(angleDiff(90, s.headingTrue))).toBeLessThan(3);
      expect(Math.abs(s.altFt - 4500)).toBeLessThan(60);
      expect(Math.abs(s.roll)).toBeLessThan(5);
    });
  });
  it('climbs and descends to the altitude set', { timeout: 30000 }, async () => {
    const c = await fdm.reset(air);
    pilot.reset();
    Object.assign(pilot.modes, { hdg: 0, alt: 5500 });
    c.throttle = 1;
    fly(c, 180);
    expect(Math.abs(fdm.state().altFt - 5500)).toBeLessThan(60);
    expect(Math.abs(fdm.state().vsFpm)).toBeLessThan(150);
    pilot.modes.alt = 4800;
    c.throttle = 0.55;
    fly(c, 90);
    // Level again: the pilot has to bring the power back up, as in the real aircraft.
    c.throttle = 0.73;
    fly(c, 90);
    expect(Math.abs(fdm.state().altFt - 4800)).toBeLessThan(60);
  });
  it('intercepts a radial and tracks it to the station', async () => {
    const c = await fdm.reset(air);
    pilot.reset();
    pilot.modes.nav = true;
    pilot.modes.alt = 4500;
    // A station 15 miles north-east, to be approached on a course of 030 from a mile and a half left of it.
    const station = destination(destination(air, 30, 15), 120, 1.5);
    const nav = (): NavInput => {
      const s = fdm.state();
      const off = angleDiff(bearingTrue(s, station), 30);
      return { reading: { flag: 'TO', needle: Math.max(-1, Math.min(1, off / 10)) } as NavInput['reading'], course: 30 };
    };
    fly(c, 300, nav);
    const s = fdm.state();
    expect(Math.abs(angleDiff(bearingTrue(s, station), 30))).toBeLessThan(1.5);
    expect(Math.abs(angleDiff(wrap360(s.headingTrue), 30))).toBeLessThan(8);
    expect(distanceNm(s, station)).toBeLessThan(10);
  });
  it('flies the Fairbanks ILS down to two hundred feet', async () => {
    const ils = (data.navaids as Navaid[]).find(n => n.id === 'I-CNA')!, course = ils.ils!.course;
    const at = destination({ lat: 64.8032, lon: -147.885 }, course + 180, 8);
    const c = await fdm.reset({ ...at, headingTrue: course, groundElevFt: 439, altFt: 2600, approach: true });
    expect(c.throttle).toBe(AIRCRAFT.c172.approach.throttle);
    pilot.reset();
    Object.assign(pilot.modes, { app: true, alt: 2600 });
    const nav = (): NavInput => ({ reading: readVor(ils, fdm.state(), 0), course });
    let s = fdm.state(), worst = 0, high = 0;
    for (let t = 0; t < 420 && s.altFt > 640; t++) {
      // The pilot looks after the power: a steady 85 knots down the slope.
      c.throttle = Math.max(0, Math.min(1, c.throttle + (85 - s.ias) * 0.002));
      s = fly(c, 1, nav);
      const reading = readVor(ils, s, 0);
      if (s.altFt < 1500) {
        worst = Math.max(worst, Math.abs(reading.needle));
        high = Math.max(high, Math.abs(reading.glide ?? 1));
      }
    }
    expect(s.altFt).toBeLessThanOrEqual(640);
    expect(worst).toBeLessThan(0.3);
    expect(high).toBeLessThan(0.5);
  });
});
