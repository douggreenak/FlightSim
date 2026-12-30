import { bearingTrue, destination, distanceNm } from './geo';
import type { Navaid, Position } from './vor';
import type { LatLon } from './geo';

const M_PER_NM = 1852, ANTENNA_M = 8;
/** Effective Earth radius for radio waves, which bend slightly downward (4/3 rule). */
const RADIO_EARTH_M = 6371000 * 4 / 3;

/**
 * Whether terrain or the curve of the Earth hides a station from the aircraft.
 * heightAt returns metres, or null where terrain is not loaded (treated as clear).
 */
export function isBlocked(station: Navaid, pos: Position, heightAt: (p: LatLon) => number | null): boolean {
  const nm = distanceNm(station, pos);
  if (nm < 2) return false;
  const bearing = bearingTrue(station, pos);
  const from = (station.elevFt ?? 0) * 0.3048 + ANTENNA_M, to = pos.altFt * 0.3048;
  const samples = Math.min(150, Math.ceil(nm / 0.5));
  for (let i = 1; i < samples; i++) {
    const along = (nm * i) / samples;
    // Ground right beside either end is left out: coarse terrain data would hide the antenna.
    if (along < 1 || nm - along < 0.5) continue;
    const ground = heightAt(destination(station, bearing, along));
    if (ground === null) continue;
    const bulge = (along * M_PER_NM * (nm - along) * M_PER_NM) / (2 * RADIO_EARTH_M);
    if (ground + bulge > from + ((to - from) * along) / nm) return true;
  }
  return false;
}
