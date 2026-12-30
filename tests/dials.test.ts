import { describe, expect, it } from 'vitest';
import { dialAt, type Dial, type Project } from '../src/ui/dials';

const dial = (x: number, radius: number): Dial => ({ at: [x, 0, 0], radius, tip: () => String(x) });
// A flat view: a metre is a thousand pixels, and anything left of the origin is behind.
const project: Project = ([x], radius) => (x < 0 ? null : { x: x * 1000, y: 0, radius: radius * 1000 });

describe('cockpit dials', () => {
  const dials = [dial(0.1, 0.04), dial(0.15, 0.02), dial(-1, 5)];
  it('picks the dial under the pointer, nearest its centre where two overlap', () => {
    expect(dialAt(dials, project, 100, 0)).toBe(dials[0]);
    expect(dialAt(dials, project, 135, 0)).toBe(dials[1]);
    expect(dialAt(dials, project, 70, 0)).toBe(dials[0]);
  });
  it('finds nothing away from every dial', () => {
    expect(dialAt(dials, project, 100, 60)).toBeNull();
    expect(dialAt(dials, project, 300, 0)).toBeNull();
  });
});

it('picks the nearest of two stations sharing a frequency', async () => {
  const { stationOn } = await import('../src/ui/radios');
  const data = (await import('../public/data/navaids.json')).default.navaids as import('../src/nav/vor').Navaid[];
  expect(stationOn(data, 110.3, { lat: 64.8, lon: -147.86 })?.id).toBe('I-FAI');
  expect(stationOn(data, 110.3, { lat: 61.2, lon: -149.8 })?.id).toBe('I-EDF');
});
