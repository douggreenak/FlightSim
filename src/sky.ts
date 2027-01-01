const rad = Math.PI / 180;

const norm360 = (x: number) => ((x % 360) + 360) % 360;
const julian = (date: Date) => date.getTime() / 86400000 + 2440587.5;

/** Greenwich mean sidereal time in degrees. */
export function siderealDegrees(date: Date): number {
  const d = julian(date) - 2451545;
  return norm360(280.46061837 + 360.98564736629 * d + 0.000387933 * (d / 36525) ** 2);
}

/** Bennett's refraction in degrees for a true height in degrees: the sun and moon look this much higher. */
export function refraction(height: number): number {
  if (height < -2) return 0;
  const h = Math.max(height, -1);
  const r = 1 / Math.tan((h + 7.31 / (h + 4.4)) * rad) / 60;
  // Fade out over the last degree below the horizon, so that it never jumps.
  return r * Math.min(1, (height + 2) / 1);
}

/** Right ascension and declination (degrees, of date) to height and compass bearing (degrees true) for an observer. */
export function horizontal(ra: number, dec: number, date: Date, lat: number, lon: number): { elevation: number; azimuth: number } {
  const hour = (siderealDegrees(date) + lon - ra) * rad;
  const sinElevation = Math.sin(lat * rad) * Math.sin(dec * rad) + Math.cos(lat * rad) * Math.cos(dec * rad) * Math.cos(hour);
  const azimuth = Math.atan2(Math.sin(hour), Math.cos(hour) * Math.sin(lat * rad) - Math.tan(dec * rad) * Math.cos(lat * rad)) / rad + 180;
  return { elevation: Math.asin(Math.max(-1, Math.min(1, sinElevation))) / rad, azimuth: norm360(azimuth) };
}

/** The sun's apparent right ascension and declination of date, degrees (Meeus, chapter 25: about 0.01 degree). */
export function sunEquatorial(date: Date): { ra: number; dec: number } {
  const t = (julian(date) - 2451545) / 36525;
  const mean = 280.46646 + 36000.76983 * t, anomaly = (357.52911 + 35999.05029 * t) * rad;
  const centre = (1.914602 - 0.004817 * t) * Math.sin(anomaly) + (0.019993 - 0.000101 * t) * Math.sin(2 * anomaly) + 0.000289 * Math.sin(3 * anomaly);
  const node = (125.04 - 1934.136 * t) * rad;
  const lambda = (mean + centre - 0.00569 - 0.00478 * Math.sin(node)) * rad;
  const tilt = (23.439291 - 0.0130042 * t + 0.00256 * Math.cos(node)) * rad;
  return { ra: norm360(Math.atan2(Math.cos(tilt) * Math.sin(lambda), Math.cos(lambda)) / rad), dec: Math.asin(Math.sin(tilt) * Math.sin(lambda)) / rad };
}

/** Where the sun appears: height (with refraction) and compass bearing, degrees true. Good to a few hundredths of a degree. */
export function sunAt(date: Date, lat: number, lon: number): { elevation: number; azimuth: number } {
  const { ra, dec } = sunEquatorial(date);
  const at = horizontal(ra, dec, date, lat, lon);
  return { elevation: at.elevation + refraction(at.elevation), azimuth: at.azimuth };
}

/** Sun height above the horizon in degrees, as it looks (refracted). */
export const sunElevation = (date: Date, lat: number, lon: number): number => sunAt(date, lat, lon).elevation;

/** Whether US daylight time holds on a date: from the second Sunday of March to the first Sunday of November. */
export function usDaylightTime(year: number, month: number, day: number): boolean {
  if (month < 3 || month > 11) return false;
  if (month > 3 && month < 11) return true;
  const sunday = (from: number) => from + ((7 - new Date(Date.UTC(year, month - 1, from)).getUTCDay()) % 7);
  return month === 3 ? day >= sunday(8) : day < sunday(1);
}

/** Fairbanks clock time, using Alaska standard or daylight time as US rules give it. The 15th of the month unless a day is given. */
export function alaskaDate(month: number, hour: number, year = new Date().getFullYear(), day = 15): Date {
  return new Date(Date.UTC(year, month - 1, day, hour + (usDaylightTime(year, month, day) ? 8 : 9)));
}

