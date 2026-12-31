import { angleDiff, bearingTrue, distanceNm, type LatLon } from './geo';
import type { VorReading } from './vor';

export interface Waypoint extends LatLon { id: string }

const R_NM = 3440.065, FULL_SCALE_NM = 1, SEQUENCE_NM = 0.4;
const rad = (d: number) => (d * Math.PI) / 180;

export interface GpsData {
  to: string; distanceNm: number;
  /** Desired track and bearing to the waypoint, degrees true. */
  track: number; bearing: number;
  /** Cross-track distance, positive when right of the line. */
  xtkNm: number;
}

/** Turns "fai enn" into waypoints, or names what it does not know. */
export function parseRoute(text: string, find: (id: string) => LatLon | undefined): Waypoint[] | string {
  const ids = text.trim().toUpperCase().split(/[\s,>]+/).filter(Boolean);
  const out: Waypoint[] = [];
  for (const id of ids) {
    const p = find(id);
    if (!p) return `Unknown waypoint ${id}`;
    out.push({ id, lat: p.lat, lon: p.lon });
  }
  return out;
}

/** A simple GPS navigator: direct-to, or a route flown leg by leg. */
export function createGps() {
  let route: Waypoint[] = [], leg = 1;

  return {
    get route() { return route; },
    /** One waypoint means direct from where you are; more are flown from the first. */
    load(points: Waypoint[], from: LatLon) {
      route = points.length === 1 ? [{ id: 'HERE', lat: from.lat, lon: from.lon }, points[0]] : points;
      leg = 1;
    },
    /** The waypoint the aircraft is flying to: an index into `route`, at least 1. */
    get leg() { return leg; },
    /** Replaces the whole route, flying to waypoint `to` (1 flies the first leg). Used by the flight management computer. */
    set(points: Waypoint[], to = 1) {
      route = points.map(p => ({ ...p }));
      leg = Math.max(1, Math.min(to, route.length - 1));
    },
    clear() { route = []; leg = 1; },
    update(pos: LatLon): GpsData | null {
      if (route.length < 2) return null;
      for (;;) {
        const a = route[leg - 1], b = route[leg];
        const track = bearingTrue(a, b), length = distanceNm(a, b), out = distanceNm(a, pos);
        const offset = rad(angleDiff(bearingTrue(a, pos), track));
        const xtk = Math.asin(Math.sin(out / R_NM) * Math.sin(offset)) * R_NM;
        const along = Math.acos(Math.min(1, Math.cos(out / R_NM) / Math.cos(xtk / R_NM))) * R_NM * (Math.cos(offset) < 0 ? -1 : 1);
        const distance = distanceNm(pos, b);
        // Go on to the next leg on reaching or passing the waypoint.
        if (leg < route.length - 1 && (distance < SEQUENCE_NM || along > length)) {
          leg++;
          continue;
        }
        return { to: b.id, distanceNm: distance, track, bearing: bearingTrue(pos, b), xtkNm: xtk };
      }
    },
  };
}

/** The GPS course shown on the needle, full scale one mile. */
export const gpsReading = (d: GpsData): VorReading => ({
  flag: Math.abs(angleDiff(d.bearing, d.track)) < 90 ? 'TO' : 'FROM',
  needle: Math.max(-1, Math.min(1, -d.xtkNm / FULL_SCALE_NM)),
  radial: null,
});
