import type { LatLon } from '../nav/geo';

/** As written by tools/import_roads.py: rank, then latitude and longitude steps in 1e-5 degrees. */
export type RoadData = number[][];

export interface Road {
  /** 0 motorway, 1 trunk, 2 primary, 3 secondary, 4 tertiary, 5 residential. */
  rank: number;
  points: LatLon[];
}

/** Paved width in metres by rank. */
export const ROAD_WIDTH_M = [18, 13, 12, 10, 8.5, 7];

export function decodeRoads(data: RoadData): Road[] {
  return data.map(([rank, ...steps]) => {
    const points: LatLon[] = [];
    for (let i = 0, lat = 0, lon = 0; i + 1 < steps.length; i += 2) {
      lat += steps[i];
      lon += steps[i + 1];
      points.push({ lat: lat / 1e5, lon: lon / 1e5 });
    }
    return { rank, points };
  });
}

/** Metres between street lamps by rank. */
const LAMP_SPACING = [60, 70, 70, 80, 100, 110];
export const LAMP_CELL = 0.05; // Degrees of latitude; cells are twice as wide in longitude.

/** Street lamps along the roads, by cell: latitude, longitude, and 1 for the orange lamps of main roads. */
export function lampsAlong(roads: Road[]): Map<string, number[]> {
  const cells = new Map<string, number[]>(), taken = new Set<string>();
  for (const { rank, points } of roads) {
    const spacing = LAMP_SPACING[rank];
    let due = spacing / 2;
    for (let k = 1; k < points.length; k++) {
      const a = points[k - 1], b = points[k];
      const metres = Math.hypot((b.lat - a.lat) * 111320, (b.lon - a.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));
      for (; due <= metres; due += spacing) {
        const lat = a.lat + ((b.lat - a.lat) * due) / metres, lon = a.lon + ((b.lon - a.lon) * due) / metres;
        // One lamp is enough where roads meet.
        const near = `${Math.round(lat / 0.0003)},${Math.round(lon / 0.0007)}`;
        if (taken.has(near)) continue;
        taken.add(near);
        const key = `${Math.floor(lat / LAMP_CELL)},${Math.floor(lon / (LAMP_CELL * 2))}`;
        let list = cells.get(key);
        if (!list) cells.set(key, (list = []));
        list.push(lat, lon, rank < 4 ? 1 : 0);
      }
      due -= metres;
    }
  }
  return cells;
}
