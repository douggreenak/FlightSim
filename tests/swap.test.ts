import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { STEP } from '../src/sim/fdm';
import { takeOver } from '../src/sim/swap';
import { load } from './helpers/testPilot';

const here = { lat: 64.7, lon: -148.2, headingTrue: 123, altFt: 6500, aglFt: 6000, onGround: false };

describe('changing aircraft in flight', () => {
  it('keeps the place, heading and height', () => {
    expect(takeOver(here, AIRCRAFT.b738max)).toEqual({ lat: 64.7, lon: -148.2, headingTrue: 123, groundElevFt: 500, altFt: 6500, approach: false });
  });
  it('stays on the ground if it was there', () => {
    expect(takeOver({ ...here, altFt: 504.5, aglFt: 4.5, onGround: true }, AIRCRAFT.c172).altFt).toBeUndefined();
  });
  it('sets up to land when low, never right on the ground', () => {
    const low = takeOver({ ...here, altFt: 650, aglFt: 150 }, AIRCRAFT.b738max);
    expect(low.approach).toBe(true);
    expect(low.altFt).toBe(1000);
  });
  it('brings the Cessna down to where it can fly', () => {
    expect(takeOver({ ...here, altFt: 35000, aglFt: 34500 }, AIRCRAFT.c172).altFt).toBe(13000);
  });

  it.each([['c172', 12000], ['b738max', 12000]] as const)('the %s flies on from there', async (id, altFt) => {
    const f = await load(AIRCRAFT[id]);
    const c = await f.reset(takeOver({ ...here, altFt, aglFt: altFt - 500 }, AIRCRAFT[id]));
    for (let t = 0; t < 40; t += STEP) { f.apply(f.assist(c)); f.step(); }
    const s = f.state();
    expect(f.crash()).toBeFalsy();
    expect(Math.abs(s.altFt - altFt)).toBeLessThan(900);
    expect(s.ias).toBeGreaterThan(id === 'c172' ? 60 : 180);
  });
});
