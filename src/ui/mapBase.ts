import type { LatLon } from '../nav/geo';
import type { Road } from '../terrain/roads';
import type { Water } from '../terrain/water';
import { contourStepFt, paintContours, paintRelief, reliefZoom, spotHeights, type Spot } from './mapRelief';

/** The lowest road rank (0 motorway to 5 residential) worth drawing at a map radius: the busier roads first, side streets only close in. */
export function roadRankLimit(radiusNm: number): number {
  return radiusNm <= 8 ? 5 : radiusNm <= 20 ? 4 : radiusNm <= 45 ? 3 : radiusNm <= 90 ? 2 : 1;
}

/** Whether the picture kept from an earlier moment still serves: same scale and turn, and the aircraft not far from where it was drawn. */
export function stillFits(kept: { radius: number; turn: number; w: number; h: number; dx: number; dy: number } | null, now: { radius: number; turn: number; w: number; h: number; dx: number; dy: number }): boolean {
  return !!kept && kept.radius === now.radius && kept.w === now.w && kept.h === now.h && Math.abs(kept.turn - now.turn) < 0.002 &&
    Math.abs(now.dx - kept.dx) < now.w / 4 && Math.abs(now.dy - kept.dy) < now.h / 4;
}

/** The lowest place rank (0 city, 1 town, 2 village, 3 hamlet) named at a map radius. */
export function placeRankLimit(radiusNm: number): number {
  return radiusNm <= 15 ? 3 : radiusNm <= 45 ? 2 : 1;
}

/** A map at least this many pixels across is the big one, which gets contour lines and spot heights. */
export const BIG_MAP = 360;

/** A height in metres as the feet an altimeter reads, with a comma: 5,240. */
export const feetLabel = (m: number): string => String(Math.round((m * 3.28084) / 10) * 10).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Pixels of the spare canvas to a cell of the relief grid. */
const RELIEF_CELL = 4;
const LAND = '#15201b', WATER = '#1b4668';
const ROAD_COLOUR = ['#6d737a', '#6d737a', '#5b6168', '#4a5056', '#3d4348', '#32373c'];
const ROAD_WIDTH = [2, 1.8, 1.4, 1.1, 1, 1];
/** Far out, a road is a thin line among relief and water: lighter and a little wider, so that the main roads still read at 40 NM and 160 NM. */
const FAR_ROAD_COLOUR = ['#b4bbc2', '#aab2b9', '#99a1a8', '#858d94', '#6d737a', '#5b6168'];
const FAR_ROAD_WIDTH = [2.6, 2.2, 1.8, 1.5, 1.2, 1];
/** The colour and width (map pixels) to draw a road of a rank at a map radius. */
export function roadLook(rank: number, radiusNm: number): { colour: string; width: number } {
  const far = radiusNm > 15;
  return { colour: (far ? FAR_ROAD_COLOUR : ROAD_COLOUR)[rank], width: (far ? FAR_ROAD_WIDTH : ROAD_WIDTH)[rank] };
}

interface Box { s: number; n: number; w: number; e: number }
const boxOf = (lats: number[], lons: number[]): Box => ({ s: Math.min(...lats), n: Math.max(...lats), w: Math.min(...lons), e: Math.max(...lons) });

/**
 * The ground under the map: water in blue and roads in grey. It is drawn into a spare canvas twice the map's size
 * and shifted as the aircraft moves, so that the thousands of lines are drawn again only now and then.
 */
