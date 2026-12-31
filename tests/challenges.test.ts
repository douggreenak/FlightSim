import { describe, expect, it } from 'vitest';
import airways from '../public/data/airways.json';
import data from '../public/data/navaids.json';
import { buildChallenges, type Aircraft, type Challenge } from '../src/challenges';
import { destination, distanceNm, wrap360 } from '../src/nav/geo';
import { morseText, morseTones } from '../src/nav/morse';
import { radialFrom, readVor, receives, type Navaid } from '../src/nav/vor';

const navaids: Navaid[] = data.navaids;
const station = (freq: number) => navaids.find(n => n.freq === freq && n.type.startsWith('VOR'))!;
const at = (c: Challenge): Aircraft => ({ lat: c.start.lat, lon: c.start.lon, altFt: c.start.altFt!, headingTrue: c.start.headingTrue });

describe('morse', () => {
  it('writes identifiers', () => expect(morseText('FAI')).toBe('..-. .- ..'));
  it('times marks and letter gaps', () => expect(morseTones('ET')).toEqual([[0, 1], [4, 3]]));
});

// Every random choice should give a playable challenge.
describe.each([0, 0.2, 0.4, 0.6, 0.8, 0.99])('challenges with random %f', r => {
  const list = buildChallenges(navaids, () => r);

  it('start with both stations in reception', () => {
    for (const c of list) for (const radio of c.radios) expect(receives(station(radio.freq), at(c)), c.title).toBe(true);
  });
  it('does not show the mystery station on NAV 2', () => expect(list[0].radios[1].freq).not.toBe(list[0].radios[0].freq));
  it('do not start already complete', () => {
    for (const c of buildChallenges(navaids, () => r)) if (c.fly) expect(c.fly(at(c), 1).done).toBe(false);
  });
});

describe('completing challenges', () => {
  const list = buildChallenges(navaids, () => 0);
  const [ident, radial, outbound, inbound, fix] = list;

  it('accepts the right station letters only', () => {
    expect(ident.answer!.check(' fai ', at(ident)).correct).toBe(true);
    expect(ident.answer!.check('ENN', at(ident)).correct).toBe(false);
  });
  it('accepts the current radial', () => {
    const now = at(radial), truth = radialFrom(station(radial.radios[0].freq), now);
    expect(radial.answer!.check(String(Math.round(truth)), now).correct).toBe(true);
    expect(radial.answer!.check(String(wrap360(truth + 20)), now).correct).toBe(false);
    expect(radial.answer!.check('', now).correct).toBe(false);
  });

  it.each([[outbound, 'FAI', 250, 250, 'FROM'], [inbound, 'ENN', 50, 230, 'TO']] as const)(
    'completes after a minute on course: %#', (challenge, id, onRadial, course, flag) => {
      const s = navaids.find(n => n.id === id && n.type.startsWith('VOR'))!;
      const now: Aircraft = {
        ...destination(s, onRadial + s.declination!, 15), altFt: 5500, headingTrue: course + 14.5,
      };
      expect(readVor(s, now, course).flag).toBe(flag);
      expect(challenge.fly!(now, 59).done).toBe(false);
      expect(challenge.fly!(now, 2).done).toBe(true);
    });

  it('counts the airway only when it has been followed', () => {
    const fai = navaids.find(n => n.id === 'FAI')!;
    const leg = airways.legs.find(l => l.airway === 'V444' && l.to === 'IMARE')!;
    const imare = { lat: leg.b[0], lon: leg.b[1] };
    const along = (nm: number): Aircraft => ({ ...destination(fai, 106.67 + fai.declination!, nm), altFt: 5500, headingTrue: 121 });
    expect(distanceNm(along(23.65), imare)).toBeLessThan(0.5);
    const flown = buildChallenges(navaids, () => 0)[6];
    expect(flown.fly!(along(23.65), 1).done).toBe(false); // Cutting straight there does not count.
    for (let nm = 5; nm < 23; nm++) flown.fly!(along(nm), 1);
    expect(flown.fly!({ ...along(23.65), ...imare }, 1).done).toBe(true);
  });
  it('completes at the fix, which both radios point to', () => {
    const [a, b] = fix.radios;
    const s = station(a.freq);
    const spot: Aircraft = { ...destination(s, a.obs + s.declination!, 18.6), altFt: 5500, headingTrue: 0 };
    expect(Math.abs(readVor(station(b.freq), spot, b.obs).needle)).toBeLessThan(0.1);
    expect(distanceNm(spot, at(fix))).toBeGreaterThan(5);
    expect(fix.fly!(spot, 1).done).toBe(true);
  });
});

describe('the crosswind challenge', () => {
  it.each([0.2, 0.8])('blows square across the radial (random %f)', r => {
    const wind = buildChallenges(navaids, () => r)[5].wind!;
    const off = Math.abs(((wind[0] - 214.5 + 540) % 360) - 180);
    expect(off).toBeGreaterThan(80);
    expect(off).toBeLessThan(100);
  });
});

describe('the map in challenges', () => {
  const list = buildChallenges(navaids, () => 0);
  it('is shut in the ones the map would answer, and allowed only for the airway', () => {
    expect(list.map(c => c.map)).toEqual(['hidden', 'hidden', 'hidden', 'hidden', 'hidden', 'hidden', 'allowed']);
  });
  it('is only recommended in a brief where it is allowed', () => {
    for (const c of list) if (c.map === 'hidden') expect(c.brief).not.toMatch(/\bmap\b/i);
    expect(list[6].brief).toMatch(/map \(M\)/);
  });
  it('opens the NAV 2 box for the challenge that reads two needles', () => {
    expect(list.filter(c => c.usesNav2).map(c => c.title)).toEqual([list[4].title]);
  });
});
