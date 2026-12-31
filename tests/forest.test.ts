import { describe, expect, it } from 'vitest';
import { GRID, SPECIES, treeSpots, groundAt, type Spot } from '../src/terrain/forest';
import { GROUP, type Slice } from '../src/terrain/vegetation';

/** A GRID square filled with one colour, speckled by grain levels. */
function ground([r, g, b]: number[], grain: number, grid = GRID) {
  const out = new Uint8ClampedArray(grid * grid * 4);
  for (let i = 0; i < grid * grid; i++) {
    const k = (i + Math.floor(i / grid)) % 2 ? grain : -grain;
    out.set([r + k, g + k, b + k, 255], i * 4);
  }
  return out;
}
const forestPicture = () => ground([50, 85, 55], 10);

/** A fake slice of the vegetation data, one group and height everywhere (or by a function of the column and row from the south). */
function slice(group: number | ((i: number, j: number) => number), height = 9, size = 32): Slice {
  const rgba = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) rgba.set([typeof group === 'number' ? group : group(i, j), height, 255, 255], (j * size + i) * 4);
  return { size, rgba };
}
const count = (spots: Spot[], species: number) => spots.filter(s => s.species === species).length;

describe('forest from the picture alone', () => {
  it('plants on dark grainy green', () => expect(treeSpots(forestPicture()).length).toBeGreaterThan(GRID * GRID * 0.9));
  it('keeps every tree on its tile and clumps some into stands', () => {
    const spots = treeSpots(forestPicture());
    for (const { u, v } of spots) for (const c of [u, v]) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThan(1); }
    expect(spots.length).toBeGreaterThan(GRID * GRID * 1.1);
  });
  it('leaves smooth grass, pavement, water and pale ground bare', () => {
    for (const [colour, grain] of [[[70, 100, 70], 1], [[150, 150, 155], 10], [[45, 45, 30], 10], [[120, 160, 120], 10]] as const) {
      expect(treeSpots(ground([...colour], grain))).toHaveLength(0);
    }
  });
  it('plants about twice as many, inside the same square, when a wide tile asks for them', () => {
    const one = treeSpots(forestPicture()), two = treeSpots(forestPicture(), 1);
    expect(two.length).toBeGreaterThan(one.length * 1.8);
    expect(two.length).toBeLessThan(one.length * 2.2);
    for (const { u, v } of two) expect(u >= 0 && u < 1 && v >= 0 && v < 1).toBe(true);
  });
  it('is the same every time, with a mix of spruce and birch of different heights', () => {
    const a = treeSpots(forestPicture()), b = treeSpots(forestPicture());
    expect(a).toEqual(b);
    expect(count(a, SPECIES.spruce)).toBeGreaterThan(50);
    expect(count(a, SPECIES.birch)).toBeGreaterThan(50);
    expect(new Set(a.map(s => Math.round(s.height))).size).toBeGreaterThan(5);
  });
  it('works on a finer grid for the finest tiles of the lower tiers', () => {
    const spots = treeSpots(ground([50, 85, 55], 10, 80), 0, null, 80);
    expect(spots.length).toBeGreaterThan(80 * 80 * 1.1);
  });
});

