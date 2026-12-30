import { bearingTrue, distanceNm, wrap360 } from './geo';
import type { Navaid, Position } from './vor';

/** Low-frequency beacons follow the ground, so only distance limits them here. */
const RANGE_NM = 50;

export const isNdb = (s: Navaid) => s.type.startsWith('NDB');
export const hearsNdb = (s: Navaid, pos: Position) => isNdb(s) && distanceNm(s, pos) <= RANGE_NM;

/** Direction of the beacon relative to the nose, or null when there is no signal. */
export function readAdf(station: Navaid | undefined, pos: Position, headingTrue: number): number | null {
  if (!station || !hearsNdb(station, pos)) return null;
  return wrap360(bearingTrue(pos, station) - headingTrue);
}
