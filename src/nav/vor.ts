import { angleDiff, bearingTrue, distanceNm, wrap360, type LatLon } from './geo';

export interface Navaid extends LatLon {
  id: string; type: string; name: string; elevFt: number | null; freq: number | null;
  channel: string; declination: number | null; declinationYear: string; class: string;
  status: string; remarks: string[];
  /** Present for ILS localizers. */
  ils?: {
    airport: string; runway: string;
    /** Front course, degrees true. */
    course: number;
    glide?: LatLon & { elevFt: number; angle: number };
    dme?: LatLon;
    markers?: (LatLon & { type: string })[];
  };
}

export interface Position extends LatLon {
  altFt: number;
  /** Set when terrain can be checked: true if it hides the station. */
  blocked?: (station: Navaid) => boolean;
}

export interface Restriction { from: number; to: number; beyondNm: number; withinNm: number; belowFt: number }

/** Parse FAA remarks such as "VOR UNUSBL 121-131 BYD 40 NM; 097-105." */
export function parseRestrictions(remarks: string[], service: 'VOR' | 'DME'): Restriction[] {
  const out: Restriction[] = [];
  for (const remark of remarks) {
    const m = remark.match(new RegExp(`^${service} UNUSBL (.*)$`));
    if (!m) continue;
    for (const clause of m[1].split(';')) {
      const c = clause.trim().match(/^(\d{3})-(\d{3})(?: BYD (\d+) NM)?(?: WITHIN (\d+) NM)?(?: BLW (\d+) FT)?\.?$/);
      if (c) out.push({ from: +c[1], to: +c[2], beyondNm: +(c[3] ?? 0), withinNm: +(c[4] ?? Infinity), belowFt: +(c[5] ?? Infinity) });
    }
  }
  return out;
}

export function isRestricted(list: Restriction[], radial: number, nm: number, altFt: number): boolean {
  return list.some(r => wrap360(radial - r.from) <= wrap360(r.to - r.from) && nm > r.beyondNm && nm <= r.withinNm && altFt < r.belowFt);
}

/**
 * Approximate reception limit: radio horizon over flat ground, capped by station
 * class. Terrain is checked separately (see sight.ts).
 */
export function receptionRangeNm(station: Navaid, altFt: number): number {
  const above = Math.max(0, altFt - (station.elevFt ?? 0));
  const horizon = 1.23 * (Math.sqrt(above) + Math.sqrt(50));
  const cap = station.class.endsWith('T') ? 40 : station.class.endsWith('L') ? 70 : 130;
  return Math.min(horizon, cap);
}

/** Radial the aircraft is on: magnetic bearing FROM the station, using the station's declination. */
export function radialFrom(station: Navaid, pos: LatLon): number {
  return wrap360(bearingTrue(station, pos) - (station.declination ?? 0));
}

export const hasAzimuth = (s: Navaid) => s.type === 'VOR' || s.type === 'VORTAC' || s.type === 'VOR/DME';
export const hasDme = (s: Navaid) => s.type === 'VORTAC' || s.type === 'VOR/DME' || s.type === 'TACAN' || !!s.ils?.dme;

export interface VorReading {
  flag: 'TO' | 'FROM' | 'OFF' | 'LOC';
  /** -1 (full left) to +1 (full right). Positive means the course is to the right of an aircraft flying the OBS course. */
  needle: number;
  radial: number | null;
  /** Glide slope, -1 to +1; positive means fly up. Null when there is no glide slope signal. */
  glide?: number | null;
  /** A localizer read from behind its antenna. The needle then has reversed sensing and there is no glide slope. */
  back?: boolean;
}

const FULL_SCALE_DEG = 10;
const LOC_FULL_SCALE_DEG = 2.5, GLIDE_FULL_SCALE_DEG = 0.7, LOC_RANGE_NM = 18, GLIDE_RANGE_NM = 12;
/** A localizer's back beam is weaker, so it carries less far. */
const BACK_RANGE_NM = 10;
const CONE_HALF_ANGLE_DEG = 30;
const OFF: VorReading = { flag: 'OFF', needle: 0, radial: null };

/** Whether the station's signal, including its Morse identifier, can be heard. */
export const receives = (s: Navaid, pos: Position) => (s.ils ? readIls(s, pos).flag === 'LOC'
  : (hasAzimuth(s) || hasDme(s)) && distanceNm(s, pos) <= receptionRangeNm(s, pos.altFt) && !pos.blocked?.(s));

/** The localizer is only to be flown on its front course: the autopilot must not capture a back-course signal. */
export const isFrontLoc = (r: VorReading) => r.flag === 'LOC' && !r.back;

