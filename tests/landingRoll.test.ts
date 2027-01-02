import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { land, type Landing, type Roll } from './helpers/rollout';
import { rejectedTakeoff } from './helpers/reject';
import { glide, level, load, takeoff, weight } from './helpers/testPilot';
import { AIRCRAFT } from '../src/sim/aircraft';
import { STEP } from '../src/sim/fdm';
import { DRY, surfaceFactor } from '../src/sim/brakes';

/**
 * How far the jet and the Cessna really go: touchdown to a stop, the take-off roll, a rejected take-off and what the
 * aircraft does with its energy in the air. Each figure has the real aircraft's range around it (Boeing's and the FAA's
 * published landing data, the Cessna's handbook), and the table is printed when TABLE names a file.
 */
const table = (name: string, text: string) => { if (process.env.TABLE) appendFileSync(process.env.TABLE, `${name.padEnd(58)} ${text}\n`); };
const within = (v: number, lo: number, hi: number) => { expect(v).toBeGreaterThan(lo); expect(v).toBeLessThan(hi); };
const show = (name: string, r: Roll) => table(name, `td ${r.kts.toFixed(0)} kt, ${r.weightLbs.toFixed(0)} lb | ${r.m.toFixed(0)} m (${r.ft.toFixed(0)} ft), ${r.seconds.toFixed(0)} s | mean ${r.meanDecelG.toFixed(2)} g, peak ${r.peakDecelG.toFixed(2)} g | to 60 kt ${r.at[60]?.toFixed(0)} m | brakes ${r.brakeTempC.toFixed(0)} C | 50 ft to stop ${r.totalM.toFixed(0)} m`);
const rolls = new Map<string, Roll>();
async function roll(name: string, o: Landing) {
  const r = await land(o);
  rolls.set(name, r);
  show(name, r);
  expect(r.crash).toBeNull();
  return r;
}
const jet = { aircraft: 'b738max' as const };
/** A light load: 15,000 lb of payload and 6,000 lb of fuel, 120,400 lb (55 tonnes), landing at Vref 132. */
const light = { 'inertia/pointmass-weight-lbs[0]': 15000, 'propulsion/tank[0]/contents-lbs': 3000, 'propulsion/tank[1]/contents-lbs': 3000, 'propulsion/tank[2]/contents-lbs': 0 };
const heavy = { 'propulsion/tank[0]/contents-lbs': 10200, 'propulsion/tank[1]/contents-lbs': 10200, 'propulsion/tank[2]/contents-lbs': 15000, 'inertia/pointmass-weight-lbs[0]': 46600 };

