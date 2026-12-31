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

import { nearWater } from '../src/terrain/grass';

test('grass keeps clear of mapped water and the margin the ground shader paints as water', () => {
  // 256 by 256 mask with a lake covering columns 100 to 119.
  const data = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++) for (let x = 100; x < 120; x++) data[(y * 256 + x) * 4] = 255;
  const mask = { data, width: 256, height: 256 };
  expect(nearWater(mask, 110 / 256, 0.5)).toBe(true);
  expect(nearWater(mask, 97.5 / 256, 0.5)).toBe(true); // 2.5 texels off
  expect(nearWater(mask, 90 / 256, 0.5)).toBe(false);
  expect(nearWater(mask, 124 / 256, 0.5)).toBe(false);
  expect(nearWater(mask, 0, 0.5)).toBe(false); // the tile edge is clamped, not wrapped
  // A finer mask (roads) counts texels of the 256 grid, not its own pixels.
  const fine = { data: new Uint8Array(512 * 512 * 4), width: 512, height: 512 };
  for (let y = 0; y < 512; y++) fine.data[(y * 512 + 300) * 4] = 255;
  expect(nearWater(fine, 294.5 / 512, 0.5)).toBe(true);
  expect(nearWater(fine, 285 / 512, 0.5)).toBe(false);
});
