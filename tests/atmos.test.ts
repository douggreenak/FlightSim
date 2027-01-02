import { describe, expect, it } from 'vitest';
import {
  AERIAL_KM, AERIAL_SLICES, EARTH_KM, aerialElevationCoord, aerialElevationSine, aerialSliceAt, aerialSliceKm, airFor, curvature, exposureFor,
  koschmieder, hazeAlbedo, alpineClear, layerDepth, layerDepthAlong, skyViewCoords, skyViewDirection, sunColorFor, sunStrength, sunTransmittance, FIELD_M, type Layer,
} from '../src/atmos';
import { lightFor } from '../src/sky';
import { floorLuminance, hazeExposure } from '../src/skyLut';

const clean = airFor(50).params;

describe('air for the weather', () => {
  it('is clean in clear air and hazier as the visibility falls', () => {
    const a = airFor(50).params.mieExt[1], b = airFor(10).params.mieExt[1], c = airFor(3).params.mieExt[1], d = airFor(1).params.mieExt[1];
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(c).toBeLessThan(d);
    expect(airFor(50).layer).toBeNull();
  });
  it('follows Koschmieder: 3 miles is about 0.8 per km in all', () => {
    expect(koschmieder(3 * 1.609)).toBeCloseTo(0.81, 1);
    expect(airFor(3).params.mieExt[1] + 0.0136).toBeCloseTo(koschmieder(3 * 1.609), 2);
  });
  it('makes smoke thick, deep and blue-hungry, even in "clear" air', () => {
    const smoke = airFor(50, 'smoke').params;
    expect(smoke.mieExt[1]).toBeGreaterThan(20 * clean.mieExt[1]);
    expect(smoke.mieHeightKm).toBeGreaterThan(clean.mieHeightKm);
    expect(smoke.mieExt[2]).toBeGreaterThan(smoke.mieExt[0]);
    expect(smoke.mieAlbedo).toBeLessThan(clean.mieAlbedo);
  });
  it('makes ice fog a shallow layer on the ground, and sets it itself in hard cold with poor visibility', () => {
    const fog = airFor(50, 'fog').layer!;
    expect(fog.topM).toBe(FIELD_M);
    expect(fog.tailM).toBeLessThan(300);
    expect(koschmieder(0.8) / 1000).toBeCloseTo(fog.k, 6);
    expect(airFor(1, 'auto', -32).layer).not.toBeNull();
    expect(airFor(1, 'auto', -5).layer).toBeNull();
    expect(airFor(50, 'auto', -32).layer).toBeNull();
  });
  it('makes inversion haze a layer with a lid a few hundred metres up and a sharp edge', () => {
    const inv = airFor(50, 'inversion').layer!;
    expect(inv.topM - FIELD_M).toBeGreaterThan(200);
    expect(inv.topM - FIELD_M).toBeLessThan(900);
    expect(inv.tailM).toBeLessThan(100);
    expect(inv.warmth).toBeLessThan(1);
  });
});

describe('luminous haze and fog', () => {
  it('scatters and hardly absorbs once it is thick (albedo 0.98 or more under 10 miles)', () => {
    expect(airFor(50).params.mieAlbedo).toBeCloseTo(0.9, 2);
    for (const v of [1, 3, 6, 9]) expect(airFor(v).params.mieAlbedo).toBeGreaterThanOrEqual(0.98);
    expect(airFor(1).params.mieAlbedo).toBeGreaterThanOrEqual(airFor(20).params.mieAlbedo);
    expect(hazeAlbedo(0)).toBeCloseTo(0.9, 2);
    expect(hazeAlbedo(10)).toBeLessThanOrEqual(0.99);
  });
  it('keeps smoke more absorbing than haze, but not black', () => {
    expect(airFor(6, 'smoke').params.mieAlbedo).toBeLessThan(airFor(6).params.mieAlbedo);
    expect(airFor(6, 'smoke').params.mieAlbedo).toBeGreaterThan(0.8);
  });
  it('raises the exposure as the haze takes the sun, never lowers it', () => {
    expect(hazeExposure(1)).toBe(1);
    let last = 1;
    for (const rel of [0.9, 0.7, 0.5, 0.3, 0.15, 0.05, 0]) { const e = hazeExposure(rel); expect(e).toBeGreaterThanOrEqual(last); last = e; }
    expect(hazeExposure(0.15)).toBeGreaterThan(1.8);
    expect(hazeExposure(0)).toBeLessThanOrEqual(2.3);
    expect(hazeExposure(-1)).toBe(hazeExposure(0));
  });
  it('clamps a colour up to a luminance floor and keeps its hue', () => {
    const c = floorLuminance([0.02, 0.04, 0.08], 0.2);
    expect(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]).toBeCloseTo(0.2, 6);
    expect(c[2] / c[0]).toBeCloseTo(4, 6);
    expect(floorLuminance([0.5, 0.5, 0.5], 0.2)).toEqual([0.5, 0.5, 0.5]);
    expect(floorLuminance([0.5, 0.5, 0.5], 0)).toEqual([0.5, 0.5, 0.5]);
  });
  it('lets far ranges stand above the haze only in clear air', () => {
    expect(alpineClear(50)).toBe(1);
    expect(alpineClear(20)).toBe(1);
    expect(alpineClear(6)).toBe(0);
    expect(alpineClear(3)).toBe(0);
    expect(alpineClear(14)).toBeGreaterThan(0.3);
    expect(alpineClear(14)).toBeLessThan(0.7);
  });
});

