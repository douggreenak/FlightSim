import { bearing3 } from '../nav/geo';

/** A latitude and longitude as a flight management computer writes them: N64°48.6 W147°51.6. */
export function latLonText(lat: number, lon: number) {
  const part = (v: number, plus: string, minus: string, digits: number) => {
    const a = Math.abs(v);
    let deg = Math.floor(a), min = Math.round((a - deg) * 600) / 10;
    if (min >= 60) { deg += 1; min = 0; }
    return `${v < 0 ? minus : plus}${String(deg).padStart(digits, '0')}°${min.toFixed(1).padStart(4, '0')}`;
  };
  return `${part(lat, 'N', 'S', 2)} ${part(lon, 'E', 'W', 3)}`;
}

export interface CduInput {
  lat: number; lon: number; groundKts: number; altFt: number; headingMag: number;
  /** The leg being flown, or null with no route. */
  route: { to: string; distanceNm: number; bearingMag: number } | null;
}

/** Minutes to go as h+mm, or dashes when the aircraft is hardly moving. */
export function timeToGo(distanceNm: number, groundKts: number) {
  if (groundKts < 30) return '--+--';
  const minutes = Math.round((distanceNm / groundKts) * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}+${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * What the two control display units show: position on the left and progress on the right.
 * Each page is its title, then pairs of a small label and a value, joined by newlines.
 */
export function cduPages(d: CduInput) {
  const left = ['POS REF', 'GPS POS', latLonText(d.lat, d.lon), 'GS / HDG', `${Math.round(d.groundKts)}KT / ${bearing3(d.headingMag)}°`, 'ALTITUDE', `${Math.round(d.altFt)}FT`];
  const r = d.route;
  const right = ['PROGRESS', 'TO', r ? r.to : '------', 'DIST / TIME', r ? `${r.distanceNm.toFixed(1)}NM / ${timeToGo(r.distanceNm, d.groundKts)}` : '---.-NM / --+--', 'BRG', r ? `${bearing3(r.bearingMag)}°` : '---°'];
  return [left.join('\n'), right.join('\n')];
}
