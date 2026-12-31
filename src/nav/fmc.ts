import { bearingTrue, distanceNm, wrap360, type LatLon } from './geo';
import type { Leg } from './airways';
import type { GpsData, Waypoint } from './gps';
import { EMPTY_LBS, PAYLOAD_LBS } from '../sim/vspeeds';

/**
 * The flight management computer's model: the route as the pilot edits it, the pilot's entries for
 * performance, and the rules for changing a route (direct-to, insert, delete, airways). It has no
 * screen: src/ui/cdu.ts draws pages from it. The route that is flown is the GPS route in nav/gps.ts,
 * so what the CDU shows, what the map and navigation display draw and what the autopilot follows
 * are always the same legs. The page ideas follow the 737-800 flight management computer of
 * FlightGear (zakalawe/737-800, GPL-2.0).
 */

/** One waypoint of the route. The roles mark the airports at either end and the point where a direct-to began. */
export interface Wpt extends Waypoint {
  role?: 'orig' | 'dest' | 'here';
  /** Airport code, for an airport or one of its runways. */
  airport?: string;
  /** Runway, when the point is a runway threshold. */
  rw?: string;
  /** The airway that was used to reach this fix. */
  via?: string;
  /** The ILS chosen for the arrival runway (its identifier in the navigation data). */
  ils?: string;
}

/** A route and the waypoint being flown to (an index into `wpts`). */
export interface Plan { wpts: Wpt[]; leg: number; /** A direct-to: the active leg is set by the plan, not carried over. */ direct?: boolean }

export interface FmcAirport {
  id: string; icao?: string; name: string; elevFt: number;
  runways: { id: string; surface?: string; ends: (LatLon & { id: string; elevFt: number | null })[] }[];
}

const FT_PER_NM = 6076.12;
const same = (a: LatLon, b: LatLon) => Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;

/** The airport's code as it is shown: ICAO where known. */
export const airportCode = (a: FmcAirport) => a.icao ?? a.id;

/** A point in the middle of the airport's runways. */
export function airportPoint(a: FmcAirport): LatLon {
  const ends = a.runways.flatMap(r => r.ends);
  return { lat: ends.reduce((s, e) => s + e.lat, 0) / ends.length, lon: ends.reduce((s, e) => s + e.lon, 0) / ends.length };
}

export interface RunwayEnd extends LatLon { id: string; lengthFt: number; /** The runway's other end, for the true course. */ other: LatLon; elevFt: number | null }

/** The runway ends of an airport that an aeroplane can use (no float plane lanes). */
export function runwayEnds(a: FmcAirport): RunwayEnd[] {
  return a.runways.filter(r => r.surface !== 'water' && r.ends.length === 2).flatMap(r =>
    [0, 1].map(i => ({ ...r.ends[i], lengthFt: Math.round(distanceNm(r.ends[0], r.ends[1]) * FT_PER_NM), other: r.ends[1 - i] })));
}

export function findAirport(list: FmcAirport[], code: string) {
  const c = code.toUpperCase();
  return list.find(a => a.icao === c || a.id === c);
}

export function nearestAirport(list: FmcAirport[], at: LatLon, withinNm: number) {
  let best: FmcAirport | undefined, near = withinNm;
  for (const a of list) {
    const d = distanceNm(at, airportPoint(a));
    if (d < near) [best, near] = [a, d];
  }
  return best;
}

/** The fixes along a Victor airway from one fix to another, not counting the first: null when the airway does not join them. */
export function airwayPath(legs: Leg[], airway: string, from: string, to: string): Wpt[] | null {
  const next = new Map<string, { id: string; lat: number; lon: number }[]>();
  const link = (a: string, b: string, p: [number, number]) => next.set(a, [...(next.get(a) ?? []), { id: b, lat: p[0], lon: p[1] }]);
  for (const l of legs) if (l.airway === airway) {
    link(l.from, l.to, l.b);
    link(l.to, l.from, l.a);
  }
  const before = new Map<string, { id: string; lat: number; lon: number } | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length && !before.has(to); i++) {
    for (const n of next.get(queue[i]) ?? []) {
      if (before.has(n.id)) continue;
      before.set(n.id, { id: queue[i], lat: n.lat, lon: n.lon });
      queue.push(n.id);
    }
  }
  if (!before.has(to) || from === to) return null;
  const out: Wpt[] = [];
  for (let id = to; id !== from;) {
    const b = before.get(id)!;
    // `b.lat/lon` is where `id` is, taken from the leg that reached it.
    out.unshift({ id, lat: b.lat, lon: b.lon, via: airway });
    id = b.id;
  }
  return out;
}