/**
 * A date for a link, date=2027-02-14, as year, month and day; null for anything that is not a real calendar day.
 */
export function parseDate(text: string | null): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec((text ?? '').trim());
  if (!m) return null;
  const [year, month, day] = [+m[1], +m[2], +m[3]];
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? { year, month, day } : null;
}

export interface Light { sky: [number, number, number]; ground: number }

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Sky colour and ground brightness for a sun elevation: day, twilight or night. */
export function lightFor(elevation: number): Light {
  const stops: [number, Light][] = [
    [-12, { sky: [8, 12, 26], ground: 0.07 }],
    [-4, { sky: [52, 70, 112], ground: 0.3 }],
    [1, { sky: [196, 150, 130], ground: 0.55 }],
    [10, { sky: [156, 195, 230], ground: 1 }],
    // A high sun looks through less air, so the sky above is a deeper blue: a June noon against a December one.
    [45, { sky: [128, 178, 232], ground: 1 }],
  ];
  if (elevation <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [to, b] = stops[i], [from, a] = stops[i - 1];
    if (elevation <= to) {
      const t = (elevation - from) / (to - from);
      return { sky: [0, 1, 2].map(k => Math.round(mix(a.sky[k], b.sky[k], t))) as Light['sky'], ground: mix(a.ground, b.ground, t) };
    }
  }
  return stops[stops.length - 1][1];
}

/**
 * The high thin cloud of a given day: where its pattern sits, and how much of the sky it covers (0 to 1).
 * More in the changeable spring and autumn, least in the dead-calm cold of winter; the pattern is
 * different on every date, and the same on every visit to one.
 */
export function veilFor(month: number, day: number): { seed: [number, number]; cover: number } {
  const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const key = month * 31 + day;
  const season = [0.35, 0.4, 0.55, 0.75, 0.7, 0.6, 0.55, 0.65, 0.85, 0.8, 0.55, 0.35][((month - 1) % 12 + 12) % 12];
  return { seed: [hash(key) * 40, hash(key + 0.5) * 40], cover: Math.max(0.15, Math.min(1, season + (hash(key + 0.25) - 0.5) * 0.3)) };
}

/** How much of the ground is snow-covered in the interior, 0 to 1. */
export const snowFor = (month: number) => (month >= 11 || month <= 3 ? 1 : month === 10 ? 0.55 : month === 4 ? 0.4 : 0);

/** How far the leaves have turned: interior Alaska goes gold in September. */
export const autumnFor = (month: number) => (month === 9 ? 1 : month === 8 ? 0.2 : 0);

export interface Cloud { cover: number; baseFt: number; topFt: number; falling?: boolean }

/** How far outside a cloud layer's edge the murk begins, and how far inside it is full: the edge of a cloud is not a line. Feet. */
export const CLOUD_FEATHER = { out: 150, full: 250 };

const smooth = (t: number) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };

/**
 * How far into a cloud layer the aircraft is, 0 in clear air to 1 well inside, rising smoothly through the layer's
 * edges (a little before the base or top is reached, and full some way in), so that nothing jumps as the aircraft enters or leaves.
 */
export function cloudDepth(cloud: Cloud | null, altFt: number): number {
  if (!cloud || cloud.cover < 0.9 || cloud.topFt <= cloud.baseFt) return 0;
  const edge = Math.min(altFt - cloud.baseFt, cloud.topFt - altFt);
  return smooth((edge + CLOUD_FEATHER.out) / (CLOUD_FEATHER.out + CLOUD_FEATHER.full));
}

/**
 * How much of the way below a layer's top the aircraft is, as a weight for "under a ceiling" effects (the grey sky, no sun):
 * 1 anywhere below the tops, falling to 0 over the top few hundred feet as the aircraft climbs out, so that the sky is
 * not swapped in a single frame when the top is crossed.
 */
export function underCloud(cloud: Cloud | null, altFt: number): number {
  if (!cloud || cloud.cover < 0.9) return 0;
  return 1 - smooth((altFt - (cloud.topFt - 60)) / (60 + CLOUD_FEATHER.out + 50));
}