/**
 * Localizer and glide slope. Seen from the antenna at the far end of the runway, an aircraft on the
 * front course is on the reciprocal of the course. Behind the antenna it is on the course itself:
 * the back course, which has no glide slope and a shorter range. The needle there keeps its
 * geometry (it shows which side the front-course line is on for an aircraft flying the front
 * course heading), so it reads reversed to a pilot flying inbound towards the antenna.
 */
export function readIls(station: Navaid, pos: Position): VorReading {
  const ils = station.ils!;
  const nm = distanceNm(station, pos);
  const bearing = bearingTrue(station, pos);
  const front = angleDiff(bearing, ils.course + 180);
  if (nm <= LOC_RANGE_NM && Math.abs(front) <= 35 && !pos.blocked?.(station)) {
    let glide: number | null = null;
    if (ils.glide) {
      const out = distanceNm(ils.glide, pos);
      const angle = Math.atan2((pos.altFt - ils.glide.elevFt) / 6076.12, out) * 180 / Math.PI;
      const azimuth = angleDiff(bearingTrue(ils.glide, pos), ils.course + 180);
      if (out <= GLIDE_RANGE_NM && Math.abs(azimuth) <= 8 && angle > ils.glide.angle * 0.3) {
        glide = Math.max(-1, Math.min(1, (ils.glide.angle - angle) / GLIDE_FULL_SCALE_DEG));
      }
    }
    return { flag: 'LOC', needle: Math.max(-1, Math.min(1, front / LOC_FULL_SCALE_DEG)), radial: null, glide };
  }
  const back = angleDiff(bearing, ils.course);
  if (nm <= BACK_RANGE_NM && Math.abs(back) <= 35 && !pos.blocked?.(station)) {
    return { flag: 'LOC', needle: Math.max(-1, Math.min(1, -back / LOC_FULL_SCALE_DEG)), radial: null, glide: null, back: true };
  }
  return OFF;
}

export function readVor(station: Navaid | undefined, pos: Position, obs: number): VorReading {
  if (station?.ils) return readIls(station, pos);
  if (!station || !hasAzimuth(station)) return OFF;
  const nm = distanceNm(station, pos);
  if (nm > receptionRangeNm(station, pos.altFt) || pos.blocked?.(station)) return OFF;
  const radial = radialFrom(station, pos);
  if (isRestricted(parseRestrictions(station.remarks, 'VOR'), radial, nm, pos.altFt)) return OFF;
  // Cone of confusion above the station.
  const heightNm = Math.max(0, pos.altFt - (station.elevFt ?? 0)) / 6076.12;
  if (Math.atan2(nm, heightNm) * 180 / Math.PI < CONE_HALF_ANGLE_DEG) return OFF;

  const off = angleDiff(radial, obs);
  if (Math.abs(Math.abs(off) - 90) < 1) return { ...OFF, radial };
  const from = Math.abs(off) < 90;
  const error = from ? -off : angleDiff(radial, obs + 180);
  const needle = Math.max(-1, Math.min(1, error / FULL_SCALE_DEG));
  return { flag: from ? 'FROM' : 'TO', needle, radial };
}

/** Slant-range DME distance, or null when there is no usable signal. */
export function readDme(station: Navaid | undefined, pos: Position): number | null {
  if (!station || !hasDme(station)) return null;
  const nm = distanceNm(station.ils?.dme ?? station, pos);
  if (station.ils ? nm > LOC_RANGE_NM || pos.blocked?.(station) : nm > receptionRangeNm(station, pos.altFt) || pos.blocked?.(station)) return null;
  if (isRestricted(parseRestrictions(station.remarks, 'DME'), radialFrom(station, pos), nm, pos.altFt)) return null;
  return Math.hypot(nm, (pos.altFt - (station.elevFt ?? 0)) / 6076.12);
}

export type Marker = 'OM' | 'MM' | 'IM';

/**
 * The marker beacon overhead, if any. Its 75 MHz beam is a narrow fan straight up,
 * so it is heard for only a few seconds, whatever the radios are tuned to.
 */
export function markerOver(navaids: Navaid[], pos: Position): Marker | null {
  for (const station of navaids) {
    for (const marker of station.ils?.markers ?? []) {
      const height = pos.altFt - (station.elevFt ?? 0);
      // The fan spreads with height.
      if (height < 3000 && distanceNm(marker, pos) * 1852 < 60 + Math.max(0, height) * 0.15) return marker.type as Marker;
    }
  }
  return null;
}
