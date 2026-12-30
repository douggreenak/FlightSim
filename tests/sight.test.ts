import { describe, expect, it } from 'vitest';
import { destination, distanceNm } from '../src/nav/geo';
import { isBlocked } from '../src/nav/sight';
import { readDme, readVor, receives, type Navaid } from '../src/nav/vor';

const station: Navaid = {
  id: 'TST', type: 'VORTAC', name: 'TEST', lat: 64.8, lon: -148, elevFt: 500, freq: 110, channel: '',
  declination: 0, declinationYear: '', class: 'VH', status: '', remarks: [],
};
const east = (nm: number, altFt: number) => ({ ...destination(station, 90, nm), altFt });
const flat = () => 150;
/** A 1500 m ridge ten miles east of the station. */
const ridge = (p: { lat: number; lon: number }) => (Math.abs(distanceNm(station, p) - 10) < 1 ? 1500 : 150);

describe('line of sight', () => {
  it('is clear over flat ground within the horizon', () => expect(isBlocked(station, east(30, 4000), flat)).toBe(false));
  it('is lost beyond the horizon', () => expect(isBlocked(station, east(100, 1000), flat)).toBe(true));
  it('is blocked behind a ridge until the aircraft climbs', () => {
    expect(isBlocked(station, east(20, 4000), ridge)).toBe(true);
    expect(isBlocked(station, east(20, 11000), ridge)).toBe(false);
  });
  it('treats unloaded terrain as clear', () => expect(isBlocked(station, east(20, 2000), () => null)).toBe(false));
  it('flags the VOR, DME and identifier off', () => {
    const hidden = { ...east(20, 4000), blocked: () => true };
    expect(readVor(station, hidden, 90).flag).toBe('OFF');
    expect(readDme(station, hidden)).toBeNull();
    expect(receives(station, hidden)).toBe(false);
  });
});
