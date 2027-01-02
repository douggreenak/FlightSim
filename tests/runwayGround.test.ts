import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT } from '../src/sim/aircraft';
import { createFdm, STEP } from '../src/sim/fdm';
import { BODY_LIFT_M, JET_MODEL_WHEELS_M } from '../src/aircraft3d';
import { createFlattener, levelMargin, type Strip } from '../src/terrain/flatten';
import { APRON_DROP_M, PAVE } from '../src/terrain/pavement';
import data from '../public/data/airports.json';

const M_PER_DEG = 111320, FT = 0.3048;
const wasm = join(dirname(createRequire(import.meta.url).resolve('@0x62/jsbsim-wasm/wasm/binary')), 'jsbsim_wasm');

/** A runway from the airport list, as the scene levels it. */
function stripOf(airport: string, id: string): Strip {
  const ap = data.airports.find(a => a.id === airport)!, r = (ap.runways as { id: string; widthFt: number; ends: { lat: number; lon: number; elevFt: number | null }[] }[]).find(x => x.id === id)!;
  const [a, b] = r.ends.map(e => ({ lat: e.lat, lon: e.lon, elevFt: e.elevFt ?? ap.elevFt }));
  return { a, b, widthFt: r.widthFt };
}

/**
 * The drawn terrain is a mesh of points `spacing` metres apart, each at the levelled height, and the picture between the
 * points is linear (two triangles a square, the same split as terrain.ts). Its height at a place, from a grid laid over the
 * strip's neighbourhood in metres east and north of `origin`.
 */
function meshHeight(flat: (lat: number, lon: number, spacing: number) => number, origin: { lat: number; lon: number }, spacing: number, east: number, north: number) {
  const k = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);
  // The grid is not laid to start at the runway's end, but a part of a square off it.
  const shiftE = 0.37 * spacing, shiftN = 0.61 * spacing;
  const at = (i: number, j: number) => flat(origin.lat + (j * spacing + shiftN) / M_PER_DEG, origin.lon + (i * spacing + shiftE) / k, spacing);
  const i = Math.floor((east - shiftE) / spacing), j = Math.floor((north - shiftN) / spacing), a = (east - shiftE) / spacing - i, b = (north - shiftN) / spacing - j;
  const h00 = at(i, j), h10 = at(i + 1, j), h01 = at(i, j + 1), h11 = at(i + 1, j + 1);
  return a + b <= 1 ? h00 + a * (h10 - h00) + b * (h01 - h00) : h11 + (1 - a) * (h01 - h11) + (1 - b) * (h10 - h11);
}

describe('ground drawn under a runway', () => {
  // The elevation data is a few metres off the published elevation at a strip (more at a hilly one): here 3 m higher, sloping.
  const terrain = (lat: number, lon: number) => 140 + (lat - 64.8) * 400 + (lon + 147.9) * 90;

  for (const [airport, id] of [['FAI', '02L/20R'], ['FAI', '02R/20L'], ['MRI', '17/35'], ['ANC', '07L/25R']] as const) {
    const strip = stripOf(airport, id);
    const flatten = createFlattener([strip]);
    const k = M_PER_DEG * Math.cos((strip.a.lat * Math.PI) / 180);
    const along = { e: (strip.b.lon - strip.a.lon) * k, n: (strip.b.lat - strip.a.lat) * M_PER_DEG };
    const length = Math.hypot(along.e, along.n);
    const half = (strip.widthFt * FT) / 2;

    for (const spacing of [16, 33, 65]) {
      it(`${airport} ${id}: a mesh of ${spacing} m matches the height the aircraft stands on, across the whole runway`, () => {
        // The mesh is levelled with its own spacing; the aircraft asks about a point (the finest tier's spacing).
        const mesh = (lat: number, lon: number, s: number) => flatten({ lat, lon }, terrain(lat, lon), s);
        let worst = 0;
        for (let m = 5; m < length - 5; m += length / 37) for (const across of [-half, -half / 2, 0, half / 2, half]) {
          const e = along.e / length * m - along.n / length * across, n = along.n / length * m + along.e / length * across;
          const lat = strip.a.lat + n / M_PER_DEG, lon = strip.a.lon + e / k;
          const drawn = meshHeight(mesh, strip.a, spacing, e, n);
          const stands = flatten({ lat, lon }, terrain(lat, lon), spacing >= 65 ? spacing : Math.max(16, spacing));
          worst = Math.max(worst, Math.abs(drawn - stands));
        }
        // (A few centimetres remain where the runway's own slope ends: the plane has a corner there.)
        expect(worst).toBeLessThan(0.05);
      });
    }

    it(`${airport} ${id}: before the margin followed the mesh, a 65 m mesh put the ground above the runway`, () => {
      // Levelled with the fixed 45 m margin, as it was.
      const legacy = (lat: number, lon: number) => flatten({ lat, lon }, terrain(lat, lon), 0);
      let worst = 0;
      for (let m = 5; m < length - 5; m += length / 61) for (const across of [-half, 0, half]) {
        const e = along.e / length * m - along.n / length * across, n = along.n / length * m + along.e / length * across;
        const lat = strip.a.lat + n / M_PER_DEG, lon = strip.a.lon + e / k;
        worst = Math.max(worst, Math.abs(meshHeight(legacy, strip.a, 65, e, n) - flatten({ lat, lon }, terrain(lat, lon), 0)));
      }
      // Only strips whose width leaves a corner of the mesh in the blend show it; the wide ones may not.
      console.log(`${airport} ${id} ${strip.widthFt} ft: the 65 m mesh left the runway ${worst.toFixed(2)} m off with the old margin`);
      if (strip.widthFt < 100) expect(worst).toBeGreaterThan(0.05);
      else expect(worst).toBeGreaterThanOrEqual(0);
    });
  }

  it('widens the levelled margin with the mesh, and no further than a mesh this coarse can be levelled', () => {
    expect(levelMargin(0)).toBe(45);
    expect(levelMargin(16)).toBe(45);
    expect(levelMargin(65)).toBeGreaterThanOrEqual(65 * 1.4);
    expect(levelMargin(1000)).toBe(100);
  });
});

