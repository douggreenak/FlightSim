import { destination, wrap360, type LatLon } from '../nav/geo';
import { hasAzimuth, radialFrom, type Navaid } from '../nav/vor';
import type { Airport } from '../scene';
import type { Stretch } from '../nav/airways';
import type { createMapBase } from './mapBase';

/** The dark edge round map text, and the plate behind the scale and the key. */
const HALO = 'rgba(6,10,13,0.8)', PLATE = 'rgba(8,12,16,0.6)';

/** Whether airway names and radials are thinned out at a map radius: from 30 NM, where a leg's name on every stretch buries the map. */
export const airwayLabelsThinned = (radiusNm: number): boolean => radiusNm >= 30;

export function drawMap(g: CanvasRenderingContext2D, navaids: Navaid[], own: LatLon, headingTrue: number,
  track: LatLon[], radiusNm: number, route: LatLon[], tuned: { station?: Navaid; obs: number }[], airports: Airport[] = [], airways: Stretch[] = [], explain = false, variation = 0, base?: ReturnType<typeof createMapBase>) {
  const { width: w, height: h } = g.canvas;
  const px = w / 2 / radiusNm, cos = Math.cos((own.lat * Math.PI) / 180);
  // Magnetic north is up, as on the compass, the radials and the headings flown.
  const turn = (variation * Math.PI) / 180, c = Math.cos(turn), s = Math.sin(turn);
  const xy = (p: LatLon): [number, number] => {
    const east = (p.lon - own.lon) * 60 * cos * px, north = (p.lat - own.lat) * 60 * px;
    return [w / 2 + east * c - north * s, h / 2 - (east * s + north * c)];
  };
  if (base) base.draw(g, own, radiusNm, variation);
  else { g.fillStyle = '#10161c'; g.fillRect(0, 0, w, h); }

  // Victor airways lie underneath, each a radial or two joined up.
  g.font = '10px sans-serif'; g.lineWidth = 1;
  const written: [number, number][] = [];
  /** Text with a thin dark halo, so that it reads over relief, water and roads alike. */
  const write = (text: string, x: number, y: number) => {
    const width = g.lineWidth;
    g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = HALO; g.strokeText(text, x, y); g.lineWidth = width;
    g.fillText(text, x, y);
  };
  /** Text goes only where there is not some already. */
  const label = (text: string, x: number, y: number) => {
    if (x < -10 || x > w || y < 10 || y > h - 40 || (x > w - 70 && y > h - 80) || written.some(([u, v]) => Math.abs(u - x) < 34 && Math.abs(v - y) < 12)) return;
    written.push([x, y]);
    // The station names come after and keep clear of what is already written.
    taken.push({ x, y: y - 9, w: g.measureText(text).width, h: 11 });
    write(text, x, y);
  };
  // Names of stations and fields are placed once everything else is down: nearest first, each at the first free corner.
  // The scale, the key, the north arrow and the aircraft keep their places clear.
  const bar = [50, 20, 10, 5, 2, 1].find(n => n <= radiusNm / 2) ?? 1;
  type Box = { x: number; y: number; w: number; h: number };
  const range = `Map radius ${Math.round(radiusNm)} NM · magnetic north up`;
  g.font = '11px sans-serif';
  const scaleBox: Box = { x: 0, y: h - 34, w: Math.max(g.measureText(range).width + 12, 16 + bar * px + g.measureText(`${bar} NM`).width), h: 34 };
  const keyBox: Box = { x: w - 58, y: h - 72, w: 58, h: 72 }, northBox: Box = { x: w - 28, y: 2, w: 26, h: 38 };
  g.font = '10px sans-serif';
  const taken: Box[] = [scaleBox, keyBox, northBox, { x: w / 2 - 12, y: h / 2 - 14, w: 24, h: 26 }];
  const tags: { text: string; x: number; y: number; colour: string; rank: number }[] = [];
  const clear = (b: Box) => b.x >= 2 && b.y >= 2 && b.x + b.w <= w - 2 && b.y + b.h <= h - 2 &&
    !taken.some(t => b.x < t.x + t.w && t.x < b.x + b.w && b.y < t.y + t.h && t.y < b.y + b.h);
  // Station names are written last, so their places are kept clear.
  for (const n of navaids) {
    if (n.ils || !(hasAzimuth(n) || radiusNm < 60)) continue;
    const [x, y] = xy(n);
    written.push([x + 6, y - 4], [x + 36, y - 4]);
  }
  for (const { ends: [a, b] } of airways) {
    g.strokeStyle = '#3d5670'; g.beginPath(); g.moveTo(...xy(a)); g.lineTo(...xy(b)); g.stroke();
  }
  // From 30 NM out the airways crowd the map: their radials are left to the closer maps, and a name is written only on a long stretch and not again near itself.
  const crowded = airwayLabelsThinned(radiusNm), named: { text: string; x: number; y: number }[] = [];
  for (const { names, ends } of airways) {
    const [[x0, y0], [x1, y1]] = ends.map(xy), length = Math.hypot(x1 - x0, y1 - y0);
    // The radial to set on the OBS, just outside each station's compass rose.
    ends.forEach((end, i) => {
      if (end.radial === null || radiusNm > 40 || crowded || length < 45) return;
      const [x, y] = i ? [x1, y1] : [x0, y0], [u, v] = i ? [x0, y0] : [x1, y1];
      g.fillStyle = '#8fc4f0';
      label(`${String(end.radial).padStart(3, '0')}°`, x + ((u - x) / length) * 44 - 10, y + ((v - y) / length) * 44 + 4);
    });
    g.fillStyle = '#6f8aa6';
    if (radiusNm <= 80 && length > (crowded ? 90 : 40)) {
      const text = names.join(' '), x = (x0 + x1) / 2 + 3, y = (y0 + y1) / 2 - 3;
      if (crowded && named.some(n => (n.text === text ? Math.hypot(n.x - x, n.y - y) < 150 : Math.abs(n.x - x) < 60 && Math.abs(n.y - y) < 16))) continue;
      named.push({ text, x, y });
      label(text, x, y);
    }
  }
  // Where legs meet away from a station is a fix, marked with the chart's triangle.
  if (radiusNm <= 20) {
    g.strokeStyle = g.fillStyle = '#6f8aa6';
    for (const end of airways.flatMap(s => s.ends)) {
      if (end.station) continue;
      const [x, y] = xy(end);
      g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 4, y + 3); g.lineTo(x - 4, y + 3); g.closePath(); g.stroke();
      label(end.id, x + 6, y + 9);
    }
  }

  // Airports as their runways, drawn true to shape close in and as short strokes far out.
  g.font = '10px sans-serif'; g.strokeStyle = g.fillStyle = '#aab2bc'; g.lineCap = 'round';
  for (const airport of airports) {
    let longest = 0;
    for (const { ends: [a, b] } of airport.runways) longest = Math.max(longest, Math.hypot((b.lon - a.lon) * 60 * cos, (b.lat - a.lat) * 60));
    // Zoomed far out, a stroke for every strip is just speckle: only the fields of about 4000 feet or more, as dots.
    if (radiusNm > 60) {
      const [x, y] = xy(airport.runways[0].ends[0]);
      if (longest > 0.65 && x > -4 && x < w + 4 && y > -4 && y < h + 4) { g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); }
      continue;
    }
    for (const { ends: [a, b] } of airport.runways) {
      let [x0, y0] = xy(a), [x1, y1] = xy(b);
      if (x0 < -20 || x0 > w + 20 || y0 < -20 || y0 > h + 20) continue;
      const length = Math.hypot(x1 - x0, y1 - y0), grow = Math.max(1, 5 / Math.max(0.1, length));
      [x0, x1] = [(x0 + x1) / 2 - ((x1 - x0) / 2) * grow, (x0 + x1) / 2 + ((x1 - x0) / 2) * grow];
      [y0, y1] = [(y0 + y1) / 2 - ((y1 - y0) / 2) * grow, (y0 + y1) / 2 + ((y1 - y0) / 2) * grow];
      g.lineWidth = 2.5; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    // Far out, only the fields with about 4000 feet or more are named.
    if (longest && (radiusNm <= 20 || (radiusNm <= 60 && longest > 0.65))) {
      const [x, y] = xy(airport.runways[0].ends[0]);
      tags.push({ text: airport.id, x, y, colour: '#aab2bc', rank: 1 });
    }
  }
  g.lineCap = 'butt';

  // Selected course line through each tuned station.
  tuned.forEach(({ station, obs }, i) => {
    if (!station || !hasAzimuth(station)) return;
    const bearing = wrap360(obs + (station.declination ?? 0));
    g.strokeStyle = i ? '#c7f' : '#fc0'; g.lineWidth = 1; g.setLineDash([6, 4]);
    g.beginPath(); g.moveTo(...xy(destination(station, bearing + 180, 100))); g.lineTo(...xy(station));
    g.lineTo(...xy(destination(station, bearing, 100))); g.stroke(); g.setLineDash([]);
  });

  // For learning: how the first receiver sees the aircraft.
  const first = tuned[0]?.station;
  if (explain && first && hasAzimuth(first)) {
    const course = wrap360(tuned[0].obs + (first.declination ?? 0));
    // Square across the course lies the line where TO changes to FROM.
    g.strokeStyle = '#fc08'; g.lineWidth = 1; g.setLineDash([2, 3]);
    g.beginPath(); g.moveTo(...xy(destination(first, course + 90, 100))); g.lineTo(...xy(destination(first, course - 90, 100))); g.stroke();
    g.setLineDash([]);
    g.font = 'bold 13px sans-serif'; g.fillStyle = '#fc0';
    for (const [word, way] of [['FROM', course], ['TO', course + 180]] as const) {
      const [x, y] = xy(destination(first, wrap360(way), radiusNm * 0.55));
      write(word, x - g.measureText(word).width / 2, y);
    }
    // The radial the aircraft is on, whichever way it points.
    const [x, y] = xy(first), [ox, oy] = xy(own);
    g.strokeStyle = g.fillStyle = '#fff'; g.beginPath(); g.moveTo(x, y); g.lineTo(ox, oy); g.stroke();
    const radial = String(Math.round(radialFrom(first, own)) % 360).padStart(3, '0');
    write(`R-${radial}`, (x + ox) / 2 + 5, (y + oy) / 2 - 4);
  }

  g.strokeStyle = '#f6f'; g.lineWidth = 2; g.beginPath();
  route.forEach((p, i) => (i ? g.lineTo(...xy(p)) : g.moveTo(...xy(p))));
  g.stroke();

  g.strokeStyle = '#4ad'; g.lineWidth = 2; g.beginPath();
  track.forEach((p, i) => (i ? g.lineTo(...xy(p)) : g.moveTo(...xy(p))));
  g.stroke();

  g.font = '11px sans-serif';
  for (const n of navaids) {
    if (n.ils) {
      // A feather pointing back down the approach.
      if (radiusNm <= 20) {
        const end = (deg: number) => xy(destination(n, n.ils!.course + 180 + deg, 10));
        g.strokeStyle = '#d96'; g.lineWidth = 1; g.beginPath(); g.moveTo(...xy(n));
        g.lineTo(...end(-2.5)); g.lineTo(...end(0)); g.lineTo(...xy(n)); g.lineTo(...end(2.5)); g.lineTo(...end(0)); g.stroke();
        g.fillStyle = '#d96'; const [lx, ly] = end(0), ils = `${n.id} ${n.freq}`;
        write(ils, lx + 4, ly + 4); taken.push({ x: lx + 4, y: ly - 5, w: g.measureText(ils).width, h: 11 });
      }
      continue;
    }
    const [x, y] = xy(n);
    g.strokeStyle = g.fillStyle = hasAzimuth(n) ? '#6e6' : '#888';
    g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 4, 0, 7); g.stroke();
    // Compass rose, turned to the station's own north.
    if (hasAzimuth(n) && radiusNm <= 40) {
      g.lineWidth = 1;
      for (let radial = 0; radial < 360; radial += 30) {
        const a = ((radial + (n.declination ?? 0) - variation) * Math.PI) / 180, inner = radial === 0 ? 14 : 24;
        g.beginPath(); g.moveTo(x + inner * Math.sin(a), y - inner * Math.cos(a)); g.lineTo(x + 28 * Math.sin(a), y - 28 * Math.cos(a)); g.stroke();
      }
    }
    if (hasAzimuth(n) || radiusNm < 60) tags.push({ text: `${n.id} ${n.freq ?? ''}`, x, y, colour: g.fillStyle as string, rank: hasAzimuth(n) ? 0 : 2 });
  }
  // Nearest the aircraft first, so the stations in front of the pilot keep their names when the map is crowded.
  const room = (t: { x: number; y: number }) => Math.hypot(t.x - w / 2, t.y - h / 2);
  for (const { text, x, y, colour } of tags.sort((a, b) => a.rank - b.rank || room(a) - room(b))) {
    g.fillStyle = colour;
    const wide = g.measureText(text).width;
    // The corners beside the mark first. Where they are taken (two stations a few pixels apart, or one under the aircraft),
    // the name stands further off with a thin line back to its mark.
    const near = [[6, -4], [6, 12], [-6 - wide, -4], [-6 - wide, 12]], far = [24, 44].flatMap(d => [[d, -d], [d, d + 8], [-d - wide, -d], [-d - wide, d + 8]]);
    for (const [i, [dx, dy]] of [...near, ...far].entries()) {
      const box = { x: x + dx, y: y + dy - 9, w: wide, h: 11 };
      if (!clear(box)) continue;
      taken.push(box);
      if (i >= near.length) {
        g.strokeStyle = colour; g.globalAlpha = 0.55; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y);
        g.lineTo(Math.max(box.x, Math.min(box.x + wide, x)), box.y + (box.y > y ? 0 : box.h)); g.stroke(); g.globalAlpha = 1;
      }
      write(text, x + dx, y + dy);
      break;
    }
  }

  // Towns and villages last, in whatever room the stations and fields have left. Larger places first.
  if (base) {
    g.font = '10px sans-serif';
    for (const place of base.places(radiusNm)) {
      const [x, y] = xy(place);
      if (x < 4 || x > w - 4 || y < 4 || y > h - 4) continue;
      const wide = g.measureText(place.name).width, colour = place.rank <= 1 ? '#e2d6aa' : '#b9ae8a';
      const fits = [[6, 3], [6, 14], [-6 - wide, 3], [-6 - wide, 14]].map(([dx, dy]) => ({ x: x + dx, y: y + dy - 9, w: wide, h: 11, dx, dy })).find(clear);
      if (!fits) continue;
      taken.push(fits, { x: x - 3, y: y - 3, w: 6, h: 6 });
      g.fillStyle = colour; g.fillRect(x - 2, y - 2, 4, 4);
      g.strokeStyle = '#0a0f0cd0'; g.lineWidth = 3; g.lineJoin = 'round'; g.strokeText(place.name, x + fits.dx, y + fits.dy);
      g.fillText(place.name, x + fits.dx, y + fits.dy);
    }
    g.font = '11px sans-serif';
  }

  g.save(); g.translate(w / 2, h / 2); g.rotate(((headingTrue - variation) * Math.PI) / 180);
  // Smaller when zoomed out, where it would hide the stations around it.
  const icon = radiusNm > 60 ? 0.6 : radiusNm > 20 ? 0.8 : 1;
  g.scale(icon, icon);
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -10); g.lineTo(6, 8); g.lineTo(0, 4); g.lineTo(-6, 8); g.fill();
  g.restore();
  // A scale bar, a round number of miles long, and the range, on a dark plate of their own.
  const plate = (b: Box) => {
    g.fillStyle = PLATE; g.beginPath();
    if (g.roundRect) g.roundRect(b.x, b.y, b.w, b.h, 4); else g.rect(b.x, b.y, b.w, b.h);
    g.fill();
  };
  g.font = '11px sans-serif';
  plate({ ...scaleBox, x: 2, y: scaleBox.y - 2, w: scaleBox.w - 2 }); plate(keyBox); plate(northBox);
  g.strokeStyle = g.fillStyle = '#c4c9cf'; g.lineWidth = 2; g.beginPath();
  g.moveTo(6, h - 25); g.lineTo(6, h - 21); g.lineTo(6 + bar * px, h - 21); g.lineTo(6 + bar * px, h - 25); g.stroke();
  g.fillText(`${bar} NM`, 10 + bar * px, h - 19);
  g.fillStyle = '#aab2bc'; g.fillText(range, 6, h - 6);
  // North arrow, and a key to the colours.
  g.fillStyle = '#c4c9cf'; g.beginPath(); g.moveTo(w - 14, 8); g.lineTo(w - 9, 22); g.lineTo(w - 14, 18); g.lineTo(w - 19, 22); g.fill();
  g.textAlign = 'center'; g.fillText('N', w - 14, 34); g.textAlign = 'left';
  [['#6e6', 'VOR'], ['#d96', 'ILS'], ['#3d9bd0', 'Flown'], ['#fc0', 'OBS 1'], ['#c7f', 'OBS 2']].forEach(([colour, name], i) => {
    g.fillStyle = colour; g.fillRect(w - 52, h - 66 + i * 12, 8, 3); g.fillText(name, w - 40, h - 61 + i * 12);
  });
}