/**
 * How much of a cloud sheet (the ceiling seen from below, the tops seen from above) is drawn, 0 to 1, for an aircraft `metres` from
 * its plane with the murk at `thick` (0 to 1): the sheet melts away over the last fifteen metres to it (the tops of a cloud are soft, not a floor, but a few metres above them the deck is plainly there), and is gone where the murk is full,
 * so that it neither stands as a wall in front of the windscreen nor vanishes in one frame as the aircraft enters.
 */
export function sheetShown(metres: number, thick: number): number {
  return smooth((Math.abs(metres) - 1) / 14) * (1 - smooth((thick - 0.35) / 0.65));
}

/** Visibility left when flying through a cloud layer, fading in over its edges. */
export function visibilityInCloud(cloud: Cloud | null, altFt: number, clearSm: number): number {
  if (!cloud || cloud.cover < 0.9) return clearSm;
  // Falling snow or rain veils the view anywhere below the tops.
  if (cloud.falling && altFt < cloud.topFt) clearSm = Math.min(clearSm, 5);
  const inside = cloudDepth(cloud, altFt);
  // Blend by ratio so the ground fades away evenly.
  return Math.min(clearSm, clearSm * Math.pow(0.08 / clearSm, inside));
}

/**
 * How bright the murk is inside a cloud layer, about 1: darker near the base, where the light has come the whole
 * way through the cloud, and brighter near the top, where the sun shows through as a glow; and a slow
 * unevenness from thick and thin patches drifting past, so that the grey is never perfectly flat. `t` is time in seconds.
 */
export function murkBrightness(cloud: Cloud | null, altFt: number, t: number): number {
  const depth = cloudDepth(cloud, altFt);
  if (!cloud || depth <= 0) return 1;
  const high = Math.max(0, Math.min(1, (altFt - cloud.baseFt) / (cloud.topFt - cloud.baseFt)));
  const patches = 1 + 0.045 * Math.sin(t * 0.23) + 0.03 * Math.sin(t * 0.61 + 1.3) + 0.02 * Math.sin(t * 1.7 + 4);
  // Eased in with the depth, so that the murk's brightness does not jump at the layer's edge.
  return 1 + ((0.78 + 0.34 * high ** 1.5) * patches - 1) * depth;
}

/**
 * Large pockets of thicker and thinner cloud inside a layer, 0 (thin, bright) to 1 (dense, dark), from the aircraft's place (metres, scene axes)
 * alone: a few hundred metres to a kilometre across, so flying on, the murk thickens and thins in slow waves and a climb passes through
 * sheets of it. Smooth, no texture, stored nowhere.
 */
export function murkPockets(x: number, y: number, z: number): number {
  const a = Math.sin(x / 610 + 1.9 * Math.sin(z / 930 + 0.4) + y / 400);
  const b = Math.sin(z / 470 - x / 1300 + y / 150 + 2.1);
  const c = Math.sin((x + z) / 240 + y / 95 + 0.7 * Math.sin(x / 700));
  return Math.max(0, Math.min(1, 0.5 + 0.27 * a + 0.2 * b + 0.1 * c));
}

/** How much of the sun's direct light reaches the aircraft: all in clear air, nearly none under overcast or in cloud (dull 1). */
export const sunlight = (dull: number) => 1 - 0.92 * Math.max(0, Math.min(1, dull));

/**
 * How bright the sky's diffuse light is on the aircraft, relative to clear air. It makes up some of what the
 * sun no longer gives under overcast, and falls off a little inside thick cloud (thick 1), where all is murk.
 */
export const skylight = (dull: number, thick: number) => (1 + 0.1 * Math.max(0, Math.min(1, dull))) * (1 - 0.45 * Math.max(0, Math.min(1, thick)));

/** Compass direction of the sun, degrees true. */
export const sunAzimuth = (date: Date, lat: number, lon: number): number => sunAt(date, lat, lon).azimuth;

export interface Moon {
  /** Degrees above the horizon. */
  elevation: number;
  /** Compass direction, degrees true. */
  azimuth: number;
  /** How much of the face is lit, 0 new to 1 full. */
  lit: number;
  /** Set when a link put the moon here (moon=phase,az,el): the disc is then drawn with exactly this share lit, whatever the sun's place. */
  forced?: boolean;
}

