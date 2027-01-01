import { describe, expect, it } from 'vitest';
import { approachLamps, approachReach, centreStations, doubleFlash, edgeStations, endLights, flasherOn, hasCentreline, papiRedCount, thresholdXs, touchdownLamps } from '../src/terrain/lighting';

const FT = 0.3048;

describe('runway edge lamps', () => {
  const length = 3500;
  const stations = edgeStations(length);
  it('stand about 200 ft apart', () => {
    for (let i = 1; i < stations.length; i++) expect(Math.abs(stations[i].m - stations[i - 1].m - 200 * FT)).toBeLessThan(3);
    expect(stations[0].m).toBe(0);
    expect(stations[stations.length - 1].m).toBeCloseTo(length, 6);
  });
  it('show yellow over the last 2000 ft only to the pilot rolling toward that end', () => {
    const near = stations.filter(s => s.from0 === 'yellow'), far = stations.filter(s => s.from1 === 'yellow');
    expect(near.every(s => s.m > length - 2000 * FT - 1)).toBe(true);
    expect(far.every(s => s.m < 2000 * FT + 1)).toBe(true);
    expect(near.length).toBe(far.length);
    // 2000 ft is ten spacings, so ten or eleven lamps.
    expect(near.length).toBeGreaterThanOrEqual(10);
    expect(near.length).toBeLessThanOrEqual(11);
    // The middle is white both ways.
    const mid = stations.find(s => Math.abs(s.m - length / 2) < 40)!;
    expect([mid.from0, mid.from1]).toEqual(['white', 'white']);
  });
  it('turn yellow over half of a short runway, not all of it', () => {
    const short = edgeStations(900);
    expect(short.filter(s => s.from0 === 'yellow').length).toBeLessThan(short.length);
  });
});

describe('centreline lamps', () => {
  const length = 3400;
  const stations = centreStations(length);
  it('are 50 ft apart', () => {
    expect(Math.abs(stations[1].m - stations[0].m - 50 * FT)).toBeLessThan(0.3);
  });
  it('are white, then alternate red and white for the last 3000 ft, then red for the last 1000 ft', () => {
    const toward1 = stations.map(s => ({ left: length - s.m, colour: s.from0 }));
    expect(toward1.filter(s => s.left > 3000 * FT + 1).every(s => s.colour === 'white')).toBe(true);
    expect(toward1.filter(s => s.left < 1000 * FT - 1).every(s => s.colour === 'red')).toBe(true);
    const alt = toward1.filter(s => s.left > 1000 * FT + 1 && s.left < 3000 * FT - 1).map(s => s.colour);
    for (let i = 1; i < alt.length; i++) expect(alt[i]).not.toBe(alt[i - 1]);
  });
  it('look the same from the other end', () => {
    // A pilot rolling toward end 0 sees the mirror image.
    for (let i = 0; i < stations.length; i++) expect(stations[i].from1).toBe(stations[stations.length - 1 - i].from0);
  });
});

describe('approach lighting', () => {
  it('ALSF-2 has 15 sequenced flashers out to 2400 ft, a red side row and two crossbars', () => {
    const lamps = approachLamps('ALSF2');
    const flashers = lamps.filter(l => l.flash);
    expect(flashers.length).toBe(15);
    expect(Math.max(...lamps.map(l => l.m))).toBeCloseTo(2400 * FT, 6);
    expect(lamps.some(l => l.colour === 'red')).toBe(true);
    expect(new Set(lamps.filter(l => l.colour === 'white' && Math.abs(l.x) > 3).map(l => Math.round(l.m / FT))).size).toBe(2);
    expect(approachReach('ALSF2')).toBeCloseTo(2400 * FT, 6);
  });
  it('sequence the flashers from the outermost in to the threshold', () => {
    const order = approachLamps('ALSF2').filter(l => l.flash).sort((a, b) => a.flash![0] - b.flash![0]);
    for (let i = 1; i < order.length; i++) expect(order[i].m).toBeLessThan(order[i - 1].m);
    // Each flashes once per half second, none together.
    const times = order.map((_, i) => [...Array(500).keys()].filter(t => flasherOn(t / 1000, i, order.length))[0]);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]);
    expect(flasherOn(0.7, 3, 15)).toBe(flasherOn(0.2, 3, 15));
  });
  it('has no red side rows in ALSF-1 and a shorter MALSF', () => {
    expect(approachLamps('ALSF1').some(l => l.colour === 'red')).toBe(false);
    expect(approachLamps('MALSF').filter(l => l.flash).length).toBe(3);
    expect(approachLamps('MALSR').filter(l => l.flash).length).toBe(5);
    expect(approachLamps('MALSR').filter(l => !l.flash).every(l => l.m <= 1400 * FT + 0.01)).toBe(true);
  });
  it('keeps green wing bars at the threshold', () => {
    for (const kind of ['ALSF2', 'MALSR'] as const) expect(approachLamps(kind).filter(l => l.colour === 'green').length).toBeGreaterThanOrEqual(10);
  });
});

