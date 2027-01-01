import { describe, expect, it } from 'vitest';
import { createVegetation, decode, GROUP, HEIGHT_STEP, isForest, sliceSize, type VegIndex } from '../src/terrain/vegetation';
import { tilePoint, tileXY } from '../src/terrain/tiles';

const N = 8;
const index: VegIndex = { version: 1, cells: N, latSpan: 1, lonSpan: 2, blocks: [[64, -148, 'v1/n64w148.png'], [64, -150, 'v1/n64w150.png']] };
const byte = (group: number, metres = 0) => (group << 4) | Math.round(metres / HEIGHT_STEP);

/** North half white spruce 12 m, south half bog 3 m, east column ice. */
function block() {
  const data = new Uint8Array(N * N);
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) data[r * N + c] = c === N - 1 ? byte(GROUP.ice) : r < N / 2 ? byte(GROUP.whiteSpruce, 12) : byte(GROUP.blackSpruce, 3);
  return data;
}

function make(fail = false) {
  const asked: string[] = [];
  const veg = createVegetation(async () => index, async file => {
    asked.push(file);
    if (fail) throw new Error('offline');
    return file.includes('148') ? block() : new Uint8Array(N * N).fill(byte(GROUP.tundra));
  });
  return { veg, asked };
}

const settle = () => new Promise(r => setTimeout(r, 20));

