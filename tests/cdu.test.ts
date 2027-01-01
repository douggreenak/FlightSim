import { describe, expect, it } from 'vitest';
import airportData from '../public/data/airports.json';
import airwayData from '../public/data/airways.json';
import fixData from '../public/data/fixes.json';
import navData from '../public/data/navaids.json';
import { airwayPath, deleteAt, directTo, insertAt, viaLines, type Plan, type Wpt } from '../src/nav/fmc';
import { createFmc } from '../src/nav/fmc';
import { bearingTrue, distanceNm, wrap360 } from '../src/nav/geo';
import { createGps } from '../src/nav/gps';
import { createCdu, latLonText, parseAltitude, parseWeight, timeToGo, type Cdu } from '../src/ui/cdu';
import { keyFromEvent } from '../src/ui/cduKeys';
import { CDU_UNIT_X, KEYPAD_TEXTURE, KEY_CAPS, LSK_BAR, LSK_ROWS, cduKeyPlaces } from '../src/ui/cduModel';
import { keypadSize } from '../src/ui/cduKeypad';
import { vSpeeds } from '../src/sim/vspeeds';

const navaids = navData.navaids as { id: string; lat: number; lon: number; freq: number | null; ils?: { airport: string; runway: string; course: number } }[];
const airports = airportData.airports as unknown as Parameters<typeof createFmc>[0]['airports'];
const fixes = fixData.fixes as unknown as Record<string, [number, number]>;
const legs = airwayData.legs as Parameters<typeof airwayPath>[0];

/** Names as the simulator looks them up: stations, then airports, then fixes. */
function find(id: string) {
  const s = navaids.find(n => n.id === id && !n.ils);
  if (s) return s;
  const a = airports.find(x => x.id === id || x.icao === id);
  if (a) return a.runways[0].ends[0];
  const f = fixes[id];
  return f && { lat: f[0], lon: f[1] };
}

function setup(variation = 14) {
  const gps = createGps();
  const tuned: { freq: number; course: number }[] = [];
  let executed = 0;
  const fmc = createFmc({ gps, find, airports, ils: navaids as never, airways: legs, cycle: '24DEC26', onExecute: () => executed++, tuneIls: t => tuned.push(t) });
  fmc.update({ lat: 64.8, lon: -147.86, groundKts: 0, altFt: 440, headingMag: 0, fuelLbs: 20000, weightLbs: 147400, variation, onGround: true, data: null });
  const left = createCdu(fmc, 'rte', { read: () => [], set: () => undefined });
  return { gps, fmc, left, tuned, executed: () => executed };
}
const type = (c: Cdu, text: string) => [...text].forEach(ch => c.press(ch === ' ' ? 'SP' : ch));
const rowsOf = (c: Cdu) => c.screen().rows;

describe('airways', () => {
  it('walks an airway from fix to fix with the importer coordinates', () => {
    const path = airwayPath(legs, 'V301', 'FAI', 'BACMY')!;
    expect(path.map(p => p.id)).toEqual(['FIBEX', 'BACMY']);
    expect(path[1]).toMatchObject({ lat: 65.54043, lon: -146.13344, via: 'V301' });
  });
  it('walks it the other way, and refuses fixes that it does not join', () => {
    expect(airwayPath(legs, 'V301', 'BACMY', 'FAI')!.map(p => p.id)).toEqual(['FIBEX', 'FAI']);
    expect(airwayPath(legs, 'V301', 'FAI', 'ENN')).toBeNull();
    expect(airwayPath(legs, 'V999', 'FAI', 'BACMY')).toBeNull();
  });
});

