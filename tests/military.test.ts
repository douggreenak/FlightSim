import { describe, expect, it } from 'vitest';
import { baseAt, militaryShapes, parkMilitary, type Spot } from '../src/terrain/military';

const grid = (lat: number, lon: number): Spot[] => Array.from({ length: 200 }, (_, i) => ({
  lat: lat + Math.floor(i / 20) * 0.0003, lon: lon + (i % 20) * 0.00035, angle: 0, roomy: i < 60,
}));

describe('military ramps', () => {
  it('knows the two bases from the civil airport', () => {
    expect(baseAt({ lat: 64.666, lon: -147.09 })).toBe('force');
    expect(baseAt({ lat: 64.838, lon: -147.61 })).toBe('army');
    expect(baseAt({ lat: 64.815, lon: -147.856 })).toBeNull();
  });
  it('parks tankers and fighters at Eielson, helicopters at Wainwright, apart from each other', () => {
    const half = () => 0.2; // under the 30% parking chance, so every place is a candidate
    const force = parkMilitary(grid(64.664, -147.1), half);
    expect(force.filter(p => p.kind === 'tanker').length).toBeGreaterThan(2);
    expect(force.filter(p => p.kind === 'tanker').length).toBeLessThanOrEqual(8);
    expect(force.some(p => p.kind === 'fighter')).toBe(true);
    const army = parkMilitary(grid(64.836, -147.616), half);
    expect(army.length).toBeGreaterThan(5);
    expect(army.every(p => p.kind === 'helicopter')).toBe(true);
  });
  it('builds each aircraft at about its real size', () => {
    const shapes = militaryShapes();
    const size = (g: typeof shapes.tanker) => {
      g.computeBoundingBox();
      const b = g.boundingBox!;
      return [b.max.x - b.min.x, b.max.z - b.min.z, b.min.y];
    };
    expect(size(shapes.fighter)[0]).toBeCloseTo(10.7, 0);
    expect(size(shapes.tanker)[0]).toBeCloseTo(40, 0);
    expect(size(shapes.tanker)[1]).toBeGreaterThan(39);
    for (const g of Object.values(shapes)) expect(size(g)[2]).toBeCloseTo(0, 1);
  });
});