// The main periodic terms of the moon's longitude (sines, millionths of a degree) and distance (cosines, metres 1e-3 km)
// as multiples of D, M, M' and F, and of its latitude, after Meeus, Astronomical Algorithms, table 47.A and 47.B.
const MOON_LON: [number, number, number, number, number, number][] = [
  [0, 0, 1, 0, 6288774, -20905355], [2, 0, -1, 0, 1274027, -3699111], [2, 0, 0, 0, 658314, -2955968], [0, 0, 2, 0, 213618, -569925],
  [0, 1, 0, 0, -185116, 48888], [0, 0, 0, 2, -114332, -3149], [2, 0, -2, 0, 58793, 246158], [2, -1, -1, 0, 57066, -152138],
  [2, 0, 1, 0, 53322, -170733], [2, -1, 0, 0, 45758, -204586], [0, 1, -1, 0, -40923, -129620], [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755], [2, 0, 0, -2, 15327, 10321], [0, 0, 1, 2, -12528, 0], [0, 0, 1, -2, 10980, 79661],
  [4, 0, -1, 0, 10675, -34782], [0, 0, 3, 0, 10034, -23210], [4, 0, -2, 0, 8548, -21636], [2, 1, -1, 0, -7888, 24208],
  [2, 1, 0, 0, -6766, 30824], [1, 0, -1, 0, -5163, -8379], [1, 1, 0, 0, 4987, -16675], [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445], [4, 0, 0, 0, 3861, -11650], [2, 0, -3, 0, 3665, 14403], [0, 1, -2, 0, -2689, -7003],
  [2, 0, -1, 2, -2602, 0], [2, -1, -2, 0, 2390, 10056], [1, 0, 1, 0, -2348, 6322], [2, -2, 0, 0, 2236, -9884],
];
const MOON_LAT: [number, number, number, number, number][] = [
  [0, 0, 0, 1, 5128122], [0, 0, 1, 1, 280602], [0, 0, 1, -1, 277693], [2, 0, 0, -1, 173237], [2, 0, -1, 1, 55413],
  [2, 0, -1, -1, 46271], [2, 0, 0, 1, 32573], [0, 0, 2, 1, 17198], [2, 0, 1, -1, 9266], [0, 0, 2, -1, 8822],
  [2, -1, 0, -1, 8216], [2, 0, -2, -1, 4324], [2, 0, 1, 1, 4200], [2, 1, 0, -1, -3359], [2, -1, -1, 1, 2463],
  [2, -1, 0, 1, 2211], [2, -1, -1, -1, 2065], [0, 1, -1, -1, -1870], [4, 0, -1, -1, 1828], [0, 1, 0, 1, -1794],
  [0, 0, 0, 3, -1749], [0, 1, -1, 1, -1565], [1, 0, 0, 1, -1491], [0, 1, 1, 1, -1475], [0, 1, 1, -1, -1410],
  [0, 1, 0, -1, -1344], [1, 0, 0, -1, -1335], [0, 0, 3, 1, 1107], [4, 0, 0, -1, 1021], [4, 0, -1, 1, 833],
];

