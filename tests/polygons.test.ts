import { describe, expect, it } from 'vitest';
import { within } from '../src/terrain/polygons';

describe('within', () => {
  const inside = within([[[0, 0], [0, 10], [10, 10], [10, 0]], [[20, 20], [20, 30], [30, 20]]]);
  it('knows inside from outside', () => {
    expect(inside(5, 5)).toBe(true);
    expect(inside(22, 22)).toBe(true);
    expect(inside(28, 28)).toBe(false); // Beyond the slanting side of the triangle.
    expect(inside(15, 5)).toBe(false);
  });
});

describe('within, with many outlines', () => {
  // A 20 x 20 field of unit squares two apart, more than the plain scan is used for.
  const squares = Array.from({ length: 400 }, (_, k): [number, number][] => {
    const y = Math.floor(k / 20) * 2, x = (k % 20) * 2;
    return [[y, x], [y, x + 1], [y + 1, x + 1], [y + 1, x]];
  });
  const many = within(squares), few = within(squares.slice(0, 5));
  it('answers as the plain scan does', () => {
    for (let lat = -1; lat < 42; lat += 0.37) for (let lon = -1; lon < 42; lon += 0.41) {
      const expected = squares.some(r => lat >= r[0][0] && lat <= r[2][0] && lon >= r[0][1] && lon <= r[2][1]);
      // Points exactly on an edge are not tested: the grid of steps never lands on one.
      expect(many(lat, lon)).toBe(expected);
    }
  });
  it('finds a place in an outline and misses one between', () => {
    expect(many(10.5, 10.5)).toBe(true);
    expect(many(11.5, 10.5)).toBe(false);
    expect(many(100, 100)).toBe(false);
    expect(few(0.5, 0.5)).toBe(true);
    expect(few(20.5, 20.5)).toBe(false);
  });
});
