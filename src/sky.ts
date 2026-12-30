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

/** How much of the ground is snow-covered in the interior, 0 to 1. */
export const snowFor = (month: number) => (month >= 11 || month <= 3 ? 1 : month === 4 || month === 10 ? 0.5 : 0);

export interface Cloud { cover: number; baseFt: number; topFt: number }

/** Visibility left when flying through a cloud layer, fading in over its edges. */
export function visibilityInCloud(cloud: Cloud | null, altFt: number, clearSm: number): number {
  if (!cloud || cloud.cover < 0.9) return clearSm;
  const inside = Math.max(0, Math.min(1, Math.min(altFt - cloud.baseFt, cloud.topFt - altFt) / 150));
  // Blend by ratio so the ground fades away evenly.
  return Math.min(clearSm, clearSm * Math.pow(0.08 / clearSm, inside));
}

/** Compass direction of the sun, degrees true, good to a few degrees. */
export function sunAzimuth(date: Date, lat: number, lon: number): number {
  const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
  const declination = -23.44 * Math.cos(rad * (360 / 365) * (day + 10)) * rad;
  const hourAngle = (date.getUTCHours() + date.getUTCMinutes() / 60 + lon / 15 - 12) * 15 * rad;
  const az = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat * rad) - Math.tan(declination) * Math.cos(lat * rad));
  return (az / rad + 180 + 360) % 360;
}
