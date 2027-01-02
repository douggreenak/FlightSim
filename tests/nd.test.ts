import { describe, expect, it } from 'vitest';
import { drawPeaks, drawRelief, drawTerrain, terrainAlertNm, atMinimums, createAltAlert, cycleMinimums, chartPoint, flightModes, nd, ND_RANGES, ndRange, ndStep, ndSwitch, pfd, radioAltitude, stepMinimums, toggleMinimums } from '../src/ui/panel737';
import { trackOf } from '../src/sim/instruments';
import type { VorReading } from '../src/nav/vor';

describe('navigation display map', () => {
  const own = { lat: 64.8, lon: -147.8 };
  const north = { lat: 64.8 + 10 / 60, lon: own.lon };
  const east = { lat: own.lat, lon: own.lon + 10 / 60 / Math.cos((own.lat * Math.PI) / 180) };

  it('puts a station ahead above the aircraft', () => {
    const [x, y] = chartPoint(own, 0)(north, 1);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(-10, 2);
  });

  it('is heading-up: facing east, a station to the east is straight ahead', () => {
    const [x, y] = chartPoint(own, 90)(east, 1);
    expect(x).toBeCloseTo(0, 2);
    expect(y).toBeCloseTo(-10, 2);
  });

  it('puts a station to the right of the nose on the right', () => {
    const [x, y] = chartPoint(own, 0)(east, 2);
    expect(x).toBeCloseTo(20, 1);
    expect(y).toBeCloseTo(0, 6);
    // Facing north-west, the same station is behind to the right.
    const [bx, by] = chartPoint(own, 315)(east, 1);
    expect(bx).toBeGreaterThan(0);
    expect(by).toBeGreaterThan(0);
  });

  it('steps the range within its limits', () => {
    nd.range = 0; ndStep(-1);
    expect(ndRange()).toBe(ND_RANGES[0]);
    ndStep(1); ndStep(1);
    expect(ndRange()).toBe(ND_RANGES[2]);
    ndStep(100);
    expect(ndRange()).toBe(ND_RANGES[ND_RANGES.length - 1]);
    nd.range = 3;
  });
});

describe('navigation display switches', () => {
  it('flips each of the four independently', () => {
    const was = { ...nd };
    ndSwitch('terr'); ndSwitch('wpt');
    expect(nd.terr).toBe(!was.terr);
    expect(nd.wpt).toBe(!was.wpt);
    expect(nd.arpt).toBe(was.arpt);
    ndSwitch('terr'); ndSwitch('wpt');
    expect(nd.terr).toBe(was.terr);
  });
});

describe('flight mode annunciator', () => {
  const reading = (over: Partial<VorReading> = {}) => ({ flag: 'FROM', needle: 0, ...over }) as VorReading;
  const base = { app: false, vor: false, lnav: false, bug: null, altBug: null, spdBug: null, nav: [{ reading: reading() }], s: { altFt: 5000 } };
  it('is blank with nothing engaged', () => {
    expect(flightModes(base)).toEqual({ at: '', roll: '', pitch: '', ap: '' });
  });
  it('names heading select, speed and the climb to a selected altitude', () => {
    const m = flightModes({ ...base, bug: 90, spdBug: 250, altBug: 9000 });
    expect(m).toEqual({ at: 'MCP SPD', roll: 'HDG SEL', pitch: 'V/S', ap: 'CMD' });
  });
  it('goes from vertical speed through capture to hold as the altitude is reached', () => {
    expect(flightModes({ ...base, altBug: 5300 }).pitch).toBe('ALT ACQ');
    expect(flightModes({ ...base, altBug: 5040 }).pitch).toBe('ALT HOLD');
  });
  it('says LNAV when the GPS route is flown, VOR/LOC for a radio course', () => {
    expect(flightModes({ ...base, vor: true, lnav: true }).roll).toBe('LNAV');
    expect(flightModes({ ...base, vor: true }).roll).toBe('VOR/LOC');
  });
  it('shows the glide slope in the approach once the receiver has one', () => {
    expect(flightModes({ ...base, app: true, nav: [{ reading: reading({ flag: 'LOC', glide: 0.1 }) }] }).pitch).toBe('G/S');
  });
  it('shows only the autothrottle as A/T', () => {
    expect(flightModes({ ...base, spdBug: 210 }).ap).toBe('A/T');
  });
});

