import { describe, expect, it } from 'vitest';
import { canopyOf, chimneyOf, FAR_KEEP_NM, FAR_NM, farMassing, guessHeight, luck, roofKind, roofRise, towerTier, withGuessedHeights, type Building } from '../src/terrain/buildings';

const at = (width: number, depth: number, angle: number, height: number): Building => [64.8, -147.8, width, depth, angle, height];

describe('building roofs', () => {
  it('gives small low buildings a steep roof, gable or hip', () => {
    const kinds = new Set<string>();
    for (let angle = 0; angle < 40; angle++) kinds.add(roofKind(at(10, 8, angle, 5)));
    expect([...kinds].sort()).toEqual(['gable', 'hip']);
  });
  it('leaves tall and large buildings flat unless they are low halls', () => {
    expect(roofKind(at(30, 30, 0, 30))).toBe('flat'); // a tower
    expect(roofKind(at(60, 40, 0, 20))).toBe('flat'); // too tall for a hall
    expect(roofKind(at(120, 80, 0, 8))).toBe('flat'); // a warehouse beyond 4500 square metres
    expect(roofKind(at(7, 50, 0, 6))).toBe('flat'); // too narrow for a hall
  });
  it('gives mid-sized commercial buildings gables and hips, and leaves the rest flat with a parapet', () => {
    const count: Record<string, number> = { shallow: 0, lowhip: 0, flat: 0 };
    for (let angle = 0; angle < 360; angle++) {
      const kind = roofKind(at(30, 20, angle, 7));
      if (!(kind in count)) throw new Error(`a hall got a ${kind} roof`);
      count[kind]++;
    }
    expect(count.shallow).toBeGreaterThan(50);
    expect(count.shallow).toBeLessThan(130);
    expect(count.lowhip).toBeGreaterThan(30);
    expect(count.lowhip).toBeLessThan(90);
    expect(count.flat).toBeGreaterThan(count.shallow);
  });
  it('rises gently on a commercial building and steeply on a house, and never more than 4 m on a wide hall', () => {
    expect(roofRise('shallow', 20)).toBeCloseTo(2.8);
    expect(roofRise('lowhip', 60)).toBe(4);
    expect(roofRise('gable', 8)).toBeCloseTo(2.8);
    expect(roofRise('flat', 30)).toBe(0);
  });
  it('always answers the same for the same building', () => {
    expect(roofKind(at(30, 20, 17, 7))).toBe(roofKind(at(30, 20, 17, 7)));
  });
});

describe('building details', () => {
  const sample = (n: number, make: (i: number) => Building) => Array.from({ length: n }, (_, i) => make(i));
  it('steps tall wide buildings in, and leaves the rest as one box', () => {
    const tall = sample(50, i => [61.2 + i * 1e-4, -149.9, 30 + (i % 5), 24, i * 7, 40 + (i % 40)]);
    for (const b of tall) {
      const tier = towerTier(b)!;
      expect(tier.low).toBeGreaterThanOrEqual(0.5);
      expect(tier.low).toBeLessThanOrEqual(0.7);
      expect(tier.foot).toBeGreaterThanOrEqual(0.7);
      expect(tier.foot).toBeLessThanOrEqual(0.82);
    }
    expect(towerTier(at(30, 30, 0, 35))).toBeNull();
    expect(towerTier(at(12, 40, 0, 60))).toBeNull();
    expect(towerTier(at(30, 30, 0, 80))).toEqual(towerTier(at(30, 30, 0, 80)));
  });
  it('puts a chimney on about two houses in five, and none on big buildings', () => {
    const houses = sample(400, i => [64.8 + i * 3e-5, -147.8 + i * 1e-5, 9, 7, i, 5]);
    const share = houses.filter(chimneyOf).length / houses.length;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.6);
    for (const b of houses) { const c = chimneyOf(b); if (c) expect(Math.abs(c.at)).toBeLessThanOrEqual(2.25 + 1e-9); }
    expect(chimneyOf(at(40, 30, 0, 12))).toBeNull();
  });
  it('gives some offices and shops a canopy inside the width of the front, never houses or sheds', () => {
    const shops = sample(400, i => [64.8 + i * 3e-5, -147.8 + i * 1e-5, 24, 16, i, 7]);
    const share = shops.filter(b => canopyOf(b) !== null).length / shops.length;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.5);
    for (const b of shops) { const c = canopyOf(b); if (c !== null) expect(Math.abs(c)).toBeLessThanOrEqual(8.5 + 1e-9); }
    expect(canopyOf(at(9, 7, 0, 5))).toBeNull();
    expect(canopyOf(at(120, 60, 0, 8))).toBeNull();
  });
  it('is the same number for the same building and purpose', () => {
    const b = at(10, 10, 3, 6);
    expect(luck(b, 1)).toBe(luck(b, 1));
    expect(luck(b, 1)).not.toBe(luck(b, 2));
  });
});