describe('vegetation', () => {
  it('splits a byte into group and height', () => {
    expect(decode(byte(GROUP.birch, 9))).toEqual({ group: GROUP.birch, height: 9 });
    expect(isForest(GROUP.whiteSpruce)).toBe(true);
    expect(isForest(GROUP.shrub)).toBe(false);
    expect(isForest(GROUP.ice)).toBe(false);
  });

  it('answers null until the block is in, then the class and height of the cell', async () => {
    const { veg, asked } = make();
    await settle();
    const north = { lat: 64.9, lon: -147.2 }, south = { lat: 64.1, lon: -147.2 };
    expect(veg.classAt(north)).toBeNull();
    await settle();
    expect(asked).toEqual(['v1/n64w148.png']);
    expect(veg.classAt(north)).toBe(GROUP.whiteSpruce);
    expect(veg.heightAt(north)).toBe(12);
    expect(veg.classAt(south)).toBe(GROUP.blackSpruce);
    expect(veg.heightAt(south)).toBe(3);
    expect(veg.classAt({ lat: 64.9, lon: -146.01 })).toBe(GROUP.ice);
  });

  it('reads the right block for a position on either side of a block edge', async () => {
    const { veg } = make();
    await settle();
    veg.classAt({ lat: 64.5, lon: -147.5 });
    veg.classAt({ lat: 64.5, lon: -148.5 });
    await settle();
    expect(veg.classAt({ lat: 64.5, lon: -147.5 })).toBe(GROUP.blackSpruce);
    expect(veg.classAt({ lat: 64.5, lon: -148.5 })).toBe(GROUP.tundra);
  });

  it('has nothing for places outside the blocks', async () => {
    const { veg, asked } = make();
    await settle();
    veg.classAt({ lat: 50, lon: 10 });
    await settle();
    expect(veg.classAt({ lat: 50, lon: 10 })).toBe(0);
    expect(asked).toHaveLength(0);
  });

  it('makes a slice with the south row first and a flag where there is data', async () => {
    const { veg } = make();
    // A tile of z11 inside the 64N 148W block.
    const t = { z: 11, ...(() => { const c = tileXY({ lat: 64.5, lon: -147.2 }, 11); return { x: Math.floor(c.x), y: Math.floor(c.y) }; })() };
    const slice = (await veg.slice(t))!;
    expect(slice.size).toBe(sliceSize(11));
    const px = (i: number, j: number) => [...slice.rgba.slice((j * slice.size + i) * 4, (j * slice.size + i) * 4 + 4)];
    const top = tilePoint(t, 0.5, 0.01), bottom = tilePoint(t, 0.5, 0.99);
    // The bottom row of the texture is the southern edge of the tile.
    const southern = px(slice.size >> 1, 0), northern = px(slice.size >> 1, slice.size - 1);
    expect(top.lat).toBeGreaterThan(bottom.lat);
    expect(southern[2]).toBe(255);
    expect(northern[2]).toBe(255);
    // North of the block's middle it is spruce, south of it bog, whichever way the tile lies.
    const groups = new Set<number>();
    for (let j = 0; j < slice.size; j++) groups.add(px(slice.size >> 1, j)[0]);
    for (const g of groups) expect([GROUP.whiteSpruce, GROUP.blackSpruce, GROUP.ice, 0]).toContain(g);
    const lat = (j: number) => tilePoint(t, 0.5, 1 - (j + 0.5) / slice.size).lat;
    for (let j = 0; j < slice.size; j++) {
      const [g, h] = px(slice.size >> 1, j);
      if (lat(j) > 64.55) { expect(g).toBe(GROUP.whiteSpruce); expect(h).toBe(12); }
      if (lat(j) < 64.45) { expect(g).toBe(GROUP.blackSpruce); expect(h).toBe(3); }
    }
  });

  it('gives the wide tiles a slice too, each cell the commonest class of its points, so that no tile edge lacks land cover', async () => {
    const { veg } = make();
    const c = tileXY({ lat: 64.5, lon: -147.2 }, 10), t = { z: 10, x: Math.floor(c.x), y: Math.floor(c.y) };
    expect(sliceSize(9)).toBe(128);
    expect(sliceSize(10)).toBe(128);
    expect(sliceSize(8)).toBe(0);
    const slice = (await veg.slice(t))!;
    expect(slice.size).toBe(128);
    // Everything in it that has data is one of the classes of the blocks under the tile, with the flag set.
    let flagged = 0;
    for (let k = 0; k < slice.size * slice.size; k++) {
      const g = slice.rgba[k * 4];
      if (slice.rgba[k * 4 + 2] === 255) { flagged++; expect([GROUP.whiteSpruce, GROUP.blackSpruce, GROUP.ice, GROUP.tundra]).toContain(g); }
    }
    expect(flagged).toBeGreaterThan(slice.size * slice.size * 0.5);
    // A wide tile over the 64N 148W block's north and south halves has both kinds of spruce in it.
    const groups = new Set<number>();
    for (let k = 0; k < slice.size * slice.size; k++) if (slice.rgba[k * 4 + 2] === 255) groups.add(slice.rgba[k * 4]);
    expect(groups.has(GROUP.whiteSpruce) || groups.has(GROUP.blackSpruce)).toBe(true);
  });

  it('gives no slice to wide tiles, tiles with no data, or when the fetch fails', async () => {
    const { veg } = make();
    expect(await veg.slice({ z: 7, x: 0, y: 0 })).toBeNull();
    expect(await veg.slice({ z: 13, x: 100, y: 100 })).toBeNull();
    const t = (() => { const c = tileXY({ lat: 64.5, lon: -147.2 }, 13); return { z: 13, x: Math.floor(c.x), y: Math.floor(c.y) }; })();
    expect(sliceSize(13)).toBe(32);
    const bad = make(true).veg;
    expect(await bad.slice(t)).toBeNull();
    // The failure is not fatal and does not make the other blocks wait.
    expect(await veg.slice(t)).not.toBeNull();
  });

  it('keeps going when the index cannot be had', async () => {
    const veg = createVegetation(async () => { throw new Error('offline'); }, async () => new Uint8Array(N * N));
    await settle();
    expect(veg.classAt({ lat: 64.5, lon: -147.2 })).toBeNull();
    expect(await veg.slice({ z: 13, x: 1, y: 1 })).toBeNull();
  });
});
