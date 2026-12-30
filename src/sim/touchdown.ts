import { bearingTrue, type LatLon } from '../nav/geo';
import type { Airport } from '../scene';

const M_PER_DEG = 111320, FT_PER_M = 3.28084;

export interface Touch extends LatLon { headingTrue: number; sinkFpm: number }

/** Where on which runway the wheels met: feet right of the centreline and past the threshold. */
export function onRunway(at: Touch, airports: Airport[]) {
  const east = M_PER_DEG * Math.cos((at.lat * Math.PI) / 180);
  const from = (p: LatLon) => [(at.lon - p.lon) * east, (at.lat - p.lat) * M_PER_DEG] as const;
  for (const airport of airports) {
    if (Math.abs(airport.runways[0].ends[0].lat - at.lat) > 0.1) continue;
    for (const runway of airport.runways) {
      // Float plane water lanes are no place for wheels.
      if (runway.ends[0].id.endsWith('W')) continue;
      let [a, b] = runway.ends;
      // Landing from whichever end the aircraft is pointing away from.
      if (Math.cos(((bearingTrue(a, b) - at.headingTrue) * Math.PI) / 180) < 0) [a, b] = [b, a];
      const heading = (bearingTrue(a, b) * Math.PI) / 180;
      const [x, y] = from(a), [bx, by] = from(b);
      const along = x * Math.sin(heading) + y * Math.cos(heading), right = x * Math.cos(heading) - y * Math.sin(heading);
      const length = Math.hypot(x - bx, y - by);
      if (along < 0 || along > length || Math.abs(right) > (runway.widthFt / FT_PER_M) / 2) continue;
      return { airport: airport.id, runway: a.id, rightFt: right * FT_PER_M, pastFt: along * FT_PER_M };
    }
  }
  return null;
}

/** A few friendly words about a landing. */
export function landingReport(at: Touch, airports: Airport[]) {
  const sink = Math.max(0, Math.round(-at.sinkFpm / 10) * 10);
  const how = sink < 100 ? 'Greased it' : sink < 240 ? 'Smooth landing' : sink < 450 ? 'Firm landing' : 'Hard landing';
  const spot = onRunway(at, airports);
  if (!spot) return `${how}, but not on a runway: ${sink} ft/min.`;
  const off = Math.round(Math.abs(spot.rightFt));
  const line = off <= 3 ? 'on the centreline' : `${off} ft ${spot.rightFt > 0 ? 'right' : 'left'} of the centreline`;
  return `${how} on ${spot.airport} runway ${spot.runway}: ${sink} ft/min, ${line}, ${Math.round(spot.pastFt / 10) * 10} ft past the threshold.`;
}
