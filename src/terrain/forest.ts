import { GROUP, type Slice } from './vegetation';

/** Trees are placed where the land-cover and canopy-height data say forest, refined by what the satellite picture shows. */
export const GRID = 40;
/** Metres a grid square covers on the finest tiles; wider tiles keep GRID squares and ask for more trees in each. */
export const CELL_M = 13;
/** The same on the finest tiles of the tiers that draw a great many trees: crowns about as close as the painted ones of the ground. */
export const CELL_M_DENSE = 11;
/** The most squares across a tile. */
export const MAX_GRID = 96;
/** How far out, in metres, stands of cheap trees and their thinning edge reach on every tier that draws trees. */
export const RING_M = 6800;
/** Metres a grid square covers on the tiles of the canopy ring: each square holds a crown about this wide. */
export const RING_CELL_M = 48;

/** Squares across a tile `widthM` metres wide: finest tiles by `cellM`, the tiles of the canopy ring by `RING_CELL_M`. */
export const gridFor = (widthM: number, ring: boolean, cellM = CELL_M) =>
  Math.max(GRID, Math.min(MAX_GRID, Math.round(widthM / (ring ? RING_CELL_M : cellM))));

/**
 * Whether a tile wider than the finest one carries the canopy ring: it does when the nearest it is ever drawn
 * (`widthM * reach`, since a tile is split into four closer than that) is within the ring's range.
 */
export const carriesRing = (widthM: number, reach: number, ringM = RING_M) => widthM * reach < ringM * 0.97;

/**
 * Fits one crown of the canopy ring to sloping ground. A ring crown is a flat-footed mound tens of metres across: set level on a
 * hillside its downhill rim hangs in the air like a tent (the floating green shards seen over steep forest). `radius` is the
 * crown's radius in metres, `fall` how far the ground at its lowest rim point is below the ground at its middle, and `spread` the
 * height difference between its highest and lowest rim points. Returns the radius to draw (narrower the steeper the slope) and
 * how far to sink the foot, so that the mound's rim meets the ground on the low side and is buried on the high side.
 */
export function fitCrown(radius: number, fall: number, spread: number) {
  const slope = Math.min(1.5, Math.max(0, spread) / (2 * Math.max(radius, 1)));
  const narrow = 1 / (1 + 1.5 * slope);
  return { radius: radius * narrow, drop: Math.max(0, fall) * narrow };
}

/** How much bigger than the data says Low draws its few cheap cones: a true-size one is a pixel or two from a few hundred metres up, and the point is that they show. */
export const LOW_TREE_SCALE = 1.3;

/** The tree models (see trees.ts): index into a stand's plantings. */
export const SPECIES = { spruce: 0, birch: 1, blackSpruce: 2, shrub: 3, youngSpruce: 4, aspen: 5, cottonwood: 6, tamarack: 7 } as const;
export const SPECIES_COUNT = 8;

/**
 * Turns one of the four data species into one of the four variants (a slim young spruce, a tall narrow aspen, a broad cottonwood,
 * a pale tamarack of the bogs) so that a stand is a mix of shapes and sizes and not one model repeated: `grove` is a noise from 0 to
 * 1 that is high in patches some tens of metres across (a variant grows in groves, not scattered evenly), `own` the tree's own
 * number from 0 to 1. Only the tone (which the data sets to 0.9 for the floodplain) and the height decide which kind of birch it is.
 */
export function variant(species: number, height: number, tone: number, grove: number, own: number): number {
  switch (species) {
    case SPECIES.spruce:
      // Young spruce: under about 7 m, most trees; in the gaps and groves of a stand, a few more.
      return height < 7 || (grove > 0.72 && own < 0.5) ? SPECIES.youngSpruce : SPECIES.spruce;
    case SPECIES.birch:
      if (tone >= 0.8) return own < 0.55 ? SPECIES.cottonwood : SPECIES.birch;
      return height >= 8 && (grove > 0.5 ? own < 0.7 : own < 0.12) ? SPECIES.aspen : SPECIES.birch;
    case SPECIES.blackSpruce:
      return grove > 0.55 && own < 0.6 ? SPECIES.tamarack : SPECIES.blackSpruce;
    default:
      return species;
  }
}