describe('route changes', () => {
  const w = (id: string, lat: number, lon: number, extra: Partial<Wpt> = {}): Wpt => ({ id, lat, lon, ...extra });
  const plan: Plan = { wpts: [w('A', 64, -148), w('B', 64.5, -148), w('C', 65, -148), w('D', 65.5, -148)], leg: 1 };
  it('goes direct to a fix on the route, skipping what lies between, from here', () => {
    const p = directTo(plan, plan.wpts[2], { lat: 64.2, lon: -148 });
    expect(p.wpts.map(x => x.id)).toEqual(['HERE', 'C', 'D']);
    expect(p.leg).toBe(1);
  });
  it('goes direct to a fix off the route, then on to the waypoint that was being flown to', () => {
    const p = directTo(plan, w('X', 64.3, -147), { lat: 64.2, lon: -148 });
    expect(p.wpts.map(x => x.id)).toEqual(['HERE', 'X', 'B', 'C', 'D']);
  });
  it('keeps the origin through a direct-to', () => {
    const o: Plan = { wpts: [w('PAFA', 64.8, -147.8, { role: 'orig' }), ...plan.wpts.slice(1)], leg: 2 };
    const p = directTo(o, w('X', 1, 1), { lat: 64.2, lon: -148 });
    expect(p.wpts.map(x => x.id)).toEqual(['PAFA', 'HERE', 'X', 'C', 'D']);
    expect(p.leg).toBe(2);
  });
  it('inserts a later fix without changing the leg being flown, and deletes only what is ahead', () => {
    const p = insertAt(plan, 3, w('X', 65.2, -148), { lat: 0, lon: 0 });
    expect(p.wpts.map(x => x.id)).toEqual(['A', 'B', 'C', 'X', 'D']);
    expect(p.leg).toBe(1);
    expect(deleteAt(p, 0)).toBeNull();
    expect(deleteAt(p, 3)!.wpts.map(x => x.id)).toEqual(['A', 'B', 'C', 'D']);
  });
  it('groups airway fixes into one line', () => {
    const p: Plan = { wpts: [w('FAI', 1, 1), w('FIBEX', 2, 2, { via: 'V301' }), w('BACMY', 3, 3, { via: 'V301' }), w('ENN', 4, 4)], leg: 1 };
    expect(viaLines(p).map(l => [l.via, l.to.id])).toEqual([['DIRECT', 'FAI'], ['V301', 'BACMY'], ['DIRECT', 'ENN']]);
  });
});

describe('key entry', () => {
  it('maps computer keys', () => {
    expect(keyFromEvent('a')).toBe('A');
    expect(keyFromEvent(' ')).toBe('SP');
    expect(keyFromEvent('Backspace')).toBe('CLR');
    expect(keyFromEvent('F5')).toBeNull();
  });
  it('reads altitudes and weights as pilots type them', () => {
    expect(parseAltitude('FL240')).toBe(24000);
    expect(parseAltitude('240')).toBe(24000);
    expect(parseAltitude('24000')).toBe(24000);
    expect(parseAltitude('5')).toBeNull();
    expect(parseWeight('150.2', 80000, 200000)).toBe(150200);
    expect(parseWeight('15', 80000, 200000)).toBeNull();
  });
});

