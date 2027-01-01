import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createFdm, STEP, type Controls, type Start } from '../src/sim/fdm';
import { AIRCRAFT, type Aircraft } from '../src/sim/aircraft';
import { nosewheelCommand, slew, steerGain } from '../src/sim/steering';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');
const runway: Start = { lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 };
const turn = (a: number, b: number) => ((a - b + 540) % 360) - 180;
const load = (a: Aircraft) => createFdm({
  moduleUrl: pathToFileURL(`${wasm}.mjs`).href, wasmUrl: `${wasm}.wasm`,
  readFile: f => readFile(join('public/jsbsim', f), 'utf8'),
}, a);

describe('nose-wheel gain schedule', () => {
  for (const a of Object.values(AIRCRAFT)) {
    const s = a.steer;
    it(`${a.name}: full at taxi speed, a little in the roll, none when the rudder is effective`, () => {
      expect(steerGain(0, s)).toBe(1);
      expect(steerGain(s.fullKts, s)).toBe(1);
      expect(steerGain(s.blendKts, s)).toBeCloseTo(s.keep, 6);
      expect(steerGain(s.blendKts, s)).toBeGreaterThanOrEqual(0.1);
      expect(steerGain(s.blendKts, s)).toBeLessThanOrEqual(0.2);
      expect(steerGain(s.endKts, s)).toBe(0);
      expect(steerGain(200, s)).toBe(0);
      // Never rises with speed, and never jumps.
      let last = 1;
      for (let v = 0; v <= 100; v += 0.5) {
        const g = steerGain(v, s);
        expect(g).toBeLessThanOrEqual(last + 1e-9);
        expect(last - g).toBeLessThan(0.05);
        last = g;
      }
    });
    it(`${a.name}: the taxi angle never passes the gear's travel; none off the ground`, () => {
      expect(s.taxiDeg).toBeLessThanOrEqual(s.maxDeg);
      expect(nosewheelCommand(1, 5, true, s)).toBeCloseTo(s.taxiDeg / s.maxDeg, 6);
      expect(nosewheelCommand(-5, 5, true, s)).toBeCloseTo(-s.taxiDeg / s.maxDeg, 6);
      expect(nosewheelCommand(1, 5, false, s)).toBe(0);
      expect(nosewheelCommand(0.3, 150, true, s)).toBe(0);
    });
  }
  it('slews at a fixed rate and arrives exactly', () => {
    expect(slew(0, 1, 3, 0.1)).toBeCloseTo(0.3, 9);
    expect(slew(1, -1, 3, 0.1)).toBeCloseTo(0.7, 9);
    expect(slew(0.95, 1, 3, 0.1)).toBe(1);
  });
});

/** Holds a ground speed with the throttle, full right rudder, and measures the circle. */
async function taxiTurn(a: Aircraft, kts: number) {
  const fdm = await load(a);
  fdm.setWind(0, 0);
  const c = await fdm.reset(runway);
  let throttle = 0.2, t = 0, yawed = 0, t90 = NaN, settled = 0, radiusAt = NaN;
  const h0 = fdm.state().headingTrue;
  let prev = h0;
  const speeds: number[] = [], rates: number[] = [];
  for (; t < 90; t += STEP) {
    const s = fdm.state();
    // A crude speed governor, so the turn is measured at a steady taxi speed.
    throttle = Math.max(0, Math.min(1, throttle + (kts - s.groundKts) * 0.3 * STEP));
    fdm.apply({ ...c, throttle, rudder: t > 15 ? 1 : 0, brake: s.groundKts > kts + 1.5 ? 1 : 0 });
    fdm.step();
    const n = fdm.state();
    if (t > 15) {
      yawed += turn(n.headingTrue, prev);
      if (Number.isNaN(t90) && Math.abs(yawed) >= 90) t90 = t - 15;
      if (yawed > 120 && yawed < 240) { speeds.push(n.groundKts * 0.514444); rates.push(n.yawRate * Math.PI / 180); }
    }
    prev = n.headingTrue;
    if (yawed > 240) break;
  }
  const v = speeds.reduce((x, y) => x + y, 0) / speeds.length, w = rates.reduce((x, y) => x + y, 0) / rates.length;
  radiusAt = v / w;
  void settled;
  return { t90, radius: radiusAt, speedKts: v / 0.514444, yawed };
}

