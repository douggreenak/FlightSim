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
