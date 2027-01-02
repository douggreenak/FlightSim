import { describe, expect, it } from 'vitest';
import { BIG_ROOF_M2, roofColour, wallTint } from '../src/terrain/roofs';

/** A 64 x 64 picture of one colour, 2 m to a pixel, with a patch painted over part of it. */
function picture(base: [number, number, number], patch?: { x0: number; y0: number; x1: number; y1: number; rgb: [number, number, number] }) {
  const size = 64, data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const rgb = patch && x >= patch.x0 && x < patch.x1 && y >= patch.y0 && y < patch.y1 ? patch.rgb : base;
      data.set([...rgb, 255], (y * size + x) * 4);
    }
  }
  return { data, size };
}

describe('roof colour from the aerial picture', () => {
  it('reads a red roof where the picture has one, and not the lawn round it', () => {
    const { data, size } = picture([60, 110, 50], { x0: 28, y0: 28, x1: 36, y1: 36, rgb: [150, 70, 60] });
    const found = roofColour(data, size, 2, 0.5, 0.5, 14, 14, 0)!;
    expect(found).not.toBeNull();
    expect(found[0]).toBeGreaterThan(found[1]);
    expect(found[0]).toBeGreaterThan(found[2]);
  });
  it('gives nothing over leaves, so the palette stays', () => {
    const { data, size } = picture([40, 90, 35]);
    expect(roofColour(data, size, 2, 0.5, 0.5, 12, 12, 0)).toBeNull();
  });
  it('takes the lighter half, so that shade on one side does not darken the roof', () => {
    const { data, size } = picture([180, 180, 175], { x0: 0, y0: 0, x1: 32, y1: 64, rgb: [60, 60, 60] });
    const found = roofColour(data, size, 2, 0.5, 0.5, 30, 12, 0)!;
    expect(found[0]).toBeGreaterThan(130);
  });
  it('turns the footprint with the building: a long roof running east reads the bright patch to the east, a turned one does not', () => {
    const { data, size } = picture([70, 70, 72], { x0: 38, y0: 24, x1: 54, y1: 40, rgb: [200, 200, 205] });
    const east = roofColour(data, size, 2, 0.5, 0.5, 60, 10, 0)!;
    const north = roofColour(data, size, 2, 0.5, 0.5, 60, 10, Math.PI / 2)!;
    expect(east[0]).toBeGreaterThan(north[0] + 20);
  });
  it('returns null off the edge of the picture and holds colours inside a roof-like range', () => {
    const { data, size } = picture([255, 0, 0]);
    expect(roofColour(data, size, 2, 2, 2, 10, 10, 0)).toBeNull();
    const red = roofColour(data, size, 2, 0.5, 0.5, 10, 10, 0)!;
    const sat = (Math.max(...red) - Math.min(...red)) / Math.max(...red);
    expect(sat).toBeLessThanOrEqual(0.43);
    const white = roofColour(...Object.values(picture([255, 255, 255])) as [Uint8ClampedArray, number], 2, 0.5, 0.5, 10, 10, 0)!;
    expect(Math.max(...white)).toBeLessThanOrEqual(215);
  });
  it('holds a blue or violet roof of the picture to a quiet grey, while a red one keeps its colour', () => {
    const sat = (c: number[]) => (Math.max(...c) - Math.min(...c)) / Math.max(...c);
    for (const rgb of [[70, 80, 190], [110, 90, 180], [90, 120, 200]] as [number, number, number][]) {
      const { data, size } = picture(rgb);
      const found = roofColour(data, size, 2, 0.5, 0.5, 14, 14, 0)!;
      expect(found).not.toBeNull();
      expect(sat(found)).toBeLessThanOrEqual(0.16);
    }
    const { data, size } = picture([170, 80, 70]);
    expect(sat(roofColour(data, size, 2, 0.5, 0.5, 14, 14, 0)!)).toBeGreaterThan(0.3);
  });
  it('reads a big roof at its own tone, not only its lighter half, and stretches it about grey', () => {
    // A warehouse roof of dark tar with a quarter of it bright (a skylight strip): a small roof's lighter half would call it pale.
    const { data, size } = picture([90, 90, 92], { x0: 0, y0: 0, x1: 64, y1: 14, rgb: [230, 230, 230] });
    const side = Math.ceil(Math.sqrt(BIG_ROOF_M2)) + 20;
    const big = roofColour(data, size, 1, 0.5, 0.5, side, side, 0)!;
    const small = roofColour(data, size, 1, 0.5, 0.5, 12, 12, 0)!;
    expect(big).not.toBeNull();
    expect(big[0]).toBeGreaterThan(40);
    expect(big[0]).toBeLessThan(small[0] + 1);
  });
  it('tints a wall only a little toward its roof', () => {
    const wall: [number, number, number] = [200, 190, 170];
    const tinted = wallTint(wall, [150, 60, 50]);
    expect(Math.abs(tinted[0] - wall[0])).toBeLessThan(40);
    expect(tinted).not.toEqual(wall);
    expect(wallTint(wall, wall, 0)).toEqual(wall);
  });
});
