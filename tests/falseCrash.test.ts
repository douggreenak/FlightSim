import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { FIELD_FT, M_TO_FT, RUNWAY, clamp, fdmFor, heightPilot, landingPilot, legacy, modern, run, sinkPilot, takeoffPilot, turn, type Ctx, type Guard, type Result, type Scenario } from './helpers/crashHarness';

/**
 * A matrix of scripted flights through the flight model with a fake ground provider. Each is flown twice: with what the page
 * did before (the raw ground height, the one-moment rules) and with what it does now. A flight marked `crash: false` never
 * touches anything, so any crash reported in it is false; `crash: true` is a real one that must still be reported.
 */
type Case = Omit<Scenario, 'pilot'> & { pilot: (fdm: Awaited<ReturnType<typeof fdmFor>>) => Scenario['pilot']; crash: boolean };
const out: { before: Result; after: Result; crash: boolean }[] = [];
async function both(c: Case) {
  const fdm = await fdmFor(c.aircraft);
  const sc: Scenario = { ...c, pilot: c.pilot(fdm) };
  const before = await run(sc, legacy), after = await run(sc, modern());
  out.push({ before, after, crash: c.crash });
  return { before, after };
}
const flat = () => FIELD_FT;
const done = (x: Ctx) => x.state.onGround && x.state.groundKts < 3 && x.t > 5;
const ids = ['c172', 'b738max'] as const;
const line = (r: Result) => (r.crash ? `CRASH ${r.crash.t.toFixed(1)}s "${r.crash.reason}" agl ${r.crash.agl.toFixed(1)} vs ${r.crash.vs.toFixed(0)}` : 'ok');
const showTable = () => console.log('\n' + out.map(o => `${o.after.name.padEnd(52)} ${o.crash ? 'real ' : 'clear'}  before: ${line(o.before).padEnd(60)} now: ${line(o.after)}`).join('\n'));

describe('flights that touch nothing', () => {
  it.each(ids)('%s: take-off roll, rotation and climb-out', async id => {
    const rotate = id === 'c172' ? 55 : 145;
    const { after } = await both({ name: `${id} takeoff`, aircraft: id, start: RUNWAY, seconds: 70, ground: flat, crash: false, pilot: f => takeoffPilot(f, id, rotate) });
    expect(after.crash).toBeNull();
    expect(after.minAgl).toBeLessThan(AIRCRAFT[id].groundHeightFt + 1);
  }, 60000);

  it.each(ids.flatMap(id => [200, 400, 600, 800].map(sink => [id, sink] as const)))('%s lands at %i fpm', async (id, sink) => {
    const { after } = await both({
      name: `${id} landing ${sink} fpm`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 90,
      ground: flat, crash: false, pilot: f => landingPilot(f, id, sink), done,
    });
    expect(after.crash).toBeNull();
  }, 60000);

  it.each(ids)('%s lands in a crosswind and rolls out', async id => {
    const { after } = await both({
      name: `${id} crosswind landing`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 90, wind: [308, 18],
      ground: flat, crash: false, pilot: f => landingPilot(f, id, 400), done,
    });
    expect(after.crash).toBeNull();
  }, 60000);

  it.each(ids)('%s: low pass along the runway, 12 ft up', async id => {
    const { after } = await both({
      name: `${id} low pass 12 ft`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 60, approach: true }, seconds: 40,
      ground: flat, crash: false, pilot: f => heightPilot(f, id, AIRCRAFT[id].groundHeightFt + 8),
    });
    expect(after.crash).toBeNull();
  }, 60000);

  it.each(ids)('%s: touch and go', async id => {
    const { after } = await both({
      name: `${id} touch and go`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 100,
      ground: flat, crash: false,
      pilot: f => {
        const land = sinkPilot(f, id, () => -350), go = takeoffPilot(f, id, id === 'c172' ? 55 : 145);
        let down = 0;
        return x => { down = x.state.onGround ? down + 1 / 120 : 0; return down > 2 ? go(x) : land(x); };
      },
    });
    expect(after.crash).toBeNull();
  }, 60000);

  it.each(ids)('%s: take-off and landing on a runway that slopes 1.5 percent', async id => {
    const slope = (x: Ctx) => FIELD_FT + x.distM * 0.015 * M_TO_FT;
    const start = { ...RUNWAY, groundElevFt: FIELD_FT };
    const t = await both({ name: `${id} takeoff, uphill 1.5%`, aircraft: id, start, seconds: 60, ground: slope, crash: false, pilot: f => takeoffPilot(f, id, id === 'c172' ? 55 : 145) });
    expect(t.after.crash).toBeNull();
    const l = await both({
      name: `${id} landing 500 fpm, downhill 1.5%`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 90,
      ground: x => FIELD_FT - x.distM * 0.015 * M_TO_FT, crash: false, pilot: f => landingPilot(f, id, 500), done,
    });
    expect(l.after.crash).toBeNull();
  }, 60000);

  it.each(ids)('%s: a taxi turn at speed with full rudder and brake', async id => {
    const { after } = await both({
      name: `${id} taxi turn`, aircraft: id, start: RUNWAY, seconds: 40, ground: flat, crash: false,
      pilot: f => x => f.assist({ ...x.c, throttle: x.state.groundKts < 22 ? 0.5 : 0, brake: x.t > 25 ? 0.6 : 0, rudder: x.t > 15 ? 1 : 0, flaps: 0 }),
    });
    expect(after.crash).toBeNull();
  }, 60000);

  it.each(ids)('%s: a stall at altitude, and a spiral recovered', async id => {
    const { after } = await both({
      name: `${id} stall`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 6000 }, seconds: 50, ground: flat, crash: false,
      pilot: f => x => f.assist({ ...x.c, throttle: x.t < 25 ? 0 : 0.8, elevator: x.t < 25 ? -0.6 : 0.1 * Math.sign(x.state.pitch) }),
    });
    expect(after.crash).toBeNull();
  }, 60000);
});

