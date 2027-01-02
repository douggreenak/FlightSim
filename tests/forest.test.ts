import { describe, expect, it } from 'vitest';
import { carriesRing, fitCrown, CELL_M, CELL_M_DENSE, GRID, gridFor, MAX_GRID, RING_CELL_M, RING_M, SPECIES, SPECIES_COUNT, variant, treeSpots, groundAt, underGrowth, type Spot } from '../src/terrain/forest';
import { GROUP, type Slice } from '../src/terrain/vegetation';
import { DETAIL } from '../src/terrain/tiles';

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

describe('undergrowth', () => {
  const jitter = () => 0.5;
  it('is thicker in the thickets and gaps than under dense spruce, and thicker under birch than spruce', () => {
    const mean = (species: number, thicket: number, trees = 1) => {
      let n = 0;
      for (let i = 0; i < 200; i++) n += underGrowth(species, 12, trees, thicket, () => (i % 20) / 20);
      return n / 200;
    };
    expect(mean(SPECIES.birch, 1)).toBeGreaterThan(mean(SPECIES.birch, 0) * 3);
    expect(mean(SPECIES.birch, 0.5)).toBeGreaterThan(mean(SPECIES.spruce, 0.5) * 2);
    expect(mean(SPECIES.spruce, 0.5, 0)).toBeGreaterThan(mean(SPECIES.spruce, 0.5, 1));
  });
  it('grows nothing under scrub that is too low to shade anything', () => expect(underGrowth(SPECIES.birch, 2, 1, 1, jitter)).toBe(0));
  it('puts shrubs among the trees of a wood, only when asked, within the tile, and the same every time', () => {
    const picture = ground([50, 85, 55], 10), data = slice(GROUP.mixed, 12);
    const plain = treeSpots(picture, 0, data), grown = treeSpots(picture, 0, data, GRID, true);
    expect(count(plain, SPECIES.shrub)).toBe(0);
    const shrubs = grown.filter(s => s.species === SPECIES.shrub);
    expect(shrubs.length).toBeGreaterThan(GRID * GRID * 0.2);
    expect(grown.length - shrubs.length).toBe(plain.length);
    for (const { u, v, height } of shrubs) {
      expect(u >= 0 && u < 1 && v >= 0 && v < 1).toBe(true);
      expect(height).toBeGreaterThan(0.8);
      expect(height).toBeLessThan(3.2);
    }
    expect(treeSpots(picture, 0, data, GRID, true)).toEqual(grown);
  });
  it('leaves open ground and pavement bare', () => expect(treeSpots(ground([150, 150, 155], 10), 0, null, GRID, true)).toHaveLength(0));
});

describe('stands', () => {
  it('have dense parts and clear gaps, not an even sowing', () => {
    const spots = treeSpots(forestPicture(), 0, slice(GROUP.whiteSpruce, 15));
    const per = new Map<number, number>();
    for (const s of spots) {
      const key = Math.floor(s.v * 10) * 10 + Math.floor(s.u * 10);
      per.set(key, (per.get(key) ?? 0) + 1);
    }
    const counts = Array.from({ length: 100 }, (_, k) => per.get(k) ?? 0);
    const mean = counts.reduce((a, b) => a + b, 0) / 100;
    expect(Math.max(...counts)).toBeGreaterThan(mean * 1.35);
    expect(Math.min(...counts)).toBeLessThan(mean * 0.75);
  });
});

describe('the canopy ring', () => {
  it('reaches at least 6 km, and covers the wide tiles of every tier that has scenery', () => expect(RING_M).toBeGreaterThanOrEqual(6000));
  it('counts a tile as ring when it is not drawn closer than the ring reaches', () => {
    // Widths near Fairbanks: z11 8338, z12 4169, z13 2085, z14 1042 metres.
    expect(carriesRing(4169, 1)).toBe(true); // Normal: z12 is drawn from 4.2 km out.
    expect(carriesRing(8338, 1)).toBe(false);
    expect(carriesRing(4169, 0.85)).toBe(true); // Medium.
    expect(carriesRing(8338, 0.85)).toBe(false);
    expect(carriesRing(2085, 1.6)).toBe(true); // High: z13 is drawn from 3.3 km, z12 from 6.7 km.
    expect(carriesRing(4169, 1.6)).toBe(false);
  });
  it('plants the finest tiles of the dense tiers closer than the others, and the ring by its own cell', () => {
    expect(CELL_M_DENSE).toBeLessThan(CELL_M);
    expect(gridFor(522, false, CELL_M_DENSE)).toBe(47);
    expect(gridFor(522, false, CELL_M)).toBe(GRID);
    expect(gridFor(1042, false, CELL_M_DENSE)).toBe(MAX_GRID - 1);
    expect(gridFor(4169, true)).toBe(Math.round(4169 / RING_CELL_M));
    expect(gridFor(20000, true)).toBe(MAX_GRID);
    expect(gridFor(2085, true)).toBe(Math.round(2085 / RING_CELL_M));
    expect(gridFor(1042, true)).toBe(GRID);
  });
  it('is thick enough for the crowns of its squares to overlap', () => {
    const spots = treeSpots(ground([50, 85, 55], 10, 55), 0, slice(GROUP.whiteSpruce, 14), 55);
    // A crown is about 0.55 of a square in radius: coverage is trees times the crown's area over the tile's.
    const cover = (spots.length * Math.PI * 0.55 ** 2) / (55 * 55);
    expect(cover).toBeGreaterThan(0.8);
  });
});