describe('forest from vegetation data', () => {
  it('reads the data like the shader: rows from the south, v counted from the north', () => {
    const s = slice((_, j) => (j < 16 ? GROUP.birch : GROUP.whiteSpruce));
    expect(groundAt(s, 0.5, 0.9).group).toBe(GROUP.birch);
    expect(groundAt(s, 0.5, 0.1).group).toBe(GROUP.whiteSpruce);
    expect(groundAt(null, 0.5, 0.5).sure).toBe(false);
  });
  it('plants spruce where the data says white spruce and birch where it says birch', () => {
    const spruce = treeSpots(forestPicture(), 0, slice(GROUP.whiteSpruce)), birch = treeSpots(forestPicture(), 0, slice(GROUP.birch));
    expect(count(spruce, SPECIES.spruce)).toBe(spruce.length);
    expect(count(birch, SPECIES.birch)).toBe(birch.length);
  });
  it('makes black spruce narrow, short and sparse, with willow among it', () => {
    const bog = treeSpots(forestPicture(), 0, slice(GROUP.blackSpruce, 6)), tall = treeSpots(forestPicture(), 0, slice(GROUP.whiteSpruce, 18));
    expect(count(bog, SPECIES.blackSpruce)).toBeGreaterThan(bog.length * 0.5);
    expect(count(bog, SPECIES.shrub)).toBeGreaterThan(0);
    expect(bog.length).toBeLessThan(tall.length);
    const mean = (l: Spot[]) => l.reduce((n, s) => n + s.height, 0) / l.length;
    expect(mean(bog.filter(s => s.species === SPECIES.blackSpruce))).toBeLessThan(8);
    expect(mean(tall)).toBeGreaterThan(14);
  });
  it('scales the trees with the canopy height and thins them toward the treeline', () => {
    const high = treeSpots(forestPicture(), 0, slice(GROUP.whiteSpruce, 15)), low = treeSpots(forestPicture(), 0, slice(GROUP.whiteSpruce, 3));
    const mean = (l: Spot[]) => l.reduce((n, s) => n + s.height, 0) / l.length;
    expect(mean(high)).toBeGreaterThan(mean(low) * 3);
    expect(low.length).toBeLessThan(high.length * 0.7);
  });
  it('plants willow thickets for shrub, a few on tundra and none on water, ice, rock or crops', () => {
    const shrubs = treeSpots(forestPicture(), 0, slice(GROUP.shrub, 2));
    expect(count(shrubs, SPECIES.shrub)).toBe(shrubs.length);
    expect(shrubs.length).toBeGreaterThan(GRID * GRID * 0.5);
    expect(shrubs.every(s => s.height < 4)).toBe(true);
    const tundra = treeSpots(forestPicture(), 0, slice(GROUP.tundra, 0));
    expect(tundra.length).toBeGreaterThan(0);
    expect(tundra.length).toBeLessThan(GRID * GRID * 0.3);
    for (const g of [GROUP.water, GROUP.ice, GROUP.barren, GROUP.cultivated]) expect(treeSpots(forestPicture(), 0, slice(g, 0))).toHaveLength(0);
  });
  it('mixes the two where the data says mixed forest, and floodplain gets shrubs and tall poplar', () => {
    const mixed = treeSpots(forestPicture(), 0, slice(GROUP.mixed, 10));
    expect(count(mixed, SPECIES.spruce)).toBeGreaterThan(mixed.length * 0.15);
    expect(count(mixed, SPECIES.birch)).toBeGreaterThan(mixed.length * 0.15);
    const flood = treeSpots(forestPicture(), 0, slice(GROUP.poplar, 15));
    expect(count(flood, SPECIES.shrub)).toBeGreaterThan(flood.length * 0.1);
    expect(count(flood, SPECIES.birch)).toBeGreaterThan(flood.length * 0.4);
  });
  it('keeps clearings in the picture bare even inside data forest, and thins it where the picture does not look like forest', () => {
    expect(treeSpots(ground([150, 150, 155], 10), 0, slice(GROUP.whiteSpruce, 15))).toHaveLength(0);
    const looks = treeSpots(forestPicture(), 0, slice(GROUP.whiteSpruce, 15)), smooth = treeSpots(ground([70, 100, 70], 1), 0, slice(GROUP.whiteSpruce, 15));
    expect(smooth.length).toBeGreaterThan(0);
    expect(smooth.length).toBeLessThan(looks.length * 0.6);
  });
  it('falls back to the picture where the data has nothing', () => {
    const empty = slice(0, 0);
    expect(treeSpots(forestPicture(), 0, empty)).toEqual(treeSpots(forestPicture()));
  });
  it('lets the picture decide in towns, and nowhere else puts trees on a lawn', () => {
    expect(treeSpots(ground([70, 100, 70], 1), 0, slice(GROUP.developed, 8))).toHaveLength(0);
    expect(treeSpots(forestPicture(), 0, slice(GROUP.developed, 8)).length).toBeGreaterThan(GRID * GRID * 0.9);
  });
});
