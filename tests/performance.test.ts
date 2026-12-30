import { beforeAll, describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { climb, cruise, glide, level, load, stall, takeoff, weight } from './helpers/testPilot';

/** Each figure is the real aircraft's, as published or as commonly flown, with room either side. */
const near = (value: number, real: number, within: number) => {
  expect(value).toBeGreaterThan(real - within);
  expect(value).toBeLessThan(real + within);
};

describe('the Cessna 172P at its 2400 lb gross weight', { timeout: 60000 }, () => {
  const gross = { pounds: { 'inertia/pointmass-weight-lbs[0]': 340, 'inertia/pointmass-weight-lbs[2]': 340, 'inertia/pointmass-weight-lbs[4]': 20 } };
  let f: Awaited<ReturnType<typeof load>>;
  beforeAll(async () => { f = await load(AIRCRAFT.c172); });

  it('stalls near 51 knots clean and 46 with full flap', { timeout: 30000 }, async () => {
    near((await stall(f, gross, 0, 1)).kts, 52, 4);
    near((await stall(f, gross, 1, 1)).kts, 47, 4);
  });
  it('climbs about 700 ft a minute at sea level', async () => {
    const up = await climb(f, gross, 800, 76);
    near(up.fpm, 700, 70);
    near(up.rpm, 2400, 120);
  });
  it('does 123 knots flat out at sea level, inside the redline', async () => {
    const flat = await cruise(f, gross, 500, 1);
    near(flat.tas, 123, 5);
    expect(flat.rpm).toBeLessThan(2710);
  });
  it('cruises at 120 knots on three quarters power at 8000 ft, leaned', async () => {
    near((await cruise(f, gross, 8000, 1, 240, { mixture: 0.8 })).tas, 120, 5);
  });
  it('glides about nine feet forward for each one down', async () => {
    near(await glide(f, gross, 68), 9.2, 0.8);
  });
  it('leaves the ground after about 1000 ft', async () => {
    const run = await takeoff(f, gross, 51, 9, 0, 0.1);
    near(run.feet!, 1050, 250);
  });
});

describe('the 737 MAX 8 loaded to 148,000 lb', { timeout: 60000 }, () => {
  const asLoaded = { pounds: {} };
  let f: Awaited<ReturnType<typeof load>>;
  beforeAll(async () => { f = await load(AIRCRAFT.b738max); });

  it('weighs what a loaded flight does', async () => {
    await f.reset({ lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 0 });
    near(weight(f), 148400, 1000);
  });
  it('stalls near 115 knots with flaps 30', async () => {
    near((await stall(f, asLoaded, 0.875, 1)).kts, 113, 8);
  });
  it('climbs about 4500 ft a minute low down at full thrust', async () => {
    near((await climb(f, asLoaded, 2000, 250, { gear: 0 })).fpm, 4500, 700);
  });
  it('burns about 5300 lb of fuel an hour at flight level 350', async () => {
    const cruising = await level(f, asLoaded, 35000, 265, { gear: 0 });
    near(cruising.mach, 0.785, 0.02);
    near(cruising.fuelPph, 5300, 500);
  });
  it('flies the approach nose a little up', async () => {
    near((await level(f, asLoaded, 3000, 145, { gear: 1, flaps: 0.875 })).pitch, 2.8, 1.2);
  });
  it('glides about 15 to 1 clean', async () => {
    near(await glide(f, asLoaded, 250, { gear: 0 }), 15, 1.5);
  });
  it('takes off in about 3500 ft at full thrust', async () => {
    const run = await takeoff(f, asLoaded, 145, 13, 0.375, 0);
    near(run.feet!, 3700, 600);
  });
});
