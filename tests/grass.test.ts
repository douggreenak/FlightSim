import { expect, test, it } from 'vitest';
import { grassiness } from '../src/terrain/grass';

test('grass grows on green ground, not on water, gravel or deep forest', () => {
  expect(grassiness(80, 100, 60)).toBe(1);
  expect(grassiness(150, 145, 135)).toBe(0); // gravel
  expect(grassiness(60, 70, 90)).toBe(0); // water
  expect(grassiness(12, 16, 10)).toBe(0); // deep shade
});

it('knows what ground has a building on it', async () => {
  const { builtOn } = await import('../src/terrain/buildings');
  // 40 m east to west, 10 m north to south.
  const on = builtOn([[64.8, -147.8, 40, 10, 0, 6]], 0);
  const east = (m: number) => -147.8 + m / (111320 * Math.cos((64.8 * Math.PI) / 180));
  expect(on(64.8, east(18))).toBe(true);
  expect(on(64.8, east(22))).toBe(false);
  expect(on(64.8 + 8 / 111320, east(0))).toBe(false);
});
