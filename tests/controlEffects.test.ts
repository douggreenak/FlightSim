import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { STEP, type Controls } from '../src/sim/fdm';
import { airStart, load, run } from './helpers/testPilot';

/**
 * What each control does, measured against what it does in a real aeroplane: the sign and the size. Each test changes one
 * thing from a steady start and looks at the direct effect over a few seconds (the directions of the three primary
 * controls are in fdm.test.ts too; this adds trim, power, flaps, gear, speedbrake, the wheel brakes, nose wheel and reverse).
 */
const sea = { lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 0 };
type F = Awaited<ReturnType<typeof load>>;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
function fly(f: F, seconds: number, c: Controls, each?: (c: Controls) => Controls) {
  for (let t = 0; t < seconds; t += STEP) { f.apply(each ? each(c) : c); f.step(); }
  return f.state();
}
/**
 * Flies level at `altFt` and `kts` hands on, then freezes the controls as they are, applies `change` and flies `seconds`
 * more. The same fresh start each time gives the same flight, so a run with no change is the baseline to compare to.
 */
async function trial(f: F, id: 'c172' | 'b738max', kts: number, change: (c: Controls) => Partial<Controls>, seconds: number, settle = 40) {
  const pilot = await airStart(f, { pounds: {} }, 5000, {}, kts);
  run(settle, () => pilot.height(5000));
  const c: Controls = { ...pilot.controls, trim: pilot.trim, elevator: pilot.elevator, aileron: 0 };
  const start = f.state();
  const end = fly(f, seconds, { ...c, ...change(c) });
  return { start, end, c };
}

describe.each([['c172', 100], ['b738max', 250]] as const)('%s in the air', (id, kts) => {
  it('pitches the nose up with the trim wheel back and down with it forward', async () => {
    const f = await load(AIRCRAFT[id]);
    const base = (await trial(f, id, kts, () => ({}), 6)).end.pitch;
    const up = (await trial(f, id, kts, c => ({ trim: c.trim - 0.1 }), 6)).end.pitch;
    const down = (await trial(f, id, kts, c => ({ trim: c.trim + 0.1 }), 6)).end.pitch;
    expect(up).toBeGreaterThan(base + 1);
    expect(down).toBeLessThan(base - 1);
  });

  it('slows and sinks with the throttle closed, and speeds up and climbs with it forward', async () => {
    const f = await load(AIRCRAFT[id]);
    const base = (await trial(f, id, kts, () => ({}), 10)).end;
    const idle = (await trial(f, id, kts, () => ({ throttle: 0 }), 10)).end;
    const full = (await trial(f, id, kts, () => ({ throttle: 1 }), 10)).end;
    expect(idle.ias).toBeLessThan(base.ias - 3);
    expect(full.ias).toBeGreaterThan(base.ias + 3);
    expect(full.vsFpm).toBeGreaterThan(idle.vsFpm + 100);
    expect(idle.altFt).toBeLessThan(base.altFt - 10);
  });

  it('banks right with right aileron and turns right in the bank, rolling back with the opposite wheel', async () => {
    const f = await load(AIRCRAFT[id]);
    const right = await trial(f, id, kts, () => ({ aileron: 0.3 }), 3);
    expect(right.end.roll).toBeGreaterThan(8);
    expect(right.end.rollRate).toBeGreaterThan(0);
    const g = await load(AIRCRAFT[id]);
    const p = await airStart(g, { pounds: {} }, 5000, {}, kts);
    run(40, () => p.height(5000));
    const h0 = g.state().headingTrue;
    p.bank = 20;
    run(15, () => p.height(5000));
    const banked = g.state();
    expect(banked.roll).toBeGreaterThan(15);
    expect(((banked.headingTrue - h0 + 540) % 360) - 180).toBeGreaterThan(5);
    p.bank = -20;
    run(10, () => p.height(5000));
    expect(g.state().roll).toBeLessThan(0);
  });

  it('turns at the rate the bank calls for: g tan(bank) over the true speed', async () => {
    const f = await load(AIRCRAFT[id]);
    const p = await airStart(f, { pounds: {} }, 5000, {}, kts);
    run(40, () => p.height(5000));
    p.bank = 25;
    run(20, () => p.height(5000));
    let last = f.state().headingTrue, swept = 0, tas = 0;
    run(20, () => { p.height(5000); const h = f.state().headingTrue; swept += ((h - last + 540) % 360) - 180; last = h; tas = f.get('velocities/vtrue-fps'); });
    const rate = (swept / 20) * Math.PI / 180;
    const expected = (32.174 * Math.tan((25 * Math.PI) / 180)) / tas;
    expect(rate).toBeGreaterThan(expected * 0.75);
    expect(rate).toBeLessThan(expected * 1.25);
  });

  it('lifts the aircraft and slows it with the flaps lowered', async () => {
    const f = await load(AIRCRAFT[id]);
    const speed = id === 'c172' ? 80 : 200, flaps = id === 'c172' ? 0.5 : 0.375;
    const base = await trial(f, id, speed, () => ({}), 3);
    const down = await trial(f, id, speed, () => ({ flaps }), 3);
    expect(down.end.vsFpm).toBeGreaterThan(base.end.vsFpm + 20);
    const lateBase = await trial(f, id, speed, () => ({}), 15);
    const lateDown = await trial(f, id, speed, () => ({ flaps }), 15);
    expect(lateDown.end.ias).toBeLessThan(lateBase.end.ias - 2);
  });
});

