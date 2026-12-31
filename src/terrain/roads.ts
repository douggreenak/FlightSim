import type { LatLon } from '../nav/geo';

/** As written by tools/import_roads.py: the code (rank, plus 16 where the surface is unpaved), then latitude and longitude steps in 1e-5 degrees. */
export type RoadData = number[][];

export interface Road {
  /** 0 motorway, 1 trunk, 2 primary, 3 secondary, 4 tertiary, 5 residential, 6 unclassified, 7 track, 8 service. */
  rank: number;
  /** Gravel or dirt rather than paving. */
  unpaved?: boolean;
  points: LatLon[];
}

export const UNCLASSIFIED = 6, TRACK = 7, SERVICE = 8;

/** Paved width in metres by rank. */
export const ROAD_WIDTH_M = [18, 13, 12, 10, 8.5, 7, 6, 3.5, 4.5];

/** Width of a road: gravel is narrower than paving of its class, and never less than a car's track. */
export function roadWidth(rank: number, unpaved = false): number {
  return unpaved && rank !== TRACK ? Math.max(3.5, ROAD_WIDTH_M[rank] * 0.8) : ROAD_WIDTH_M[rank];
}

/** Positions from [first number, lat, lon, ...] where all but the first pair are steps. */
function walk(row: number[]): LatLon[] {
  const points: LatLon[] = [];
  for (let i = 1, lat = 0, lon = 0; i + 1 < row.length; i += 2) {
    lat += row[i];
    lon += row[i + 1];
    points.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return points;
}

export function decodeRoads(data: RoadData): Road[] {
  return data.map(row => (row[0] >= 16 ? { rank: row[0] - 16, unpaved: true, points: walk(row) } : { rank: row[0], points: walk(row) }));
}

/** A parking lot: its outline, gravel or paved. */
export interface Lot { unpaved: boolean; ring: LatLon[] }

/** As written by tools/import_roads.py: 1 if unpaved, then the outline's latitude and longitude steps in 1e-5 degrees. */
export function decodeLots(data: number[][]): Lot[] {
  return data.map(row => ({ unpaved: row[0] === 1, ring: walk(row) }));
}

/** Metres between street lamps by rank. */
const LAMP_SPACING = [60, 70, 70, 80, 100, 110];
export const LAMP_CELL = 0.05; // Degrees of latitude; cells are twice as wide in longitude.

/** Street lamps along the roads, by cell: latitude, longitude, and 1 for the orange lamps of main roads. */
export function lampsAlong(roads: Road[]): Map<string, number[]> {
  const cells = new Map<string, number[]>(), taken = new Set<string>();
  for (const { rank, unpaved, points } of roads) {
    // Only the streets of towns are lit, not gravel roads and tracks.
    if (rank > 5 || unpaved) continue;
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
