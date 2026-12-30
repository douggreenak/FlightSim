import { describe, expect, it } from 'vitest';
import { circuit } from '../src/terrain/pattern';

describe('the circuit', () => {
  const path = circuit(1500);

  it('is one unbroken loop', () => {
    let last = path.at(0);
    for (let s = 1; s <= path.total; s++) {
      const p = path.at(s);
      expect(Math.hypot(p.x - last.x, p.y - last.y)).toBeLessThan(1.01);
      expect(Math.abs(p.h - last.h)).toBeLessThan(0.2);
      last = p;
    }
  });

  it('touches down on the runway and nowhere else', () => {
    for (let s = 0; s < path.total; s += 5) {
      const p = path.at(s);
      expect(p.h).toBeGreaterThanOrEqual(0);
      if (p.h < 1) {
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(1500);
        expect(p.y).toBeCloseTo(0);
      }
    }
  });

  it('flies downwind at circuit height, out to one side', () => {
    const p = path.at(path.total * 0.6);
    expect(p.h).toBeCloseTo(300);
    expect(p.y).toBeCloseTo(1300);
  });
});
