import { describe, expect, it } from 'vitest';
import data from '../public/data/landmarks.json';
import { resample, unpack } from '../src/terrain/landmarks';

describe('landmarks', () => {
  it('unpacks steps back into places', () => {
    expect(unpack([6480000, -14770000, 100, -200])).toEqual([{ lat: 64.8, lon: -147.7 }, { lat: 64.801, lon: -147.702 }]);
  });
  it('spaces places evenly and keeps the ends', () => {
    const line = resample([{ lat: 64, lon: -147 }, { lat: 64.001, lon: -147 }], 20);
    expect(line.length).toBe(7); // 111 m in steps of about 20.
    expect(line[6].lat).toBeCloseTo(64.001, 9);
  });
  it('has the railway and the pipeline in Alaska', () => {
    for (const lines of [data.rail, data.pipe]) {
      expect(lines.length).toBeGreaterThan(50);
      for (const line of lines) {
        const [p] = unpack(line);
        expect(p.lat).toBeGreaterThan(60);
        expect(p.lon).toBeLessThan(-140);
      }
    }
  });
});
