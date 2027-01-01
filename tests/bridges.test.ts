import { describe, expect, it } from 'vitest';
import roadRows from '../public/data/bridges.json';
import { BRIDGES, decodeRoadBridges, deckHeight, loadRoadBridges, onBridge, onRoadBridge, roadDeckHeight, withDecks } from '../src/terrain/bridges';
import data from '../public/data/landmarks.json';
import { unpack } from '../src/terrain/landmarks';

describe('river bridges', () => {
  it('start and end on the mapped railway and pipeline', () => {
    for (const bridge of BRIDGES) {
      const lines = (bridge.kind === 'truss' ? data.main : data.pipe).flatMap(line => unpack(line));
      for (const end of [bridge.a, bridge.b]) expect(lines.some(p => Math.hypot(p.lat - end.lat, p.lon - end.lon) < 0.0001)).toBe(true);
    }
  });
  it('lift the line to the deck over the river and ramp down at the banks', () => {
    const { a, b, deck } = BRIDGES[0];
    const middle = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
    expect(onBridge(middle)!.along).toBeCloseTo(onBridge(middle)!.length / 2, -1);
    expect(deckHeight(middle, () => 100)).toBeCloseTo(100 + deck);
    expect(deckHeight(a, () => 100)).toBeCloseTo(100);
    expect(deckHeight({ lat: 64.5, lon: -149 }, () => 100)).toBeNull();
    expect(deckHeight(middle, () => null)).toBeNull();
  });
});

describe('road bridges', () => {
  it('come from the map: a few dozen, each with a width and a line of at least 45 m', () => {
    const bridges = decodeRoadBridges(roadRows);
    expect(bridges.length).toBeGreaterThan(30);
    expect(bridges.length).toBeLessThan(400);
    for (const b of bridges) {
      expect(b.points.length).toBeGreaterThanOrEqual(2);
      expect(b.length).toBeGreaterThan(40);
      expect(b.width).toBeGreaterThanOrEqual(8);
    }
    expect(JSON.stringify(roadRows).length).toBeLessThan(30000);
  });
  it('carry the road on the slope between their ends, and leave the ground alone off them', () => {
    loadRoadBridges([[12, 6480000, -14770000, 0, 100]]); // two points, 0.001 degrees apart in longitude, about 47 m
    const [bridge] = decodeRoadBridges([[12, 6480000, -14770000, 0, 100]]);
    const middle = { lat: 64.8, lon: -147.7 + 0.0005 };
    expect(onRoadBridge(middle)!.along).toBeCloseTo(bridge.length / 2, 0);
    const slope = (p: { lat: number; lon: number }) => 100 + (p.lon + 147.7) * 10000;
    expect(roadDeckHeight(middle, slope)).toBeCloseTo((slope({ lat: 64.8, lon: -147.7 }) + slope({ lat: 64.8, lon: -147.699 })) / 2 + 0.15, 1);
    expect(roadDeckHeight({ lat: 64.8, lon: -147.7 + 0.0005 + 0.0008 }, () => 100)).toBeNull(); // beyond its end
    expect(roadDeckHeight({ lat: 64.8003, lon: -147.7 + 0.0005 }, () => 100)).toBeNull(); // 33 m to the side
    expect(withDecks(() => 5)({ lat: 10, lon: 10 })).toBe(5);
    loadRoadBridges([]);
  });
});