describe('control display unit', () => {
  it('writes positions in degrees and minutes', () => {
    expect(latLonText(64.8032, -147.885)).toBe('N64°48.2 W147°53.1');
    expect(latLonText(-33.9, 151.2)).toBe('S33°54.0 E151°12.0');
    expect(latLonText(64.99999, -147)).toBe('N65°00.0 W147°00.0');
  });
  it('gives the time to go, or dashes when stationary', () => {
    expect(timeToGo(100, 200)).toBe('00+30');
    expect(timeToGo(10, 5)).toBe('--+--');
  });

  it('builds a route on the route page, and flies it only after EXEC', () => {
    const { gps, left, executed } = setup();
    type(left, 'PAFA');
    left.press('L1');
    type(left, 'PANC');
    left.press('R1');
    let s = left.screen();
    expect(s.title).toBe('MOD RTE 1');
    expect(s.exec).toBe(true);
    expect(s.rows[0]).toMatchObject({ l: 'PAFA', r: 'PANC' });
    expect(gps.route).toHaveLength(0);
    left.press('EXEC');
    expect(executed()).toBe(1);
    expect(gps.route.map(p => p.id)).toEqual(['PAFA', 'PANC']);
    s = left.screen();
    expect(s.exec).toBe(false);
    expect(s.title).toBe('RTE 1');
  });

  it('refuses names that are not in the data, and keeps what was typed', () => {
    const { left, gps } = setup();
    type(left, 'ZZZZ');
    left.press('L1');
    expect(left.screen()).toMatchObject({ message: 'NOT IN DATA BASE', scratch: 'ZZZZ' });
    for (let i = 0; i < 5; i++) left.press('CLR');
    expect(left.screen().scratch).toBe('');
    expect(gps.route).toHaveLength(0);
  });

  it('expands an airway between two fixes and shows magnetic courses and distances that agree with the data', () => {
    const { gps, left, fmc } = setup(14);
    type(left, 'FAI');
    left.press('CLR');
    left.press('CLR');
    left.press('CLR');
    left.go('legs');
    // A route from nothing: a fix typed at the first line is a direct-to from here.
    type(left, 'FAI');
    left.press('L1');
    left.go('rte');
    left.press('NEXT');
    type(left, 'V301');
    left.press('L2');
    expect(left.screen().rows[1].l).toBe('V301');
    // The airway must start at a fix on the route: the direct-to put HERE and FAI there.
    type(left, 'BACMY');
    left.press('R2');
    const ids = fmc.plan().wpts.map(w => w.id);
    expect(ids).toEqual(['HERE', 'FAI', 'FIBEX', 'BACMY']);
    left.press('EXEC');
    expect(gps.route.map(p => p.id)).toEqual(['HERE', 'FAI', 'FIBEX', 'BACMY']);
    left.go('legs');
    const rows = rowsOf(left);
    // The first line is the waypoint being flown to, in magenta, with the leg's magnetic course.
    expect(rows[0]).toMatchObject({ l: 'FAI', lt: 'm' });
    const fibex = gps.route[2], fai = gps.route[1];
    expect(rows[1].l).toBe('FIBEX');
    expect(rows[1].ll).toBe(`${String(Math.round(wrap360(bearingTrue(fai, fibex) - 14)) || 360).padStart(3, '0')}°  ${distanceNm(fai, fibex).toFixed(1)}NM`);
    expect(rows[1].r).toBe('V301');
    expect(rows[3].l).toBe('-----');
  });

  it('refuses an airway that does not join the fixes', () => {
    const { left } = setup();
    left.go('legs');
    type(left, 'FAI');
    left.press('L1');
    left.go('rte');
    left.press('NEXT');
    type(left, 'V301');
    left.press('L2');
    type(left, 'ENN');
    left.press('R2');
    expect(left.screen().message).toBe('NOT ON AIRWAY');
  });

  it('copies a leg to the scratchpad, goes direct with it, and deletes with DEL', () => {
    const { gps, left, fmc } = setup();
    const at = (id: string) => ({ id, lat: find(id)!.lat, lon: find(id)!.lon });
    gps.set(['FAI', 'FIBEX', 'BACMY', 'DIFER', 'FYU'].map(at), 1);
    left.go('legs');
    expect(rowsOf(left).slice(0, 5).map(r => r.l)).toEqual(['FIBEX', 'BACMY', 'DIFER', 'FYU', '-----']);
    left.press('L3');
    expect(left.screen().scratch).toBe('DIFER');
    left.press('L1'); // DIFER into the first line: direct to DIFER, skipping what lies between
    expect(fmc.plan().wpts.map(w => w.id)).toEqual(['HERE', 'DIFER', 'FYU']);
    expect(left.screen().title).toBe('MOD RTE 1 LEGS');
    left.press('EXEC');
    expect(gps.route.map(p => p.id)).toEqual(['HERE', 'DIFER', 'FYU']);
    expect(gps.leg).toBe(1);
    // A fix off the route entered at the first line is flown to first, then the route goes on.
    type(left, 'BACMY');
    left.press('L1');
    expect(fmc.plan().wpts.map(w => w.id)).toEqual(['HERE', 'BACMY', 'DIFER', 'FYU']);
    left.press('L6'); // ERASE
    expect(fmc.modified).toBe(false);
    // Delete: DEL then the line.
    left.press('DEL');
    expect(left.screen().scratch).toBe('DELETE');
    left.press('L2');
    expect(fmc.plan().wpts.map(w => w.id)).toEqual(['HERE', 'DIFER']);
    left.press('L1');
    expect(left.screen().scratch).toBe('DIFER');
    left.press('R3');
    expect(left.screen().message).toBe('INVALID ENTRY');
  });

  it('keeps flying to the same waypoint when the aircraft sequences while a change is made', () => {
    const { gps, left, fmc } = setup();
    const at = (id: string) => ({ id, lat: find(id)!.lat, lon: find(id)!.lon });
    const route = ['FAI', 'FIBEX', 'BACMY', 'DIFER'].map(at);
    gps.set(route, 1);
    left.go('legs');
    type(left, 'FYU');
    left.press('L5'); // after DIFER
    expect(fmc.plan().wpts.map(w => w.id)).toEqual(['FAI', 'FIBEX', 'BACMY', 'DIFER', 'FYU']);
    gps.set(route, 2); // meanwhile the aircraft passes FIBEX
    left.press('EXEC');
    expect(gps.leg).toBe(2);
    expect(gps.route.map(p => p.id)).toEqual(['FAI', 'FIBEX', 'BACMY', 'DIFER', 'FYU']);
  });

  it('sets V-speeds from the weight and takes entries', () => {
    const { left, fmc } = setup();
    left.go('takeoff');
    const gw = 99400 + 28000 + 20000;
    expect(fmc.grossWeight()).toBe(gw);
    expect(left.screen().rows[0].r).toBe(`${vSpeeds(gw).v1}KT`);
    left.go('perf');
    type(left, '90.0');
    left.press('L3');
    expect(fmc.grossWeight()).toBe(110000);
    expect(left.screen().rows[2].l).toBe('90.0');
    type(left, 'FL350');
    left.press('R1');
    expect(left.screen().rows[0].r).toBe('FL350');
    type(left, '12');
    left.press('L3');
    expect(left.screen().message).toBe('INVALID ENTRY');
    for (let i = 0; i < 3; i++) left.press('CLR');
    left.go('takeoff');
    type(left, '141');
    left.press('R1');
    expect(left.screen().rows[0]).toMatchObject({ r: '141KT', rt: 'g' });
  });

  it('chooses a departure runway and an ILS, tunes NAV 1 and puts the threshold on the route', () => {
    // The aircraft's own magnetic variation (9) differs from the station's published declination (14): the course uses the station's, as the radios do.
    const { left, fmc, gps, tuned } = setup(9);
    type(left, 'PAFA');
    left.press('L1');
    type(left, 'PANC');
    left.press('R1');
    left.go('dep');
    const first = left.screen().rows[0].l!;
    expect(first.startsWith('<RW')).toBe(true);
    // Each runway shows its magnetic heading, from the runway ends in the data.
    const row = left.screen().rows[0];
    const e = airports.find(a => a.icao === 'PAFA')!.runways.flatMap(r => r.ends.map((x, i) => ({ ...x, other: r.ends[1 - i] }))).find(x => 'RW' + x.id === first.slice(1))!;
    expect(row.ll).toBe(`MAG ${String(Math.round(wrap360(bearingTrue(e, e.other) - 9)) || 360).padStart(3, '0')}°`);
    left.press('L1');
    expect(fmc.plan().wpts[0].id).toBe(first.slice(1));
    // The threshold is the data's own.
    const end = airports.find(a => a.icao === 'PAFA')!.runways.flatMap(r => r.ends).find(e => 'RW' + e.id === first.slice(1))!;
    expect(fmc.plan().wpts[0]).toMatchObject({ lat: end.lat, lon: end.lon });
    left.go('arr');
    const rows = rowsOf(left);
    const ilsRow = rows.findIndex(r => r.l === '<ILS07L');
    expect(ilsRow).toBeGreaterThanOrEqual(0);
    expect(rows[ilsRow].ll).toBe('109.90 / 076°');
    left.press('L' + (ilsRow + 1));
    expect(tuned).toEqual([{ freq: 109.9, course: wrap360(89.88 - 14) }]);
    expect(left.screen().rows[ilsRow].ll).toBe('109.90 / 076°');
    expect(fmc.plan().wpts.at(-1)).toMatchObject({ id: 'RW07L', rw: '07L', ils: 'I-TGN' });
    left.press('EXEC');
    expect(gps.route.map(p => p.id)).toEqual([first.slice(1), 'RW07L']);
  });

  it('shows progress to the active leg and the destination', () => {
    const { gps, left, fmc } = setup();
    gps.set([{ id: 'A', lat: 64.9, lon: -148 }, { id: 'B', lat: 65.1, lon: -148 }, { id: 'C', lat: 65.3, lon: -148 }], 1);
    const data = gps.update({ lat: 64.9, lon: -148 });
    fmc.update({ ...fmc.snap, groundKts: 240, data });
    left.go('prog');
    const rows = rowsOf(left);
    expect(rows[1]).toMatchObject({ ll: 'TO', l: 'B' });
    expect(rows[1].r).toBe('12NM 00+03');
    expect(rows[2].l).toBe('C');
    expect(rows[2].r).toBe('24NM 00+06');
  });

  it('gives the radial and distance from a fix, which VOR navigation can check', () => {
    const { left } = setup(14);
    left.go('fix');
    type(left, 'ENN');
    left.press('L1');
    const enn = find('ENN')!, here = { lat: 64.8, lon: -147.86 };
    const row = rowsOf(left)[1];
    expect(row.ll).toBe('RAD / DIS');
    expect(row.l).toBe(`${String(Math.round(wrap360(bearingTrue(enn, here) - 14)) || 360).padStart(3, '0')}° / ${distanceNm(enn, here).toFixed(1)}NM`);
    left.press('HOLD');
    expect(left.screen().message).toBe('NOT AVAILABLE');
  });

  it('the CRZ page gives the distance to go and where a 3 degree descent to the destination starts', () => {
    const { gps, left, fmc } = setup();
    type(left, 'PAFA');
    left.press('L1');
    type(left, 'PANC');
    left.press('R1');
    left.press('EXEC');
    const wp = gps.route;
    const data = gps.update({ lat: wp[0].lat, lon: wp[0].lon });
    fmc.update({ ...fmc.snap, groundKts: 300, altFt: 30000, data });
    left.press('CRZ');
    expect(left.screen().title).toBe('CRZ');
    type(left, 'FL350');
    left.press('L1');
    const rows = rowsOf(left);
    expect(rows[0].l).toBe('FL350');
    const total = wp.slice(1).reduce((s, w, i) => s + distanceNm(wp[i], w), 0);
    const anc = airports.find(a => a.icao === 'PANC')!;
    expect(rows[2].l).toBe(`${Math.round(total)}NM`);
    const down = ((30000 - anc.elevFt) / 1000) * 3;
    expect(rows[3].l).toBe(`${Math.round(total - down)}NM TO GO`);
    expect(rows[2].r).toBe(timeToGo(total, 300));
  });

  it('shows dashes with no route', () => {
    const { left } = setup();
    left.go('prog');
    expect(rowsOf(left)[1].l).toBe('------');
    expect(rowsOf(left)[1].r).toBe('---NM --+--');
  });
});