/** One tree to plant: a place on the tile (fractions, u east, v south), what it is, and how tall it grows in metres. */
export interface Spot {
  u: number;
  v: number;
  species: number;
  height: number;
  /** 0 to 1, a tone that is the tree's own: poplar and willow brighter than birch, old spruce darker than young. */
  tone: number;
}

/** A repeatable number from 0 to 1 for a pair of cells and a purpose. */
export function hash(x: number, y: number, n: number) {
  let k = Math.imul(x * 374761393 + y * 668265263 + n * 362437, 1274126177);
  k = Math.imul(k ^ (k >>> 15), 2246822519);
  return ((k ^ (k >>> 13)) >>> 0) / 4294967296;
}

/** Smooth noise from 0 to 1 that changes over about `size` cells. */
function patches(x: number, y: number, size: number, n: number) {
  const gx = x / size, gy = y / size, ix = Math.floor(gx), iy = Math.floor(gy);
  const fx = gx - ix, fy = gy - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, n), b = hash(ix + 1, iy, n), c = hash(ix, iy + 1, n), d = hash(ix + 1, iy + 1, n);
  return a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy;
}

export interface Ground {
  /** GROUP value, 0 where the data has nothing here. */
  group: number;
  /** Tree height in metres. */
  height: number;
  /** Whether there is data here at all. */
  sure: boolean;
}

/** The data at a place on the tile (fractions, u east, v south), read like the ground shader does. */
export function groundAt(slice: Slice | null, u: number, v: number): Ground {
  if (!slice) return { group: 0, height: 0, sure: false };
  const n = slice.size;
  const col = Math.max(0, Math.min(n - 1, Math.floor(u * n))), row = Math.max(0, Math.min(n - 1, Math.floor((1 - v) * n)));
  const i = (row * n + col) * 4;
  return { group: slice.rgba[i], height: slice.rgba[i + 1], sure: slice.rgba[i + 2] > 0 && slice.rgba[i] > 0 };
}

/** Trees of a group when the data does not give a height, as the importer assumes (metres). */
const DEFAULT_HEIGHT: Record<number, number> = {
  [GROUP.whiteSpruce]: 12, [GROUP.blackSpruce]: 5, [GROUP.birch]: 10, [GROUP.poplar]: 14, [GROUP.mixed]: 10, [GROUP.shrub]: 1.8,
};

/**
 * What grows in a place and how thickly, from the data: `density` is trees per grid square on average, `species` picks
 * a model from a number between 0 and 1, `height` is the canopy there. The data is about 100 m a cell, so it gives the
 * stands and gaps of the landscape and the picture the fine detail.
 */
