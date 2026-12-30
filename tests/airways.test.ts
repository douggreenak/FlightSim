import { describe, expect, it } from 'vitest';
import data from '../public/data/airways.json';
import navaids from '../public/data/navaids.json';
import { stretches, type Leg } from '../src/nav/airways';
import { angleDiff, bearingTrue } from '../src/nav/geo';

const legs = data.legs as Leg[];

describe('Victor airways', () => {
  it('leaves each VOR along the radial printed on the leg', () => {
    let checked = 0;
    for (const leg of legs) {
      const vor = navaids.navaids.find(n => n.id === leg.from && n.type.startsWith('VOR'));
      if (!leg.stationA || !vor) continue;
      const bearing = bearingTrue({ lat: leg.a[0], lon: leg.a[1] }, { lat: leg.b[0], lon: leg.b[1] });
      expect(Math.abs(angleDiff(bearing, leg.course + vor.declination!)), `${leg.airway} ${leg.from}-${leg.to}`).toBeLessThan(2);
      checked++;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('draws a shared leg once, under both names', () => {
    const shared = stretches(legs).find(s => s.ends.some(e => e.id === 'MINTO') && s.ends.some(e => e.id === 'FAI'))!;
    expect(shared.names.sort()).toEqual(['V488', 'V531']);
    expect(shared.ends.find(e => e.id === 'FAI')!.radial).toBe(263);
  });
});