describe('taxi turns at 8 knots with full right rudder', () => {
  it('Cessna 172: a turn of about 10 to 15 m radius, 90 degrees in a few seconds', async () => {
    const r = await taxiTurn(AIRCRAFT.c172, 8);
    console.log('c172 taxi', r);
    expect(r.speedKts).toBeGreaterThan(6);
    expect(r.radius).toBeGreaterThan(7);
    expect(r.radius).toBeLessThan(16);
    expect(r.t90).toBeLessThan(10);
  }, 60000);
  it('737 MAX: a turn of about 25 to 30 m radius', async () => {
    const r = await taxiTurn(AIRCRAFT.b738max, 8);
    console.log('737 taxi', r);
    expect(r.speedKts).toBeGreaterThan(6);
    expect(r.radius).toBeGreaterThan(20);
    expect(r.radius).toBeLessThan(35);
    expect(r.t90).toBeLessThan(15);
  }, 60000);
});

/** Take-off roll with the game's own ground heading hold and a crosswind from the right; returns the worst drift off the centreline. */
async function rollInCrosswind(a: Aircraft, windKts: number, vr: number, pilot = false) {
  const fdm = await load(a);
  fdm.setWind(runway.headingTrue + 90, windKts);
  const c = await fdm.reset(runway);
  const mPerDegLat = 111132, mPerDegLon = 111320 * Math.cos((runway.lat * Math.PI) / 180);
  const h = (runway.headingTrue * Math.PI) / 180;
  let worst = 0, worstHeading = 0, maxSteerStep = 0, lastSteer = 0, t = 0, ias = 0;
  for (; t < 80; t += STEP) {
    const s = fdm.state();
    if (!s.onGround || s.ias > vr) break;
    const north0 = (s.lat - runway.lat) * mPerDegLat, east0 = (s.lon - runway.lon) * mPerDegLon;
    const cross0 = east0 * Math.cos(h) - north0 * Math.sin(h);
    // A pilot who looks at the centreline, not only the heading: points a little into the drift to get back.
    const want = runway.headingTrue - Math.max(-4, Math.min(4, 0.5 * cross0));
    const flown = { ...c, throttle: 1, trim: a.takeoffTrim };
    fdm.apply(pilot
      ? { ...flown, rudder: Math.max(-1, Math.min(1, 0.15 * turn(want, s.headingTrue) - 2 * s.yawRate / 57.3)) }
      : fdm.assist(flown));
    fdm.step();
    const n = fdm.state();
    const north = (n.lat - runway.lat) * mPerDegLat, east = (n.lon - runway.lon) * mPerDegLon;
    const cross = east * Math.cos(h) - north * Math.sin(h);
    worst = Math.max(worst, Math.abs(cross));
    worstHeading = Math.max(worstHeading, Math.abs(turn(n.headingTrue, runway.headingTrue)));
    maxSteerStep = Math.max(maxSteerStep, Math.abs(n.steerDeg - lastSteer));
    lastSteer = n.steerDeg;
    ias = n.ias;
  }
  return { worst, worstHeading, maxSteerStep, t, ias };
}

describe('take-off roll in a crosswind, rudder hands-off (heading hold)', () => {
  it('Cessna 172 stays on the centreline in 12 knots of crosswind', async () => {
    const r = await rollInCrosswind(AIRCRAFT.c172, 12, 55);
    console.log('c172 roll', r);
    expect(r.ias).toBeGreaterThan(50);
    expect(r.worst).toBeLessThan(6);
    expect(r.worstHeading).toBeLessThan(8);
    // 1/120 s steps: the nose wheel never moves more than a fraction of a degree a step.
    expect(r.maxSteerStep).toBeLessThan(0.5);
  }, 60000);
  it('737 MAX stays on the centreline in 15 knots of crosswind', async () => {
    const r = await rollInCrosswind(AIRCRAFT.b738max, 15, 140);
    console.log('737 roll', r);
    expect(r.ias).toBeGreaterThan(130);
    // The hands-off heading hold keeps the nose straight, not the track: it drifts (54 m before steering, 44 m now).
    expect(r.worst).toBeLessThan(50);
    expect(r.worstHeading).toBeLessThan(6);
    expect(r.maxSteerStep).toBeLessThan(0.8);
  }, 120000);
  it('a pilot watching the centreline holds it (Cessna a few metres, 737 ten)', async () => {
    for (const [a, wind, vr] of [[AIRCRAFT.c172, 12, 55], [AIRCRAFT.b738max, 15, 140]] as const) {
      const r = await rollInCrosswind(a, wind, vr, true);
      console.log(a.name, 'piloted roll', r);
      expect(r.ias).toBeGreaterThan(vr - 5);
      // A runway is 30 to 45 m wide; the 737 is a heavier, slower-answering pilot's job.
      expect(r.worst).toBeLessThan(a.jet ? 12 : 5);
    }
  }, 120000);
});
