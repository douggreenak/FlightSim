import type { LatLon } from './geo';

/** One leg of a Victor airway, as the importer writes it. Courses are magnetic. */
export interface Leg {
  airway: string; from: string; to: string;
  a: [number, number]; b: [number, number];
  course: number; opposite: number | null;
  nm: number | null; mea: number | null;
  stationA: boolean; stationB: boolean;
}

/** A leg ready to draw: each end with its fix or station, and the radial that leaves it if it is a VOR. */
export interface Stretch {
  names: string[];
  ends: (LatLon & { id: string; station: boolean; radial: number | null })[];
}

/** Airways that share a leg are drawn once, under all their names. */
export function stretches(legs: Leg[]): Stretch[] {
  const found = new Map<string, Stretch>();
  for (const leg of legs) {
    const key = [leg.from, leg.to].sort().join('-');
    const same = found.get(key);
    if (same) {
      if (!same.names.includes(leg.airway)) same.names.push(leg.airway);
      continue;
    }
    found.set(key, {
      names: [leg.airway],
      ends: [
        { id: leg.from, lat: leg.a[0], lon: leg.a[1], station: leg.stationA, radial: leg.stationA ? Math.round(leg.course) : null },
        { id: leg.to, lat: leg.b[0], lon: leg.b[1], station: leg.stationB, radial: leg.stationB && leg.opposite !== null ? Math.round(leg.opposite) : null },
      ],
    });
  }
  return [...found.values()];
}
