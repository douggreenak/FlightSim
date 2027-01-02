import { describe, expect, it } from 'vitest';
import { heap, heapDensity, puffPixels, VARIANTS } from '../src/clouds';
import { alpenglow, cloudDepth, cloudSunlight, earthShadowBand, murkBrightness, parseClouds, shadowSun, sheetShown, underCloud, visibilityInCloud } from '../src/sky';

const cells = Array.from({ length: 400 }, (_, k) => [k % 20, Math.floor(k / 20)] as const);

describe('cumulus', () => {
  it('puts the same cloud in the same place every time', () => {
    expect(heap(3, -7, 1)).toEqual(heap(3, -7, 1));
  });
  it('puts a second, different heap in a cell when asked', () => {
    const [a, b] = [heap(3, -7, 1)!, heap(3, -7, 1, true)!];
    expect(a.puffs.length).toBeGreaterThan(0);
    expect(b).not.toEqual(a);
    expect(heap(3, -7, 1, true)).toEqual(b);
  });
  it('makes puffs of every picture and both ways round', () => {
    const all = cells.flatMap(([i, j]) => heap(i, j, 1)!.puffs);
    expect(new Set(all.map(p => p.kind)).size).toBe(VARIANTS);
    expect(all.some(p => p.stretch < 0) && all.some(p => p.stretch > 0)).toBe(true);
  });
  it('makes flat heaps, ordinary ones and towers, and turns and tones each puff', () => {
    const heaps = cells.map(([i, j]) => heap(i, j, 1)!);
    // Height over width of each heap, from the highest puff.
    const shape = heaps.map(h => Math.max(...h.puffs.map(p => p.y)) / h.wide);
    expect(Math.max(...shape) / Math.min(...shape)).toBeGreaterThan(2.5);
    const puffs = heaps.flatMap(h => h.puffs);
    expect(puffs.every(p => Math.abs(p.turn) <= 0.4 && p.tone >= 0.9 && p.tone <= 1.1)).toBe(true);
    expect(new Set(puffs.map(p => Math.round(p.turn * 10))).size).toBeGreaterThan(6);
    // Some small ragged puffs round the edge of a heap, much smaller than the heap.
    expect(puffs.some((p, k) => p.size < heaps[Math.floor(k / 30) % heaps.length].wide * 0.3)).toBe(true);
  });
  it('gathers clouds in groups, so that the same cover leaves clear gaps and crowded patches', () => {
    // Count the heaps in blocks of 4 by 4 cells: groups make the counts uneven.
    const counts: number[] = [];
    for (let bi = 0; bi < 12; bi++) {
      for (let bj = 0; bj < 12; bj++) {
        let n = 0;
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (heap(bi * 4 + i, bj * 4 + j, 0.4)) n++;
        counts.push(n);
      }
    }
    const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
    const sd = Math.sqrt(counts.reduce((a, b) => a + (b - mean) ** 2, 0) / counts.length);
    // Cells picked at random would have an sd near sqrt(16 * 0.4 * 0.6) = 1.96.
    expect(sd).toBeGreaterThan(2.4);
    expect(Math.min(...counts)).toBeLessThanOrEqual(1);
  });
  it('fills about the share of cells the cover asks for', () => {
    const share = cells.filter(([i, j]) => heap(i, j, 0.4)).length / cells.length;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.5);
  });
  it('keeps every puff above the cloud base, and near its own cloud', () => {
    for (const [i, j] of cells) {
      const h = heap(i, j, 1)!;
      for (const p of h.puffs) {
        expect(p.y).toBeGreaterThan(0);
        expect(Math.hypot(p.x - h.x, p.z - h.z)).toBeLessThan(h.wide);
      }
    }
  });
});