describe('737 MAX 8 landing roll, dry runway, 148,000 lb (67 t), touching down near Vref 143 kt, sea level', { timeout: 120000 }, () => {
  it('stops in 650 to 1000 m with the pedals fully down from touchdown, a little sooner with the reversers', async () => {
    const manual = await roll('max manual braking', { ...jet, brake: 'max' });
    within(manual.kts, 135, 150);
    within(manual.weightLbs, 146000, 150000);
    within(manual.m, 650, 1000);
    within(manual.meanDecelG, 0.3, 0.42);
    expect(manual.peakDecelG).toBeLessThan(0.5);
    const reversed = await roll('max manual braking, reversers', { ...jet, brake: 'max', reverse: true });
    within(reversed.m, 600, 950);
    expect(reversed.m).toBeLessThan(manual.m - 20);
    expect(reversed.brakeTempC).toBeLessThan(manual.brakeTempC);
  });

  it('brakes and stops by the setting of the autobrake: 1, 2, 3, MAX', async () => {
    const one = await roll('autobrake 1', { ...jet, autobrake: 1 });
    const two = await roll('autobrake 2', { ...jet, autobrake: 2 });
    const three = await roll('autobrake 3', { ...jet, autobrake: 3 });
    const max = await roll('autobrake MAX', { ...jet, autobrake: 4 });
    within(one.m, 1900, 2800);
    within(two.m, 1500, 2150);
    within(three.m, 1100, 1650);
    within(max.m, 600, 1000);
    expect(one.m).toBeGreaterThan(two.m + 200);
    expect(two.m).toBeGreaterThan(three.m + 200);
    expect(three.m).toBeGreaterThan(max.m + 200);
    // The mean deceleration of each is what was asked for (4, 5 and 7.2 feet per second squared are 0.124, 0.155 and 0.224 g), less the seconds to start.
    within(two.meanDecelG, 0.12, 0.165);
    within(three.meanDecelG, 0.17, 0.235);
    // Brakes are held back at the start, where the spoilers and the drag do a good part of it: cooler brakes than the pedals.
    expect(two.brakeTempC).toBeLessThan(max.brakeTempC);
  });

  it('coasts a long way at idle with no brakes, and the spoilers and the reversers both help', async () => {
    const idle = await roll('no brakes, spoilers, idle', { ...jet, brake: 'none', stopKts: 60 });
    const bare = await roll('no brakes, no spoilers, idle', { ...jet, brake: 'none', stopKts: 60, noSpoilers: true });
    const reverse = await roll('no brakes, reversers', { ...jet, brake: 'none', reverse: true, stopKts: 60 });
    within(idle.m, 2500, 5000);
    expect(bare.m).toBeGreaterThan(idle.m + 400);
    within(reverse.m, 1100, 2200);
    expect(reverse.m).toBeLessThan(idle.m * 0.6);
    // With the wheels barely braked and no reverse the aircraft still rolls, as a 737 does: idle thrust (about 1,200 lb each) is near the rolling resistance.
    expect(idle.finalKts).toBeGreaterThan(0);
  });

  it('lands shorter with a headwind, in light and in heavy weights', async () => {
    const wind = await roll('max manual braking, 20 kt headwind', { ...jet, brake: 'max', headwind: 20 });
    within(wind.m, 450, 720);
    const lt = await roll('light (55 t), Vref 132, max manual, reversers', { ...jet, brake: 'max', reverse: true, kts: 132, set: light });
    within(lt.weightLbs, 118000, 123000);
    // The brief's figure: 2,000 to 2,500 ft of ground roll light, with the maximum braking and the reversers.
    within(lt.ft, 1700, 2600);
    const typical = rolls.get('max manual braking, reversers');
    if (typical) expect(typical.m).toBeGreaterThan(lt.m + 40);
  });
});

describe('737 MAX 8 on wet and contaminated runways', { timeout: 120000 }, () => {
  it('needs 1.15 to 2.5 times as far as a dry runway with the maximum braking, and much more on ice', async () => {
    const dry = rolls.get('max manual braking') ?? await roll('max manual braking', { ...jet, brake: 'max' });
    const wet = await roll('wet (film), max manual', { ...jet, brake: 'max', surface: surfaceFactor({ ...DRY, film: 1 }) });
    const standing = await roll('standing water, max manual', { ...jet, brake: 'max', surface: surfaceFactor({ ...DRY, film: 1, puddle: 0.9 }) });
    const snow = await roll('packed snow, max manual', { ...jet, brake: 'max', surface: surfaceFactor({ ...DRY, snow: 1 }) });
    const ice = await roll('ice, max manual, reversers', { ...jet, brake: 'max', reverse: true, surface: surfaceFactor({ ...DRY, film: 1, ice: 1 }) });
    const ratio = (r: Roll) => r.m / dry.m;
    within(ratio(wet), 1.08, 1.5);
    within(ratio(standing), 1.15, 1.7);
    within(ratio(snow), 1.3, 2.0);
    expect(ratio(ice)).toBeGreaterThan(1.7);
    expect(ice.m).toBeLessThan(3500);
  });
  it('the autobrake holds its deceleration on a wet runway as far as the tyres allow', async () => {
    const wet = await roll('autobrake 3, standing water', { ...jet, autobrake: 3, surface: surfaceFactor({ ...DRY, film: 1, puddle: 0.9 }) });
    within(wet.m, 1150, 1900);
  });
});