export function standAt(ground: Ground, looks: boolean, pick: number, clump: number, light: number): { density: number; species: number; height: number; tone: number } | null {
  const { group, height } = ground;
  const tall = (g: number) => (height >= 3 ? height : DEFAULT_HEIGHT[g] * 0.7);
  // The picture says where forest is not: pale ground (clearings, roads, roofs) and the near black of water.
  const picture = light > 118 || light < 26 ? 0 : looks ? 1 : 0.4;
  if (!ground.sure) return null;
  switch (group) {
    case GROUP.whiteSpruce: {
      const h = tall(group);
      // Thinner and lower toward the treeline: a canopy of 3 m or under is scattered young trees.
      return { density: picture * Math.min(1.1, 0.3 + h / 11) * clump, species: SPECIES.spruce, height: h, tone: 0.3 };
    }
    case GROUP.blackSpruce: {
      const h = height >= 2 ? height : 2.5;
      // A bog: slender spruce with gaps and clumps of willow between them.
      return pick < 0.28
        ? { density: picture * 0.8 * clump, species: SPECIES.shrub, height: 1 + 0.5 * h * 0.3, tone: 0.5 }
        : { density: picture * 0.75 * clump, species: SPECIES.blackSpruce, height: Math.min(h, 9), tone: 0.5 };
    }
    case GROUP.birch: {
      const h = tall(group);
      return { density: picture * Math.min(1, 0.35 + h / 12) * clump, species: SPECIES.birch, height: h, tone: 0.45 };
    }
    case GROUP.poplar: {
      const h = tall(group);
      // The floodplain: tall poplar with willow thickets and the odd spruce.
      if (pick < 0.3) return { density: picture * 0.9 * clump, species: SPECIES.shrub, height: 2.2 + h * 0.08, tone: 0.8 };
      return { density: picture * Math.min(1, 0.35 + h / 12) * clump, species: pick > 0.93 ? SPECIES.spruce : SPECIES.birch, height: h, tone: 0.9 };
    }
    case GROUP.mixed: {
      const h = tall(group);
      // Spruce and birch in neighbouring stands, with some of each in the other's.
      const spruce = (clump > 1 ? 0.35 : 0.65) + (pick - 0.5) * 0.5;
      return { density: picture * Math.min(1, 0.35 + h / 12) * clump, species: spruce > 0.5 ? SPECIES.spruce : SPECIES.birch, height: h, tone: 0.5 };
    }
    case GROUP.shrub:
      return { density: picture * (looks ? 0.95 : 0.55) * clump, species: SPECIES.shrub, height: Math.max(1.3, Math.min(height, 3.5)), tone: 0.4 + 0.3 * pick };
    case GROUP.tundra:
      // Dwarf birch and willow on the tops.
      return { density: picture * 0.14 * clump, species: SPECIES.shrub, height: 0.7 + 0.5 * pick, tone: 0.4 };
    case GROUP.fen:
      return pick < 0.7
        ? { density: picture * 0.09 * clump, species: SPECIES.shrub, height: 1 + pick, tone: 0.6 }
        : { density: picture * 0.06 * clump, species: SPECIES.blackSpruce, height: 3 + 2 * pick, tone: 0.5 };
    case GROUP.developed:
      // Towns and farms: the picture decides, trees of a yard are mixed.
      return { density: picture * (looks ? 1 : 0), species: pick > 0.5 ? SPECIES.birch : SPECIES.spruce, height: height >= 3 ? height : 7 + 6 * pick, tone: pick };
    default:
      return null;
  }
}

/**
 * How many shrubs grow in a grid square of a wood: `trees` is what the square has, `thicket` a noise from 0 to 1 that is
 * high in the patches where the undergrowth is thick, `jitter` the square's own numbers.
 * Dense spruce shades its floor; birch and poplar let the light through; a clearing grows thickets.
 */
export function underGrowth(species: number, height: number, trees: number, thicket: number, jitter: (n: number) => number) {
  if (height < 3) return 0;
  const light = species === SPECIES.spruce ? 0.22 : species === SPECIES.blackSpruce ? 0.3 : 0.6;
  // Thickets where the trees are few, and at the edges of stands.
  const want = light * (0.25 + 1.5 * thicket * thicket) * (trees ? 1 : 1.7);
  return Math.floor(want) + (jitter(40) < want - Math.floor(want) ? 1 : 0);
}

/**
 * Trees for a tile from a `grid` x `grid` copy of its imagery (top row north) and the land-cover slice over it, if any.
 * Where there is no data the picture alone decides, as it always did: dark, green and grainy ground is forest.
 * Wide tiles ask for `extra` more trees in each square, to keep their stands as thick as the close ones.
 * With `undergrowth`, willow, alder and young spruce (the shrub model) come up under and between the trees of a wood: few
 * under dense spruce, many in thickets in the gaps and under birch and poplar, and a few in the open between.
 */