describe('puff pictures', () => {
  const pixels = puffPixels();
  it('has a dozen pictures side by side, with shape, lean and thickness', () => {
    expect(pixels.length).toBe(256 * VARIANTS * 256 * 4);
    let shape = 0, core = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 128) shape++;
      if (pixels[i + 2] > 200) core++;
    }
    // A good share of each picture is cloud, and some of that is thick.
    expect(shape / (pixels.length / 4)).toBeGreaterThan(0.1);
    expect(core).toBeGreaterThan(1000);
  });
  it('has different silhouettes: round heaps, wide flat spreads and narrow towers', () => {
    const wide = 256 * VARIANTS, aspect: number[] = [];
    for (let k = 0; k < VARIANTS; k++) {
      let x0 = 256, x1 = 0, y0 = 256, y1 = 0;
      for (let row = 0; row < 256; row++) {
        for (let col = 0; col < 256; col++) {
          if (pixels[(row * wide + k * 256 + col) * 4 + 3] < 128) continue;
          x0 = Math.min(x0, col); x1 = Math.max(x1, col); y0 = Math.min(y0, row); y1 = Math.max(y1, row);
        }
      }
      aspect.push((x1 - x0 + 1) / (y1 - y0 + 1));
    }
    // Every third picture is a flat spread (wider than tall) and the others are not.
    const spreads = aspect.filter((_, k) => k % 3 === 1), towers = aspect.filter((_, k) => k % 3 === 2);
    expect(Math.min(...spreads)).toBeGreaterThan(Math.max(...towers));
    expect(new Set(aspect.map(a => a.toFixed(1))).size).toBeGreaterThanOrEqual(6);
  });
  it('is the same picture every time', () => {
    expect(Array.from(puffPixels().subarray(0, 4000))).toEqual(Array.from(pixels.subarray(0, 4000)));
  });
  it('has the same shapes without the rich surface, which Low does not use', () => {
    const plain = puffPixels(false);
    expect(plain.length).toBe(pixels.length);
    for (let i = 0; i < pixels.length; i += 4 * 101) {
      expect(plain[i + 3]).toBe(pixels[i + 3]);
      expect(plain[i]).toBeGreaterThanOrEqual(140);
    }
  });
  it('leans every surface by less than a right angle, and thins to nothing at the rim', () => {
    for (let i = 0; i < pixels.length; i += 4 * 37) {
      const x = pixels[i] / 127.5 - 1, y = pixels[i + 1] / 127.5 - 1;
      expect(Math.hypot(x, y)).toBeLessThan(1.02);
      // No thickness where there is no cloud.
      if (pixels[i + 3] === 0) expect(pixels[i + 2]).toBe(0);
    }
  });
  it('leans the left side of a lobe to the left and its upper side up', () => {
    // Average lean over the left and the top third of the opaque part of the first picture.
    let left = 0, right = 0, top = 0, bottom = 0;
    const wide = 256 * VARIANTS;
    for (let row = 0; row < 256; row++) {
      for (let col = 0; col < 256; col++) {
        const o = (row * wide + col) * 4;
        if (pixels[o + 3] < 128) continue;
        const nx = pixels[o] - 127.5, ny = pixels[o + 1] - 127.5;
        // Rows count from the bottom of the picture.
        if (col < 100) left += nx; else if (col > 156) right += nx;
        if (row > 156) top += ny; else if (row < 100) bottom += ny;
      }
    }
    expect(left).toBeLessThan(right);
    expect(top).toBeGreaterThan(bottom);
  });
});

describe('clouds lit by the sun', () => {
  it('reads one layer or several from a weather choice', () => {
    expect(parseClouds('0')).toEqual([]);
    expect(parseClouds('0.7 4500 6500')).toEqual([{ cover: 0.7, baseFt: 4500, topFt: 6500, falling: false }]);
    expect(parseClouds('1 1800 6000 1')[0].falling).toBe(true);
    const three = parseClouds('1 2000 4500;0.4 9000 11500;0.2 20000 22500;0.3 30000 31000');
    expect(three.map(c => c.baseFt)).toEqual([2000, 9000, 20000]);
  });
  it('turns the cloud tops from white to gold to red as the sun sinks, and keeps them lit after the ground is dark', () => {
    const noon = cloudSunlight(40, 2000), low = cloudSunlight(3, 2000), set = cloudSunlight(-1, 2000);
    expect(noon.strength).toBe(1);
    expect(low.colour[2]).toBeLessThan(noon.colour[2]);
    expect(set.colour[1]).toBeLessThan(low.colour[1]);
    expect(set.strength).toBeLessThan(low.strength);
    // High cloud sees the sun longer than low cloud, which sees it longer than the ground.
    expect(cloudSunlight(-2, 8000).strength).toBeGreaterThan(cloudSunlight(-2, 500).strength);
    expect(cloudSunlight(-3, 0).strength).toBeGreaterThan(0);
    expect(cloudSunlight(-12, 9000).strength).toBe(0);
  });
});

