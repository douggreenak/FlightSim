import { describe, expect, it } from 'vitest';
import data from '../public/data/airports.json';
import { bearingTrue, destination } from '../src/nav/geo';
import { landingReport, onRunway } from '../src/sim/touchdown';

const airports = data.airports;
const fai = airports.find(a => a.id === 'FAI')!;
const [a, b] = fai.runways.find(r => r.id === '02L/20R')!.ends;
const heading = bearingTrue(a, b);
/** A point so many feet down runway 02L and to the right of it. */
const spot = (past: number, right = 0) => destination(destination(a, heading, past / 6076.12), heading + 90, right / 6076.12);

describe('the landing report', () => {
  it('measures from the threshold and the centreline', () => {
    const found = onRunway({ ...spot(1200, -20), headingTrue: heading + 4, sinkFpm: -150 }, airports)!;
    expect(found.airport).toBe('FAI');
    expect(found.runway).toBe(a.id);
    expect(found.pastFt).toBeGreaterThan(1180);
    expect(found.pastFt).toBeLessThan(1220);
    expect(found.rightFt).toBeCloseTo(-20, -1);
  });

  it('counts from the other end when landing the other way', () => {
    expect(onRunway({ ...spot(1200), headingTrue: heading + 180, sinkFpm: -150 }, airports)!.runway).toBe(b.id);
  });

  it('puts it in words', () => {
    expect(landingReport({ ...spot(1000), headingTrue: heading, sinkFpm: -63 }, airports))
      .toMatch(/^Greased it on FAI runway 0?2L: 60 ft\/min, on the centreline, 1000 ft past the threshold\.$/);
    expect(landingReport({ ...spot(1000, 900), headingTrue: heading, sinkFpm: -500 }, airports))
      .toBe('Hard landing, but not on a runway: 500 ft/min.');
  });
});