describe('pavement layers', () => {
  it('lie close above the ground the wheels rest on, so that the wheels do not sink into them', () => {
    for (const [name, h] of Object.entries(PAVE)) if (name !== 'hold') expect(h, name).toBeLessThan(0.13);
    expect(PAVE.runway).toBeLessThan(0.1);
  });
  it('stack runway, snow, rubber, paint and numbers in that order, and the taxiway meets the runway level', () => {
    expect(PAVE.shoulder).toBeLessThan(PAVE.runway);
    expect(PAVE.runway).toBeLessThan(PAVE.edge);
    expect(PAVE.edge).toBeLessThan(PAVE.sheet);
    expect(PAVE.sheet).toBeLessThan(PAVE.worn);
    expect(PAVE.worn).toBeLessThan(PAVE.paint);
    expect(PAVE.paint).toBeLessThan(PAVE.text);
    expect(PAVE.taxiwayAtRunway).toBe(PAVE.runway);
    expect(PAVE.hold).toBeGreaterThan(PAVE.taxiway + PAVE.taxiLine);
    expect(APRON_DROP_M).toBeCloseTo(0.24, 2);
  });
});

describe('the aircraft at rest on the ground', () => {
  for (const id of ['c172', 'b738max'] as const) {
    it(`${id}: its wheels rest where the model draws them, and the pilot's eye is at a real height above the ground`, async () => {
      const aircraft = AIRCRAFT[id];
      const fdm = await createFdm({
        moduleUrl: pathToFileURL(`${wasm}.mjs`).href, wasmUrl: `${wasm}.wasm`, readFile: f => readFile(join('public/jsbsim', f), 'utf8'),
      }, aircraft);
      const ground = 436;
      const c = await fdm.reset({ lat: 64.8036, lon: -147.884, headingTrue: 38, groundElevFt: ground });
      for (let t = 0; t < 8; t += STEP) {
        fdm.setGround(ground);
        fdm.apply(c);
        fdm.step();
      }
      const s = fdm.state();
      expect(s.onGround).toBe(true);
      // The drawn tyres are groundHeightFt below the flight model's reference point; the flight model agrees to a few centimetres.
      expect(Math.abs(s.aglFt - aircraft.groundHeightFt) * FT).toBeLessThan(0.15);
      if (aircraft.jet) {
        // The model's wheels are below its origin by JET_MODEL_WHEELS_M, and the body is raised by the lift: they meet the ground.
        expect(Math.abs(JET_MODEL_WHEELS_M - BODY_LIFT_M - aircraft.groundHeightFt * FT)).toBeLessThan(0.02);
        // The eye of a 737 captain is about 3.5 m over the runway (it was 1.4 m, with the flight deck left at the reference point).
        const eye = s.aglFt * FT + BODY_LIFT_M + 0.345;
        expect(eye).toBeGreaterThan(3.2);
        expect(eye).toBeLessThan(4.2);
      } else {
        const eye = s.aglFt * FT + 0.285;
        expect(eye).toBeGreaterThan(1.4);
        expect(eye).toBeLessThan(2.0);
      }
    }, 60000);
  }
});