/** The ground as a function of distance along the track, in feet. */
const hill = (atM: number, riseFt: number, spanM = 0) => (x: Ctx) => FIELD_FT + (x.distM > atM ? (spanM ? clamp((x.distM - atM) / spanM, 0, 1) : 1) * riseFt : 0);
const cruise = (id: (typeof ids)[number], aglFt: number) => ({ aircraft: id, start: { ...RUNWAY, headingTrue: 38, altFt: FIELD_FT + aglFt, approach: true } as const, pilot: (f: Awaited<ReturnType<typeof fdmFor>>) => heightPilot(f, id, aglFt) });

describe('the ground height changing under an aircraft in the air', () => {
  // A jump in the height read under the aircraft is the data changing (a tile edge, a finer tile, a tile arriving late), not the land.
  it.each([5, 20, 50].flatMap(m => ids.map(id => [id, m] as const)))('%s, 120 ft up: a glitch of %i m lasting half a second is not a crash', async (id, m) => {
    const { before, after } = await both({
      name: `${id} 120 ft up, +${m} m for 0.5 s`, ...cruise(id, 120), seconds: 20, crash: false,
      ground: x => FIELD_FT + (x.t > 8 && x.t < 8.5 ? m * M_TO_FT : 0),
    });
    expect(after.crash).toBeNull();
    if (m >= 50) expect(before.crash).not.toBeNull();
  }, 60000);

  it.each(ids)('%s, 120 ft up: the tile under it arrives late reading 50 m higher than the last height known', async id => {
    const { before, after } = await both({
      name: `${id} 120 ft up, tile 3 s late, +50 m then back`, ...cruise(id, 120), seconds: 25, crash: false,
      // A tile arrives late (null), reads high for a moment (a coarse parent tile) and then settles back to the true height.
      ground: x => (x.t <= 8 ? FIELD_FT : x.t < 11 ? null : x.t < 11.6 ? FIELD_FT + 50 * M_TO_FT : FIELD_FT),
    });
    expect(after.crash).toBeNull();
    expect(before.crash).not.toBeNull();
  }, 60000);

  it.each(ids)('%s: a persistent 5 m and 20 m change well below it is simply flown over', async id => {
    for (const m of [5, 20]) {
      const { after } = await both({
        name: `${id} 300 ft up, +${m} m for good`, ...cruise(id, 300), seconds: 20, crash: false, ground: x => FIELD_FT + (x.t > 8 ? m * M_TO_FT : 0),
      });
      expect(after.crash).toBeNull();
    }
  }, 60000);

  it.each(ids)('%s: a new place whose ground is 6 ft higher than the airport list says does not start crashed', async id => {
    const { before, after } = await both({
      name: `${id} on the runway, ground reads 6 ft above the listed height`, aircraft: id, start: RUNWAY, seconds: 10, ground: () => FIELD_FT + 6, crash: false,
      pilot: () => x => ({ ...x.c, brake: 1 }),
    });
    expect(after.crash).toBeNull();
    void before;
  }, 60000);

  it.each(ids)('%s: a long frame (0.1 s, a tab brought back) on the approach is not a crash', async id => {
    const { after } = await both({
      name: `${id} landing 600 fpm with 0.1 s frames`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 90, frame: 0.1,
      ground: flat, crash: false, pilot: f => landingPilot(f, id, 600), done,
    });
    expect(after.crash).toBeNull();
  }, 60000);
});