export function treeSpots(rgba: Uint8ClampedArray, extra = 0, slice: Slice | null = null, grid = GRID, undergrowth = false, varied = false): Spot[] {
  const luma = (x: number, y: number) => {
    const i = (Math.max(0, Math.min(grid - 1, y)) * grid + Math.max(0, Math.min(grid - 1, x))) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };
  const spots: Spot[] = [];
  const within = (v: number) => Math.max(0, Math.min(0.999, v));
  // The cells repeat the same way on every tile that has the same grid, so the first cell is hashed together with its neighbours' place only.
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const i = (y * grid + x) * 4, [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
      const light = luma(x, y);
      // Grass and water are smooth; a canopy is not.
      const grain = [[1, 0], [-1, 0], [0, 1], [0, -1]].reduce((sum, [dx, dy]) => sum + Math.abs(luma(x + dx, y + dy) - light), 0) / 4;
      const looks = !(g < r * 1.08 || g < b * 0.97 || light > 110 || light < 30 || grain < 4);
      const jitter = (n: number) => hash(x, y, n);
      // Stands of trees with gaps between, and a second scale of clumping within the stands.
      const stand = patches(x, y, 4.5, 3), grove = patches(x, y, 11, 5);
      // Denser stands and clearer gaps between them, so that the wood is clustered and not evenly sown.
      const clump = (stand > 0.48 ? 1.95 : 0.6) * (0.7 + 0.6 * grove);
      const ground = groundAt(slice, (x + 0.5) / grid, (y + 0.5) / grid);
      let what: ReturnType<typeof standAt>;
      if (ground.sure) {
        // The data speaks in whole stands, so a lone cell the picture calls forest in the middle of tundra still gets nothing.
        what = standAt(ground, looks, jitter(9), clump, light);
        if (!what) continue;
      } else {
        if (!looks) continue;
        // No data: spruce and birch in stands, sizes by chance.
        what = { density: clump, species: patches(x, y, 9, 11) + (jitter(12) - 0.5) * 0.5 > 0.62 ? SPECIES.birch : SPECIES.spruce, height: 0, tone: jitter(13) };
        what.height = what.species === SPECIES.birch ? 7 + 5 * jitter(14) : 7 + 9 * jitter(14);
      }
      // Whole trees and a chance of one more.
      const want = what.density * (1 + extra);
      const count = Math.floor(want) + (jitter(15) < want - Math.floor(want) ? 1 : 0);
      for (let e = 0; e < count; e++) {
        // Shift each tree within its square so no rows show; the same every time.
        const size = e ? 2.4 : 1.8, back = e ? 0.7 : 0.4;
        // Trees in a stand differ by a fifth or so either way.
        const height = Math.max(0.6, what.height * (0.78 + 0.44 * jitter(20 + e)));
        spots.push({
          u: within((x + jitter(1 + 2 * e) * size - back) / grid), v: within((y + jitter(2 + 2 * e) * size - back) / grid),
          species: varied ? variant(what.species, height, what.tone, patches(x, y, 6, 19), jitter(70 + e)) : what.species,
          height,
          tone: Math.max(0, Math.min(1, what.tone + (jitter(30 + e) - 0.5) * 0.3)),
        });
      }
      if (undergrowth && what.species !== SPECIES.shrub && what.density > 0.05) {
        const under = underGrowth(what.species, what.height, count, patches(x, y, 3.4, 17), jitter);
        for (let e = 0; e < under; e++) {
          spots.push({
            u: within((x + jitter(50 + 2 * e) * 2.2 - 0.6) / grid), v: within((y + jitter(51 + 2 * e) * 2.2 - 0.6) / grid),
            species: SPECIES.shrub, height: 0.9 + 1.5 * jitter(60 + e) * jitter(62 + e) + 0.4 * jitter(64 + e), tone: 0.4 + 0.4 * jitter(66 + e),
          });
        }
      }
    }
  }
  return spots;
}