describe('far massing', () => {
  it('keeps the big and the tall, biggest first, and never more than asked', () => {
    const list: Building[] = [
      [64.8, -147.8, 8, 8, 0, 5], // a house: left out
      [64.8, -147.81, 30, 20, 0, 6], // a hall
      [64.8, -147.82, 12, 12, 0, 40], // a narrow tower: kept for its height
      [64.8, -147.83, 60, 50, 0, 12],
    ];
    const kept = farMassing(list);
    expect(kept.length).toBe(3);
    expect(kept[0][2]).toBe(60);
    expect(kept.every(b => b[2] !== 8)).toBe(true);
    expect(farMassing(list, 2).length).toBe(2);
  });
  it('draws no further out than it keeps, so a building is never dropped and rebuilt at the same distance', () => {
    expect(FAR_KEEP_NM).toBeGreaterThan(FAR_NM);
  });
});

describe('guessed heights', () => {
  const sample = (n: number, make: (i: number) => Building) => Array.from({ length: n }, (_, i) => make(i));
  it('keeps a measured height', () => {
    expect(guessHeight(at(30, 20, 5, 17))).toBe(17);
    expect(guessHeight(at(90, 60, 5, 31))).toBe(31);
    expect(guessHeight(at(30, 20, 5, 6.5))).toBe(6.5);
  });
  it('spreads the stock heights of the data over a range that grows with the footprint', () => {
    const houses = sample(200, i => [61.2 + i * 1e-4, -149.9, 10, 9, i, 4]).map(guessHeight);
    const halls = sample(200, i => [61.2 + i * 1e-4, -149.9, 40, 30, i, 6]).map(guessHeight);
    const big = sample(200, i => [61.2 + i * 1e-4, -149.9, 120, 80, i, 9]).map(guessHeight);
    const spread = (h: number[]) => new Set(h).size;
    for (const list of [houses, halls, big]) expect(spread(list)).toBeGreaterThanOrEqual(5);
    for (const h of houses) { expect(h).toBeGreaterThanOrEqual(4.5); expect(h).toBeLessThanOrEqual(7); }
    const mean = (h: number[]) => h.reduce((a, b) => a + b, 0) / h.length;
    expect(mean(halls)).toBeGreaterThan(mean(houses) + 1.5);
    expect(mean(big)).toBeGreaterThan(mean(halls));
    for (const h of [...halls, ...big]) { expect(h).toBeGreaterThanOrEqual(5.5); expect(h).toBeLessThanOrEqual(20); }
  });
  it('is the same every time and leaves the list length alone', () => {
    const list = sample(30, i => [61.2 + i * 1e-4, -149.9, 30, 20, i, 6] as Building);
    expect(withGuessedHeights(list)).toEqual(withGuessedHeights(list));
    expect(withGuessedHeights(list).length).toBe(30);
  });
});
