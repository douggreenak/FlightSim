import { describe, expect, it } from 'vitest';
import { angleDiff } from '../src/nav/geo';
import { AIRCRAFT } from '../src/sim/aircraft';
import { createAutopilot } from '../src/sim/autopilot';
import { STEP } from '../src/sim/fdm';
import { shareBelow, spectrum } from './helpers/spectrum';
import { load } from './helpers/testPilot';

const none = { reading: { flag: 'OFF', needle: 0 } as never, course: 0 };
const start = { lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 439, altFt: 4500 };
const sd = (a: number[]) => { const m = a.reduce((x, y) => x + y) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };

/** Flies on easy handling with the turbulence on, sampling the flight at 20 Hz. */
async function bumpy(id: 'c172' | 'b738max', size: { across: number; upDown: number }, seconds: number) {
  const f = await load(AIRCRAFT[id]);
  const c = await f.reset({ ...start, altFt: id === 'c172' ? 4500 : 8000 });
  f.setRoughness(size);
  const trace = { nz: [] as number[], alt: [] as number[], pitch: [] as number[], roll: [] as number[], vs: [] as number[] };
  for (let i = 0; i < seconds / STEP; i++) {
    f.apply(f.assist(c)); f.step();
    if (i % 6 === 0 && i * STEP > 20) {
      const s = f.state();
      trace.nz.push(s.load); trace.alt.push(s.altFt); trace.pitch.push(s.pitch); trace.roll.push(s.roll); trace.vs.push(s.vsFpm);
    }
  }
  return trace;
}

describe('turbulence in flight', () => {
  // What the owner saw before: half the shaking was faster than once a second. Measured on this same flight with the old gusts:
  // 0.18 g rms with 50% of its power below 1 Hz and 13% below 0.3 Hz (Cessna, 5 ft/s). Now the bumps are slow.
  it('is mostly big slow bumps in the Cessna, not rapid vibration', async () => {
    const t = await bumpy('c172', { across: 6, upDown: 7 }, 400);
    const sp = spectrum(t.nz, 20, 256);
    const low = shareBelow(sp, 1), slow = shareBelow(sp, 0.3);
    console.log('c172 nz sd', sd(t.nz).toFixed(3), 'below 1 Hz', low.toFixed(3), 'below 0.3 Hz', slow.toFixed(3), 'alt sd', sd(t.alt).toFixed(0), 'pitch sd', sd(t.pitch).toFixed(2), 'roll sd', sd(t.roll).toFixed(2));
    expect(low).toBeGreaterThan(0.85);
    expect(slow).toBeGreaterThan(0.35);
    // Big: the altitude wanders tens of feet and the nose a degree or two over several seconds.
    expect(sd(t.alt)).toBeGreaterThan(20);
    expect(sd(t.pitch)).toBeGreaterThan(0.5);
    // And a real bump, not a buzz: the vertical acceleration reaches well past the noise on its slow swings.
    expect(Math.max(...t.nz) - Math.min(...t.nz)).toBeGreaterThan(0.25);
  }, 90000);

  it('is smoother and slower in the 737 than in the Cessna', async () => {
    const small = await bumpy('c172', { across: 6, upDown: 7 }, 300);
    const big = await bumpy('b738max', { across: 6, upDown: 7 }, 300);
    console.log('737 nz sd', sd(big.nz).toFixed(3), 'below 1 Hz', shareBelow(spectrum(big.nz, 20, 256), 1).toFixed(3), 'pitch sd', sd(big.pitch).toFixed(2), 'roll sd', sd(big.roll).toFixed(2));
    expect(sd(big.roll)).toBeLessThan(sd(small.roll));
    expect(shareBelow(spectrum(big.nz, 20, 256), 1)).toBeGreaterThan(0.9);
  }, 90000);

  it('leaves the Cessna autopilot holding altitude and heading in light and moderate turbulence', async () => {
    for (const [name, size, alt, head] of [['light', { across: 2.5, upDown: 2.5 }, 60, 6], ['moderate', { across: 7, upDown: 7 }, 120, 10]] as const) {
      const f = await load(AIRCRAFT.c172);
      const c = await f.reset(start);
      const ap = createAutopilot('light');
      Object.assign(ap.modes, { hdg: 90, alt: 4500 });
      f.setRoughness(size);
      let worstAlt = 0, worstHead = 0;
      for (let i = 0; i < 300 / STEP; i++) {
        const s = f.state();
        f.apply(ap.fly(c, s, s.headingTrue, none, STEP));
        f.step();
        if (i * STEP > 120 && i % 120 === 0) {
          worstAlt = Math.max(worstAlt, Math.abs(s.altFt - 4500));
          worstHead = Math.max(worstHead, Math.abs(angleDiff(90, s.headingTrue)));
        }
      }
      console.log('c172 autopilot,', name, ': worst altitude error', worstAlt.toFixed(0), 'ft, worst heading error', worstHead.toFixed(1));
      expect(worstAlt).toBeLessThan(alt);
      expect(worstHead).toBeLessThan(head);
    }
  }, 120000);

  it('leaves the 737 autopilot holding altitude and heading in light and moderate turbulence', async () => {
    for (const [name, size, alt, head] of [['light', { across: 2.5, upDown: 2.5 }, 60, 4], ['moderate', { across: 7, upDown: 7 }, 120, 6]] as const) {
      const f = await load(AIRCRAFT.b738max);
      const c = await f.reset({ ...start, altFt: 8000 });
      const ap = createAutopilot('jet');
      Object.assign(ap.modes, { hdg: 90, alt: 8000 });
      f.setRoughness(size);
      let worstAlt = 0, worstHead = 0;
      for (let i = 0; i < 300 / STEP; i++) {
        const s = f.state();
        f.apply(ap.fly(c, s, s.headingTrue, none, STEP));
        f.step();
        if (i * STEP > 120 && i % 120 === 0) {
          worstAlt = Math.max(worstAlt, Math.abs(s.altFt - 8000));
          worstHead = Math.max(worstHead, Math.abs(angleDiff(90, s.headingTrue)));
        }
      }
      console.log('737 autopilot,', name, ': worst altitude error', worstAlt.toFixed(0), 'ft, worst heading error', worstHead.toFixed(1));
      expect(worstAlt).toBeLessThan(alt);
      expect(worstHead).toBeLessThan(head);
    }
  }, 120000);
});