/** The moon's geocentric right ascension and declination (degrees, of date) and distance in km. */
export function moonEquatorial(date: Date): { ra: number; dec: number; km: number; longitude: number; latitude: number } {
  const t = (julian(date) - 2451545) / 36525;
  const meanLongitude = norm360(218.3164477 + 481267.88123421 * t - 0.0015786 * t * t);
  const D = norm360(297.8501921 + 445267.1114034 * t - 0.0018819 * t * t) * rad;
  const M = norm360(357.5291092 + 35999.0502909 * t - 0.0001536 * t * t) * rad;
  const Mp = norm360(134.9633964 + 477198.8675055 * t + 0.0087414 * t * t) * rad;
  const F = norm360(93.272095 + 483202.0175233 * t - 0.0036539 * t * t) * rad;
  const a1 = norm360(119.75 + 131.849 * t) * rad, a2 = norm360(53.09 + 479264.29 * t) * rad, a3 = norm360(313.45 + 481266.484 * t) * rad;
  const lp = meanLongitude * rad;
  const e = 1 - 0.002516 * t - 0.0000074 * t * t;
  let l = 3958 * Math.sin(a1) + 1962 * Math.sin(lp - F) + 318 * Math.sin(a2), r = 0;
  for (const [d, m, mp, f, sl, sr] of MOON_LON) {
    const arg = d * D + m * M + mp * Mp + f * F, k = Math.abs(m) === 1 ? e : 1;
    l += sl * k * Math.sin(arg);
    r += sr * k * Math.cos(arg);
  }
  let b = -2235 * Math.sin(lp) + 382 * Math.sin(a3) + 175 * Math.sin(a1 - F) + 175 * Math.sin(a1 + F) + 127 * Math.sin(lp - Mp) - 115 * Math.sin(lp + Mp);
  for (const [d, m, mp, f, sb] of MOON_LAT) b += sb * (Math.abs(m) === 1 ? e : 1) * Math.sin(d * D + m * M + mp * Mp + f * F);
  const node = (125.04452 - 1934.136261 * t) * rad;
  const longitude = (meanLongitude + l / 1e6 - 0.00478 * Math.sin(node)) * rad; // Nutation in longitude, to the apparent place.
  const latitude = (b / 1e6) * rad;
  const tilt = (23.439291 - 0.0130042 * t + 0.00256 * Math.cos(node)) * rad;
  const ra = Math.atan2(Math.sin(longitude) * Math.cos(tilt) - Math.tan(latitude) * Math.sin(tilt), Math.cos(longitude));
  const dec = Math.asin(Math.sin(latitude) * Math.cos(tilt) + Math.cos(latitude) * Math.sin(tilt) * Math.sin(longitude));
  return { ra: norm360(ra / rad), dec: dec / rad, km: 385000.56 + r / 1000, longitude: longitude / rad, latitude: latitude / rad };
}

/** Where the moon is, as seen from the ground (parallax and refraction included): about a hundredth of a degree. */
export function moonAt(date: Date, lat: number, lon: number): Moon {
  const m = moonEquatorial(date), sun = sunEquatorial(date);
  const geometric = horizontal(m.ra, m.dec, date, lat, lon);
  // Seen from the ground rather than the middle of the earth, the moon is up to a degree lower.
  const parallax = Math.asin(6378.14 / m.km) / rad;
  const elevation = geometric.elevation - parallax * Math.cos(geometric.elevation * rad);
  const elongation = Math.acos(Math.sin(m.dec * rad) * Math.sin(sun.dec * rad) + Math.cos(m.dec * rad) * Math.cos(sun.dec * rad) * Math.cos((m.ra - sun.ra) * rad));
  return { elevation: elevation + refraction(elevation), azimuth: geometric.azimuth, lit: (1 - Math.cos(elongation)) / 2 };
}

/**
 * Right ascension and declination of a place in the sky (degrees, J2000: a star catalogue's own) turned into
 * the scene's axes (x east, y up, z south) for an observer: the 3 by 3 matrix, by rows, for the date.
 * It lets a star sit where it really is, and the sky turn through the night and the year.
 */
export function skyMatrix(date: Date, lat: number, lon: number): number[] {
  const t = (julian(date) - 2451545) / 36525;
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) / 3600 * rad;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) / 3600 * rad;
  const theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) / 3600 * rad;
  const rz = (a: number) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  const ry = (a: number) => [Math.cos(a), 0, -Math.sin(a), 0, 1, 0, Math.sin(a), 0, Math.cos(a)];
  const mul = (a: number[], b: number[]) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]));
  const precess = mul(rz(z), mul(ry(theta), rz(zeta)));
  const th = (siderealDegrees(date) + lon) * rad, ph = lat * rad;
  const local = [
    -Math.sin(th), Math.cos(th), 0,
    Math.cos(ph) * Math.cos(th), Math.cos(ph) * Math.sin(th), Math.sin(ph),
    Math.sin(ph) * Math.cos(th), Math.sin(ph) * Math.sin(th), -Math.cos(ph),
  ];
  return mul(local, precess);
}

