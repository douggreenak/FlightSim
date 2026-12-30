import { expect, it } from 'vitest';
import data from '../public/data/navaids.json';
import { angleDiff } from '../src/nav/geo';
import { radialFrom } from '../src/nav/vor';
import segments from './airways.json';

it('matches published FAA airway courses', () => {
  const errors = segments.map(s => {
    const station = data.navaids.find(n => n.id === s.station && n.type.startsWith('VOR'))!;
    const error = angleDiff(radialFrom(station, s), s.course);
    return Math.abs(error);
  });
  expect(errors.length).toBeGreaterThan(5);
  expect(Math.max(...errors)).toBeLessThan(0.5);
});
