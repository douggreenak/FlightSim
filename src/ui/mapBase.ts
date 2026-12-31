import type { LatLon } from '../nav/geo';
import type { Road } from '../terrain/roads';
import type { Water } from '../terrain/water';

/** The lowest road rank (0 motorway to 5 residential) worth drawing at a map radius: the busier roads first, side streets only close in. */
export function roadRankLimit(radiusNm: number): number {
  return radiusNm <= 8 ? 5 : radiusNm <= 20 ? 4 : radiusNm <= 45 ? 3 : radiusNm <= 90 ? 2 : 1;
}

/** Whether the picture kept from an earlier moment still serves: same scale and turn, and the aircraft not far from where it was drawn. */
export function stillFits(kept: { radius: number; turn: number; w: number; h: number; dx: number; dy: number } | null, now: { radius: number; turn: number; w: number; h: number; dx: number; dy: number }): boolean {
  return !!kept && kept.radius === now.radius && kept.w === now.w && kept.h === now.h && Math.abs(kept.turn - now.turn) < 0.002 &&
    Math.abs(now.dx - kept.dx) < now.w / 4 && Math.abs(now.dy - kept.dy) < now.h / 4;
}

const LAND = '#15201b', WATER = '#1b4668';
const ROAD_COLOUR = ['#6d737a', '#6d737a', '#5b6168', '#4a5056', '#3d4348', '#32373c'];
const ROAD_WIDTH = [2, 1.8, 1.4, 1.1, 1, 1];

interface Box { s: number; n: number; w: number; e: number }
const boxOf = (lats: number[], lons: number[]): Box => ({ s: Math.min(...lats), n: Math.max(...lats), w: Math.min(...lons), e: Math.max(...lons) });

/**
 * The ground under the map: water in blue and roads in grey. It is drawn into a spare canvas twice the map's size
 * and shifted as the aircraft moves, so that the thousands of lines are drawn again only now and then.
 */
export function createMapBase() {
  let bodies: (Box & { rings: number[][] })[] = [];
  let roads: (Box & { road: Road })[] = [];
  let spare: HTMLCanvasElement | null = null;
  let kept: { radius: number; turn: number; w: number; h: number; dx: number; dy: number } | null = null;
  let anchor: LatLon = { lat: 0, lon: 0 }, version = 0, drawnVersion = -1;

  return {
    loadWater(data: Water) {
      bodies = data.map(rings => ({ rings, ...boxOf(rings.flatMap(r => r.filter((_, i) => i % 2 === 0)), rings.flatMap(r => r.filter((_, i) => i % 2))) }));
      version++;
    },
    loadRoads(data: Road[]) {
      roads = data.map(road => ({ road, ...boxOf(road.points.map(p => p.lat), road.points.map(p => p.lon)) }));
      version++;
    },
    /** Paints the land, water and roads of the map's view into g. */
    draw(g: CanvasRenderingContext2D, own: LatLon, radiusNm: number, variation: number) {
      const { width: w, height: h } = g.canvas;
      g.fillStyle = LAND; g.fillRect(0, 0, w, h);
      if (!bodies.length && !roads.length) return;
      const px = w / 2 / radiusNm, cos = Math.cos((own.lat * Math.PI) / 180), turn = (variation * Math.PI) / 180;
      // Metres east and north of the anchor become pixels in the turned map.
      const project = (at: LatLon, from: LatLon): [number, number] => {
        const east = (at.lon - from.lon) * 60 * cos * px, north = (at.lat - from.lat) * 60 * px;
        return [east * Math.cos(turn) - north * Math.sin(turn), -(east * Math.sin(turn) + north * Math.cos(turn))];
      };
      const [dx, dy] = project(own, anchor), now = { radius: radiusNm, turn, w, h, dx, dy };
      if (!spare || drawnVersion !== version || !stillFits(kept, now)) {
        spare ??= document.createElement('canvas');
        if (spare.width !== w * 2 || spare.height !== h * 2) { spare.width = w * 2; spare.height = h * 2; }
        anchor = { lat: own.lat, lon: own.lon };
        paint(spare.getContext('2d')!, anchor, px, cos, turn, radiusNm);
        kept = { ...now, dx: 0, dy: 0 };
        drawnVersion = version;
      }
      const [ox, oy] = project(own, anchor);
      g.drawImage(spare, Math.round(w / 2 + ox), Math.round(h / 2 + oy), w, h, 0, 0, w, h);
    },
  };

  function paint(c: CanvasRenderingContext2D, from: LatLon, px: number, cos: number, turn: number, radiusNm: number) {
    const w = c.canvas.width, h = c.canvas.height, sin = Math.sin(turn), cosT = Math.cos(turn);
    c.fillStyle = LAND; c.fillRect(0, 0, w, h);
    const x = (lat: number, lon: number): [number, number] => {
      const east = (lon - from.lon) * 60 * cos * px, north = (lat - from.lat) * 60 * px;
      return [w / 2 + east * cosT - north * sin, h / 2 - (east * sin + north * cosT)];
    };
    // The box of ground this canvas covers, generously: the turn is ignored, which only makes it larger.
    const reachNm = Math.hypot(w, h) / 2 / px, dLat = reachNm / 60, dLon = reachNm / 60 / Math.max(0.1, cos);
    const seen = (b: Box) => b.n >= from.lat - dLat && b.s <= from.lat + dLat && b.e >= from.lon - dLon && b.w <= from.lon + dLon;

    c.fillStyle = WATER;
    for (const body of bodies) {
      // Ponds smaller than a pixel would only be specks.
      if (!seen(body) || ((body.n - body.s) * 60 * px < 1 && (body.e - body.w) * 60 * cos * px < 1)) continue;
      c.beginPath();
      for (const ring of body.rings) {
        let lx = NaN, ly = NaN;
        for (let i = 0; i + 1 < ring.length; i += 2) {
          const [u, v] = x(ring[i], ring[i + 1]);
          if (Math.abs(u - lx) < 0.7 && Math.abs(v - ly) < 0.7) continue;
          if (isNaN(lx)) c.moveTo(u, v); else c.lineTo(u, v);
          lx = u; ly = v;
        }
        c.closePath();
      }
      c.fill('evenodd');
    }

    const limit = roadRankLimit(radiusNm);
    c.lineCap = c.lineJoin = 'round';
    // Drawn from the smallest to the busiest, so that the main roads lie over the side streets.
    for (let rank = limit; rank >= 0; rank--) {
      c.strokeStyle = ROAD_COLOUR[rank]; c.lineWidth = ROAD_WIDTH[rank]; c.beginPath();
      for (const { road, ...box } of roads) {
        if (road.rank !== rank || !seen(box)) continue;
        road.points.forEach((p, i) => { const [u, v] = x(p.lat, p.lon); if (i) c.lineTo(u, v); else c.moveTo(u, v); });
      }
      c.stroke();
    }
  }
}