describe('hard landings that a relaxed sim forgives', () => {
  // The flight model touches down at about 80 percent of the sink rate the pilot asks for (it is held only until the wheels meet the ground).
  it.each(ids.flatMap(id => [1200, 1600].map(fpm => [id, fpm] as const)))('%s: a landing asked at %i fpm is not a crash', async (id, fpm) => {
    const { after } = await both({
      name: `${id} hard landing ${fpm} fpm`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 400, approach: true }, seconds: 80, ground: flat, crash: false,
      pilot: f => sinkPilot(f, id, () => -fpm, { rollout: true }), done,
    });
    expect(after.crash).toBeNull();
    expect(after.touchdownVs).toBeLessThan(-800);
  }, 60000);

  it.each(ids)('%s: a nose-down, bouncing arrival at 1200 fpm and flying on in a touch and go', async id => {
    const { after } = await both({
      name: `${id} touch and go at 1200 fpm`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 100, ground: flat, crash: false,
      pilot: f => {
        const land = sinkPilot(f, id, () => -1200), go = takeoffPilot(f, id, id === 'c172' ? 55 : 145);
        // Power on at the first touch, as in a touch and go: no pilot keeps pushing down after a bounce.
        let touched = false;
        return x => { touched ||= x.state.onGround; return touched ? go(x) : land(x); };
      },
    });
    expect(after.crash).toBeNull();
    expect(after.final!.aglFt).toBeGreaterThan(50);
  }, 60000);
});

describe('real crashes are still reported', () => {
  it.each(ids)('%s: a 2000 fpm dive into flat ground', async id => {
    const { after } = await both({
      name: `${id} dive into flat ground`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 1500 }, seconds: 40, ground: flat, crash: true,
      pilot: () => x => ({ ...x.c, elevator: 0.5, throttle: 1 }),
    });
    expect(after.crash).not.toBeNull();
    expect(after.crash!.agl).toBeGreaterThan(-25);
  }, 60000);

  it.each([['c172', 3500], ['b738max', 2500]] as const)('%s: a landing that sinks at %i fpm breaks the aircraft', async (id, fpm) => {
    const { after } = await both({
      name: `${id} landing ${fpm} fpm`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 400, approach: true }, seconds: 60, ground: flat, crash: true,
      pilot: f => sinkPilot(f, id, () => -fpm),
    });
    expect(after.crash?.reason).toMatch(/too hard/);
  }, 60000);

  it.each(ids)('%s: flying into a slope', async id => {
    const { after } = await both({
      name: `${id} into a 30 percent slope`, ...cruise(id, 150), seconds: 60, crash: true,
      ground: x => FIELD_FT + Math.max(0, x.distM - 1500) * 0.3 * M_TO_FT / 1,
    });
    expect(after.crash).not.toBeNull();
    expect(after.crash!.agl).toBeGreaterThan(-60);
  }, 60000);

  it.each(ids)('%s: flying into a cliff (the ground a step of 120 m, for good)', async id => {
    const { after } = await both({
      name: `${id} into a 120 m cliff`, ...cruise(id, 150), seconds: 60, crash: true, ground: hill(1500, 120 * M_TO_FT),
    });
    expect(after.crash).not.toBeNull();
    expect(after.crash!.t).toBeLessThan(40);
  }, 60000);

  it('the 737 landing with the gear up', async () => {
    const { after } = await both({
      name: 'b738max landing gear up', aircraft: 'b738max', start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 60, ground: flat, crash: true,
      pilot: f => { const p = sinkPilot(f, 'b738max', () => -350); return x => ({ ...p(x), gear: 0 }); },
    });
    expect(after.crash).not.toBeNull();
  }, 60000);
});