describe('737 MAX 8 take-off and rejected take-off', { timeout: 120000 }, () => {
  it('rolls about 1,250 m at a typical weight and about 1,700 m at maximum take-off weight, full thrust, flaps 5', async () => {
    const f = await load(AIRCRAFT.b738max);
    const typical = await takeoff(f, { pounds: {} }, 145, 13, 0.375, 0);
    const mtow = await takeoff(f, { pounds: heavy }, 150, 13, 0.375, 0);
    const w = weight(f);
    table('take-off roll, 148,000 lb', `${typical.feet!.toFixed(0)} ft (${(typical.feet! * 0.3048).toFixed(0)} m), lift-off ${typical.liftoff.toFixed(0)} kt`);
    table('take-off roll, MTOW 181,200 lb', `${mtow.feet!.toFixed(0)} ft (${(mtow.feet! * 0.3048).toFixed(0)} m), lift-off ${mtow.liftoff.toFixed(0)} kt`);
    within(w, 179000, 183000);
    within(typical.feet! * 0.3048, 1050, 1500);
    within(mtow.feet! * 0.3048, 1450, 2100);
    expect(mtow.feet!).toBeGreaterThan(typical.feet! * 1.25);
  });

  it('stops in under the runway when rejected at V1 140 kt at maximum weight: the accelerate-stop distance is about 2,000 m', async () => {
    const rto = await rejectedTakeoff({ v1: 140, autobrake: 5, set: heavy });
    const manual = await rejectedTakeoff({ v1: 140, brake: 'max', set: heavy });
    const low = await rejectedTakeoff({ v1: 100, brake: 'max' });
    table('rejected take-off V1 140, MTOW, RTO autobrake', `to V1 ${rto.toV1M.toFixed(0)} m, stop ${rto.stopM.toFixed(0)} m, total ${(rto.toV1M + rto.stopM).toFixed(0)} m, brakes ${rto.tempC.toFixed(0)} C`);
    table('rejected take-off V1 140, MTOW, pedals', `to V1 ${manual.toV1M.toFixed(0)} m, stop ${manual.stopM.toFixed(0)} m, total ${(manual.toV1M + manual.stopM).toFixed(0)} m`);
    table('rejected take-off V1 100, 148,000 lb, pedals', `to V1 ${low.toV1M.toFixed(0)} m, stop ${low.stopM.toFixed(0)} m`);
    within(rto.toV1M + rto.stopM, 1700, 2600);
    within(manual.toV1M + manual.stopM, 1700, 2600);
    // The RTO setting needs no hand on the pedals: it does what they would, a little sooner.
    expect(rto.stopM).toBeLessThan(manual.stopM + 30);
    expect(rto.tempC).toBeGreaterThan(500);
    expect(low.stopM).toBeLessThan(rto.stopM * 0.7);
  });
});

