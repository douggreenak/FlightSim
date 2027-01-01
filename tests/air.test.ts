import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { createGusts, roughness, usualTempC, type Flying } from '../src/sim/air';
import { STEP } from '../src/sim/fdm';
import { shareBelow, spectrum } from './helpers/spectrum';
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
  it('is rougher in wind over mountains, and not on the ground', () => {
    const windy = { ...calm, windKts: 20, aglFt: 3000 };
    expect(roughness({ ...windy, reliefFt: 4000 }).upDown).toBeGreaterThan(roughness(windy).upDown + 1);
    expect(roughness({ ...windy, reliefFt: 4000, aglFt: 20000 }).upDown).toBeLessThan(roughness({ ...windy, reliefFt: 4000 }).upDown);
    expect(roughness({ ...windy, reliefFt: 4000, aglFt: 0 }).upDown).toBe(0);
    expect(roughness({ ...calm, reliefFt: 4000 }).upDown).toBe(0);
  });
});

/** Runs the gusts for a while, sampling the vertical one at `rate` Hz. */
function run(seconds: number, size: { across: number; upDown: number }, { seed = 1, dt = STEP, rate = 20, flying }: { seed?: number; dt?: number; rate?: number; flying?: Flying } = {}) {
  const gusts = createGusts(seed);
  const every = Math.round(1 / dt / rate), down: number[] = [], north: number[] = [];
  for (let i = 0; i < seconds / dt; i++) {
    const g = gusts(dt, size, flying);
    if (i % every === 0) { down.push(g.down); north.push(g.north); }
  }
  return { down, north };
}
const rms = (a: number[]) => Math.sqrt(a.reduce((x, y) => x + y * y, 0) / a.length);

describe('the gusts', () => {
  it('average nothing, and are about the size asked for', () => {
    const sizes = [1, 2, 3, 4, 5, 6].map(seed => rms(run(6000, { across: 0, upDown: 5 }, { seed }).down));
    const mean = sizes.reduce((a, b) => a + b) / sizes.length;
    expect(mean).toBeGreaterThan(4.3);
    expect(mean).toBeLessThan(5.7);
    const { down } = run(6000, { across: 0, upDown: 5 });
    expect(Math.abs(down.reduce((a, b) => a + b) / down.length)).toBeLessThan(1);
  });

  it('have nearly all their power below one cycle a second, and much of it below a third', () => {
    const s = spectrum(run(3000, { across: 0, upDown: 6 }).down, 20, 512);
    expect(shareBelow(s, 1)).toBeGreaterThan(0.93);
    expect(shareBelow(s, 0.3)).toBeGreaterThan(0.6);
    // Above the corner the power falls away steeply: a decade up, well over a decade less.
    const band = (lo: number, hi: number) => s.power.reduce((a, p, i) => a + (s.hz[i] >= lo && s.hz[i] < hi ? p : 0), 0);
    expect(band(0.02, 0.2)).toBeGreaterThan(8 * band(1, 3));
  });

  it('last for seconds: a gust is a slow swell, not a twitch', () => {
    const { down } = run(4000, { across: 0, upDown: 5 });
    // Time between upward crossings of zero: a rapid buzz would cross every fraction of a second.
    let crossings = 0;
    for (let i = 1; i < down.length; i++) if (down[i - 1] < 0 && down[i] >= 0) crossings++;
    const between = 4000 / crossings;
    expect(between).toBeGreaterThan(5);
    expect(between).toBeLessThan(60);
    // A gust beyond one standard deviation lasts about a second or more (a rapid buzz would be tenths).
    const limit = rms(down);
    const lengths: number[] = [];
    for (let i = 0, held = 0; i < down.length; i++) {
      if (down[i] > limit) held++;
      else if (held) { lengths.push(held / 20); held = 0; }
    }
    lengths.sort((a, b) => a - b);
    expect(lengths[Math.floor(lengths.length / 2)]).toBeGreaterThan(0.8);
    expect(lengths[Math.floor(lengths.length / 2)]).toBeLessThan(15);
  });

  it('scale with the setting, and the small chatter with the size of the gusts', () => {
    const avg = (size: number) => [1, 2, 3, 4].reduce((a, seed) => a + rms(run(3000, { across: size, upDown: size }, { seed }).down), 0) / 4;
    const light = avg(2), moderate = avg(5), severe = avg(10);
    expect(moderate / light).toBeGreaterThan(2.1);
    expect(moderate / light).toBeLessThan(2.9);
    expect(severe / moderate).toBeGreaterThan(1.7);
    expect(severe / moderate).toBeLessThan(2.3);
    // Chatter (above 1 Hz) is a few percent of the power in light air, and stays small in severe.
    const fast = (size: number) => 1 - shareBelow(spectrum(run(3000, { across: size, upDown: size }).down, 20, 512), 1);
    expect(fast(2)).toBeLessThan(0.05);
    expect(fast(10)).toBeLessThan(0.08);
    expect(fast(10)).toBeGreaterThan(fast(2) / 2);
  });

  it('last longer for a slower aircraft, and a big wing takes out the chatter', () => {
    const count = (flying: Flying) => {
      const { down } = run(3000, { across: 0, upDown: 5 }, { flying });
      let n = 0;
      for (let i = 1; i < down.length; i++) if (down[i - 1] < 0 && down[i] >= 0) n++;
      return n;
    };
    // At 400 ft/s the same gust length passes in a quarter of the time of 100 ft/s.
    expect(count({ tasFps: 100, aglFt: 3000, spanFt: 36 })).toBeLessThan(count({ tasFps: 400, aglFt: 3000, spanFt: 36 }) * 0.7);
    const fast = (span: number) => 1 - shareBelow(spectrum(run(3000, { across: 0, upDown: 10 }, { flying: { tasFps: 170, aglFt: 3000, spanFt: span } }).down, 20, 512), 1);
    expect(fast(118)).toBeLessThan(fast(36));
  });

  it('are the same at any frame rate, and the same every run, and differ with the seed', () => {
    const a = run(60, { across: 5, upDown: 5 }, { seed: 7 }).down, b = run(60, { across: 5, upDown: 5 }, { seed: 7 }).down, c = run(60, { across: 5, upDown: 5 }, { seed: 8 }).down;
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
    // Half the step (or twice) gives gusts of the same size and the same spectral shape.
    const at = (dt: number) => run(3000, { across: 0, upDown: 5 }, { dt, seed: 3 }).down;
    for (const dt of [1 / 240, 1 / 60, 1 / 30]) {
      const x = at(dt);
      expect(rms(x) / rms(at(STEP))).toBeGreaterThan(0.8);
      expect(rms(x) / rms(at(STEP))).toBeLessThan(1.25);
      expect(shareBelow(spectrum(x, 20, 512), 1)).toBeGreaterThan(0.93);
    }
  });

  it('builds and fades in patches: some minutes are rougher than others', () => {
    const { down } = run(3000, { across: 0, upDown: 5 });
    const minute = 20 * 30;
    const sizes: number[] = [];
    for (let i = 0; i + minute <= down.length; i += minute) sizes.push(rms(down.slice(i, i + minute)));
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeGreaterThan(1.6);
  });

  it('are calm where the air is', () => {
    const g = createGusts();
    for (let i = 0; i < 1000; i++) {
      const { north, east, down } = g(STEP, { across: 0, upDown: 0 });
      expect([Math.abs(north), Math.abs(east), Math.abs(down)]).toEqual([0, 0, 0]);
    }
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
    f.setRoughness({ across: 6, upDown: 10 });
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
