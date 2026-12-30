import { describe, expect, it } from 'vitest';
import data from '../public/data/navaids.json';
import { markerOver, type Navaid } from '../src/nav/vor';
import { markerKeyed } from '../src/ui/audio';

const navaids = data.navaids as unknown as Navaid[];
const ils = navaids.find(n => n.id === 'I-CNA')!;
const marker = ils.ils!.markers![0];
const at = (north: number, altFt: number) => ({ lat: marker.lat + north / 111120, lon: marker.lon, altFt });

describe('marker beacons', () => {
  it('has the inner marker of Fairbanks runway 02L', () => {
    expect(ils.ils!.markers).toHaveLength(1);
    expect(marker.type).toBe('IM');
  });
  it('is heard only almost directly overhead', () => {
    const alt = ils.elevFt! + 100;
    expect(markerOver(navaids, at(0, alt))).toBe('IM');
    expect(markerOver(navaids, at(60, alt))).toBe('IM');
    expect(markerOver(navaids, at(150, alt))).toBeNull();
    expect(markerOver(navaids, at(0, ils.elevFt! + 4000))).toBeNull();
  });
  it('keys six quick dots a second over the inner marker and dashes over the outer', () => {
    let pulses = 0, on = false;
    for (let t = 0; t < 1; t += 0.001) {
      const now = markerKeyed('IM', t);
      if (now && !on) pulses++;
      on = now;
    }
    expect(pulses).toBe(7); // Six whole periods and the start of another.
    expect(markerKeyed('OM', 0.3)).toBe(true);
    expect(markerKeyed('OM', 0.45)).toBe(false);
  });
});
