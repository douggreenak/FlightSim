import { expect, test, it } from 'vitest';
import { GRASS_TIERS, TUFT_SIZE, grassFade, grassiness, tuft, tuftBytes } from '../src/terrain/grass';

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

it('knows the middle of a building wider than a grid square', async () => {
  const { builtOn } = await import('../src/terrain/buildings');
  // The Chena warehouse: 263 m by 184 m, wider than the 220 m squares it is looked up in.
  const on = builtOn([[64.84105, -147.83972, 263, 184, 0, 8]], 5);
  const east = (m: number) => -147.83972 + m / (111320 * Math.cos((64.84105 * Math.PI) / 180));
  const north = (m: number) => 64.84105 + m / 111320;
  for (const dy of [-80, -40, 0, 40, 80]) for (const dx of [-120, -60, 0, 60, 120]) expect(on(north(dy), east(dx))).toBe(true);
  expect(on(north(0), east(140))).toBe(false);
  expect(on(north(100), east(0))).toBe(false);
});

test('grass thins out smoothly with distance and its edge is not a circle', () => {
  // Full near the camera, gone at the far edge, never going back up on the way.
  expect(grassFade(0.5, 5, 5)).toBe(0);
  expect(grassFade(45, 5, 5)).toBe(1);
  let last = 0;
  for (let d = 0; d <= 45; d += 1) {
    const f = grassFade(d, 40, -17);
    expect(f).toBeGreaterThanOrEqual(last);
    last = f;
  }
  // At the same distance, different places along the edge are in different stages of the fade.
  const stages = new Set<number>();
  for (let a = 0; a < 12; a++) stages.add(Math.round(grassFade(32, 32 * Math.cos(a), 32 * Math.sin(a)) * 100));
  expect(stages.size).toBeGreaterThan(3);
});

test('the lighter tiers draw fewer, nearer tufts', () => {
  const count = (t: { radius: number; spacing: number }) => (Math.PI * t.radius ** 2) / t.spacing ** 2;
  expect(count(GRASS_TIERS.low)).toBeLessThan(count(GRASS_TIERS.medium));
  expect(count(GRASS_TIERS.low)).toBeLessThan(count(GRASS_TIERS.normal) * 0.25);
  expect(count(GRASS_TIERS.normal)).toBeLessThan(count(GRASS_TIERS.high));
  // Normal grass reaches about forty metres.
  expect(GRASS_TIERS.normal.radius).toBeGreaterThanOrEqual(40);
  expect(GRASS_TIERS.normal.radius).toBeLessThanOrEqual(50);
});

test('a tuft is three crossed cards, six triangles, each a unit tall standing on the ground', () => {
  const g = tuft();
  const p = g.getAttribute('position'), uv = g.getAttribute('uv');
  expect(p.count).toBe(18);
  expect(uv.count).toBe(18);
  let top = 0;
  for (let i = 0; i < p.count; i++) {
    expect(p.getY(i)).toBeGreaterThanOrEqual(0);
    top = Math.max(top, p.getY(i));
    expect(Math.hypot(p.getX(i), p.getZ(i))).toBeLessThanOrEqual(0.5 + 1e-6);
    // The picture's foot is the card's foot.
    expect(uv.getY(i)).toBe(p.getY(i));
  }
  expect(top).toBe(1);
});

test('the picture of a tuft is blades on clear ground: thin, pointed and darker at the root', () => {
  const b = tuftBytes();
  const at = (x: number, y: number) => (y * TUFT_SIZE + x) * 4;
  let covered = 0, rootAlpha = 0, tipAlpha = 0, rootLight = 0, rootN = 0, tipLight = 0, tipN = 0;
  for (let y = 0; y < TUFT_SIZE; y++) {
    for (let x = 0; x < TUFT_SIZE; x++) {
      const a = b[at(x, y) + 3];
      if (a > 128) covered++;
      if (y < 12) rootAlpha += a;
      if (y > TUFT_SIZE - 40 && y < TUFT_SIZE - 20) tipAlpha += a;
      if (a > 200 && y < 20) { rootLight += b[at(x, y)]; rootN++; }
      if (a > 200 && y > 60 && y < 90) { tipLight += b[at(x, y)]; tipN++; }
    }
  }
  const share = covered / (TUFT_SIZE * TUFT_SIZE);
  // Blades, not a solid card: well under half of it is covered, and more than a few specks.
  expect(share).toBeGreaterThan(0.05);
  expect(share).toBeLessThan(0.4);
  // The foot is busier than the tip.
  expect(rootAlpha).toBeGreaterThan(tipAlpha);
  expect(rootN).toBeGreaterThan(0);
  expect(tipN).toBeGreaterThan(0);
  expect(tipLight / tipN).toBeGreaterThan(rootLight / rootN);
});
