import { destination, wrap360, type LatLon } from '../nav/geo';
import { hasAzimuth, type Navaid } from '../nav/vor';

export function drawMap(g: CanvasRenderingContext2D, navaids: Navaid[], own: LatLon, headingTrue: number,
  track: LatLon[], radiusNm: number, route: LatLon[], tuned: { station?: Navaid; obs: number }[]) {
  const { width: w, height: h } = g.canvas;
  const px = w / 2 / radiusNm, cos = Math.cos((own.lat * Math.PI) / 180);
  const xy = (p: LatLon): [number, number] => [w / 2 + (p.lon - own.lon) * 60 * cos * px, h / 2 - (p.lat - own.lat) * 60 * px];
  g.fillStyle = '#10161c'; g.fillRect(0, 0, w, h);

  // Selected course line through each tuned station.
  tuned.forEach(({ station, obs }, i) => {
    if (!station || !hasAzimuth(station)) return;
    const bearing = wrap360(obs + (station.declination ?? 0));
    g.strokeStyle = i ? '#c7f' : '#fc0'; g.lineWidth = 1; g.setLineDash([6, 4]);
    g.beginPath(); g.moveTo(...xy(destination(station, bearing + 180, 100))); g.lineTo(...xy(station));
    g.lineTo(...xy(destination(station, bearing, 100))); g.stroke(); g.setLineDash([]);
  });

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
        const a = ((radial + (n.declination ?? 0)) * Math.PI) / 180, inner = radial === 0 ? 14 : 24;
        g.beginPath(); g.moveTo(x + inner * Math.sin(a), y - inner * Math.cos(a)); g.lineTo(x + 28 * Math.sin(a), y - 28 * Math.cos(a)); g.stroke();
      }
    }
    if (hasAzimuth(n) || radiusNm < 60) g.fillText(`${n.id} ${n.freq ?? ''}`, x + 6, y - 4);
  }

  g.save(); g.translate(w / 2, h / 2); g.rotate((headingTrue * Math.PI) / 180);
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -10); g.lineTo(6, 8); g.lineTo(0, 4); g.lineTo(-6, 8); g.fill();
  g.restore();
  g.fillStyle = '#999'; g.fillText(`${radiusNm} NM · true north up`, 6, h - 6);
}