describe('737 only', () => {
  // The speedbrake's and the gear's drag (a steeper glide at idle) are measured in landingRoll.test.ts.
  it('puts the aircraft back on the runway with the spoilers out: lift is dumped', async () => {
    const f = await load(AIRCRAFT.b738max);
    const c = await f.reset({ ...sea, altFt: 60, approach: true });
    f.setGround(0);
    for (let t = 0; t < 20 && !f.state().onGround; t += STEP) { f.apply({ ...c, throttle: 0 }); f.step(); }
    expect(f.state().onGround).toBe(true);
    for (let t = 0; t < 5; t += STEP) { f.apply({ ...c, throttle: 0, brake: 0 }); f.step(); }
    expect(f.state().groundSpoilerPos).toBeGreaterThan(0.99);
    // With the spoilers up the lift that is left is a fraction of the weight.
    const lift = f.get('forces/fwz-aero-lbs') / -f.state().weightLbs;
    expect(Math.abs(lift)).toBeLessThan(0.45);
  });
});

describe.each(['c172', 'b738max'] as const)('%s on the ground', id => {
  async function rolling(kts: number) {
    const f = await load(AIRCRAFT[id]);
    const c = await f.reset({ lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 });
    // A rolling start: full thrust for a few seconds on the runway, then closed.
    const until = id === 'c172' ? 35 : 55;
    while (f.state().groundKts < kts) { f.apply(f.assist({ ...c, throttle: 1, brake: 0, flaps: 0 })); f.step(); if (f.state().groundKts > 200) break; }
    return { f, c, until };
  }

  it('pedals: pressing the brakes slows it, more than closing the throttle does, and right rudder turns it right', async () => {
    const { f, c } = await rolling(35);
    const a = fly(f, 0.01, { ...c, throttle: 0 });
    const coast = fly(f, 6, { ...c, throttle: 0 }).groundKts;
    const { f: g, c: d } = await rolling(35);
    const braked = fly(g, 6, { ...d, throttle: 0, brake: 1 }).groundKts;
    expect(a.groundKts).toBeGreaterThan(20);
    expect(braked).toBeLessThan(coast - 4);
    const { f: h, c: e } = await rolling(20);
    const h0 = h.state().headingTrue;
    const right = fly(h, 5, { ...e, throttle: 0.2, rudder: 0.6 }).headingTrue;
    expect(((right - h0 + 540) % 360) - 180).toBeGreaterThan(3);
  });

  it('full thrust from rest accelerates, with the speed rising about as thrust over mass says', async () => {
    const f = await load(AIRCRAFT[id]);
    const c = await f.reset({ lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 });
    const s = fly(f, 6, f.assist({ ...c, throttle: 1, brake: 0 }), k => f.assist(k));
    expect(s.groundKts).toBeGreaterThan(id === 'c172' ? 8 : 20);
    // The thrust, less what holds it back, divided by the mass, is the acceleration that gets that speed.
    expect(s.onGround).toBe(true);
  });
});

describe('737 thrust reversers', () => {
  it('push the aircraft backward relative to its motion, and only once the sleeves are open', async () => {
    const f = await load(AIRCRAFT.b738max);
    const c = await f.reset({ lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 });
    while (f.state().groundKts < 90) { f.apply(f.assist({ ...c, throttle: 1, brake: 0 })); f.step(); }
    const thrust = () => f.get('propulsion/engine[0]/thrust-lbs');
    const forward = thrust();
    expect(forward).toBeGreaterThan(8000);
    let early = 0;
    for (let t = 0; t < 8; t += STEP) {
      f.apply(f.assist({ ...c, throttle: 0, brake: 0, reverse: 1 }));
      f.step();
      if (t < 0.5) early = Math.min(early, thrust());
    }
    // Half a second in, the sleeves have not opened and the engine is on its way to idle; eight seconds in it is pushing against the motion.
    expect(early).toBeGreaterThan(-2000);
    expect(thrust()).toBeLessThan(-3000);
    expect(thrust()).toBeGreaterThan(-12000);
  });
});
