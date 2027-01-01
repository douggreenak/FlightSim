import type { LatLon } from '../nav/geo';

/** As written by tools/import_roads.py: the code (rank, plus 16 where the surface is unpaved), then latitude and longitude steps in 1e-5 degrees. */
export type RoadData = number[][];

export interface Road {
  /** 0 motorway, 1 trunk, 2 primary, 3 secondary, 4 tertiary, 5 residential, 6 unclassified, 7 track, 8 service. */
  rank: number;
  /** Gravel or dirt rather than paving. */
  unpaved?: boolean;
  /** One carriageway of a divided road (or a motorway): one-way, drawn the way traffic goes; set by `markDivided`. */
  divided?: boolean;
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

/** Metres between street lamps: the same on every paved road of a town, from motorway to residential street. */
export const LAMP_SPACING_M = 60;
export const LAMP_CELL = 0.05; // Degrees of latitude; cells are twice as wide in longitude.

/** Street lamps along the roads, by cell: latitude, longitude, and 1 (every lamp is the same ochre sodium; the number is kept so that the cells' layout did not change). */
export function lampsAlong(roads: Road[]): Map<string, number[]> {
  const cells = new Map<string, number[]>(), taken = new Set<string>();
  for (const { rank, unpaved, points } of roads) {
    // Only the streets of towns are lit, not gravel roads and tracks.
    if (rank > 5 || unpaved) continue;
    const spacing = LAMP_SPACING_M;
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
        list.push(lat, lon, 1);
      }
      due -= metres;
    }
  }
  return cells;
}

/**
 * Which roads are one carriageway of a divided road. The data has no one-way tag, but OpenStreetMap draws a one-way way in
 * the direction of traffic, so a road with another of the same rank 6 to 40 m away on its left, running the opposite
 * way for at least half its length, is one carriageway of a divided road (each has the other on its left, as right-hand traffic is drawn) and is driven the way it is drawn. Motorways are one-way anyway.
 * Lines are in metres (x east, z south); only roads of rank 3 or better are looked at.
 */
export function oneWay(lines: { rank: number; xz: [number, number][] }[]): boolean[] {
  const CELL = 40, STEP = 12, MAX_RANK = 3;
  interface Sample { line: number; x: number; z: number; dx: number; dz: number }
  const sample = (xz: [number, number][], each: (x: number, z: number, dx: number, dz: number) => void) => {
    for (let i = 1; i < xz.length; i++) {
      const [ax, az] = xz[i - 1], [bx, bz] = xz[i], length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-6) continue;
      const dx = (bx - ax) / length, dz = (bz - az) / length;
      for (let t = STEP / 2; t < length; t += STEP) each(ax + dx * t, az + dz * t, dx, dz);
    }
  };
  const grid = new Map<string, Sample[]>();
  const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  lines.forEach((l, line) => {
    if (l.rank > MAX_RANK) return;
    sample(l.xz, (x, z, dx, dz) => {
      const k = key(x, z);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push({ line, x, z, dx, dz });
    });
  });
  return lines.map((l, line) => {
    if (l.rank === 0) return true;
    if (l.rank > MAX_RANK) return false;
    let total = 0, divided = 0;
    sample(l.xz, (x, z, dx, dz) => {
      total++;
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const o of grid.get(`${cx + i},${cz + j}`) ?? []) {
            if (o.line === line || lines[o.line].rank !== l.rank) continue;
            const d = Math.hypot(o.x - x, o.z - z);
            // Opposite way, and on the left of this one (left of travel is (dz, -dx)).
            if (d < 6 || d > 40 || dx * o.dx + dz * o.dz > -0.85 || (o.x - x) * dz - (o.z - z) * dx <= 0) continue;
            divided++;
            return;
          }
        }
      }
    });
    return total > 0 && divided >= total * 0.5;
  });
}

/**
 * Sets `divided` on the roads of rank 3 or better, in place, by `oneWay`. The lines are put in metres in half-degree
 * bands of latitude, each with its own east-west scale, so that the test works the same in Anchorage as in Fairbanks.
 */
export function markDivided(roads: Road[]): void {
  const bands = new Map<number, Road[]>();
  for (const road of roads) {
    if (road.rank > 3 || road.unpaved) continue;
    const band = Math.floor(road.points[0].lat * 2);
    if (!bands.has(band)) bands.set(band, []);
    bands.get(band)!.push(road);
  }
  for (const [band, list] of bands) {
    const k = 111320 * Math.cos(((band + 0.5) / 2 * Math.PI) / 180);
    const flags = oneWay(list.map(r => ({ rank: r.rank, xz: r.points.map(p => [p.lon * k, -p.lat * 111320] as [number, number]) })));
    list.forEach((r, i) => { if (flags[i]) r.divided = true; });
  }
}