describe('the sun through the air', () => {
  it('is white overhead and orange near the horizon', () => {
    const high = sunColorFor(60, 134, clean), low = sunColorFor(1, 134, clean);
    expect(Math.min(...high)).toBeGreaterThan(0.75);
    expect(low[0]).toBe(1);
    expect(low[1]).toBeLessThan(0.75);
    expect(low[2]).toBeLessThan(0.45);
    expect(low[2]).toBeLessThan(low[1]);
  });
  it('is warm at sunset in the same order as the tuned sky table', () => {
    const sun = sunColorFor(1, 134, clean), table = lightFor(1).sky;
    expect(sun[0]).toBeGreaterThan(sun[2]);
    expect(table[0]).toBeGreaterThan(table[2]);
  });
  it('goes redder and dimmer through smoke', () => {
    const smoke = airFor(50, 'smoke').params;
    expect(sunColorFor(30, 134, smoke)[2]).toBeLessThan(sunColorFor(30, 134, clean)[2]);
    expect(sunStrength(30, 134, smoke)).toBeLessThan(0.7 * sunStrength(30, 134, clean));
  });
  it('is blocked below the horizon and clearer from high up', () => {
    expect(sunTransmittance(-10, 134, clean)[0]).toBe(0);
    expect(sunTransmittance(3, 10000, clean)[2]).toBeGreaterThan(sunTransmittance(3, 134, clean)[2]);
  });
  it('is cut by a ground layer when seen from inside it', () => {
    const fog = airFor(50, 'fog');
    expect(sunColorFor(5, 140, fog.params, fog.layer)[1]).toBeLessThan(sunColorFor(5, 140, fog.params)[1] + 1e-9);
  });
});

describe('layer optical depth', () => {
  const layer: Layer = { k: 0.002, topM: 500, tailM: 60, warmth: 1 };
  const numeric = (h0: number, h1: number, len: number) => {
    let sum = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const h = h0 + ((h1 - h0) * (i + 0.5)) / n;
      sum += layer.k * (h <= layer.topM ? 1 : Math.exp(-(h - layer.topM) / layer.tailM)) * (len / n);
    }
    return sum;
  };
  it('matches numerical integration for rays inside, above, through and level with the layer', () => {
    for (const [h0, h1, len] of [[100, 300, 1000], [800, 900, 3000], [100, 1500, 12000], [1500, 100, 12000], [450, 450, 5000], [600, 600, 5000], [550, 480, 900]]) {
      expect(layerDepth(layer, h0, h1, len)).toBeCloseTo(numeric(h0, h1, len), 3);
    }
  });
  it('has no depth for no layer, and grows with length', () => {
    expect(layerDepth({ ...layer, k: 0 }, 0, 100, 1000)).toBe(0);
    expect(layerDepth(layer, 100, 100, 2000)).toBeCloseTo(2 * layerDepth(layer, 100, 100, 1000), 9);
  });
  it('is nearly nothing for a ray from far above that stays above', () => {
    expect(layerDepthAlong(layer, 3000, 10, 60000)).toBeLessThan(1e-6);
  });
});

describe('table coordinates', () => {
  it('sky-view coordinates invert, at the ground and at cruise altitude', () => {
    for (const r of [EARTH_KM + 0.134, EARTH_KM + 11]) {
      for (const [u, v] of [[0.1, 0.05], [0.5, 0.3], [0.9, 0.49], [0.3, 0.6], [0.7, 0.95]]) {
        const d = skyViewDirection(u, v, r), back = skyViewCoords(Math.cos(d.theta), d.cosAzimuth, r);
        expect(back[0]).toBeCloseTo(u, 4);
        expect(back[1]).toBeCloseTo(v, 4);
      }
    }
  });
  it('puts the horizon in the middle row, below the geometric 90 degrees when high up', () => {
    const r = EARTH_KM + 11, beta = Math.acos(Math.sqrt(r * r - EARTH_KM * EARTH_KM) / r), zenithOfHorizon = Math.PI - beta;
    expect(skyViewCoords(Math.cos(zenithOfHorizon), 1, r)[1]).toBeCloseTo(0.5, 6);
    // The horizon dips about 3.4 degrees below level at 11 km.
    expect((zenithOfHorizon * 180) / Math.PI - 90).toBeGreaterThan(3);
    expect((zenithOfHorizon * 180) / Math.PI - 90).toBeLessThan(4);
  });
  it('aerial slices and elevation coordinates invert', () => {
    for (const km of [0.5, 5, 40, 120]) expect(aerialSliceKm(aerialSliceAt(km))).toBeCloseTo(km, 6);
    expect(aerialSliceKm(AERIAL_SLICES)).toBe(AERIAL_KM);
    for (const s of [-1, -0.3, -0.01, 0, 0.05, 0.7, 1]) expect(aerialElevationSine(aerialElevationCoord(s))).toBeCloseTo(s, 9);
  });
  it('bends the path by the fall of the ground', () => {
    expect(curvature(100)).toBeCloseTo(0.00786, 4);
    expect(curvature(0)).toBe(0);
  });
});

describe('exposure', () => {
  it('lifts a dim baked sky to the table brightness, within limits', () => {
    expect(exposureFor(0.01, 0.1)).toBeCloseTo(10);
    expect(exposureFor(1e-12, 0.1)).toBeLessThanOrEqual(3e4);
    expect(exposureFor(0, 0.1)).toBe(1);
    expect(exposureFor(10, 0.1)).toBeGreaterThanOrEqual(0.2);
  });
});
