import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { densityRatio, egtC } from '../src/sim/egt';
import { createFdm, STEP, type Controls } from '../src/sim/fdm';

const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');

describe('exhaust gas temperature', () => {
  it('has the standard air density', () => {
    expect(densityRatio(0)).toBe(1);
    expect(densityRatio(10000)).toBeCloseTo(0.738, 2);
    expect(densityRatio(35000)).toBeCloseTo(0.310, 2);
  });

  it('is the air temperature with the engine stopped', () => {
    expect(egtC(0, 0, 0, 12)).toBe(12);
    expect(egtC(0, 0, 0, -30)).toBe(-30);
  });

  it('is near 420 at idle and 900 at take-off, with a glow of 700 or so in the cruise', () => {
    expect(egtC(60, 0.341, 0, 15)).toBeGreaterThan(400);
    expect(egtC(60, 0.341, 0, 15)).toBeLessThan(440);
    expect(egtC(100, 3.366, 0, 15)).toBeGreaterThan(860);
    expect(egtC(100, 3.366, 0, 15)).toBeLessThan(940);
    const cruise = egtC(90, 0.7, 35000, -30);
    expect(cruise).toBeGreaterThan(600);
    expect(cruise).toBeLessThan(900);
  });

  it('rises with fuel at the same core speed, so that it overshoots in a quick throttle burst', () => {
    expect(egtC(80, 2.5, 0, 15)).toBeGreaterThan(egtC(80, 1.5, 0, 15));
  });

  it('comes from the running flight model', async () => {
    const fdm = await createFdm({ moduleUrl: pathToFileURL(`${wasm}.mjs`).href, wasmUrl: `${wasm}.wasm`, readFile: f => readFile(join('public/jsbsim', f), 'utf8') }, AIRCRAFT.b738max);
    const c: Controls = await fdm.reset({ lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 });
    const at = (throttle: number) => {
      for (let t = 0; t < 14; t += STEP) { fdm.apply({ ...c, throttle }); fdm.step(); }
      return fdm.state().engines[0].egtC;
    };
    const idle = at(0), full = at(1);
    expect(idle).toBeGreaterThan(350);
    expect(idle).toBeLessThan(500);
    expect(full).toBeGreaterThan(800);
    expect(full).toBeLessThan(1000);
  }, 60000);
});
