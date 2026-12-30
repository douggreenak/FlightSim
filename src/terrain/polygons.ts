type Ring = [number, number][]; // Latitude, longitude.

/** Answers whether a place lies within any of a set of outlines. */
export function within(rings: Ring[]) {
  const boxed = rings.filter(r => r.length > 2).map(ring => ({
    ring,
    south: Math.min(...ring.map(p => p[0])), north: Math.max(...ring.map(p => p[0])),
    west: Math.min(...ring.map(p => p[1])), east: Math.max(...ring.map(p => p[1])),
  }));
  return (lat: number, lon: number) => boxed.some(({ ring, south, north, west, east }) => {
    if (lat < south || lat > north || lon < west || lon > east) return false;
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [a, b] = ring[i], [c, d] = ring[j];
      if (a > lat !== c > lat && lon < ((d - b) * (lat - a)) / (c - a) + b) odd = !odd;
    }
    return odd;
  });
}