describe('inside cloud', () => {
  const layer = { cover: 1, baseFt: 3000, topFt: 5000 };
  it('is dimmer near the base and brighter near the top, and plain outside the layer', () => {
    const base = murkBrightness(layer, 3100, 0), top = murkBrightness(layer, 4900, 0);
    expect(top).toBeGreaterThan(base * 1.25);
    expect(murkBrightness(layer, 2000, 5)).toBe(1);
    expect(murkBrightness(layer, 6000, 5)).toBe(1);
    expect(murkBrightness(null, 4000, 5)).toBe(1);
  });
  it('drifts by a few per cent with time, never flat and never far', () => {
    const values = Array.from({ length: 200 }, (_, k) => murkBrightness(layer, 4000, k * 0.7));
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.04);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.25);
  });
});

describe('terrain shadows', () => {
  it('holds a low sun just above the horizon, so that the summits stay lit and the valleys are shaded, until the light is gone', () => {
    expect(shadowSun(-1)).toBe(0.3);
    expect(shadowSun(-4)).toBe(0.3);
    expect(shadowSun(-6)).toBeNull();
    // By day it follows the sun, never far from the true elevation.
    expect(shadowSun(30)).toBe(30);
    expect(shadowSun(3)! - 3).toBeLessThan(1.3);
    // And never drops as the sun rises.
    for (let e = -4; e < 40; e += 0.5) expect(shadowSun(e + 0.5)!).toBeGreaterThanOrEqual(shadowSun(e)! - 1e-9);
  });
  it('shows alpenglow only from about 2 degrees above the horizon to 4 below, fading smoothly', () => {
    expect(alpenglow(30)).toBe(0);
    expect(alpenglow(8)).toBe(0);
    expect(alpenglow(2.5)).toBe(0);
    expect(alpenglow(-4.5)).toBe(0);
    expect(alpenglow(-8)).toBe(0);
    expect(alpenglow(-1)).toBeGreaterThan(0.8);
    expect(alpenglow(-3)).toBeGreaterThan(0.1);
    expect(alpenglow(-3)).toBeLessThan(alpenglow(-1));
    // Never a step: neighbouring tenths of a degree differ by little, and it is never above 1 or below 0.
    for (let e = -6; e < 4; e += 0.1) {
      expect(Math.abs(alpenglow(e + 0.1) - alpenglow(e))).toBeLessThan(0.2);
      expect(alpenglow(e)).toBeGreaterThanOrEqual(0);
      expect(alpenglow(e)).toBeLessThanOrEqual(1);
    }
  });
});

describe('the Earth\'s shadow and the belt of Venus', () => {
  it('is absent in day and in the dark, and strongest in the first half hour after sunset', () => {
    expect(earthShadowBand(20).strength).toBe(0);
    expect(earthShadowBand(3).strength).toBe(0);
    expect(earthShadowBand(-12).strength).toBe(0);
    expect(earthShadowBand(-30).strength).toBe(0);
    const best = Math.max(...[-0.5, -1, -2, -3, -4].map(e => earthShadowBand(e).strength));
    expect(best).toBeGreaterThan(0.95);
    expect(earthShadowBand(-2).strength).toBeGreaterThan(earthShadowBand(-6).strength);
  });
  it('is as wide as the sun is deep and never jumps', () => {
    expect(earthShadowBand(-4).radius).toBe(4);
    expect(earthShadowBand(5).radius).toBe(0);
    for (let e = -10; e < 2; e += 0.1) expect(Math.abs(earthShadowBand(e + 0.1).strength - earthShadowBand(e).strength)).toBeLessThan(0.2);
  });
});