describe('altitude alert', () => {
  it('frames the box in white within 900 ft on the way up, and not at all far off or on the altitude', () => {
    const alert = createAltAlert();
    expect(alert(1000, 5000)).toBe('none');
    expect(alert(4300, 5000)).toBe('approach');
    expect(alert(4900, 5000)).toBe('none');
  });
  it('flashes amber for a wander of over 200 ft once the altitude was held, until a new one is chosen', () => {
    const alert = createAltAlert();
    alert(4950, 5000);
    expect(alert(5300, 5000)).toBe('deviation');
    expect(alert(5300, 8000)).toBe('none');
    expect(alert(7300, 8000)).toBe('approach');
  });
  it('is off with no altitude selected', () => {
    expect(createAltAlert()(3000, null)).toBe('none');
  });
});

describe('radio minimums', () => {
  it('knob steps ten feet, fifty with Shift, and comes back after off', () => {
    pfd.dh = 200;
    stepMinimums(1); expect(pfd.dh).toBe(210);
    stepMinimums(-1, true); expect(pfd.dh).toBe(160);
    toggleMinimums(); expect(pfd.dh).toBeNull();
    toggleMinimums(); expect(pfd.dh).toBe(160);
  });
  it('is clamped to 0 to 990', () => {
    pfd.dh = 5; stepMinimums(-1); expect(pfd.dh).toBe(0);
    pfd.dh = 985; stepMinimums(1); expect(pfd.dh).toBe(990);
  });
  it('cycles through presets from a click, then off', () => {
    pfd.dh = null; cycleMinimums(); expect(pfd.dh).toBe(100);
    pfd.dh = 200; cycleMinimums(); expect(pfd.dh).toBe(250);
    pfd.dh = 300; cycleMinimums(); expect(pfd.dh).toBeNull();
  });
  it('alerts only on the way down through the decision height, not on a climb-out or on the ground', () => {
    expect(radioAltitude(2)).toBe(0);
    expect(atMinimums(210, 200, false, -700)).toBe(false);
    expect(atMinimums(150, 200, false, -700)).toBe(true);
    expect(atMinimums(150, 200, false, 1800)).toBe(false);
    expect(atMinimums(150, 200, true, -700)).toBe(false);
    expect(atMinimums(150, null, false, -700)).toBe(false);
  });
});

describe('track over the ground', () => {
  it('is the heading while hardly moving, and the course of the velocity otherwise', () => {
    expect(trackOf(0, 0, 123)).toBe(123);
    expect(trackOf(0, 100, 5)).toBeCloseTo(0, 6);
    expect(trackOf(100, 0, 5)).toBeCloseTo(90, 6);
    expect(trackOf(-100, -100, 5)).toBeCloseTo(225, 6);
  });
});

describe('traffic switch and engine page', () => {
  it('has a TFC switch that turns the traffic on and off', async () => {
    const { ND_SWITCHES, nd: state, ndSwitch: flip, eicas, toggleEicas } = await import('../src/ui/panel737');
    expect(ND_SWITCHES.map(([key]) => key)).toContain('tfc');
    const was = state.tfc;
    flip('tfc');
    expect(state.tfc).toBe(!was);
    flip('tfc');
    expect(state.tfc).toBe(was);
    toggleEicas();
    expect(eicas.page).toBe('sys');
    toggleEicas();
    expect(eicas.page).toBe('eng');
  });
});

