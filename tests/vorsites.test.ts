import { describe, expect, it } from 'vitest';
import { destination } from '../src/nav/geo';
import { stationGround, stationModel } from '../src/terrain/vorsites';

describe('VOR sites', () => {
  const station = { lat: 64.8, lon: -148 };

  it('keep a clearing round each station and no further', () => {
    const clear = stationGround([station]);
    expect(clear(destination(station, 90, 0.02))).toBe(true); // 37 m
    expect(clear(destination(station, 0, 0.06))).toBe(false); // 111 m
  });

  it('stand on the ground, a deck 30 m across, the VORTAC taller', () => {
    const size = (type: string) => {
      const g = stationModel(type);
      g.computeBoundingBox();
      return g.boundingBox!;
    };
    expect(size('VORTAC').min.y).toBeCloseTo(0, 3);
    expect(size('VORTAC').max.x).toBeCloseTo(15.25, 1);
    expect(size('VORTAC').max.y).toBeGreaterThan(size('VOR/DME').max.y);
  });
});