export const clonePlan = (p: Plan): Plan => ({ wpts: p.wpts.map(w => ({ ...w })), leg: p.leg, direct: p.direct });

/** Magnetic course, and distance in nautical miles, of the leg that ends at waypoint `i`. */
export function legInfo(plan: Plan, i: number, variation: number) {
  const a = plan.wpts[i - 1], b = plan.wpts[i];
  if (!a || !b) return null;
  return { course: wrap360(bearingTrue(a, b) - variation), nm: distanceNm(a, b) };
}

/** Where the route ends before a destination airport: the place new fixes go. */
export const endIndex = (plan: Plan) => (plan.wpts.at(-1)?.role === 'dest' ? plan.wpts.length - 1 : plan.wpts.length);

/** Direct to a fix: from here to the fix, then on along the rest of the route (if the fix is on it, skipping what lay between). */
export function directTo(plan: Plan, fix: Wpt, here: LatLon): Plan {
  const j = plan.wpts.findIndex((w, i) => i >= plan.leg && w.id === fix.id && same(w, fix));
  const rest = j >= 0 ? plan.wpts.slice(j) : [fix, ...plan.wpts.slice(plan.leg)];
  const passed = plan.wpts[0]?.role === 'orig' && plan.leg > 0 && j !== 0 ? [plan.wpts[0]] : [];
  const wpts = [...passed, { id: 'HERE', lat: here.lat, lon: here.lon, role: 'here' as const }, ...rest.map(w => ({ ...w }))];
  return { wpts, leg: passed.length + 1, direct: true };
}

/** Puts a fix before waypoint `i` (or at the end). Before the waypoint being flown to, it is a direct-to. */
export function insertAt(plan: Plan, i: number, fix: Wpt, here: LatLon): Plan {
  if (i <= plan.leg) {
    // At the first line it is a direct-to from here; a route with nothing to fly yet starts there.
    if (plan.wpts.length === 0) return { wpts: [{ id: 'HERE', lat: here.lat, lon: here.lon, role: 'here' }, fix], leg: 1, direct: true };
    if (plan.wpts.length === 1) return { wpts: [...plan.wpts, fix], leg: 1 };
    return directTo(plan, fix, here);
  }
  const wpts = plan.wpts.map(w => ({ ...w }));
  wpts.splice(Math.min(i, endIndex(plan)), 0, { ...fix });
  return { wpts, leg: plan.leg, direct: plan.direct };
}

/** Removes waypoint `i`, or says why not. */
export function deleteAt(plan: Plan, i: number): Plan | null {
  const w = plan.wpts[i];
  if (!w || i < plan.leg || w.role === 'here') return null;
  const wpts = plan.wpts.filter((_, k) => k !== i).map(x => ({ ...x }));
  return { wpts, leg: Math.min(plan.leg, Math.max(1, wpts.length - 1)), direct: plan.direct };
}

/** The route as VIA / TO pairs: runs of fixes along one airway are one line, other fixes are direct. */
export function viaLines(plan: Plan): { via: string; to: Wpt; members: Wpt[] }[] {
  const out: { via: string; to: Wpt; members: Wpt[] }[] = [];
  for (const w of plan.wpts) {
    if (w.role) continue;
    const last = out.at(-1);
    if (w.via && last && last.via === w.via) {
      last.to = w;
      last.members.push(w);
    } else out.push({ via: w.via ?? 'DIRECT', to: w, members: [w] });
  }
  return out;
}

/** What the computer is told each frame about the aircraft. */
export interface Snapshot {
  lat: number; lon: number; groundKts: number; altFt: number; headingMag: number;
  fuelLbs: number; weightLbs: number; variation: number; onGround: boolean;
  /** The GPS's reading of the leg being flown, or null with no route. */
  data: GpsData | null;
}