describe('runway lists', () => {
  it('give Fairbanks 2L a full Category II system and 20R a medium one, and Anchorage its own', () => {
    expect(endLights('FAI', '02L')?.approach).toBe('ALSF2');
    expect(endLights('FAI', '20R')?.approach).toBe('MALSR');
    expect(endLights('ANC', '07R')?.approach).toBe('ALSF2');
    expect(endLights('ANC', '15')?.approach).toBe('MALSF');
    expect(endLights('FAI', '02R')?.approach).toBeUndefined();
    // The facility data lists an approach system for one end of these runways only.
    expect(endLights('ANC', '25L')?.approach).toBeUndefined();
    expect(endLights('ANC', '25R')?.approach).toBeUndefined();
    expect(endLights('ANC', '33')?.approach).toBeUndefined();
    expect(endLights('ANC', '33')?.reil).toBe(true);
    expect(endLights('ANC', '15')?.reil).toBeUndefined();
  });
  it('have centreline lamps on the instrument runways only', () => {
    expect(hasCentreline('FAI', '02L/20R', 150)).toBe(true);
    expect(hasCentreline('FAI', '02R/20L', 75)).toBe(false);
    expect(hasCentreline('ANC', '07R/25L', 200)).toBe(true);
    expect(hasCentreline('MRI', '08/26', 100)).toBe(false);
  });
  it('put touchdown lamps in pairs of three-lamp bars every 100 ft out to 3000 ft', () => {
    const lamps = touchdownLamps(3400);
    expect(lamps.length).toBe(30 * 2 * 3);
    expect(Math.max(...lamps.map(l => l.m))).toBeCloseTo(3000 * FT, 6);
    expect(touchdownLamps(900).every(l => l.m < 450)).toBe(true);
  });
  it('spread threshold lamps across the whole width', () => {
    const xs = thresholdXs(45.7);
    expect(xs[0]).toBeCloseTo(-22.85, 6);
    expect(xs[xs.length - 1]).toBeCloseTo(22.85, 6);
    expect(xs[1] - xs[0]).toBeLessThan(3.2);
  });
});

describe('PAPI', () => {
  it('shows two red on the glide path, and follows the path of the runway', () => {
    expect(papiRedCount(3)).toBe(2);
    expect(papiRedCount(3.5, 3.5)).toBe(2);
    expect(papiRedCount(3.2, 3.2)).toBe(2);
    expect(papiRedCount(2.2)).toBe(4);
    expect(papiRedCount(3.9)).toBe(0);
  });
  it('has a two lamp form that shows one red on the path', () => {
    expect(papiRedCount(2.9, 3, 2)).toBe(1);
    expect(papiRedCount(3.1, 3, 2)).toBe(1);
    expect(papiRedCount(3.5, 3, 2)).toBe(0);
    expect(papiRedCount(2.5, 3, 2)).toBe(2);
  });
});

describe('aircraft strobes', () => {
  it('flash twice in quick succession, then wait', () => {
    let on = 0, edges = 0, last = false;
    for (let t = 0; t < 1200; t++) {
      const now = doubleFlash(t);
      if (now) on++;
      if (now && !last) edges++;
      last = now;
    }
    expect(edges).toBe(2);
    expect(on).toBeLessThan(200);
  });
});
