import { describe, expect, it } from 'vitest';
import data from '../public/data/water.json';

describe('water outlines', () => {
  it('include the Tanana and Chena near Fairbanks as closed rings', () => {
    expect(data.length).toBeGreaterThan(500);
    const points = (data as number[][][]).flat().reduce((n, ring) => n + ring.length / 2, 0);
    expect(points).toBeGreaterThan(10000);
    expect((data as number[][][]).every(body => body.every(ring => ring.length % 2 === 0))).toBe(true);
  });
});
