import { describe, expect, it } from 'vitest';
import data from '../public/data/navaids.json';
import { angleDiff, destination, wrap360 } from '../src/nav/geo';
import { parseRestrictions, radialFrom, readDme, readVor, type Navaid } from '../src/nav/vor';

const station: Navaid = {
  id: 'TST', type: 'VORTAC', name: 'TEST', lat: 64.8, lon: -148, elevFt: 500, freq: 110, channel: '',
  declination: 20, declinationYear: '2010', class: 'VH', status: '', remarks: [],
};
/** An aircraft on a given magnetic radial of the test station. */
const on = (radial: number, nm = 20, altFt = 6000) => ({ ...destination(station, wrap360(radial + 20), nm), altFt });

describe('radials', () => {
  it('uses station declination', () => {
    for (const r of [0.5, 90, 180, 270, 359.5]) expect(angleDiff(radialFrom(station, on(r)), r)).toBeCloseTo(0, 3);
  });
});

// Each row: radial, OBS, flag, needle. Flying the OBS heading, +needle means "fly right".
describe('needle and TO/FROM', () => {
  it.each([
    [90, 90, 'FROM', 0],
    [95, 90, 'FROM', -0.5],   // outbound eastbound, south of course: fly left
    [85, 90, 'FROM', 0.5],
    [270, 90, 'TO', 0],
    [275, 90, 'TO', 0.5],     // inbound eastbound, north of course: fly right
    [265, 90, 'TO', -0.5],
    [120, 90, 'FROM', -1],
    [3, 358, 'FROM', -0.5],   // across 360/000
    [178, 3, 'TO', -0.5],
    [5, 180, 'TO', 0.5],
  ])('radial %i, OBS %i', (radial, obs, flag, needle) => {
    const r = readVor(station, on(radial), obs);
    expect(r.flag).toBe(flag);
    expect(r.needle).toBeCloseTo(needle, 2);
  });

  it('flags OFF abeam', () => expect(readVor(station, on(180), 90).flag).toBe('OFF'));
  it('flags OFF over the station', () => expect(readVor(station, on(90, 0.2), 90).flag).toBe('OFF'));
  it('flags OFF beyond line of sight', () => expect(readVor(station, on(90, 100, 1500), 90).flag).toBe('OFF'));
  it('gives no azimuth for TACAN', () => expect(readVor({ ...station, type: 'TACAN' }, on(90), 90).flag).toBe('OFF'));
  it('reports slant range', () => expect(readDme(station, on(90, 3, 500 + 4 * 6076.12))).toBeCloseTo(5, 2));
});

describe('published restrictions', () => {
  const remarks = ['VOR UNUSBL 121-131 BYD 40 NM; 345-010 BYD 10 NM BLW 5000 FT; 097-105.'];
  const r = { ...station, remarks };
  it('parses every clause', () => expect(parseRestrictions(remarks, 'VOR')).toHaveLength(3));
  it('applies distance and altitude limits', () => {
    expect(readVor(r, on(126, 30), 126).flag).toBe('FROM');
    expect(readVor(r, on(126, 50), 126).flag).toBe('OFF');
    expect(readVor(r, on(2, 20, 4000), 2).flag).toBe('OFF');
    expect(readVor(r, on(2, 20, 6000), 2).flag).toBe('FROM');
    expect(readVor(r, on(100, 5), 100).flag).toBe('OFF');
  });
  it('understands every VOR clause in the imported data', () => {
    for (const n of data.navaids) {
      for (const text of n.remarks.filter(t => t.startsWith('VOR UNUSBL'))) {
        expect(parseRestrictions([text], 'VOR').length, `${n.id}: ${text}`).toBe(text.split(';').length);
      }
    }
  });
});
