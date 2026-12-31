import { destination, wrap360, type LatLon } from '../nav/geo';
import { hasAzimuth, radialFrom, type Navaid } from '../nav/vor';
import type { Airport } from '../scene';
import type { Stretch } from '../nav/airways';

export function drawMap(g: CanvasRenderingContext2D, navaids: Navaid[], own: LatLon, headingTrue: number,
  track: LatLon[], radiusNm: number, route: LatLon[], tuned: { station?: Navaid; obs: number }[], airports: Airport[] = [], airways: Stretch[] = [], explain = false, variation = 0) {
  const { width: w, height: h } = g.canvas;
  const px = w / 2 / radiusNm, cos = Math.cos((own.lat * Math.PI) / 180);
  // Magnetic north is up, as on the compass, the radials and the headings flown.
  const turn = (variation * Math.PI) / 180, c = Math.cos(turn), s = Math.sin(turn);
  const xy = (p: LatLon): [number, number] => {
    const east = (p.lon - own.lon) * 60 * cos * px, north = (p.lat - own.lat) * 60 * px;
    return [w / 2 + east * c - north * s, h / 2 - (east * s + north * c)];
  };
  g.fillStyle = '#10161c'; g.fillRect(0, 0, w, h);

  // Victor airways lie underneath, each a radial or two joined up.
  g.font = '10px sans-serif'; g.lineWidth = 1;
  const written: [number, number][] = [];
  /** Text goes only where there is not some already. */
  const label = (text: string, x: number, y: number) => {
    if (x < -10 || x > w || y < 10 || y > h - 34 || (x > w - 70 && y > h - 80) || written.some(([u, v]) => Math.abs(u - x) < 34 && Math.abs(v - y) < 12)) return;
    written.push([x, y]);
    g.fillText(text, x, y);
  };
  // Station names are written last, so their places are kept clear.
  for (const n of navaids) {
    if (n.ils || !(hasAzimuth(n) || radiusNm < 60)) continue;
    const [x, y] = xy(n);
    written.push([x + 6, y - 4], [x + 36, y - 4]);
  }
  for (const { ends: [a, b] } of airways) {
    g.strokeStyle = '#3d5670'; g.beginPath(); g.moveTo(...xy(a)); g.lineTo(...xy(b)); g.stroke();
  }
  for (const { names, ends } of airways) {
    const [[x0, y0], [x1, y1]] = ends.map(xy), length = Math.hypot(x1 - x0, y1 - y0);
    // The radial to set on the OBS, just outside each station's compass rose.
    ends.forEach((end, i) => {
      if (end.radial === null || radiusNm > 40 || length < 45) return;
      const [x, y] = i ? [x1, y1] : [x0, y0], [u, v] = i ? [x0, y0] : [x1, y1];
      g.fillStyle = '#8fc4f0';
      label(`${String(end.radial).padStart(3, '0')}°`, x + ((u - x) / length) * 44 - 10, y + ((v - y) / length) * 44 + 4);
    });
    g.fillStyle = '#6f8aa6';
    if (radiusNm <= 80 && length > 40) label(names.join(' '), (x0 + x1) / 2 + 3, (y0 + y1) / 2 - 3);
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
    for (const { ends: [a, b] } of airport.runways) {
      let [x0, y0] = xy(a), [x1, y1] = xy(b);
      if (x0 < -20 || x0 > w + 20 || y0 < -20 || y0 > h + 20) continue;
      const length = Math.hypot(x1 - x0, y1 - y0), grow = Math.max(1, 5 / Math.max(0.1, length));
      [x0, x1] = [(x0 + x1) / 2 - ((x1 - x0) / 2) * grow, (x0 + x1) / 2 + ((x1 - x0) / 2) * grow];
      [y0, y1] = [(y0 + y1) / 2 - ((y1 - y0) / 2) * grow, (y0 + y1) / 2 + ((y1 - y0) / 2) * grow];
      g.lineWidth = 2.5; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      longest = Math.max(longest, Math.hypot((b.lon - a.lon) * 60 * cos, (b.lat - a.lat) * 60));
    }
    // Far out, only the fields with about 4000 feet or more are named.
    if (longest && (radiusNm <= 20 || (radiusNm <= 60 && longest > 0.65))) {
      const [x, y] = xy(airport.runways[0].ends[0]);
      g.fillText(airport.id, x + 5, y + 11);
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
      g.fillText(word, x - g.measureText(word).width / 2, y);
    }
    // The radial the aircraft is on, whichever way it points.
    const [x, y] = xy(first), [ox, oy] = xy(own);
    g.strokeStyle = g.fillStyle = '#fff'; g.beginPath(); g.moveTo(x, y); g.lineTo(ox, oy); g.stroke();
    const radial = String(Math.round(radialFrom(first, own)) % 360).padStart(3, '0');
    g.fillText(`R-${radial}`, (x + ox) / 2 + 5, (y + oy) / 2 - 4);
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
        g.fillStyle = '#d96'; const [lx, ly] = end(0); g.fillText(`${n.id} ${n.freq}`, lx + 4, ly + 4);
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
    if (hasAzimuth(n) || radiusNm < 60) g.fillText(`${n.id} ${n.freq ?? ''}`, x + 6, y - 4);
  }

  g.save(); g.translate(w / 2, h / 2); g.rotate(((headingTrue - variation) * Math.PI) / 180);
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -10); g.lineTo(6, 8); g.lineTo(0, 4); g.lineTo(-6, 8); g.fill();
  g.restore();
  // A scale bar, a round number of miles long, and the range.
  const bar = [50, 20, 10, 5, 2, 1].find(n => n <= radiusNm / 2) ?? 1;
  g.strokeStyle = g.fillStyle = '#999'; g.lineWidth = 2; g.beginPath();
  g.moveTo(6, h - 24); g.lineTo(6, h - 20); g.lineTo(6 + bar * px, h - 20); g.lineTo(6 + bar * px, h - 24); g.stroke();
  g.fillText(`${bar} NM`, 10 + bar * px, h - 18);
  g.fillText(`${Math.round(radiusNm)} NM · magnetic north up`, 6, h - 6);
  // North arrow, and a key to the colours.
  g.beginPath(); g.moveTo(w - 14, 8); g.lineTo(w - 9, 22); g.lineTo(w - 14, 18); g.lineTo(w - 19, 22); g.fill();
  g.textAlign = 'center'; g.fillText('N', w - 14, 34); g.textAlign = 'left';
  [['#6e6', 'VOR'], ['#d96', 'ILS'], ['#3d9bd0', 'Flown'], ['#fc0', 'OBS 1'], ['#c7f', 'OBS 2']].forEach(([colour, name], i) => {
    g.fillStyle = colour; g.fillRect(w - 52, h - 66 + i * 12, 8, 3); g.fillText(name, w - 40, h - 61 + i * 12);
  });
}
