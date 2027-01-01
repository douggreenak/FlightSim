type Ring = [number, number][]; // Latitude, longitude.

/**
 * Answers whether a place lies within any of a set of outlines. The outlines are sorted into a coarse grid by their boxes,
 * so that a question only looks at the few that are near (a city has thousands, and a wide tile asks about thousands of places).
 */
export function within(rings: Ring[]) {
  const boxed = rings.filter(r => r.length > 2).map(ring => ({
    ring,
    south: Math.min(...ring.map(p => p[0])), north: Math.max(...ring.map(p => p[0])),
    west: Math.min(...ring.map(p => p[1])), east: Math.max(...ring.map(p => p[1])),
  }));
  const inside = ({ ring }: (typeof boxed)[number], lat: number, lon: number) => {
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = ring[i], [c, d] = ring[j];
      if (a > lat !== c > lat && lon < ((d - b) * (lat - a)) / (c - a) + b) odd = !odd;
    }
    return odd;
  };
  if (boxed.length < 24) {
    return (lat: number, lon: number) => boxed.some(box => lat >= box.south && lat <= box.north && lon >= box.west && lon <= box.east && inside(box, lat, lon));
  }
  const N = 48;
  let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity;
  for (const b of boxed) {
    south = Math.min(south, b.south);
    north = Math.max(north, b.north);
    west = Math.min(west, b.west);
    east = Math.max(east, b.east);
  }
  const dLat = (north - south) / N || 1, dLon = (east - west) / N || 1;
  const cell = (v: number, low: number, step: number) => Math.max(0, Math.min(N - 1, Math.floor((v - low) / step)));
  const buckets: (typeof boxed)[] = Array.from({ length: N * N }, () => []);
  for (const b of boxed) {
    for (let y = cell(b.south, south, dLat); y <= cell(b.north, south, dLat); y++) {
      for (let x = cell(b.west, west, dLon); x <= cell(b.east, west, dLon); x++) buckets[y * N + x].push(b);
    }
  }
  return (lat: number, lon: number) => {
    if (lat < south || lat > north || lon < west || lon > east) return false;
    return buckets[cell(lat, south, dLat) * N + cell(lon, west, dLon)].some(box => lat >= box.south && lat <= box.north && lon >= box.west && lon <= box.east && inside(box, lat, lon));
  };
}
