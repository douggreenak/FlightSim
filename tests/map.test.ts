import { describe, expect, it } from 'vitest';
import airportData from '../public/data/airports.json';
import airwayData from '../public/data/airways.json';
import data from '../public/data/navaids.json';
import { stretches } from '../src/nav/airways';
import type { Navaid } from '../src/nav/vor';
import { airwayLabelsThinned, drawMap } from '../src/ui/map';

const navaids: Navaid[] = data.navaids;
const airports = airportData.airports as Parameters<typeof drawMap>[8];
const airways = stretches(airwayData.legs as Parameters<typeof stretches>[0]);

/** A canvas context that only remembers where text went and how many dots and strokes were made. */
function recorder() {
  const texts: { text: string; x: number; y: number; width: number }[] = [];
  const calls = { arc: 0, stroke: 0 };
  const state: Record<string | symbol, unknown> = { canvas: { width: 300, height: 300 } };
  const g = new Proxy(state, {
    get: (t, k) => {
      if (k in t) return t[k];
      if (k === 'measureText') return (text: string) => ({ width: text.length * 6 });
      if (k === 'fillText') return (text: string, x: number, y: number) => texts.push({ text, x, y, width: text.length * 6 });
      if (k === 'arc') return () => calls.arc++;
      if (k === 'stroke') return () => calls.stroke++;
      return () => undefined;
    },
    set: (t, k, v) => ((t[k] = v), true),
  }) as unknown as CanvasRenderingContext2D;
  return { g, texts, calls };
}

const own = { lat: 64.81, lon: -147.86 };
const draw = (radius: number) => {
  const r = recorder();
  drawMap(r.g, navaids, own, 38, [], radius, [], [], airports, airways, false, 14.5);
  return r;
};

describe('airway names at 40 NM', () => {
  /** The airway names and the three-digit radials written on a map of that radius. */
  const written = (radius: number) => draw(radius).texts.map(t => t.text).filter(t => /^(V|J|T|Q)\d+/.test(t) || /^\d{3}°$/.test(t));
  it('are thinned out from 30 NM: fewer than at 20 NM, and no radials', () => {
    expect(airwayLabelsThinned(20)).toBe(false);
    expect(airwayLabelsThinned(40)).toBe(true);
    expect(written(40).filter(t => /°$/.test(t))).toEqual([]);
    expect(written(20).length).toBeGreaterThan(0);
    expect(written(40).length).toBeLessThan(written(20).length);
  });
});

describe('the map zoomed far out', () => {
  it('writes no two names over each other, nor over the scale, the key or the aircraft', () => {
    for (const radius of [20, 40, 80, 160]) {
      const { texts } = draw(radius);
      const boxes = texts.filter(t => /^[A-Z0-9]{2,4}( [\d.]+)?$/.test(t.text) && !/NM/.test(t.text)).map(t => ({ ...t, top: t.y - 9, bottom: t.y + 2 }));
      for (const [i, a] of boxes.entries()) {
        // The aircraft stands at the middle of the map; the key is down in the right-hand corner.
        const clearOfAircraft = a.x + a.width < 150 - 12 || a.x > 150 + 12 || a.bottom < 150 - 14 || a.top > 150 + 12;
        expect(clearOfAircraft, `${a.text} at ${radius} NM`).toBe(true);
        for (const b of boxes.slice(i + 1)) {
          const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.bottom <= b.top || b.bottom <= a.top;
          expect(apart, `${a.text} and ${b.text} at ${radius} NM`).toBe(true);
        }
      }
    }
  });
  it('still names FAI at 160 NM, where it lies a few pixels from the aircraft, and keeps the scale text apart from the range', () => {
    for (const radius of [20, 40, 80, 160]) {
      const { texts } = draw(radius);
      expect(texts.some(t => /^FAI /.test(t.text)), `FAI at ${radius} NM`).toBe(true);
      const bar = texts.find(t => /^\d+ NM$/.test(t.text))!, range = texts.find(t => /^Map radius \d+ NM/.test(t.text))!;
      expect(bar, `scale at ${radius} NM`).toBeTruthy();
      expect(range.text).toContain(`${radius} NM`);
      // The two lines of the scale block never share a line.
      expect(Math.abs(bar.y - range.y)).toBeGreaterThanOrEqual(10);
    }
  });
  it('draws airports as a few dots, not a stroke for every strip', () => {
    const near = draw(40).calls, far = draw(160).calls;
    expect(far.stroke).toBeLessThan(near.stroke);
    expect(far.arc).toBeGreaterThan(0);
  });
});