/**
 * Up to three layers of cloud from a weather choice: each is "cover base top" in feet above sea level, with a
 * fourth number of 1 when snow or rain falls from it, and layers are told apart by a semicolon. The first is
 * the one that matters most (a ceiling, or failing that the lowest); the rest are seen above and below it.
 */
export function parseClouds(value: string): Cloud[] {
  const layers: Cloud[] = [];
  for (const part of value.split(';').slice(0, 3)) {
    const [cover, baseFt, topFt, falling] = part.trim().split(/\s+/).map(Number);
    if (cover > 0 && Number.isFinite(baseFt) && Number.isFinite(topFt)) layers.push({ cover, baseFt, topFt, falling: !!falling });
  }
  return layers;
}

const EARTH_RADIUS_M = 6371000;
/** How far below the horizontal the sun is still seen from a height, in degrees. */
export const horizonDip = (heightM: number) => Math.acos(EARTH_RADIUS_M / (EARTH_RADIUS_M + Math.max(0, heightM))) / rad;

/**
 * The sun as cloud at a height sees it: its sRGB colour (reddening and dimming as it sinks) and how strong it is, 0 to 1.
 * Cloud stands high, so it keeps the sun for a while after the ground has lost it: the tops go gold, pink and then red
 * through an Alaska evening, while the bases stay grey-blue.
 */
export function cloudSunlight(elevation: number, heightM: number): { colour: [number, number, number]; strength: number } {
  const e = elevation + horizonDip(heightM);
  const stops: [number, [number, number, number], number][] = [
    [-5, [0.42, 0.18, 0.3], 0],
    [-2.5, [0.78, 0.26, 0.3], 0.22],
    [0, [1, 0.38, 0.22], 0.55],
    [3, [1, 0.58, 0.32], 0.85],
    [10, [1, 0.86, 0.66], 1],
    [25, [1, 0.96, 0.91], 1],
  ];
  if (e <= stops[0][0]) return { colour: stops[0][1], strength: 0 };
  for (let i = 1; i < stops.length; i++) {
    const [to, b, sb] = stops[i], [from, a, sa] = stops[i - 1];
    if (e <= to) {
      const t = (e - from) / (to - from);
      return { colour: [0, 1, 2].map(k => mix(a[k], b[k], t)) as [number, number, number], strength: mix(sa, sb, t) };
    }
  }
  const last = stops[stops.length - 1];
  return { colour: last[1], strength: last[2] };
}

/**
 * Where the sun is for the terrain's shadows: the ground is a flat plane here, but the Earth curves away and the
 * air bends the light, so the sun is seen over mountain ridges for a little while after it has set at sea level.
 * The low sun is therefore held just above the horizon, which lights the high summits and leaves the valleys in
 * shade. Null once the light is gone.
 */
export function shadowSun(elevation: number): number | null {
  if (elevation < -5) return null;
  const lifted = elevation + 1.2 * Math.max(0, Math.min(1, (6 - elevation) / 6));
  return Math.max(0.3, lifted);
}

/**
 * How much the last glow of the sun on high ground shows: 0 in day and in the dark, most just after sunset.
 * It lives only while the sun is between about +2 and -4 degrees: above that the ordinary low sun lights the land,
 * and below it not even a summit sees the sun any more (the shader also limits it to the ground the Earth's shadow has not reached).
 */
export function alpenglow(elevation: number): number {
  const rise = smooth((elevation + 4) / 2.5);
  const fall = 1 - smooth((elevation - 0.5) / 1.5);
  return rise * fall;
}

/**
 * The Earth's shadow and the belt of Venus. After sunset the sky opposite the sun is a dark blue segment, as wide as the
 * sun is deep (centred on the point opposite the sun, which stands as many degrees up as the sun is down), with a pink band just above it,
 * where the last sunlight still reaches the air. `strength` is 0 in day and in the dark, most a quarter of an hour after sunset;
 * `radius` is the angular radius of the shadow round the antisolar point, degrees.
 */
export function earthShadowBand(elevation: number): { strength: number; radius: number } {
  const depth = -elevation;
  const rise = smooth((depth + 0.6) / 1.8);
  const fall = 1 - smooth((depth - 3.5) / 4);
  return { strength: rise * fall, radius: Math.max(0, depth) };
}