describe("the model's own keys", () => {
  const left = cduKeyPlaces(CDU_UNIT_X[0]), right = cduKeyPlaces(CDU_UNIT_X[1]);
  it('has every key of the keypad and the line select keys, each once', () => {
    const names = left.map(k => k.key);
    expect(new Set(names).size).toBe(names.length);
    for (const k of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789./', 'SP', 'DEL', 'CLR', 'INIT REF', 'RTE', 'LEGS', 'DEP ARR', 'PROG', 'EXEC', 'N1 LIMIT', 'PREV', 'NEXT', 'L1', 'L6', 'R1', 'R6']) expect(names).toContain(k);
  });
  it('puts the keys on the unit and the right unit a fixed distance across', () => {
    for (const k of left) {
      expect(k.at[0]).toBeGreaterThan(-0.26);
      expect(k.at[0]).toBeLessThan(-0.11);
      expect(k.at[2]).toBeGreaterThan(-0.72);
      expect(k.at[2]).toBeLessThan(-0.52);
    }
    right.forEach((k, i) => expect(k.at[0] - left[i].at[0]).toBeCloseTo(0.358, 6));
  });
  it('lays the letters out in rows from the front and the line keys down the sides', () => {
    const at = (key: string) => left.find(k => k.key === key)!.at;
    expect(at('B')[0]).toBeGreaterThan(at('A')[0]);
    expect(at('F')[2]).toBeGreaterThan(at('A')[2]);
    expect(at('L1')[0]).toBeLessThan(at('R1')[0]);
    expect(at('L6')[2]).toBeGreaterThan(at('L1')[2]);
  });
});

describe('the baked keypad', () => {
  it('draws every key once, whole inside its picture', () => {
    const names = KEY_CAPS.map(k => k.key);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBe(15 + 30 + 12);
    for (const k of KEY_CAPS) {
      const { w, h } = KEYPAD_TEXTURE[k.tex];
      expect(k.x - k.w / 2).toBeGreaterThanOrEqual(0);
      expect(k.x + k.w / 2).toBeLessThanOrEqual(w);
      expect(k.y - k.h / 2).toBeGreaterThanOrEqual(0);
      expect(k.y + k.h / 2).toBeLessThanOrEqual(h);
    }
  });
  it('keeps the caps apart', () => {
    for (const a of KEY_CAPS) for (const b of KEY_CAPS) {
      if (a === b || a.tex !== b.tex) continue;
      const apart = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
      expect(apart, `${a.key} and ${b.key}`).toBe(true);
    }
    for (let i = 1; i < LSK_ROWS.length; i++) expect(LSK_ROWS[i] - LSK_ROWS[i - 1]).toBeGreaterThan(LSK_BAR.h);
  });
  it('presses where it draws: the click target of a key is the middle of its cap', () => {
    const places = cduKeyPlaces(CDU_UNIT_X[0]);
    const at = (key: string) => places.find(p => p.key === key)!.at;
    const cap = (key: string) => KEY_CAPS.find(k => k.key === key)!;
    // Two letters on the same row are one cap pitch apart in the picture, 0.1121 m across 2048 pixels.
    const pitch = cap('B').x - cap('A').x;
    expect(at('B')[0] - at('A')[0]).toBeCloseTo((0.1121 * pitch) / 2048, 6);
  });
  it('scales to the size a tier allows and no more than the model picture', () => {
    expect(keypadSize(2, 1024)).toEqual([1024, 880]);
    expect(keypadSize(3, 1024)).toEqual([278, 1024]);
    expect(keypadSize(1, 4096)).toEqual([2048, 1146]);
  });
});
