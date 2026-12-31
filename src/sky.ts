const rad = Math.PI / 180;

/** Sun height above the horizon in degrees, good to about a degree. */
export function sunElevation(date: Date, lat: number, lon: number): number {
  const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
  const declination = -23.44 * Math.cos(rad * (360 / 365) * (day + 10));
  const solarHours = date.getUTCHours() + date.getUTCMinutes() / 60 + lon / 15;
  const hourAngle = (solarHours - 12) * 15;
  return Math.asin(Math.sin(lat * rad) * Math.sin(declination * rad) +
    Math.cos(lat * rad) * Math.cos(declination * rad) * Math.cos(hourAngle * rad)) / rad;
}

/** Fairbanks clock time, using Alaska standard or daylight time as US rules give it. */
export function alaskaDate(month: number, hour: number, year = new Date().getFullYear()): Date {
  const daylight = month > 3 && month < 11; // Close enough for lighting.
  return new Date(Date.UTC(year, month - 1, 15, hour + (daylight ? 8 : 9)));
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

/** Visibility left when flying through a cloud layer, fading in over its edges. */
export function visibilityInCloud(cloud: Cloud | null, altFt: number, clearSm: number): number {
  if (!cloud || cloud.cover < 0.9) return clearSm;
  // Falling snow or rain veils the view anywhere below the tops.
  if (cloud.falling && altFt < cloud.topFt) clearSm = Math.min(clearSm, 5);
  const inside = Math.max(0, Math.min(1, Math.min(altFt - cloud.baseFt, cloud.topFt - altFt) / 150));
  // Blend by ratio so the ground fades away evenly.
  return Math.min(clearSm, clearSm * Math.pow(0.08 / clearSm, inside));
}

/** How much of the sun's direct light reaches the aircraft: all in clear air, nearly none under overcast or in cloud (dull 1). */
export const sunlight = (dull: number) => 1 - 0.92 * Math.max(0, Math.min(1, dull));

/**
 * How bright the sky's diffuse light is on the aircraft, relative to clear air. It makes up some of what the
 * sun no longer gives under overcast, and falls off a little inside thick cloud (thick 1), where all is murk.
 */
export const skylight = (dull: number, thick: number) => (1 + 0.1 * Math.max(0, Math.min(1, dull))) * (1 - 0.45 * Math.max(0, Math.min(1, thick)));

/** Compass direction of the sun, degrees true, good to a few degrees. */
export function sunAzimuth(date: Date, lat: number, lon: number): number {
  const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
  const declination = -23.44 * Math.cos(rad * (360 / 365) * (day + 10)) * rad;
  const hourAngle = (date.getUTCHours() + date.getUTCMinutes() / 60 + lon / 15 - 12) * 15 * rad;
  const az = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat * rad) - Math.tan(declination) * Math.cos(lat * rad));
  return (az / rad + 180 + 360) % 360;
}

export interface Moon {
  /** Degrees above the horizon. */
  elevation: number;
  /** Compass direction, degrees true. */
  azimuth: number;
  /** How much of the face is lit, 0 new to 1 full. */
  lit: number;
}

/** Where the moon is, good to about a degree (the main terms of its orbit). */
export function moonAt(date: Date, lat: number, lon: number): Moon {
  const d = date.getTime() / 86400000 - 10957.5; // Days from noon on 1 January 2000.
  const anomaly = (134.963 + 13.064993 * d) * rad;
  const longitude = (218.316 + 13.176396 * d) * rad + 6.289 * rad * Math.sin(anomaly);
  const latitude = 5.128 * rad * Math.sin((93.272 + 13.22935 * d) * rad);
  const tilt = 23.439 * rad;
  const ascension = Math.atan2(Math.sin(longitude) * Math.cos(tilt) - Math.tan(latitude) * Math.sin(tilt), Math.cos(longitude));
  const declination = Math.asin(Math.sin(latitude) * Math.cos(tilt) + Math.cos(latitude) * Math.sin(tilt) * Math.sin(longitude));
  const hourAngle = (280.46061837 + 360.98564736629 * d + lon) * rad - ascension;
  const elevation = Math.asin(Math.sin(lat * rad) * Math.sin(declination) + Math.cos(lat * rad) * Math.cos(declination) * Math.cos(hourAngle)) / rad;
  const azimuth = (Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat * rad) - Math.tan(declination) * Math.cos(lat * rad)) / rad + 540) % 360;
  const sun = (280.459 + 0.98564736 * d) * rad + 1.915 * rad * Math.sin((357.529 + 0.98560028 * d) * rad);
  return { elevation, azimuth, lit: (1 - Math.cos(longitude - sun) * Math.cos(latitude)) / 2 };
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

/** How much the last glow of the sun on high ground shows: 0 in full day and in the dark, most just after sunset. */
export function alpenglow(elevation: number): number {
  const rise = Math.max(0, Math.min(1, (elevation + 5) / 4));
  const fall = 1 - Math.max(0, Math.min(1, (elevation - 1.5) / 7));
  return rise * rise * (3 - 2 * rise) * fall;
}
