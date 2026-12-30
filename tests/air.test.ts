import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { createGusts, roughness, usualTempC } from '../src/sim/air';
import { STEP } from '../src/sim/fdm';
import { load } from './helpers/testPilot';

const calm = { windKts: 0, gustKts: 0, aglFt: 1000, sunElevation: -5, tempC: -20, baseAglFt: null, cover: 0 };

describe('the air', () => {
  it('is bitter in January and warm on a July afternoon', () => {
    expect(usualTempC(1, 4)).toBe(-27);
    expect(usualTempC(7, 16)).toBe(23);
  });
  it('is smooth on a calm winter night, rough in wind, and bumpy under a summer sun', () => {
    expect(roughness(calm)).toEqual({ across: 0, upDown: 0 });
    expect(roughness({ ...calm, windKts: 20 }).across).toBeGreaterThan(2);
    expect(roughness({ ...calm, windKts: 10, gustKts: 25 }).across).toBeGreaterThan(roughness({ ...calm, windKts: 10 }).across);
    const summer = { ...calm, sunElevation: 45, tempC: 22, baseAglFt: 4000, cover: 0.4 };
    expect(roughness(summer).upDown).toBeGreaterThan(3);
    // Smooth again above the cloud.
    expect(roughness({ ...summer, aglFt: 6000 }).upDown).toBe(0);
  });
  it('gusts about nothing, by about the size asked for', () => {
    const gusts = createGusts();
    let sum = 0, square = 0;
    const n = 200000;
    for (let i = 0; i < n; i++) {
      const { down } = gusts(STEP, { across: 0, upDown: 5 });
      sum += down;
      square += down * down;
    }
    expect(Math.abs(sum / n)).toBeLessThan(0.5);
    expect(Math.sqrt(square / n)).toBeGreaterThan(4);
    expect(Math.sqrt(square / n)).toBeLessThan(6);
  });
});

describe('flying in it', () => {
  const start = { lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 0 };

  it('climbs better on a cold day than a warm one', async () => {
    const f = await load(AIRCRAFT.c172);
    const climbed = async (tempC: number) => {
      const c = await f.reset({ ...start, altFt: 1000 });
      f.setAir(tempC);
      for (let t = 0; t < 40; t += STEP) { f.apply(f.assist({ ...c, throttle: 1, elevator: -0.15 })); f.step(); }
      // Height and speed together, so that one is not traded for the other.
      return f.state().altFt + ((f.get('velocities/vtrue-kts') * 1.68781) ** 2) / 64.4;
    };
    expect(await climbed(-30)).toBeGreaterThan((await climbed(30)) + 100);
  }, 60000);

  it('is shaken by turbulence and stays flyable on easy handling', async () => {
    const f = await load(AIRCRAFT.c172);
    const c = await f.reset({ ...start, altFt: 2500 });
    f.setRoughness({ across: 6, upDown: 5 });
    let most = 0, least = 9, bank = 0;
    for (let t = 0; t < 60; t += STEP) {
      f.apply(f.assist(c)); f.step();
      const s = f.state();
      most = Math.max(most, s.load);
      least = Math.min(least, s.load);
      bank = Math.max(bank, Math.abs(s.roll));
    }
    expect(most - least).toBeGreaterThan(0.25);
    expect(most).toBeLessThan(2.5);
    expect(bank).toBeLessThan(30);
  }, 60000);
});
