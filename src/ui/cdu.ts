import { bearing3, bearingTrue, distanceNm, wrap360 } from '../nav/geo';
import { airportCode, legInfo, runwayEnds, viaLines, type Fmc, type FmcAirport, type Plan } from '../nav/fmc';
import { vSpeeds } from '../sim/vspeeds';

/**
 * The 737 control display units: a page framework over the flight management computer in nav/fmc.ts.
 * A page is a title, six rows of a small label over a value (left and right), a scratchpad and
 * a line select key beside each row. The page and key ideas follow the 737-800 CDU of FlightGear
 * (zakalawe/737-800, Systems/CDUPages, GPL-2.0); the pages and the code are this project's own.
 */

/** A latitude and longitude as a flight management computer writes them: N64°48.6 W147°51.6. */
export function latLonText(lat: number, lon: number) {
  const part = (v: number, plus: string, minus: string, digits: number) => {
    const a = Math.abs(v);
    let deg = Math.floor(a), min = Math.round((a - deg) * 600) / 10;
    if (min >= 60) { deg += 1; min = 0; }
    return `${v < 0 ? minus : plus}${String(deg).padStart(digits, '0')}°${min.toFixed(1).padStart(4, '0')}`;
  };
  return `${part(lat, 'N', 'S', 2)} ${part(lon, 'E', 'W', 3)}`;
}