describe('terrain overlay (TERR)', () => {
  /** A canvas that only counts the dots it is asked to fill, by colour. */
  const recorder = () => {
    const dots: Record<string, number> = {};
    let colour = '';
    const g = { save() {}, restore() {}, globalAlpha: 1, set fillStyle(c: string) { colour = c; }, fillRect() { dots[colour] = (dots[colour] ?? 0) + 1; } };
    return { g: g as unknown as CanvasRenderingContext2D, dots };
  };
  const grid = (heights: number[]) => ({
    lat: Float64Array.from(heights.map((_, i) => 64 + i * 0.01)), lon: new Float64Array(heights.length).fill(-147),
    ft: Float32Array.from(heights), count: heights.length, complete: true, known: 1,
  });
  const data = (altFt: number, groundKts = 250) => ({ s: { altFt, gearPos: 0, groundKts } }) as unknown as Parameters<typeof drawTerrain>[1];
  const at = () => [0, 0] as [number, number];

  it('draws a sparse stipple of dots, not a solid fill: at most three small dots to a cell', () => {
    const { g, dots } = recorder();
    drawTerrain(g, data(10000), grid([13000, 13000, 13000, 13000]), at, 1);
    expect(Object.keys(dots)).toEqual(['#ff3b2f']);
    expect(dots['#ff3b2f']).toBe(12);
  });

  it('keeps yellow and red for terrain that is near: the same ground far off is a faint olive dot, every other cell', () => {
    const near = recorder(), far = recorder();
    const where = (x: number, y: number) => () => [x, y] as [number, number];
    // 250 kt: the alert reaches 8.3 NM; the scale is one pixel to the mile.
    drawTerrain(near.g, data(10000), grid([13000]), where(0, -6), 1);
    drawTerrain(far.g, data(10000), grid([13000, 11500]), where(0, -60), 1);
    expect(near.dots['#ff3b2f']).toBe(3);
    expect(far.dots['#ff3b2f']).toBeUndefined();
    expect(far.dots['#ffd21a']).toBeUndefined();
    expect(far.dots['#8a8a5a']).toBe(1);
  });

  it('widens the alert with ground speed, within 3 to 20 NM', () => {
    expect(terrainAlertNm(0)).toBe(3);
    expect(terrainAlertNm(150)).toBe(5);
    expect(terrainAlertNm(300)).toBe(10);
    expect(terrainAlertNm(900)).toBe(20);
  });

  it('draws the dim greens as one dot in a cell, and only in every other cell for the far-below ground', () => {
    const { g, dots } = recorder();
    drawTerrain(g, data(10000), grid([8000, 8000, 9200, 9200]), at, 1);
    expect(dots['#1f9a33']).toBe(1);
    expect(dots['#3ccf4c']).toBe(2);
  });

  it('draws fewer dots for ground near the aircraft than for ground well above it', () => {
    const level = recorder(), above = recorder();
    drawTerrain(level.g, data(10000), grid([10100]), at, 1);
    drawTerrain(above.g, data(10000), grid([11500]), at, 1);
    expect(level.dots['#ffd21a']).toBe(2);
    expect(above.dots['#ffd21a']).toBe(3);
  });

  it('leaves out the sea, ground far below, and cells with no height yet', () => {
    const { g, dots } = recorder();
    drawTerrain(g, data(10000), grid([0, 5000, NaN]), at, 1);
    expect(dots).toEqual({});
  });
});

describe('terrain relief and summits', () => {
  const recorder = () => {
    const dots: Record<string, number> = {}, words: string[] = [];
    let colour = '';
    const g = {
      save() {}, restore() {}, globalAlpha: 1, set fillStyle(c: string) { colour = c; }, get fillStyle() { return colour; }, fillRect() { dots[colour] = (dots[colour] ?? 0) + 1; },
      fillText(t: string) { words.push(`${t}:${colour}`); }, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, set strokeStyle(_c: string) {}, set lineWidth(_w: number) {}, set font(_f: string) {}, set textAlign(_a: string) {}, set textBaseline(_b: string) {},
    };
    return { g: g as unknown as CanvasRenderingContext2D, dots, words };
  };
  const data = (altFt: number) => ({ s: { altFt, gearPos: 0, groundKts: 250 } }) as unknown as Parameters<typeof drawTerrain>[1];
  const at = () => [0, 0] as [number, number];
  const grid = (heights: number[], peaks?: { lat: number; lon: number; ft: number }[]) => ({
    lat: Float64Array.from(heights.map((_, i) => 64 + i * 0.01)), lon: new Float64Array(heights.length).fill(-147),
    ft: Float32Array.from(heights), count: heights.length, complete: true, known: 1, peaks,
  });

  it('marks ground more than 2000 ft below the aircraft with faint dots, every other cell, and nothing else', () => {
    const { g, dots } = recorder();
    // 13000 ft up: 5000 and 7100 are far below (every other cell); 12000 is in the warning colours; 0 is sea; NaN is unknown.
    drawRelief(g, data(13000), grid([5000, 5000, 7100, 7100, 12000, 0, NaN, 2000]), at, 1);
    expect(Object.values(dots).reduce((a, b) => a + b, 0)).toBe(2);
    expect(dots['#3f7a52'] ?? dots['#6f9a6a']).toBeGreaterThan(0);
  });

  it('never uses a warning colour for the relief', () => {
    const { g, dots } = recorder();
    drawRelief(g, data(13000), grid(Array(40).fill(4000)), at, 1);
    for (const c of Object.keys(dots)) expect(['#ff3b2f', '#ffd21a']).not.toContain(c);
  });

  it('names a summit with its height to the nearest hundred, red when it is well above the aircraft, and skips those off the glass', () => {
    const { g, words } = recorder();
    const peaks = [{ lat: 64, lon: -147, ft: 16040 }, { lat: 64.01, lon: -147, ft: 7100 }];
    let n = 0;
    drawPeaks(g, data(13000), grid([0, 0], peaks), () => (n++ ? [0, -500] : [10, -100]) as [number, number], 1, 212);
    expect(words).toEqual(['16000:#ff2a1a']);
  });
});
