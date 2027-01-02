import * as THREE from 'three';
import { createAtmosphere } from '../src/atmosphere';
import { describe, expect, it } from 'vitest';
import { createStreaks, WET_GLSL, wetStep, wetTarget, WET_TIER, WET_TIMES, type Wetness, type WetInput } from '../src/wet';
import { readLink } from '../src/ui/link';

const dry: Wetness = { film: 0, puddle: 0, ice: 0 };
const rain: WetInput = { rain: true, snowfall: false, tempC: 8, snowLying: 0 };
const none: WetInput = { rain: false, snowfall: false, tempC: 8, snowLying: 0 };
const run = (w: Wetness, seconds: number, i: WetInput) => { for (let t = 0; t < seconds; t++) wetStep(w, 1, i); return w; };

describe('wet pavement state', () => {
  it('is dry with no weather and wet in rain', () => {
    expect(wetTarget(none).film).toBe(0);
    expect(wetTarget(rain).film).toBe(1);
  });
  it('soaks within a minute and gathers puddles over minutes', () => {
    const w = run({ ...dry }, 60, rain);
    expect(w.film).toBeGreaterThan(0.9);
    expect(w.puddle).toBeLessThan(0.5);
    run(w, 300, rain);
    expect(w.puddle).toBeGreaterThan(0.85);
  });
  it('dries slowly after rain, puddles last longer than the film', () => {
    const w = run({ ...dry }, 400, rain);
    run(w, 300, none);
    expect(w.film).toBeGreaterThan(0.5);
    run(w, WET_TIMES.dry, none);
    expect(w.film).toBe(0);
    expect(w.puddle).toBe(0);
  });
  it('puddles never outlast the film', () => {
    const w = run({ ...dry }, 400, rain);
    for (let t = 0; t < 1200; t++) { wetStep(w, 1, none); expect(w.puddle).toBeLessThanOrEqual(w.film + 1e-9); }
  });
  it('melting snow above freezing wets the pavement, falling snow in the cold does not', () => {
    expect(wetTarget({ rain: false, snowfall: false, tempC: 4, snowLying: 0.4 }).film).toBeGreaterThan(0.3);
    expect(wetTarget({ rain: false, snowfall: true, tempC: -8, snowLying: 1 }).film).toBe(0);
    expect(wetTarget({ rain: false, snowfall: false, tempC: -3, snowLying: 0.4 }).film).toBe(0);
  });
  it('freezes a wet film in the cold, and a frozen film does not dry, then thaws', () => {
    const cold: WetInput = { ...none, tempC: -6 };
    const w = run({ film: 1, puddle: 0.5, ice: 0 }, 60, cold);
    expect(w.ice).toBe(1);
    run(w, 3000, cold);
    expect(w.film).toBeGreaterThan(0.9);
    run(w, 200, { ...none, tempC: 3 });
    expect(w.ice).toBe(0);
  });
  it('does nothing for a zero or negative step', () => {
    const w = { film: 0.4, puddle: 0.1, ice: 0 };
    wetStep(w, -5, none);
    expect(w).toEqual({ film: 0.4, puddle: 0.1, ice: 0 });
  });
  it('is off on the Low tier only', () => {
    expect(WET_TIER.low).toBe(0);
    expect(WET_TIER.medium).toBe(1);
  });
});

describe('wet and ice links', () => {
  it('reads wet and ice, clamped', () => {
    expect(readLink('?wet=1').wet).toBe(1);
    expect(readLink('?wet=7&ice=-1')).toMatchObject({ wet: 1, ice: 0 });
    expect(readLink('').wet).toBeNull();
    expect(readLink('?wet=abc').wet).toBeNull();
  });
});

describe('lamp streaks', () => {
  const lamps = (tag?: object) => {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 1, -10), new THREE.Vector3(5, 1, -20)]);
    const points = new THREE.Points(g, new THREE.PointsMaterial());
    if (tag) points.userData.reflects = tag;
    return points;
  };
  it('draws one instanced strip set for each tagged set of lamps, and drops it with them', () => {
    const air = createAtmosphere(), streaks = createStreaks(air, { value: 60000 });
    const root = new THREE.Group(), tagged = lamps({ lift: 0.8 });
    root.add(tagged, lamps());
    streaks.sync([root]);
    expect(streaks.group.children).toHaveLength(1);
    const geometry = (streaks.group.children[0] as THREE.Mesh).geometry as THREE.InstancedBufferGeometry;
    expect(geometry.instanceCount).toBe(2);
    root.remove(tagged);
    streaks.sync([root]);
    expect(streaks.group.children).toHaveLength(0);
  });
  it('hides them when the pavement is dry, and on Low', () => {
    const air = createAtmosphere(), streaks = createStreaks(air, { value: 60000 });
    streaks.update('normal');
    expect(streaks.group.visible).toBe(false);
    air.wetFilm.value = 0.6;
    streaks.update('normal');
    expect(streaks.group.visible).toBe(true);
    streaks.update('low');
    expect(streaks.group.visible).toBe(false);
  });
  it('hides the strips of lamps that are switched off (daylight)', () => {
    const air = createAtmosphere(), streaks = createStreaks(air, { value: 60000 });
    const root = new THREE.Group(), points = lamps({ lift: 0.8 });
    root.add(points);
    points.material.visible = false;
    streaks.sync([root]);
    expect((streaks.group.children[0] as THREE.Mesh).visible).toBe(false);
  });
  it('finds the nearest apron floodlight', () => {
    const air = createAtmosphere(), streaks = createStreaks(air, { value: 60000 });
    const root = new THREE.Group(), points = lamps();
    points.userData.flood = true;
    root.add(points);
    streaks.sync([root]);
    expect(streaks.nearestFlood(new THREE.Vector3(0, 0, 0), 30)?.z).toBe(-10);
    expect(streaks.nearestFlood(new THREE.Vector3(0, 0, 0), 5)).toBeNull();
  });
  it('fades the snow glitter out with the ground size of a pixel (no aliased square dots) and keeps flake and tilt in one cell', () => {
    const fn = WET_GLSL.slice(WET_GLSL.indexOf('vec3 snowGlint('));
    expect(fn).toContain('float pixM');
    expect(fn).toMatch(/share = min\(1\.0, \(radius \* radius\)/);
    expect(fn).toContain('(1.0 - smoothstep(0.3, 0.6, px))');
    // The flake's spot is read in the lattice of its own cell (it was in a second, finer lattice, which cut the spot into square pieces).
    expect(fn).not.toContain('at.xz * 8.0');
    expect(fn).toContain('fract(cp)');
  });
});
