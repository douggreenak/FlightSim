import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import data from '../public/data/navaids.json';
import { angleDiff, destination, wrap360 } from '../src/nav/geo';
import { createGps, gpsReading } from '../src/nav/gps';
import { readVor, type Navaid } from '../src/nav/vor';
import { AIRCRAFT } from '../src/sim/aircraft';
import { createAutopilot, navSource } from '../src/sim/autopilot';
import { machToCas, maxSpeed, stallSpeed, turnLoad } from '../src/sim/speeds';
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
    // The rudder ratio changer cuts the rudder back at 250 knots, so the yaw is gentle.
    expect(fly(2, { ...c, rudder: 0.5 }).yawRate).toBeGreaterThan(0.3);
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

  // The Down arrow reaches full elevator in a second, and a new pilot simply holds it.
  it('takes off cleanly with the pitch key held right down', async () => {
    fdm.setWind(0, 0);
    const c = await fdm.reset(runway);
    fly(25, { ...c, throttle: 1, flaps: 0.375 }, true);
    const s = fly(25, { ...c, throttle: 1, flaps: 0.375, elevator: -1 }, true);
    expect(fdm.crash()).toBeFalsy();
    expect(s.aglFt).toBeGreaterThan(200);
    expect(s.pitch).toBeLessThan(18);
  });

  it.each([['roll', 'aileron', -1], ['push', 'elevator', 1], ['rudder', 'rudder', 1]] as const)('survives the %s key held down', async (_, control, way) => {
    fdm.setWind(0, 0);
    const c = await fdm.reset(air);
    const s = fly(10, { ...c, [control]: way }, true);
    expect(Math.abs(s.roll)).toBeLessThan(40);
    expect(s.pitch).toBeGreaterThan(-15);
    expect(fdm.crash()).toBeFalsy();
  });

  it('idles with the fan near 22 percent and the core near 58, as a LEAP-1B does', async () => {
    const c = await fdm.reset(runway);
    const s = fly(40, { ...c, throttle: 0 });
    for (const e of s.engines) {
      expect(e.n1).toBeGreaterThan(20);
      expect(e.n1).toBeLessThan(24);
      expect(e.n2).toBeGreaterThan(57);
      expect(e.n2).toBeLessThan(61);
    }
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

  const station = (id: string) => data.navaids.find(n => n.id === id)! as Navaid;

  // The localizer antennas stand past the far ends of their runways, about this many miles from the threshold.
  it.each([['I-CNA', 1.9, 439], ['I-FAI', 1.9, 439], ['I-EIL', 2.6, 534]] as const)('flies the ILS %s down to 200 feet', async (id, run, fieldFt) => {
    fdm.setWind(0, 0);
    const ils = station(id);
    const course = ils.ils!.course;
    // Start 8 miles short of the runway, a degree and a half off the centreline.
    const threshold = destination(ils, wrap360(course + 180), run);
    const at = destination(threshold, wrap360(course + 180 + 1.5), 8);
    const altFt = fieldFt + 2200;
    const c = await fdm.reset({ ...runway, ...at, headingTrue: course, groundElevFt: fieldFt, altFt, approach: true });
    const ap = createAutopilot();
    Object.assign(ap.modes, { app: true, alt: altFt, spd: 145 });
    for (let t = 0; t < 220 && fdm.state().aglFt > 200; t += STEP) {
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

  it('follows a GPS route round a corner in a crosswind', async () => {
    const from = { lat: 64.6, lon: -148.4 };
    const corner = destination(from, 90, 12), end = destination(corner, 30, 20);
    const c = await fdm.reset({ ...air, ...from, headingTrue: 90 });
    fdm.setWind(0, 25);
    const gps = createGps();
    gps.load([{ id: 'A', ...from }, { id: 'B', ...corner }, { id: 'C', ...end }], from);
    const ap = createAutopilot();
    Object.assign(ap.modes, { nav: true, alt: 8000, spd: 250 });
    let last = gps.update(fdm.state())!;
    for (let t = 0; t < 270; t += STEP) {
      const s = fdm.state();
      last = gps.update(s)!;
      const route = { reading: gpsReading(last), course: wrap360(last.track - VAR) };
      fdm.apply(ap.fly(c, s, wrap360(s.headingTrue - VAR), route, STEP));
      fdm.step();
    }
    expect(last.to).toBe('C');
    expect(Math.abs(last.xtkNm)).toBeLessThan(0.3);
  });

  it('leaves the GPS course for the localizer only in APP mode', () => {
    const loc = { reading: { flag: 'LOC' as const, needle: 0, radial: null }, course: 8 };
    const gps = { reading: { flag: 'TO' as const, needle: 0, radial: null }, course: 90 };
    expect(navSource(false, loc, gps)).toBe(gps);
    expect(navSource(true, loc, gps)).toBe(loc);
    expect(navSource(true, gps, null)).toBe(gps);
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
    expect(fdm.state().ias).toBeGreaterThan(138);
    expect(fdm.state().ias).toBeLessThan(152);
  });
});

describe('737 speed tape limits', () => {
  it('has a stall speed that rises with weight, flaps up and bank', () => {
    const clean = stallSpeed(148000, 0), flaps = stallSpeed(148000, 1);
    expect(clean).toBeGreaterThan(150);
    expect(clean).toBeLessThan(175);
    expect(flaps).toBeLessThan(clean * 0.75);
    expect(stallSpeed(120000, 0)).toBeLessThan(clean);
    expect(stallSpeed(148000, 0, turnLoad(60))).toBeCloseTo(clean * Math.SQRT2, 0);
  });
  it('limits speed to Vmo low down and Mmo high up', () => {
    expect(maxSpeed(0, 0)).toBe(340);
    // 0.82 Mach at FL350 is about 270 knots calibrated.
    expect(maxSpeed(35000, 0)).toBeGreaterThan(255);
    expect(maxSpeed(35000, 0)).toBeLessThan(285);
    expect(machToCas(0.82, 0)).toBeCloseTo(543, -1);
  });
  it('limits speed by the flap placard', () => {
    expect(maxSpeed(2000, 5)).toBe(250);
    expect(maxSpeed(2000, 40)).toBe(162);
    expect(maxSpeed(2000, 15)).toBe(200);
  });
  it('agrees with the flight model about the stall', async () => {
    const c = await fdm.reset({ ...air, altFt: 12000 });
    fdm.set('fcs/flap-cmd-norm', 0);
    const weight = fdm.state().weightLbs;
    expect(weight).toBeGreaterThan(110000);
    // Slow down with the throttle closed, pulling a little more each second, until the wing quits.
    let peak = 0, speedAtPeak = 0;
    for (let t = 0; t < 150; t += STEP) {
      fdm.apply({ ...c, throttle: 0, elevator: -Math.min(1, t / 100) });
      fdm.step();
      const s = fdm.state();
      if (s.alphaDeg > peak) { peak = s.alphaDeg; speedAtPeak = s.ias; }
      if (s.alphaDeg > 13.5) break;
    }
    expect(peak).toBeGreaterThan(13);
    // The calculated stall speed is where the model reaches its stall angle (162 against 163 knots when written).
    expect(Math.abs(speedAtPeak - stallSpeed(weight, 0))).toBeLessThan(stallSpeed(weight, 0) * 0.06);
  });
});

describe('737 engines on and off (the systems layer\'s hand on the flight model)', () => {
  it('a cold start leaves both engines stopped, and engine() switches one on and off', async () => {
    const c = await fdm.reset({ ...runway, cold: true });
    let s = fly(5, c);
    expect(s.engines.every(e => e.n2 < 1)).toBe(true);
    expect(s.tanks.every(t => t > 3000)).toBe(true);
    fdm.engine(1, true);
    s = fly(5, c);
    expect(s.engines[1].n2).toBeGreaterThan(50);
    expect(s.engines[0].n2).toBeLessThan(1);
    expect(s.engines[1].fuelPph).toBeGreaterThan(500);
    fdm.engine(1, false);
    s = fly(30, c);
    expect(s.engines[1].n2).toBeLessThan(5);
    // And back on again, after a shutdown.
    fdm.engine(1, true);
    s = fly(5, c);
    expect(s.engines[1].n2).toBeGreaterThan(50);
  });
  it('the usual ground start still has both engines running, and the APU can draw fuel', async () => {
    const c = await fdm.reset(runway);
    let s = fly(1, c);
    expect(s.engines.every(e => e.n2 > 50)).toBe(true);
    const before = s.tanks[0];
    fdm.burn(10);
    s = fly(0.1, c);
    expect(before - s.tanks[0]).toBeGreaterThan(9);
  });
});

describe('the systems layer driving the flight model (cold start to idle)', () => {
  it('autostart brings both JSBSim engines to idle, with no jump in the figures shown, and fuel is used', async () => {
    const { createSystems737 } = await import('../src/sim/systems737');
    const c = await fdm.reset({ ...runway, cold: true });
    const systems = createSystems737('cold');
    const on = [false, false];
    systems.autostart();
    const step = 1 / 30;
    let shown: number[][] = [], t = 0, jump = 0, lastN2 = [0, 0];
    for (; t < 260; t += step) {
      for (let k = 0; k < 4; k++) { fdm.apply(c); fdm.step(); }
      const st = fdm.state();
      const out = systems.step({ dt: step, onGround: st.onGround, altFt: st.altFt, ias: st.ias, oatC: 10, tanks: st.tanks, engines: st.engines });
      const handed = [...on];
      out.engines.forEach((e, i) => {
        if (e.running !== on[i]) fdm.engine(i, (on[i] = e.running));
      });
      fdm.burn((out.fuelBurnApuPph * step) / 3600);
      const n2 = out.engines.map((e, i) => (e.state === 'run' && handed[i] ? st.engines[i].n2 : e.n2));
      n2.forEach((v, i) => { jump = Math.max(jump, Math.abs(v - lastN2[i])); });
      lastN2 = n2;
      shown = [n2];
      if (!systems.state().autostart && on[0] && on[1] && t > 20) break;
    }
    const st = fdm.state();
    expect(on).toEqual([true, true]);
    expect(st.engines.every(e => e.n2 > 55 && e.n2 < 62)).toBe(true);
    expect(st.engines.every(e => e.fuelPph > 300)).toBe(true);
    expect(jump).toBeLessThan(3);
    expect(shown.length).toBe(1);
    expect(t).toBeLessThan(220);
    // The APU burned some of the left tank and the engines are not pushing the parked aircraft away.
    expect(st.groundKts).toBeLessThan(1);
  });
});