export interface FmcDeps {
  gps: { route: Waypoint[]; leg: number; set(points: Waypoint[], to?: number): void };
  /** A fix, station or airport by name. */
  find: (id: string) => LatLon | undefined;
  airports: FmcAirport[];
  /** ILS localizers from the navigation data. */
  ils: { id: string; freq: number | null; ils?: { airport: string; runway: string; course: number } }[];
  airways: Leg[];
  /** The date of the navigation data. */
  cycle: string;
  /** Called after a route is made active (the GPS box follows it). */
  onExecute?: () => void;
  /** Tunes NAV 1 to an ILS. */
  tuneIls?: (ils: { freq: number; course: number }) => void;
}

/** Pilot entries for performance. Null means not entered yet. */
export interface PerfEntries {
  zfw: number; reserves: number | null; costIndex: number | null; cruiseFt: number | null; flaps: number;
  v: { v1: number | null; vr: number | null; v2: number | null };
  derate: number; flightNo: string; vref: number | null; landFlaps: 30 | 40;
}

export function createFmc(deps: FmcDeps) {
  let draft: Plan | null = null, cache: Wpt[] = [];
  let snap: Snapshot = { lat: 0, lon: 0, groundKts: 0, altFt: 0, headingMag: 0, fuelLbs: 0, weightLbs: EMPTY_LBS + PAYLOAD_LBS, variation: 0, onGround: true, data: null };
  const perf: PerfEntries = {
    zfw: EMPTY_LBS + PAYLOAD_LBS, reserves: null, costIndex: null, cruiseFt: null, flaps: 5, v: { v1: null, vr: null, v2: null },
    derate: 0, flightNo: '', vref: null, landFlaps: 30,
  };
  /** An airway typed on the route page, waiting for the fix that ends it. */
  let viaPending: string | null = null;

  /** The route being flown: the GPS's, with the roles of its waypoints where this computer made it. */
  function active(): Plan {
    const r = deps.gps.route;
    const known = cache.length === r.length && cache.every((w, i) => w.id === r[i].id && same(w, r[i]));
    return { wpts: known ? cache.map(w => ({ ...w })) : r.map(w => ({ ...w })), leg: deps.gps.leg };
  }

  const fmc = {
    perf,
    deps,
    get snap() { return snap; },
    update(s: Snapshot) { snap = s; },
    get here(): LatLon { return snap; },
    /** The plan on show: the pending change if there is one. */
    plan(): Plan { return draft ?? active(); },
    get modified() { return !!draft; },
    get viaPending() { return viaPending; },
    set viaPending(v: string | null) { viaPending = v; },
    /** The route being flown, without the pending change. */
    active,
    /** The computer's idea of the gross weight, from the zero fuel weight entered and the fuel on board. */
    grossWeight: () => perf.zfw + Math.max(0, snap.fuelLbs),

    /** Applies a change to a copy of the route: returns a message when it is refused. */
    modify(change: (p: Plan) => Plan | string): string | null {
      const base = draft ?? active();
      const next = change(clonePlan(base));
      if (typeof next === 'string') return next;
      draft = next;
      return null;
    },
    erase() { draft = null; viaPending = null; },
    /** Makes the pending route the one that is flown. */
    execute(): boolean {
      if (!draft) return false;
      let leg = draft.leg;
      if (!draft.direct) {
        // The aircraft may have moved on while the change was made: keep flying to the same waypoint.
        const now = active(), to = now.wpts[now.leg];
        const k = to ? draft.wpts.findIndex((w, i) => i >= 1 && w.id === to.id && same(w, to)) : -1;
        if (k >= 1) leg = k;
      }
      deps.gps.set(draft.wpts.map(({ id, lat, lon }) => ({ id, lat, lon })), leg);
      cache = draft.wpts;
      draft = null;
      viaPending = null;
      deps.onExecute?.();
      return true;
    },

    /** Directly to a fix by name. */
    directTo(id: string): string | null {
      const p = deps.find(id);
      if (!p) return 'NOT IN DATA BASE';
      return fmc.modify(plan => directTo(plan, { id, ...p }, snap));
    },
    /** A fix typed on the legs page, before line `i` of the route. */
    insertFix(index: number, id: string): string | null {
      const p = deps.find(id);
      if (!p) return 'NOT IN DATA BASE';
      return fmc.modify(plan => insertAt(plan, index, { id, ...p }, snap));
    },
    deleteWpt(index: number): string | null {
      return fmc.modify(plan => deleteAt(plan, index) ?? 'INVALID DELETE');
    },
    /** A fix, or the end of the airway entered before it, typed on the route page. */
    appendFix(id: string): string | null {
      const via = viaPending;
      return fmc.modify(plan => {
        const at = endIndex(plan);
        if (!via) {
          const p = deps.find(id);
          if (!p) return 'NOT IN DATA BASE';
          plan.wpts.splice(at, 0, { id, ...p });
          return plan;
        }
        const from = plan.wpts[at - 1];
        if (!from) return 'ENTER FIRST FIX';
        const path = airwayPath(deps.airways, via, from.id, id);
        if (!path) return 'NOT ON AIRWAY';
        plan.wpts.splice(at, 0, ...path);
        viaPending = null;
        return plan;
      });
    },
    /** Removes a run of fixes (a line of the route page). */
    deleteMembers(members: Wpt[]): string | null {
      return fmc.modify(plan => {
        const gone = new Set(members.map(m => m.id + m.lat));
        const wpts = plan.wpts.filter((w, i) => i < plan.leg || !gone.has(w.id + w.lat));
        return { wpts, leg: Math.min(plan.leg, Math.max(1, wpts.length - 1)), direct: plan.direct };
      });
    },

    airport(code: string) { return findAirport(deps.airports, code); },
    origin(): FmcAirport | undefined {
      const w = fmc.plan().wpts[0];
      return w?.role === 'orig' ? fmc.airport(w.airport ?? w.id) : undefined;
    },
    destination(): FmcAirport | undefined {
      const w = fmc.plan().wpts.at(-1);
      return w?.role === 'dest' ? fmc.airport(w.airport ?? w.id) : undefined;
    },
    /** Sets the departure airport, or the arrival airport (clearing any runway chosen). */
    setAirport(which: 'orig' | 'dest', code: string): string | null {
      const a = fmc.airport(code);
      if (!a) return 'NOT IN DATA BASE';
      const point = { id: airportCode(a), ...airportPoint(a), role: which, airport: airportCode(a) } as Wpt;
      return fmc.modify(plan => {
        const w = plan.wpts;
        if (which === 'orig') {
          if (w[0]?.role === 'orig') w[0] = point;
          else {
            if (w.length >= 2) plan.leg += 1;
            w.unshift(point);
          }
        } else if (w.at(-1)?.role === 'dest') w[w.length - 1] = point;
        else w.push(point);
        // A route with only an airport at each end is flown direct.
        plan.leg = Math.max(1, Math.min(plan.leg, w.length - 1));
        return plan;
      });
    },
    /** Picks a runway at the departure or arrival airport: the route then starts or ends at its threshold. */
    setRunway(which: 'orig' | 'dest', rwId: string, ils?: string): string | null {
      const a = which === 'orig' ? fmc.origin() : fmc.destination();
      if (!a) return which === 'orig' ? 'ENTER ORIGIN' : 'ENTER DESTINATION';
      const end = runwayEnds(a).find(e => e.id === rwId.toUpperCase().replace(/^RW/, ''));
      if (!end) return 'NOT IN DATA BASE';
      return fmc.modify(plan => {
        const i = which === 'orig' ? 0 : plan.wpts.length - 1;
        plan.wpts[i] = { id: 'RW' + end.id, lat: end.lat, lon: end.lon, role: which, airport: airportCode(a), rw: end.id, ...(ils ? { ils } : {}) };
        return plan;
      });
    },
    /** The ILS localizers at an airport's runway. */
    ilsFor(a: FmcAirport, rw: string) {
      return deps.ils.filter(n => n.ils?.airport === a.id && n.ils.runway === rw);
    },
  };
  return fmc;
}

export type Fmc = ReturnType<typeof createFmc>;