describe('the flight goes on after a crash, in the same place', () => {
  /** Dives until the crash, then (once it rests on the ground) takes off again from where it lies. */
  const diveThenFly = (id: (typeof ids)[number]) => (f: Awaited<ReturnType<typeof fdmFor>>) => {
    let fast = false, go: ReturnType<typeof takeoffPilot> | null = null;
    return (x: Ctx) => {
      if (x.state.groundKts > 50) fast = true;
      if (fast && !go && x.state.onGround && x.state.groundKts < 8 && Math.abs(x.state.vsFpm) < 200) go = takeoffPilot(f, id, id === 'c172' ? 55 : 145, x.state.headingTrue);
      return go ? go(x) : { ...x.c, elevator: 0.5, throttle: 1 };
    };
  };
  it.each(ids)('%s: a dive into the ground, then on its wheels at the spot, at rest, and flying again', async id => {
    const fdm = await fdmFor(id);
    const sc: Scenario = {
      name: `${id} dive, keep flying`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 1500 }, seconds: 150, ground: flat,
      pilot: diveThenFly(id)(fdm), keepFlying: true,
    };
    const r = await run(sc, modern());
    out.push({ before: await run({ ...sc, keepFlying: false }, legacy), after: r, crash: true });
    expect(r.crashes.length).toBe(1);
    expect(r.crashes[0].reason).toMatch(/hit the ground/);
    expect(r.lifts).toBe(0);
    // It took off again, and nothing more was called a crash.
    expect(r.final!.aglFt).toBeGreaterThan(100);
    expect(r.final!.ias).toBeGreaterThan(id === 'c172' ? 50 : 120);
  }, 120000);

  it.each(ids)('%s: after the crash it lies level on the ground right where it struck, with no speed', async id => {
    const fdm = await fdmFor(id);
    const sc: Scenario = {
      name: `${id} dive, rest`, aircraft: id, start: { ...RUNWAY, altFt: FIELD_FT + 1500 }, seconds: 30, ground: flat,
      pilot: x => (x.t < 12 ? { ...x.c, elevator: 0.5, throttle: 1 } : { ...x.c, throttle: 0, brake: 1, elevator: 0 }), keepFlying: true,
    };
    const r = await run(sc, modern());
    expect(r.crashes.length).toBe(1);
    const s = r.final!, a = AIRCRAFT[id];
    expect(s.onGround).toBe(true);
    expect(Math.abs(s.pitch)).toBeLessThan(8);
    expect(Math.abs(s.roll)).toBeLessThan(8);
    expect(s.groundKts).toBeLessThan(3);
    expect(s.aglFt).toBeGreaterThan(a.groundHeightFt - 1.5);
    expect(s.aglFt).toBeLessThan(a.groundHeightFt + 1.5);
    void fdm;
  }, 120000);

  it('stopping the flight is still possible: without keepFlying the run ends at the crash', async () => {
    const { after } = await both({
      name: 'c172 dive, stop the flight', aircraft: 'c172', start: { ...RUNWAY, altFt: FIELD_FT + 1500 }, seconds: 40, ground: flat, crash: true,
      pilot: () => x => ({ ...x.c, elevator: 0.5, throttle: 1 }),
    });
    expect(after.crash).not.toBeNull();
    expect(after.crashes).toHaveLength(0);
  }, 60000);

  it('737: gear up on the runway at speed is a crash, and the flight goes on with the gear down afterwards', async () => {
    const fdm = await fdmFor('b738max');
    const sc: Scenario = {
      name: 'b738max gear up, keep flying', aircraft: 'b738max', start: { ...RUNWAY, altFt: FIELD_FT + 300, approach: true }, seconds: 70, ground: flat,
      // The gear is commanded up only at the start; after the crash the page has put the handle down, and nothing raises it again.
      pilot: (p => (x: Ctx) => ({ ...p(x), gear: x.t < 0.05 ? 0 : x.c.gear }))(sinkPilot(fdm, 'b738max', () => -350, { rollout: true })), keepFlying: true,
    };
    const r = await run(sc, modern());
    expect(r.crashes.length).toBeGreaterThanOrEqual(1);
    expect(r.crashes.length).toBeLessThan(3);
    expect(r.final!.aglFt).toBeGreaterThan(2);
    void fdm;
  }, 120000);
});

describe('the table', () => {
  it('is printed', () => { showTable(); expect(out.length).toBeGreaterThan(0); });
});
void turn; void (null as unknown as Guard); void AIRCRAFT;