describe('entering and leaving cloud', () => {
  const layer = { cover: 1, baseFt: 3000, topFt: 5000 };
  it('thickens gradually through the edge of a layer, never in a step, on the way in and out, at the base and at the top', () => {
    for (let alt = 2000; alt < 6000; alt += 5) {
      expect(Math.abs(cloudDepth(layer, alt + 5) - cloudDepth(layer, alt))).toBeLessThan(0.02);
      const a = visibilityInCloud(layer, alt, 50), b = visibilityInCloud(layer, alt + 5, 50);
      expect(Math.abs(Math.log(a / b))).toBeLessThan(0.14);
    }
  });
  it('starts a little before the edge and is full a little after', () => {
    expect(cloudDepth(layer, 2900)).toBeGreaterThan(0);
    expect(cloudDepth(layer, 2900)).toBeLessThan(0.2);
    expect(cloudDepth(layer, 3000)).toBeGreaterThan(0.2);
    expect(cloudDepth(layer, 3000)).toBeLessThan(0.7);
    expect(cloudDepth(layer, 3300)).toBe(1);
    expect(cloudDepth(layer, 2000)).toBe(0);
    expect(cloudDepth(layer, 6000)).toBe(0);
    expect(cloudDepth({ ...layer, cover: 0.5 }, 4000)).toBe(0);
  });
  it('lets the grey ceiling go over a few hundred feet as the aircraft climbs out of the top', () => {
    expect(underCloud(layer, 1000)).toBe(1);
    expect(underCloud(layer, 4000)).toBe(1);
    expect(underCloud(layer, 6000)).toBe(0);
    for (let alt = 4500; alt < 5500; alt += 5) expect(Math.abs(underCloud(layer, alt + 5) - underCloud(layer, alt))).toBeLessThan(0.03);
    expect(underCloud({ ...layer, cover: 0.4 }, 1000)).toBe(0);
  });
  it('melts a sheet away as the aircraft comes to it, and not in a step', () => {
    expect(sheetShown(1000, 0)).toBe(1);
    expect(sheetShown(0, 0)).toBe(0);
    expect(sheetShown(-1000, 0)).toBe(1);
    expect(sheetShown(500, 1)).toBe(0);
    for (let m = 0; m < 200; m += 0.25) expect(Math.abs(sheetShown(m + 0.25, 0.2) - sheetShown(m, 0.2))).toBeLessThan(0.05);
    // A deck 20 m below the aircraft is plainly there (the tops of a cloud are soft only over the last few metres).
    expect(sheetShown(20, 0.2)).toBe(1);
    for (let t = 0; t < 1; t += 0.01) expect(Math.abs(sheetShown(300, t + 0.01) - sheetShown(300, t))).toBeLessThan(0.05);
  });
});

describe('inside a heap of cumulus', () => {
  const find = () => {
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
      const h = heap(i, j, 0.6);
      if (h && h.puffs.length > 25) return h;
    }
    throw new Error('no heap found');
  };
  it('is thick in the middle of a heap, nothing far from it and nothing below its base', () => {
    const middle = find(), base = 2000;
    const inHeap = middle.puffs.map(p => heapDensity([middle], { x: p.x, y: p.y + base, z: p.z }, base));
    expect(Math.max(...inHeap)).toBeGreaterThan(0.5);
    expect(heapDensity([middle], { x: middle.x, y: base + 20000, z: middle.z }, base)).toBe(0);
    expect(heapDensity([middle], { x: middle.x + 50000, y: base + 300, z: middle.z }, base)).toBe(0);
    const low = middle.puffs[0];
    expect(heapDensity([middle], { x: low.x, y: base - 300, z: low.z }, base)).toBe(0);
    for (const v of inHeap) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  it('rises smoothly along a straight flight through a heap', () => {
    const middle = find(), base = 2000, p = middle.puffs[Math.floor(middle.puffs.length / 2)];
    let last = heapDensity([middle], { x: p.x - 2500, y: p.y + base, z: p.z }, base);
    for (let x = -2500; x < 2500; x += 10) {
      const now = heapDensity([middle], { x: p.x + x, y: p.y + base, z: p.z }, base);
      // 10 m of flight changes the murk by a tenth at most (and the scene smooths it over half a second as well).
      expect(Math.abs(now - last)).toBeLessThan(0.15);
      last = now;
    }
  });
});