/** Minutes to go as h+mm, or dashes when the aircraft is hardly moving. */
export function timeToGo(distanceNm: number, groundKts: number) {
  if (groundKts < 30) return '--+--';
  const minutes = Math.round((distanceNm / groundKts) * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}+${String(minutes % 60).padStart(2, '0')}`;
}

/** w white, m magenta (the leg being flown), g green (a chosen setting). */
export type Tone = 'w' | 'm' | 'g';

export interface CduRow { ll?: string; l?: string; rl?: string; r?: string; lt?: Tone; rt?: Tone }

/** What a unit's screen shows. */
export interface CduScreen { title: string; page: string; rows: CduRow[]; scratch: string; message: string; exec: boolean }

export type PageId = 'index' | 'ident' | 'pos' | 'perf' | 'takeoff' | 'approach' | 'n1' | 'rte' | 'legs' | 'depidx' | 'dep' | 'arr' | 'prog' | 'dirto' | 'navrad' | 'fix' | 'menu' | 'crz';

/** Radios the NAV RAD page can read and tune. */
export interface CduRadios {
  read: () => { freq: number; obs: number; id: string | null }[];
  set: (index: number, values: { freq?: number; obs?: number }) => void;
}

const BOX = (n: number) => '□'.repeat(n);
/** The magnetic course of a localizer: published with the station's own declination, as the radios and the map use it. */
const ilsCourse = (n: { ils?: { course: number }; declination?: number | null }, variation: number) => wrap360((n.ils?.course ?? 0) - (n.declination ?? variation));
const klb = (lbs: number) => (lbs / 1000).toFixed(1);
const alt = (ft: number) => (ft >= 18000 ? `FL${String(Math.round(ft / 100)).padStart(3, '0')}` : `${Math.round(ft)}`);
const deg = (v: number) => `${bearing3(v)}°`;
const ROWS = 5;

/** A cruise altitude as typed: FL240, 240 or 24000. */
export function parseAltitude(text: string): number | null {
  const m = /^(?:FL)?(\d{1,5})$/.exec(text);
  if (!m) return null;
  let v = Number(m[1]);
  if (text.startsWith('FL') || v < 1000) v *= 100;
  return v >= 1000 && v <= 41000 ? v : null;
}

/** Thousands of pounds as typed: 150.2 means 150,200 lb. */
export function parseWeight(text: string, lo: number, hi: number): number | null {
  if (!/^\d{1,3}(\.\d)?$/.test(text)) return null;
  const v = Number(text) * 1000;
  return v >= lo && v <= hi ? v : null;
}

const parseFreq = (t: string) => {
  const v = Number(t);
  return /^\d{3}(\.\d{1,2})?$/.test(t) && v >= 108 && v <= 117.95 ? Math.round(v * 20) / 20 : null;
};

/** The N1 limit choices on offer: take-off thrust and its two reductions. */
export const DERATES = ['TO', 'TO-1', 'TO-2'];

interface PageView {
  title: string;
  count: number;
  rows: CduRow[];
  /** A line select key was pressed with `text` in the scratchpad. A string is a message that refuses it. */
  select: (side: 'L' | 'R', row: number, text: string) => string | void;
}

export function createCdu(fmc: Fmc, start: PageId, radios?: CduRadios) {
  let page: PageId = start, index = 0, scratch = '', message = '', fixId = '';

  const go = (id: PageId, n = 0) => { page = id; index = n; };
  const variation = () => fmc.snap.variation;

  function build(): PageView {
    const { snap, perf } = fmc;
    const plan = fmc.plan();
    const modified = fmc.modified;
    const none = (): string => 'INVALID ENTRY';
    const back = (id: PageId, label: string): [CduRow, (side: 'L' | 'R', row: number) => boolean] => [
      { l: `<${label}` }, (side, row) => (side === 'L' && row === 6 ? (go(id), true) : false)];
    const [indexRow, indexKey] = back('index', 'INDEX');
    const view = (title: string, rows: CduRow[], select: PageView['select'], count = 1): PageView => ({ title, rows, select, count });
    const six = (rows: CduRow[], last: CduRow = indexRow): CduRow[] => [...rows, ...Array(Math.max(0, 5 - rows.length)).fill({}), last].slice(0, 6);
    /** The bottom row of pages that change the route: erase or activate the change. */
    const modRow = (otherLeft: CduRow, right: CduRow = {}): CduRow => (modified ? { l: '<ERASE', r: 'ACTIVATE>' } : { ...otherLeft, ...right });
    const modKey = (side: 'L' | 'R', row: number) => {
      if (row !== 6 || !modified) return false;
      if (side === 'L') fmc.erase();
      else fmc.execute();
      return true;
    };
    const gw = fmc.grossWeight();
    const v = vSpeeds(gw);
    const orig = fmc.origin(), dest = fmc.destination();
    const p0 = plan.wpts[0], pEnd = plan.wpts.at(-1);

    switch (page) {
      case 'index':
        return view('INIT/REF INDEX', six([{ l: '<IDENT' }, { l: '<POS' }, { l: '<PERF' }, { l: '<TAKEOFF' }, { l: '<APPROACH' }], { l: '<N1 LIMIT' }), (side, row) => {
          if (side !== 'L') return none();
          const to: PageId[] = ['ident', 'pos', 'perf', 'takeoff', 'approach', 'n1'];
          go(to[row - 1]);
        });

      case 'ident':
        return view('IDENT', six([{ ll: 'MODEL', l: '737-8 MAX' }, { ll: 'NAV DATA', l: fmc.deps.cycle }, { ll: 'SOURCE', l: 'FAA NASR' }]), (s, r) => { indexKey(s, r); });

      case 'pos':
        return view('POS REF', six([
          { ll: 'GPS POS', l: latLonText(snap.lat, snap.lon) },
          { ll: 'GS / HDG', l: `${Math.round(snap.groundKts)}KT / ${bearing3(snap.headingMag)}°` },
          { ll: 'ALTITUDE', l: `${Math.round(snap.altFt)}FT`, rl: 'MAG VAR', r: `${snap.variation >= 0 ? 'E' : 'W'}${Math.abs(snap.variation).toFixed(1)}°` },
          { ll: 'GROSS WT', l: klb(snap.weightLbs), rl: 'FUEL', r: klb(snap.fuelLbs) },
        ]), (s, r) => { indexKey(s, r); });

      case 'perf':
        return view('PERF INIT', six([
          { ll: 'GR WT', l: klb(gw), rl: 'CRZ ALT', r: perf.cruiseFt === null ? BOX(5) : alt(perf.cruiseFt) },
          { ll: 'FUEL', l: klb(snap.fuelLbs), rl: 'COST INDEX', r: perf.costIndex === null ? BOX(3) : String(perf.costIndex) },
          { ll: 'ZFW', l: klb(perf.zfw) },
          { ll: 'RESERVES', l: perf.reserves === null ? `${BOX(1)}.${BOX(1)}` : klb(perf.reserves) },
        ], { l: '<INDEX', r: 'THRUST LIM>' }), (side, row, text) => {
          if (row === 6) return side === 'L' ? go('index') : go('n1');
          const clear = text === 'DELETE';
          if (side === 'L' && row === 3) {
            const w = parseWeight(text, 80000, 200000);
            if (w === null) return none();
            perf.zfw = w;
          } else if (side === 'L' && row === 4) {
            if (clear) perf.reserves = null;
            else {
              const w = parseWeight(text, 0, 40000);
              if (w === null) return none();
              perf.reserves = w;
            }
          } else if (side === 'R' && row === 1) {
            const a = clear ? null : parseAltitude(text);
            if (!clear && a === null) return none();
            perf.cruiseFt = a;
          } else if (side === 'R' && row === 2) {
            const ci = Number(text);
            if (!clear && !(/^\d{1,3}$/.test(text) && ci <= 500)) return none();
            perf.costIndex = clear ? null : ci;
          } else return none();
        });

      case 'takeoff': {
        const shown = { v1: perf.v.v1 ?? v.v1, vr: perf.v.vr ?? v.vr, v2: perf.v.v2 ?? v.v2 };
        const tone = (k: 'v1' | 'vr' | 'v2'): Tone => (perf.v[k] === null ? 'w' : 'g');
        return view('TAKEOFF REF', six([
          { ll: 'FLAPS', l: `${perf.flaps}°`, rl: 'V1', r: `${shown.v1}KT`, rt: tone('v1') },
          { ll: 'THRUST', l: DERATES[perf.derate], rl: 'VR', r: `${shown.vr}KT`, rt: tone('vr') },
          { ll: 'GR WT', l: klb(gw), rl: 'V2', r: `${shown.v2}KT`, rt: tone('v2') },
          { ll: 'RUNWAY', l: orig && p0?.rw ? `RW${p0.rw}` : '-----', rl: 'LENGTH', r: orig && p0?.rw ? `${runwayEnds(orig).find(e => e.id === p0.rw)?.lengthFt ?? 0}FT` : '-----' },
        ], { l: '<INDEX', r: 'THRUST LIM>' }), (side, row, text) => {
          if (row === 6) return side === 'L' ? go('index') : go('n1');
          if (side === 'L' && row === 1) {
            if (!['1', '5', '15'].includes(text)) return none();
            perf.flaps = Number(text);
          } else if (side === 'L' && row === 2) go('n1');
          else if (side === 'R' && row <= 3) {
            const key = (['v1', 'vr', 'v2'] as const)[row - 1];
            if (text === 'DELETE') perf.v[key] = null;
            else {
              const n = Number(text);
              if (!/^\d{2,3}$/.test(text) || n < 80 || n > 200) return none();
              perf.v[key] = n;
            }
          } else return none();
        });
      }

      case 'approach': {
        const w = destRunway(fmc, dest, pEnd?.rw);
        return view('APPROACH REF', six([
          { ll: 'GROSS WT', l: klb(gw), rl: 'LANDING RWY', r: w ? `RW${w.id}` : '-----' },
          { ll: 'FLAPS 30', l: `VREF ${v.vref30}KT`, lt: perf.landFlaps === 30 ? 'g' : 'w', rl: 'LENGTH', r: w ? `${w.lengthFt}FT` : '-----' },
          { ll: 'FLAPS 40', l: `VREF ${v.vref40}KT`, lt: perf.landFlaps === 40 ? 'g' : 'w' },
          { ll: 'SELECTED', l: `FLAPS ${perf.landFlaps}`, rl: 'ILS', r: pEnd?.ils ? pEnd.ils.replace(/^I-/, '') : '-----' },
        ], { l: '<INDEX', r: 'ARR>' }), (side, row) => {
          if (row === 6) return side === 'L' ? go('index') : go('arr');
          if (side === 'L' && (row === 2 || row === 3)) perf.landFlaps = row === 2 ? 30 : 40;
          else return none();
        });
      }

      case 'n1':
        return view('N1 LIMIT', six(DERATES.map((name, i) => ({ ll: i === 0 ? 'TAKEOFF THRUST' : '', l: `<${name}`, r: perf.derate === i ? '<SEL>' : '', rt: 'g' as Tone })),
          { l: '<INDEX', r: 'TAKEOFF>' }), (side, row) => {
          if (row === 6) return side === 'L' ? go('index') : go('takeoff');
          if (side === 'L' && row <= 3) perf.derate = row - 1;
          else return none();
        });

      case 'rte': {
        const lines = viaLines(plan);
        const count = 1 + Math.max(1, Math.ceil((lines.length + 1) / ROWS));
        const foot = modRow({ l: '<INDEX' }, { r: 'LEGS>' });
        const footKey = (side: 'L' | 'R', row: number) => {
          if (modKey(side, row)) return true;
          if (row === 6 && !modified) { go(side === 'L' ? 'index' : 'legs'); return true; }
          return false;
        };
        if (index === 0) {
          const total = plan.wpts.reduce((s, w, i) => (i ? s + distanceNm(plan.wpts[i - 1], w) : 0), 0);
          return view(`${modified ? 'MOD ' : ''}RTE 1`, six([
            { ll: 'ORIGIN', l: orig ? airportCode(orig) : BOX(4), rl: 'DEST', r: dest ? airportCode(dest) : BOX(4) },
            { ll: 'RUNWAY', l: p0?.role === 'orig' && p0.rw ? `RW${p0.rw}` : '-----', rl: 'FLT NO', r: perf.flightNo || '--------' },
            { rl: plan.wpts.length > 1 ? 'DISTANCE' : '', r: plan.wpts.length > 1 ? `${Math.round(total)}NM` : '' },
          ], foot), (side, row, text) => {
            if (footKey(side, row)) return;
            if (row === 1) {
              let code = text;
              if (!code && side === 'L' && !orig) code = nearestCode(fmc) ?? '';
              if (!code) return none();
              return fmc.setAirport(side === 'L' ? 'orig' : 'dest', code) ?? undefined;
            }
            if (row === 2 && side === 'L') return text ? fmc.setRunway('orig', text) ?? undefined : none();
            if (row === 2 && side === 'R') {
              if (!/^[A-Z0-9]{1,8}$/.test(text) && text !== 'DELETE') return none();
              perf.flightNo = text === 'DELETE' ? '' : text;
              return;
            }
            return none();
          }, count);
        }
        const first = (index - 1) * ROWS;
        const rows: CduRow[] = [];
        for (let k = 0; k < ROWS; k++) {
          const line = lines[first + k];
          const labels = k === 0 ? { ll: 'VIA', rl: 'TO' } : {};
          if (line) rows.push({ ...labels, l: line.via, r: line.to.id });
          else if (first + k === lines.length) rows.push({ ...labels, l: fmc.viaPending ?? BOX(5), r: BOX(5) });
          else rows.push({ ...labels });
        }
        return view(`${modified ? 'MOD ' : ''}RTE 1`, six(rows, foot), (side, row, text) => {
          if (footKey(side, row)) return;
          const at = first + row - 1, line = lines[at];
          if (row > ROWS || at > lines.length) return none();
          if (!line) {
            if (!text) return none();
            if (side === 'L') {
              if (!fmc.deps.airways.some(l => l.airway === text)) return 'NOT IN DATA BASE';
              fmc.viaPending = text;
              return;
            }
            return fmc.appendFix(text) ?? undefined;
          }
          if (text === 'DELETE') return fmc.deleteMembers(line.members) ?? undefined;
          if (!text && side === 'R') { scratch = line.to.id; return 'keep' as string; }
          return none();
        }, count);
      }

      case 'legs': {
        const legs = plan.wpts.slice(plan.leg);
        const count = Math.max(1, Math.ceil((legs.length + 1) / ROWS));
        const first = (Math.min(index, count - 1)) * ROWS;
        const rows: CduRow[] = [];
        for (let k = 0; k < ROWS; k++) {
          const w = legs[first + k];
          if (!w) {
            rows.push(first + k === legs.length ? { l: '-----' } : {});
            continue;
          }
          const i = plan.leg + first + k, info = legInfo(plan, i, variation());
          // The leg being flown shows the distance still to go.
          const nm = i === plan.leg && !modified && snap.data ? snap.data.distanceNm : info?.nm;
          rows.push({
            ll: info ? `${deg(info.course)}  ${nm! >= 100 ? Math.round(nm!) : nm!.toFixed(1)}NM` : '', l: w.id, lt: i === plan.leg ? 'm' : 'w', rl: '', r: w.via ?? '',
          });
        }
        const foot = modified ? { l: '<ERASE', r: 'ACTIVATE>' } : { l: '<RTE', r: 'PROG>' };
        return view(`${modified ? 'MOD' : 'ACT'} RTE 1 LEGS`, six(rows, foot), (side, row, text) => {
          if (row === 6) {
            if (modified) return modKey(side, row) ? undefined : none();
            return go(side === 'L' ? 'rte' : 'prog');
          }
          if (side === 'R') return none();
          const i = plan.leg + first + row - 1, w = plan.wpts[i];
          if (text === 'DELETE') return fmc.deleteWpt(i) ?? undefined;
          if (text) return fmc.insertFix(i, text) ?? undefined;
          if (w && w.role !== 'here') { scratch = w.id; return 'keep'; }
          return none();
        }, count);
      }

      case 'dirto': {
        const ahead = plan.wpts.slice(plan.leg).filter(w => w.role !== 'here');
        const rows: CduRow[] = [{ ll: 'DIRECT TO', l: BOX(5) }, ...ahead.slice(0, 4).map((w, i) => ({ ll: i === 0 ? 'ROUTE' : '', l: w.id }))];
        return view('DIR TO', six(rows, { l: '<ERASE', r: 'ACTIVATE>' }), (side, row, text) => {
          if (row === 6) return modKey(side, row) ? undefined : none();
          if (side !== 'L') return none();
          const id = row === 1 ? text : ahead[row - 2]?.id;
          if (!id) return none();
          const bad = fmc.directTo(id);
          if (!bad) {
            scratch = '';
            go('legs');
          }
          return bad ?? undefined;
        });
      }

      case 'depidx':
        return view('DEP/ARR INDEX', six([{ ll: orig ? airportCode(orig) : '', l: '<DEP', rl: dest ? airportCode(dest) : '', r: 'ARR>' }]), (side, row) => {
          if (row === 6) return go('index');
          if (row !== 1) return none();
          const a = side === 'L' ? orig : dest;
          if (!a) return 'ENTER ' + (side === 'L' ? 'ORIGIN' : 'DESTINATION');
          go(side === 'L' ? 'dep' : 'arr');
        });

      case 'dep': {
        const ends = orig ? runwayEnds(orig) : [];
        const count = Math.max(1, Math.ceil(ends.length / ROWS));
        const first = Math.min(index, count - 1) * ROWS;
        const rows = ends.slice(first, first + ROWS).map((e, k): CduRow => ({
          ll: `MAG ${deg(wrap360(bearingTrue(e, e.other) - variation()))}`, l: `<RW${e.id}`, r: p0?.rw === e.id ? '<SEL>' : `${e.lengthFt}FT`, rt: p0?.rw === e.id ? 'g' : 'w',
        }));
        if (rows[0] && first === 0) rows[0].rl = 'SIDS';
        return view(`${orig ? airportCode(orig) : ''} DEPARTURES`, six(rows, modRow({ l: '<DEP/ARR' }, { r: 'ROUTE>' })), (side, row) => {
          if (row === 6) {
            if (modified) return modKey(side, row) ? undefined : none();
            return go(side === 'L' ? 'depidx' : 'rte');
          }
          const e = ends[first + row - 1];
          if (side === 'L' && e) return fmc.setRunway('orig', e.id) ?? undefined;
          return none();
        }, count);
      }

      case 'arr': {
        const ends = dest ? runwayEnds(dest) : [];
        const ils = dest ? fmc.deps.ils.filter(n => n.ils?.airport === dest.id && n.freq !== null) : [];
        const count = Math.max(1, Math.ceil(Math.max(ends.length, ils.length) / ROWS));
        const first = Math.min(index, count - 1) * ROWS;
        const rows: CduRow[] = [];
        for (let k = 0; k < ROWS; k++) {
          const n = ils[first + k], e = ends[first + k];
          rows.push({
            ll: n ? `${n.freq!.toFixed(2)} / ${bearing3(ilsCourse(n, variation()))}°` : '', l: n ? `<ILS${n.ils!.runway}` : '', lt: n && pEnd?.ils === n.id ? 'g' : 'w',
            rl: e ? `${e.lengthFt}FT` : '', r: e ? `RW${e.id}${pEnd?.rw === e.id && !pEnd.ils ? ' <SEL>' : '>'}` : '',
          });
        }
        return view(`${dest ? airportCode(dest) : ''} ARRIVALS`, six(rows, modRow({ l: '<DEP/ARR' }, { r: 'APPROACH>' })), (side, row) => {
          if (row === 6) {
            if (modified) return modKey(side, row) ? undefined : none();
            return go(side === 'L' ? 'depidx' : 'approach');
          }
          const k = first + row - 1;
          if (side === 'L') {
            const n = ils[k];
            if (!n) return none();
            const bad = fmc.setRunway('dest', n.ils!.runway, n.id);
            if (!bad) fmc.deps.tuneIls?.({ freq: n.freq!, course: ilsCourse(n, variation()) });
            return bad ?? undefined;
          }
          return ends[k] ? fmc.setRunway('dest', ends[k].id) ?? undefined : none();
        }, count);
      }

      case 'prog': {
        const d = snap.data, wp = plan.wpts, i = plan.leg;
        const prev = wp[i - 1], to = wp[i], next = wp[i + 1], last = wp.at(-1);
        // Distances to go: to the next waypoint, then along the legs after it.
        const along = (upTo: number) => {
          let nm = d?.distanceNm ?? 0;
          for (let k = i + 1; k <= upTo && k < wp.length; k++) nm += distanceNm(wp[k - 1], wp[k]);
          return nm;
        };
        const dtg = (upTo: number) => (d && !modified ? `${Math.round(along(upTo))}NM ${timeToGo(along(upTo), snap.groundKts)}` : '---NM --+--');
        const xtk = d ? `${d.xtkNm > 0 ? 'R' : 'L'}${Math.abs(d.xtkNm).toFixed(2)}NM` : '---';
        return view('PROGRESS', six([
          { ll: 'LAST', l: prev ? (prev.role === 'here' ? 'PPOS' : prev.id) : '------', rl: 'ALT', r: `${Math.round(snap.altFt)}FT` },
          { ll: 'TO', l: to?.id ?? '------', lt: 'm', rl: 'DTG  ETE', r: to ? dtg(i) : '---NM --+--' },
          { ll: 'NEXT', l: next?.id ?? '------', rl: 'DTG  ETE', r: next ? dtg(i + 1) : '---NM --+--' },
          { ll: 'DEST', l: last && last.role === 'dest' ? last.id : '------', rl: 'DTG  ETE', r: last?.role === 'dest' ? dtg(wp.length - 1) : '---NM --+--' },
          { ll: 'XTK ERROR', l: xtk, rl: 'DTK', r: d ? deg(d.track - variation()) : '---°' },
        ], { ll: 'GS', l: `${Math.round(snap.groundKts)}KT`, rl: 'FUEL', r: klb(snap.fuelLbs) }), () => none());
      }

      case 'crz': {
        // The route's own numbers: where to start down on a 3 degree path (about 3 NM for every 1000 ft), and what is left to fly.
        const wp = plan.wpts, d = snap.data;
        let togo: number | null = null;
        if (d && !modified && wp.length > 1) {
          togo = d.distanceNm;
          for (let k = plan.leg + 1; k < wp.length; k++) togo += distanceNm(wp[k - 1], wp[k]);
        }
        const destElev = dest?.elevFt ?? null;
        const down = destElev === null ? null : (Math.max(0, snap.altFt - destElev) / 1000) * 3;
        const top = togo !== null && down !== null ? togo - down : null;
        return view('CRZ', six([
          { ll: 'CRZ ALT', l: perf.cruiseFt === null ? BOX(5) : alt(perf.cruiseFt), rl: 'ALTITUDE', r: `${Math.round(snap.altFt)}FT` },
          { ll: 'DEST', l: dest ? airportCode(dest) : '----', rl: 'DEST ELEV', r: destElev === null ? '-----' : `${Math.round(destElev)}FT` },
          { ll: 'TO GO', l: togo === null ? '---NM' : `${Math.round(togo)}NM`, rl: 'ETE', r: togo === null ? '--+--' : timeToGo(togo, snap.groundKts) },
          { ll: 'T/D', l: top === null ? '---NM' : top > 0 ? `${Math.round(top)}NM TO GO` : 'DESCEND NOW', rl: 'PATH', r: '3.0°' },
        ]), (side, row, text) => {
          if (row === 6) return side === 'L' ? go('index') : none();
          if (side === 'L' && row === 1) {
            const a = text === 'DELETE' ? null : parseAltitude(text);
            if (text !== 'DELETE' && a === null) return none();
            perf.cruiseFt = a;
          } else return none();
        });
      }

      case 'fix': {
        const at = fixId ? fmc.deps.find(fixId) : undefined;
        const radial = at ? wrap360(bearingTrue(at, snap) - variation()) : 0;
        return view('FIX INFO', six(at ? [
          { ll: 'FIX', l: fixId },
          { ll: 'RAD / DIS', l: `${bearing3(radial)}° / ${distanceNm(at, snap).toFixed(1)}NM` },
          { ll: 'BRG TO FIX', l: deg(wrap360(bearingTrue(snap, at) - variation())) },
          { ll: 'FIX POSITION', l: latLonText(at.lat, at.lon) },
        ] : [{ ll: 'FIX', l: BOX(5) }]), (side, row, text) => {
          if (row === 6) return side === 'L' ? go('index') : none();
          if (row !== 1 || side !== 'L') return none();
          if (text === 'DELETE') {
            fixId = '';
            return;
          }
          if (!text) return none();
          if (!fmc.deps.find(text)) return 'NOT IN DATA BASE';
          fixId = text;
        });
      }

      case 'menu':
        return view('MENU', six([{ l: '<INIT REF' }, { l: '<DIR TO' }, { l: '<NAV RAD' }, { l: '<FIX INFO' }], { l: '<LEGS' }), (side, row) => {
          if (side !== 'L') return none();
          const to: PageId[] = ['index', 'dirto', 'navrad', 'fix'];
          if (row === 6) return go('legs');
          if (!to[row - 1]) return none();
          go(to[row - 1]);
        });

      case 'navrad': {
        const r = radios?.read() ?? [];
        return view('NAV RAD', six([
          { ll: 'VOR L', l: r[0] ? r[0].freq.toFixed(2) : '---.--', rl: 'VOR R', r: r[1] ? r[1].freq.toFixed(2) : '---.--' },
          { ll: 'IDENT', l: r[0]?.id ?? '---', rl: 'IDENT', r: r[1]?.id ?? '---' },
          { ll: 'CRS', l: r[0] ? bearing3(r[0].obs) + '°' : '---°', rl: 'CRS', r: r[1] ? bearing3(r[1].obs) + '°' : '---°' },
        ]), (side, row, text) => {
          if (row === 6) return side === 'L' ? go('index') : none();
          const which = side === 'L' ? 0 : 1;
          if (row === 1) {
            const f = parseFreq(text);
            if (f === null) return none();
            radios?.set(which, { freq: f });
          } else if (row === 3) {
            if (!/^\d{1,3}$/.test(text) || Number(text) > 360) return none();
            radios?.set(which, { obs: Number(text) % 360 });
          } else return none();
        });
      }
    }
  }

  function press(key: string) {
    if (/^[A-Z0-9./-]$/.test(key)) {
      message = '';
      if (scratch.length < 24 && scratch !== 'DELETE') scratch += key;
      return;
    }
    switch (key) {
      case 'SP': message = ''; if (scratch.length < 24) scratch += ' '; return;
      case 'CLR':
        if (message) message = '';
        else scratch = scratch === 'DELETE' ? '' : scratch.slice(0, -1);
        return;
      case 'DEL': message = ''; if (!scratch) scratch = 'DELETE'; return;
      case 'EXEC': if (fmc.modified) fmc.execute(); return;
      case 'INIT REF': return go('index');
      case 'RTE': return go('rte');
      case 'DEP ARR': return go('depidx');
      case 'LEGS': return go('legs');
      case 'PROG': return go('prog');
      case 'DIR INTC': return go('dirto');
      case 'N1 LIMIT': return go('n1');
      case 'NAV RAD': return go('navrad');
      case 'FIX': return go('fix');
      case 'MENU': return go('menu');
      case 'CLB': case 'DES': case 'CRZ': return go('crz');
      case 'HOLD': message = 'NOT AVAILABLE'; return;
      case 'PREV': case 'NEXT': {
        const view = build();
        index = Math.max(0, Math.min(view.count - 1, index + (key === 'NEXT' ? 1 : -1)));
        return;
      }
    }
    const m = /^([LR])([1-6])$/.exec(key);
    if (!m) return;
    const view = build(), text = scratch.trim();
    const was = page + index;
    const result = view.select(m[1] as 'L' | 'R', Number(m[2]), text);
    if (typeof result === 'string' && result !== 'keep') message = result;
    else if (result !== 'keep' && page + index === was) {
      // The entry was taken.
      scratch = '';
      message = '';
    }
  }

  return {
    press,
    get page() { return page; },
    go,
    /** What the screen shows now. */
    screen(): CduScreen {
      const view = build();
      index = Math.min(index, view.count - 1);
      return {
        title: view.title, page: view.count > 1 ? `${index + 1}/${view.count}` : '', rows: view.rows.slice(0, 6),
        scratch, message, exec: fmc.modified,
      };
    },
  };
}

export type Cdu = ReturnType<typeof createCdu>;

function nearestCode(fmc: Fmc): string | null {
  const a = fmc.deps.airports.reduce<{ a: FmcAirport; d: number } | null>((best, a) => {
    const w = runwayEnds(a)[0];
    if (!w) return best;
    const d = distanceNm(fmc.snap, w);
    return d < 5 && (!best || d < best.d) ? { a, d } : best;
  }, null);
  return a ? airportCode(a.a) : null;
}

function destRunway(fmc: Fmc, dest: FmcAirport | undefined, rw: string | undefined) {
  return dest && rw ? runwayEnds(dest).find(e => e.id === rw) : undefined;
}

export type { Plan };
