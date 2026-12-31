const R_NM = 3440.065;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface LatLon { lat: number; lon: number }

/** A course or heading as it is spoken: 001 to 360. */
export const bearing3 = (deg: number) => String(Math.round(wrap360(deg)) % 360 || 360).padStart(3, '0');
export const wrap360 = (a: number) => ((a % 360) + 360) % 360;
/** Smallest signed difference a - b, in (-180, 180]. */
export const angleDiff = (a: number, b: number) => 180 - wrap360(180 - (a - b));

/** Great-circle distance in nautical miles. */
export function distanceNm(a: LatLon, b: LatLon): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.sqrt(h));
}

/** Initial true bearing from a to b. */
export function bearingTrue(a: LatLon, b: LatLon): number {
  const dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
  return wrap360(deg(Math.atan2(y, x)));
}

/** Point reached from a along a true bearing. */
export function destination(a: LatLon, bearing: number, nm: number): LatLon {
  const d = nm / R_NM, lat1 = rad(a.lat), b = rad(bearing);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon2 = rad(a.lon) + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1),
    Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lon: deg(lon2) };
}