export function createMapBase(height?: (p: LatLon, zoom: number) => number | null) {
  let bodies: (Box & { rings: number[][] })[] = [];
  let roads: (Box & { road: Road })[] = [];
  let spare: HTMLCanvasElement | null = null;
  // The shaded relief has a canvas of its own, so that it can be painted again as elevation tiles arrive without redrawing every road.
  let relief: HTMLCanvasElement | null = null, reliefGrid: HTMLCanvasElement | null = null;
  let lastGrid: { heights: Float32Array; cols: number; rows: number } | null = null;
  let reliefWaiting = false, reliefAt = 0, reliefTries = 0, reliefPlace: { from: LatLon; px: number; cos: number; turn: number } | null = null;
  // Contour lines and spot heights, for the big map only, made once the elevation tiles are all in.
  let contours: HTMLCanvasElement | null = null, contoursReady = false, spots: Spot[] = [];
  let places: [string, number, number, number][] = [];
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
    /** Town and village names, `[name, latitude, longitude, rank]` with the position in ten-thousandths of a degree. */
    loadPlaces(data: [string, number, number, number][]) { places = data; },
    /** The places that are worth a name at this map radius, the largest first. */
    places(radiusNm: number): { name: string; lat: number; lon: number; rank: number }[] {
      const limit = placeRankLimit(radiusNm);
      return places.filter(p => p[3] <= limit).map(([name, lat, lon, rank]) => ({ name, lat: lat / 1e4, lon: lon / 1e4, rank }));
    },
    /** Paints the land, shaded relief, water and roads of the map's view into g. */
    draw(g: CanvasRenderingContext2D, own: LatLon, radiusNm: number, variation: number) {
      const { width: w, height: h } = g.canvas;
      g.fillStyle = LAND; g.fillRect(0, 0, w, h);
      if (!bodies.length && !roads.length && !height) return;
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
        reliefPlace = { from: anchor, px, cos, turn };
        reliefWaiting = !!height; reliefAt = 0; reliefTries = 0; contoursReady = false; spots = [];
      }
      // Tiles still on their way: look again about twice a second until the picture is whole.
      if (reliefWaiting && reliefPlace && performance.now() - reliefAt > 500) {
        reliefAt = performance.now();
        // Offline, or a tile that never comes: give up after about twenty seconds rather than sample for ever.
        reliefWaiting = paintHeights(w * 2, h * 2, reliefPlace) && ++reliefTries < 40;
        // Once the picture is whole (or given up on), the lines and the hill tops, which cost more than the shading, are made once.
        if (!reliefWaiting && w >= BIG_MAP && lastGrid) paintLines(w * 2, h * 2, radiusNm, lastGrid);
      }
      const [ox, oy] = project(own, anchor);
      if (relief && height) g.drawImage(relief, Math.round(w / 2 + ox), Math.round(h / 2 + oy), w, h, 0, 0, w, h);
      if (contoursReady && contours) g.drawImage(contours, Math.round(w / 2 + ox), Math.round(h / 2 + oy), w, h, 0, 0, w, h);
      g.drawImage(spare, Math.round(w / 2 + ox), Math.round(h / 2 + oy), w, h, 0, 0, w, h);
      if (contoursReady && spots.length) drawSpots(g, w, h, Math.round(w / 2 + ox), Math.round(h / 2 + oy));
    },
  };

  /** Contour lines into their own canvas, and the hill tops to name. */
  function paintLines(w: number, h: number, radiusNm: number, grid: { heights: Float32Array; cols: number; rows: number }) {
    contours ??= document.createElement('canvas');
    if (contours.width !== w || contours.height !== h) { contours.width = w; contours.height = h; }
    const c = contours.getContext('2d')!, image = c.createImageData(w, h);
    paintContours(grid.heights, grid.cols, grid.rows, w, h, contourStepFt(radiusNm), image.data);
    c.putImageData(image, 0, 0);
    spots = spotHeights(grid.heights, grid.cols, grid.rows, 8, 150, 40);
    contoursReady = true;
  }

  /** The highest hill tops in view, each a small triangle with its height in feet; spread apart, and clear of the scale, key and aircraft. */
  function drawSpots(g: CanvasRenderingContext2D, w: number, h: number, sx: number, sy: number) {
    const shown: [number, number][] = [];
    g.font = '10px sans-serif'; g.lineJoin = 'round';
    for (const spot of spots) {
      if (shown.length >= 5) break;
      const x = (spot.col + 0.5) * RELIEF_CELL - sx, y = (spot.row + 0.5) * RELIEF_CELL - sy;
      const text = feetLabel(spot.m), wide = g.measureText(text).width;
      if (x < 8 || x + wide + 10 > w - 30 || y < 16 || y > h - 44 || (x > w - 70 && y > h - 80) || (Math.abs(x - w / 2) < 30 && Math.abs(y - h / 2) < 30)) continue;
      if (shown.some(([u, v]) => Math.hypot(u - x, v - y) < 80)) continue;
      shown.push([x, y]);
      g.fillStyle = '#e6d9b4';
      g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 3.5, y + 2); g.lineTo(x - 3.5, y + 2); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(6,10,13,0.8)'; g.lineWidth = 3; g.strokeText(text, x + 6, y + 3);
      g.fillText(text, x + 6, y + 3);
    }
  }

  /** Samples the elevation tiles over the spare canvas's area and paints the relief. True while some tile is still missing. */
  function paintHeights(w: number, h: number, at: { from: LatLon; px: number; cos: number; turn: number }): boolean {
    if (!height) return false;
    const cols = Math.ceil(w / RELIEF_CELL), rows = Math.ceil(h / RELIEF_CELL), sin = Math.sin(at.turn), cosT = Math.cos(at.turn);
    const heights = new Float32Array(cols * rows), cellNm = RELIEF_CELL / at.px, z = reliefZoom(cellNm, at.from.lat);
    let missing = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        // The cell's centre on the spare canvas, turned back into metres east and north of the anchor.
        const dx = (c + 0.5) * RELIEF_CELL - w / 2, dy = h / 2 - (r + 0.5) * RELIEF_CELL;
        const east = dx * cosT + dy * sin, north = -dx * sin + dy * cosT;
        const m = height({ lat: at.from.lat + north / at.px / 60, lon: at.from.lon + east / at.px / 60 / at.cos }, z);
        heights[r * cols + c] = m ?? NaN;
        if (m === null) missing++;
      }
    }
    reliefGrid ??= document.createElement('canvas');
    if (reliefGrid.width !== cols || reliefGrid.height !== rows) { reliefGrid.width = cols; reliefGrid.height = rows; }
    const gc = reliefGrid.getContext('2d')!, image = gc.createImageData(cols, rows);
    // Wide cells are lit by their real ground size, which is north-up in metres, whatever the turn.
    paintRelief(heights, cols, rows, cellNm * 1852, image.data);
    lastGrid = { heights, cols, rows };
    gc.putImageData(image, 0, 0);
    relief ??= document.createElement('canvas');
    if (relief.width !== w || relief.height !== h) { relief.width = w; relief.height = h; }
    const rc = relief.getContext('2d')!;
    rc.clearRect(0, 0, w, h); rc.imageSmoothingEnabled = true; rc.drawImage(reliefGrid, 0, 0, w, h);
    return missing > 0;
  }

  function paint(c: CanvasRenderingContext2D, from: LatLon, px: number, cos: number, turn: number, radiusNm: number) {
    const w = c.canvas.width, h = c.canvas.height, sin = Math.sin(turn), cosT = Math.cos(turn);
    c.clearRect(0, 0, w, h);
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
      const look = roadLook(rank, radiusNm);
      c.strokeStyle = look.colour; c.lineWidth = look.width; c.beginPath();
      for (const { road, ...box } of roads) {
        if (road.rank !== rank || !seen(box)) continue;
        road.points.forEach((p, i) => { const [u, v] = x(p.lat, p.lon); if (i) c.lineTo(u, v); else c.moveTo(u, v); });
      }
      c.stroke();
    }
  }
}
