import { expect, test } from 'vitest';
import { lumpyDome } from '../src/terrain/trees';

test('a far shrub is a lumpy dome of twelve facets, not a regular pyramid', () => {
  const g = lumpyDome(1.35, 0.9, 1.5);
  const p = g.getAttribute('position');
  expect(p.count).toBe(36);
  let low = Infinity, high = -Infinity;
  const radii = new Set<string>();
  for (let i = 0; i < p.count; i++) {
    expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i))).toBe(true);
    low = Math.min(low, p.getY(i));
    high = Math.max(high, p.getY(i));
    radii.add(Math.hypot(p.getX(i), p.getZ(i)).toFixed(2));
  }
  // Its foot is near the ground and its top about the height of the old shape; corners are pushed by different amounts.
  expect(low).toBeGreaterThanOrEqual(0.2);
  expect(low).toBeLessThan(1);
  expect(high).toBeGreaterThan(1.8);
  expect(high).toBeLessThan(3.2);
  expect(radii.size).toBeGreaterThan(4);
  expect(g.getAttribute('normal').count).toBe(36);
});