describe('tree budgets of the tiers', () => {
  it('keeps Low free of detailed trees and shadows but gives it a few cheap cones within a kilometre or two, and every other tier the ring and a budget that grows with the tier', () => {
    expect(DETAIL.low.scenery).toBe(false);
    const low = DETAIL.low.trees;
    expect([low.near, low.shadow, low.ring, low.shadowM]).toEqual([0, 0, 0, 0]);
    // Cones only (the tier's far layer), a fraction of Medium's, held in memory for a few tiles.
    expect(DETAIL.low.canopy).toBeGreaterThan(0);
    expect(DETAIL.low.canopy).toBeLessThanOrEqual(2000);
    expect(low.far).toBeGreaterThan(0);
    expect(low.far).toBeLessThanOrEqual(DETAIL.medium.trees.far / 2);
    expect(low.held).toBeGreaterThan(0);
    expect(low.held).toBeLessThanOrEqual(DETAIL.medium.trees.held / 4);
    for (const d of [DETAIL.medium, DETAIL.normal, DETAIL.high]) expect(d.canopy).toBe(0);
    const tiers = [DETAIL.medium, DETAIL.normal, DETAIL.high];
    for (const d of tiers) expect(d.scenery).toBe(true);
    for (const key of ['near', 'shadow', 'far', 'ring', 'held'] as const) {
      tiers.reduce((before, d) => {
        expect(d.trees[key]).toBeGreaterThanOrEqual(before);
        return d.trees[key];
      }, 0);
    }
  });
  it('keeps the ring on the cheap cones: at most a few triangles a tree over the whole budget', () => {
    // The ring's cones have at most 8 triangles, so even the full budget is under a million on every tier.
    for (const d of [DETAIL.medium, DETAIL.normal, DETAIL.high]) expect(d.trees.ring * 8).toBeLessThan(1_000_000);
    // Medium stays the cheapest, about a third of High's.
    expect(DETAIL.medium.trees.ring * 8).toBeLessThan(500_000);
  });
});

describe('ring crowns on slopes', () => {
  it('leaves a crown on flat ground as it is', () => expect(fitCrown(20, 0, 0)).toEqual({ radius: 20, drop: 0 }));
  it('narrows the crown and sinks its foot the steeper the ground', () => {
    const gentle = fitCrown(20, 2, 4), steep = fitCrown(20, 12, 24);
    expect(steep.radius).toBeLessThan(gentle.radius);
    expect(gentle.radius).toBeLessThan(20);
    expect(steep.drop).toBeGreaterThan(gentle.drop);
  });
  it('never sinks a crown by more than the ground falls, or grows it', () => {
    for (const [r, fall, spread] of [[26, 30, 60], [5, 1, 2], [10, -3, 0]]) {
      const f = fitCrown(r, fall, spread);
      expect(f.drop).toBeLessThanOrEqual(Math.max(0, fall));
      expect(f.radius).toBeLessThanOrEqual(r);
      expect(f.radius).toBeGreaterThan(r * 0.3);
    }
  });
});

describe('variety of tree shapes', () => {
  it('keeps the four data species when variants are not asked for (the default)', () => {
    const spots = treeSpots(forestPicture(), 0, slice(GROUP.mixed, 12));
    expect(spots.every(s => s.species <= SPECIES.shrub)).toBe(true);
  });
  it('mixes young spruce, aspen, cottonwood and tamarack into stands, in groves and not evenly', () => {
    const picture = forestPicture(), mixed = treeSpots(picture, 0, slice(GROUP.mixed, 12), GRID, false, true);
    expect(count(mixed, SPECIES.aspen)).toBeGreaterThan(mixed.length * 0.03);
    expect(count(mixed, SPECIES.birch)).toBeGreaterThan(mixed.length * 0.1);
    const flood = treeSpots(picture, 0, slice(GROUP.poplar, 16), GRID, false, true);
    expect(count(flood, SPECIES.cottonwood)).toBeGreaterThan(flood.length * 0.1);
    const young = treeSpots(picture, 0, slice(GROUP.whiteSpruce, 5), GRID, false, true);
    expect(count(young, SPECIES.youngSpruce)).toBe(count(young, SPECIES.youngSpruce) + count(young, SPECIES.spruce));
    const bog = treeSpots(picture, 0, slice(GROUP.blackSpruce, 5), GRID, false, true);
    expect(count(bog, SPECIES.tamarack)).toBeGreaterThan(bog.length * 0.05);
    for (const s of [...mixed, ...flood, ...young, ...bog]) expect(s.species).toBeLessThan(SPECIES_COUNT);
  });
  it('is the same every time, and plants the same places with or without the variants', () => {
    const a = treeSpots(forestPicture(), 0, slice(GROUP.mixed, 12), GRID, true, true), b = treeSpots(forestPicture(), 0, slice(GROUP.mixed, 12), GRID, true, true);
    expect(a).toEqual(b);
    expect(treeSpots(forestPicture(), 0, slice(GROUP.mixed, 12), GRID, true, false)).toHaveLength(a.length);
  });
  it('never turns the willow thickets or a tall white spruce into another kind', () => {
    expect(variant(SPECIES.shrub, 2, 0.5, 1, 0)).toBe(SPECIES.shrub);
    expect(variant(SPECIES.spruce, 14, 0.3, 0.1, 0.9)).toBe(SPECIES.spruce);
    expect(variant(SPECIES.spruce, 5, 0.3, 0.1, 0.9)).toBe(SPECIES.youngSpruce);
  });
});
