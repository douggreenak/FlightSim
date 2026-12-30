import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { STEP } from '../src/sim/fdm';
import { load } from './helpers/testPilot';

/** Holds these controls from 8000 ft, without easy handling: how far round it rolled, and how high the nose went. */
async function held(id: 'c172' | 'b738max', set: { aileron?: number; elevator?: number }, seconds: number) {
  const f = await load(AIRCRAFT[id]);
  const start = await f.reset({ lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 0, altFt: 8000 });
  let rolled = 0, last = 0, pitched = 0;
  for (let t = 0; t < seconds; t += STEP) {
    f.apply({ ...start, ...set });
    f.step();
    const s = f.state();
    rolled += ((s.roll - last + 540) % 360) - 180;
    last = s.roll;
    pitched = Math.max(pitched, s.pitch);
  }
  return { rolled, pitched };
}

describe('full deflection', { timeout: 60000 }, () => {
  it('rolls the Cessna right over, either way', async () => {
    for (const aileron of [1, -1]) expect((await held('c172', { aileron }, 10)).rolled * aileron).toBeGreaterThan(360);
  });
  it('rolls the 737 right over', async () => {
    expect((await held('b738max', { aileron: 1 }, 15)).rolled).toBeGreaterThan(360);
  });
  it('pulls the nose far up', async () => {
    for (const id of ['c172', 'b738max'] as const) expect((await held(id, { elevator: -1 }, 8)).pitched).toBeGreaterThan(30);
  });
});
