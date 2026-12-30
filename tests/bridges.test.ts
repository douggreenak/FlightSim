import { describe, expect, it } from 'vitest';
import { BRIDGES, deckHeight, onBridge } from '../src/terrain/bridges';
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