describe('737 MAX 8 energy in the air', { timeout: 180000 }, () => {
  it('descends at idle at 3.5 to 4.5 degrees clean (14 to 15.5 to 1), much steeper with the speedbrake, gear or flaps', async () => {
    const f = await load(AIRCRAFT.b738max), asLoaded = { pounds: {} };
    const clean = await glide(f, asLoaded, 250, { gear: 0 }, 80);
    const fast = await glide(f, asLoaded, 280, { gear: 0 }, 80);
    const brake = await glide(f, asLoaded, 250, { gear: 0, speedbrake: 1 }, 80);
    const gear = await glide(f, asLoaded, 250, { gear: 1 }, 80);
    const f25 = await glide(f, asLoaded, 170, { gear: 0, flaps: 0.75 }, 80);
    const f30 = await glide(f, asLoaded, 150, { gear: 1, flaps: 0.875 }, 80);
    const f40 = await glide(f, asLoaded, 145, { gear: 1, flaps: 1 }, 80);
    const deg = (ratio: number) => (Math.atan(1 / ratio) * 180) / Math.PI;
    table('idle glide clean 250 kt', `${clean.toFixed(1)}:1 (${deg(clean).toFixed(1)} deg)`);
    table('idle glide clean 280 kt', `${fast.toFixed(1)}:1 (${deg(fast).toFixed(1)} deg)`);
    table('idle glide 250 kt speedbrake out', `${brake.toFixed(1)}:1 (${deg(brake).toFixed(1)} deg)`);
    table('idle glide 250 kt gear down', `${gear.toFixed(1)}:1 (${deg(gear).toFixed(1)} deg)`);
    table('idle glide flaps 25 170 kt / flaps 30 gear 150 kt / flaps 40 gear 145 kt', `${f25.toFixed(1)} / ${f30.toFixed(1)} / ${f40.toFixed(1)} : 1`);
    within(clean, 13.5, 15.8);
    within(fast, 13.5, 17.5);
    expect(brake).toBeLessThan(clean * 0.75);
    expect(gear).toBeLessThan(clean * 0.85);
    expect(f25).toBeLessThan(clean * 0.95);
    expect(f30).toBeLessThan(f25 * 0.8);
    expect(f40).toBeLessThan(f30);
    // Landing configuration at idle: roughly 7 degrees.
    within(deg(f40), 6.5, 9);
  });

  it('slows at about a knot a second at idle in level flight, clean, and gear and flaps add to it', async () => {
    const f = await load(AIRCRAFT.b738max);
    const decel = async (set: { flaps?: number; gear?: number }, kts: number) => {
      const c = await f.reset({ lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 0, altFt: 10000, kts });
      let trim = c.trim;
      const start = f.state().ias;
      for (let t = 0; t < 20; t += STEP) {
        const s = f.state();
        const vs = Math.max(-1000, Math.min(1000, (10000 - s.altFt) * 5)), error = vs - s.vsFpm;
        trim = Math.max(-1, Math.min(1, trim + 0.00005 * -error * STEP));
        f.apply({ ...c, throttle: 0, trim, flaps: set.flaps ?? 0, gear: set.gear ?? 0, elevator: Math.max(-1, Math.min(1, 0.0003 * -error + 0.05 * s.pitchRate)), aileron: Math.max(-0.5, Math.min(0.5, -0.03 * s.roll - 0.02 * s.rollRate)) });
        f.step();
      }
      return (start - f.state().ias) / 20;
    };
    const clean = await decel({}, 250);
    const gear = await decel({ gear: 1 }, 220);
    const flaps = await decel({ flaps: 0.375 }, 210);
    table('idle deceleration, level 10,000 ft, clean / gear / flaps 5', `${clean.toFixed(2)} / ${gear.toFixed(2)} / ${flaps.toFixed(2)} kt/s`);
    within(clean, 0.5, 1.6);
    expect(gear).toBeGreaterThan(clean);
    expect(flaps).toBeGreaterThan(0.4);
  });
});

describe('Cessna 172P landing roll, gross weight, sea level, dry', { timeout: 120000 }, () => {
  const gross = { 'inertia/pointmass-weight-lbs[0]': 340, 'inertia/pointmass-weight-lbs[2]': 340, 'inertia/pointmass-weight-lbs[4]': 20 };
  it('stops in 400 to 800 ft with flaps up and the brakes hard on, and in about 1,000 to 1,500 ft from 50 ft up', async () => {
    const r = await roll('Cessna 172 gross, max braking', { aircraft: 'c172', brake: 'max', kts: 62, flaps: 1, set: gross });
    within(r.weightLbs, 2300, 2500);
    within(r.ft, 400, 800);
    within(r.totalM / 0.3048, 900, 1500);
    const idle = await roll('Cessna 172 gross, no brakes (to 30 kt)', { aircraft: 'c172', brake: 'none', kts: 62, flaps: 1, set: gross, stopKts: 30 });
    expect(idle.m).toBeGreaterThan(r.m * 2);
  });
});
