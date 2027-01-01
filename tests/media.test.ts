import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLink } from '../src/ui/link';
import { resolveState, wantsCine } from '../src/cine';
// @ts-expect-error Plain scripts.
import { parseResolution, validateShots, PRESETS } from '../tools/media/lib.mjs';
// @ts-expect-error Plain scripts.
import { sample, sampleAll, freeCamera, frameSpec, timeline, validateTrailer, aircraftState, handheldAt, rampTime, sourceDuration, filmOverlays } from '../tools/media/path.mjs';
// @ts-expect-error Plain scripts.
import { expandSegment, prepareTrailer, MOVE_NAMES } from '../tools/media/moves.mjs';
// @ts-expect-error Plain scripts.
import { TAGLINE } from '../tools/media/title.mjs';
// @ts-expect-error Plain scripts.
import { buildGraph, gradeFilters, vignetteFilter, grainFilter, ambientGraph } from '../tools/media/look.mjs';
// @ts-expect-error Plain scripts.
import { resolveSettings, subframeOffsets, clipArgs, assembleArgs, SHUTTER } from '../tools/media/trailer.mjs';
// @ts-expect-error Plain scripts.
import { woff2ToSfnt } from '../tools/media/font.mjs';
// @ts-expect-error Plain scripts.
import { parseArgs } from '../tools/media/args.mjs';
// @ts-expect-error Plain scripts.
import { describeFilm } from '../tools/media/run.mjs';
// @ts-expect-error Plain scripts.
import { trailerNames as filmNames } from '../tools/media/trailer.mjs';

const shotFile = JSON.parse(readFileSync('tools/media/shots.json', 'utf8'));
const shots = shotFile.shots.map((s: object) => ({ ...shotFile.defaults, ...s }));
const trailerNames = readdirSync('tools/media/trailers').filter(f => f.endsWith('.json')).map(f => f.replace('.json', ''));
const trailers = trailerNames.map(n => JSON.parse(readFileSync(`tools/media/trailers/${n}.json`, 'utf8')));

describe('the hero shot list', () => {
  it('has about 25 named, described shots that all pass the checks', () => {
    expect(shots.length).toBeGreaterThanOrEqual(25);
    expect(validateShots(shots, readLink)).toEqual([]);
  });
  it('has unique names', () => {
    expect(new Set(shots.map((s: { name: string }) => s.name)).size).toBe(shots.length);
  });
  it('gives every link a position the simulator will read, and reads every part of it', () => {
    for (const s of shots) {
      const link = readLink(s.query);
      expect(link.start, s.name).not.toBeNull();
      // Whatever the link holds was understood (a typo such as hdng= would silently do nothing).
      const known = ['aircraft', 'view', 'bare', 'lat', 'lon', 'alt', 'hdg', 'elev', 'month', 'hour', 'clouds', 'vis', 'air', 'kp', 'sky', 'zoom', 'pitch', 'yaw', 'lens', 'aim', 'approach', 'cold', 'glass', 'paint', 'radios', 'pose', 'eicas'];
      for (const key of new URLSearchParams(s.query).keys()) expect(known, `${s.name}: ${key}`).toContain(key);
    }
  });
  it('covers the views the owner asked for', () => {
    const names = shots.map((s: { name: string }) => s.name).join(' ');
    for (const word of ['fairbanks-sunrise', 'denali-summer', 'denali-winter', 'denali-alpenglow', 'anchorage', 'runway-cessna-summer', 'runway-cessna-winter', 'runway-cessna-night', 'b737-final', 'b737-flight-deck-day', 'b737-flight-deck-night', 'b737-gate', 'c172-cockpit-day', 'c172-cockpit-night', 'braided', 'september', 'aurora', 'clouds', 'overcast', 'storm', 'smoke', 'ice-fog', 'winter-snow', 'night-city', 'bush-strip']) {
      expect(names, word).toContain(word);
    }
  });
  it('renders masters on the High tier', () => {
    for (const s of shots) expect(s.tier).toBe('high');
  });
  it('catches mistakes', () => {
    const one = { name: 'a-b', caption: 'A good caption here', query: 'lat=64&lon=-147' };
    expect(validateShots([one, { ...one }], readLink)).toContain('shot "a-b": name used twice');
    expect(validateShots([{ ...one, query: 'lat=64' }], readLink).join()).toContain('no usable lat and lon');
    expect(validateShots([{ ...one, query: 'lat=64&lon=-147&paused=1' }], readLink).join()).toContain('leave paused out');
    expect(validateShots([{ ...one, resolution: '100x' }], readLink).join()).toContain('resolution');
    expect(validateShots([{ ...one, query: 'lat=64&lon=-147&month=13' }], readLink).join()).toContain('month=13');
    expect(validateShots([{ ...one, name: 'Bad Name' }], readLink).join()).toContain('name must be');
    expect(validateShots([{ ...one, caption: '' }], readLink).join()).toContain('caption');
    expect(validateShots([{ ...one, query: 'lat=64&lon=-147&aircraft=dc3' }], readLink).join()).toContain('unknown aircraft');
    expect(validateShots([{ ...one, tier: 'ultra' }], readLink).join()).toContain('tier');
    expect(validateShots([], readLink)).not.toEqual([]);
  });
  it('reads resolutions', () => {
    expect(parseResolution('2560x1440')).toEqual([2560, 1440]);
    expect(parseResolution('4k')).toEqual([3840, 2160]);
    expect(parseResolution('1080P')).toEqual([1920, 1080]);
    expect(parseResolution('big')).toBeNull();
    expect(PRESETS.final.shot.width).toBe(2560);
    expect(PRESETS.draft.shot.width).toBeLessThan(PRESETS.final.shot.width);
  });
});

describe('camera path interpolation', () => {
  const keys = [{ t: 0, x: 0, ease: 'linear' }, { t: 2, x: 10, ease: 'linear' }, { t: 4, x: 10 }];
  it('is linear between keys and holds the ends', () => {
    expect(sample(keys, 'x', -1)).toBe(0);
    expect(sample(keys, 'x', 1)).toBe(5);
    expect(sample(keys, 'x', 2)).toBe(10);
    expect(sample(keys, 'x', 3)).toBe(10);
    expect(sample(keys, 'x', 9)).toBe(10);
    expect(sample(keys, 'nothing', 1)).toBeUndefined();
  });
  it('passes through every key on a spline, without overshooting a straight line', () => {
    const line = [0, 1, 2, 3].map(i => ({ t: i, v: i * 10 }));
    for (let t = 0; t <= 3; t += 0.25) expect(sample(line, 'v', t)).toBeCloseTo(t * 10, 9);
    const bend = [{ t: 0, v: 0 }, { t: 1, v: 5 }, { t: 2, v: 5 }, { t: 3, v: 0 }];
    for (const k of bend) expect(sample(bend, 'v', k.t)).toBeCloseTo(k.v, 9);
  });
  it('eases: slow at both ends for smooth, and a hold jumps at the next key', () => {
    const k = (ease: string) => [{ t: 0, v: 0, ease }, { t: 1, v: 100 }];
    expect(sample(k('smooth'), 'v', 0.5)).toBeCloseTo(50);
    expect(sample(k('smooth'), 'v', 0.1)).toBeLessThan(10);
    expect(sample(k('in'), 'v', 0.5)).toBeCloseTo(25);
    expect(sample(k('out'), 'v', 0.5)).toBeCloseTo(75);
    expect(sample(k('inOut'), 'v', 0.25)).toBeCloseTo(12.5);
    expect(sample(k('hold'), 'v', 0.99)).toBe(0);
    expect(() => sample(k('bouncy'), 'v', 0.5)).toThrow(/Unknown ease/);
  });
  it('turns angles the short way round and keeps them in 0 to 360', () => {
    const k = [{ t: 0, hdg: 350, ease: 'linear' }, { t: 2, hdg: 10 }];
    expect(sample(k, 'hdg', 1)).toBeCloseTo(0);
    expect(sample(k, 'hdg', 0.5)).toBeCloseTo(355);
    expect(sample(k, 'hdg', 1.5)).toBeCloseTo(5);
    const back = [{ t: 0, hdg: 10, ease: 'linear' }, { t: 2, hdg: 350 }];
    expect(sample(back, 'hdg', 0.5)).toBeCloseTo(5);
  });
  it('steps weather choices and takes each property from the keys that have it', () => {
    const k = [{ t: 0, clouds: 0, hour: 5 }, { t: 2, clouds: 3 }, { t: 4, hour: 6 }];
    expect(sample(k, 'clouds', 1.9)).toBe(0);
    expect(sample(k, 'clouds', 2)).toBe(3);
    expect(sampleAll(k, 3)).toMatchObject({ clouds: 3, hour: 5.75 });
    expect(sampleAll(undefined, 1)).toEqual({});
  });
  it('is the same every time it is asked', () => {
    const k = [{ t: 0, a: 1 }, { t: 1, a: 7 }, { t: 3, a: -2 }];
    expect(sample(k, 'a', 1.37)).toBe(sample(k, 'a', 1.37));
  });
});

describe('frames from a path', () => {
  const seg = {
    name: 's', link: 'lat=64.8&lon=-147.8', duration: 4,
    aircraft: [{ t: 0, lat: 64.8, lon: -147.8, alt: 1000, hdg: 90, ias: 100, gear: 1, n1: 60, ease: 'linear' }, { t: 4, lat: 64.8, lon: -147.7, alt: 2000, hdg: 90 }],
    camera: { view: 'outside', mode: 'free', keys: [{ t: 0, orbitR: 40, orbitAz: 0, orbitEl: 0, lookAt: 'aircraft', fov: 50 }] },
    world: [{ t: 0, hour: 5 }, { t: 4, hour: 6 }],
  };
  it('makes a full description of a moment', () => {
    const f = frameSpec(seg, 2, 102, 1 / 60);
    expect(f.t).toBe(102);
    expect(f.state).toMatchObject({ lat: 64.8, altFt: 1500, headingTrue: 90, gearPos: 1 });
    expect(f.state.lon).toBeCloseTo(-147.75);
    expect(f.state.engines).toHaveLength(2);
    expect(f.world.hour).toBeCloseTo(5.5);
    expect(f.look.free.fov).toBe(50);
    expect(f.controls).toEqual({ gear: 1 });
  });
  it('puts an orbiting camera behind the aircraft and aims it at the aircraft', () => {
    const c = freeCamera({ orbitR: 100, orbitAz: 0, orbitEl: 0, lookAt: 'aircraft' }, { hdg: 90, lat: 64, lon: -147 });
    expect(c.east).toBeCloseTo(-100);
    expect(c.north).toBeCloseTo(0);
    expect(c.heading).toBeCloseTo(90);
    expect(c.pitch).toBeCloseTo(0);
    const side = freeCamera({ orbitR: 50, orbitAz: 90, orbitEl: 30, lookAt: 'aircraft' }, { hdg: 0 });
    expect(side.east).toBeCloseTo(50 * Math.cos(Math.PI / 6));
    expect(side.up).toBeCloseTo(25);
    expect(side.heading).toBeCloseTo(270);
    expect(side.pitch).toBeCloseTo(-30);
  });
  it('places a camera by latitude and longitude, or by metres', () => {
    const c = freeCamera({ lat: 64.001, lon: -147, alt: 1100, hdg: 10 }, { lat: 64, lon: -147, alt: 1000 });
    expect(c.north).toBeCloseTo(111.32, 1);
    expect(c.up).toBeCloseTo(30.48, 2);
    expect(c.east).toBeCloseTo(0);
    expect(freeCamera({ dx: 5, dy: 6, dz: 7, pitch: -3 }, {})).toMatchObject({ east: 5, north: 6, up: 7, pitch: -3, fov: 60 });
    const toPlace = freeCamera({ dx: 0, dy: 0, dz: 0, lookAt: { lat: 64.001, lon: -147, alt: 1000 } }, { lat: 64, lon: -147, alt: 1000 });
    expect(toPlace.heading).toBeCloseTo(0);
  });
  it('passes a low-camera allowance on, only when a film asks for it', () => {
    const low = { ...seg, camera: { view: 'outside', mode: 'free', keys: [{ t: 0, dx: 0, dy: -30, dz: 1, lookAt: 'aircraft', ground: 0.4 }] } };
    expect(frameSpec(low, 1, 1, 1).look.free.ground).toBe(0.4);
    expect(frameSpec(seg, 1, 1, 1).look.free.ground).toBeUndefined();
    expect('ground' in freeCamera({ dx: 1 }, {})).toBe(false);
  });
  it('carries the 737 spoilers and reversers into the controls and the figures', () => {
    const f = frameSpec({ ...seg, aircraft: [{ t: 0, lat: 64, lon: -147, speedbrake: 1, reverse: 1 }] }, 0, 0, 1);
    expect(f.controls).toMatchObject({ speedbrake: 1, reverse: 1 });
    expect(f.state).toMatchObject({ speedbrakePos: 1, reverserPos: 1 });
  });
  it('turns a look path into yaw and pitch in radians', () => {
    const f = frameSpec({ ...seg, camera: { view: 'cockpit', mode: 'look', keys: [{ t: 0, yaw: 90, pitch: -10, lens: 0.5 }] } }, 0, 0, 1);
    expect(f.view).toBe('cockpit');
    expect(f.look.yaw).toBeCloseTo(Math.PI / 2);
    expect(f.look.pitch).toBeCloseTo((-10 * Math.PI) / 180);
    expect(f.look.lens).toBe(0.5);
    expect(aircraftState({ agl: 0, hdg: 10 })).toMatchObject({ agl: 0, headingTrue: 10, trackTrue: 10 });
  });
  it('counts frames of a film', () => {
    const plan = timeline({ fps: 30, segments: [{ duration: 2 }, { duration: 1.5 }] });
    expect(plan.frames).toBe(105);
    expect(plan.segments[1].start).toBe(60);
    expect(plan.seconds).toBeCloseTo(3.5);
    expect(timeline({ segments: [{ duration: 1 }] }, 60).frames).toBe(60);
  });
});

describe('the shipped films', () => {
  const film = (name: string) => trailers.find(t => t.name === name);
  it('are the showreel (about 90 s), the aircraft piece (about 40 s) and the 15 s teaser, and nothing older is left behind', () => {
    expect(trailerNames.sort()).toEqual(['aircraft', 'showreel', 'teaser']);
    const seconds = (n: string) => timeline(prepareTrailer(film(n))).seconds;
    expect(seconds('showreel')).toBeGreaterThan(84);
    expect(seconds('showreel')).toBeLessThan(96);
    expect(film('showreel').segments.length).toBeGreaterThanOrEqual(16);
    expect(seconds('aircraft')).toBeGreaterThan(36);
    expect(seconds('aircraft')).toBeLessThan(46);
    expect(seconds('teaser')).toBeGreaterThan(14.5);
    expect(seconds('teaser')).toBeLessThan(15.5);
  });
  it('are made at 30 fps and 2560x1440, in 16:9, with a look', () => {
    for (const t of trailers) {
      expect(t.fps, t.name).toBe(30);
      expect(t.size, t.name).toEqual([2560, 1440]);
      expect(resolveSettings(t, {}).height).toBe(1440);
    }
    expect(PRESETS.final.film).toMatchObject({ width: 2560, height: 1440, fps: 30, blur: 2 });
    expect(PRESETS.draft.film.blur).toBe(1);
  });
  it('never show the words Interior Alaska, in a caption, a title or an end card (the product has no name yet)', () => {
    for (const t of trailers) {
      const texts: string[] = [];
      const prepared = prepareTrailer(t);
      for (const o of [...prepared.overlays, ...prepared.segments.flatMap((s: { captions?: { text: string; sub?: string }[] }) => s.captions ?? [])]) texts.push(o.text, o.sub ?? '');
      expect(texts.join('|').toLowerCase().replace(/\s+/g, ' '), t.name).not.toContain('interior alaska');
      expect(JSON.stringify(t).toLowerCase(), t.name).not.toContain('interior alaska');
      expect(texts.filter(Boolean).length, t.name).toBeGreaterThan(0);
    }
    expect(TAGLINE.toLowerCase()).not.toContain('alaska');
    expect(existsSync('tools/media/title.mjs') && readFileSync('tools/media/title.mjs', 'utf8')).not.toMatch(/TITLE|Interior Alaska/);
  });
  it('end on the tagline alone, from one constant', () => {
    for (const t of trailers) {
      const prepared = prepareTrailer(t);
      const last = prepared.overlays[prepared.overlays.length - 1];
      expect(last.text, t.name).toBe(TAGLINE);
      const total = timeline(prepared).seconds;
      expect(last.to, t.name).toBeLessThanOrEqual(total);
      expect(last.to, t.name).toBeGreaterThan(total - 1.5);
      expect(last.sub).toBeUndefined();
    }
  });
  for (const trailer of trailers) {
    it(`${trailer.name}: passes every check (names, timings, links, moves, transitions)`, () => {
      expect(validateTrailer(trailer, { parseLink: readLink, expand: expandSegment })).toEqual([]);
      const names = trailer.segments.map((s: { name: string }) => s.name);
      expect(new Set(names).size).toBe(names.length);
      for (const s of trailer.segments) {
        // The link is what the simulator reads: a known aircraft, a start, and nothing it would ignore.
        const l = readLink(s.link);
        expect(l.start, s.name).not.toBeNull();
        const known = ['aircraft', 'view', 'bare', 'lat', 'lon', 'alt', 'hdg', 'elev', 'month', 'hour', 'clouds', 'vis', 'air', 'kp', 'sky', 'zoom', 'pitch', 'yaw', 'lens', 'aim', 'approach', 'cold', 'wet', 'ice', 'glass'];
        for (const key of new URLSearchParams(s.link).keys()) expect(known, `${s.name}: ${key}`).toContain(key);
      }
    });
    it(`${trailer.name}: every camera move expands to valid keys, in a camera the segment can use`, () => {
      const prepared = prepareTrailer(trailer);
      trailer.segments.forEach((original: { name: string; duration: number; camera: { moves?: { move: string }[]; mode: string } }, i: number) => {
        const s = prepared.segments[i], moves = original.camera.moves ?? [];
        expect(moves.length, original.name).toBeGreaterThan(0);
        for (const m of moves) expect(MOVE_NAMES, original.name).toContain(m.move);
        const keys = s.camera.keys as Record<string, number | string>[];
        expect(keys.length, original.name).toBeGreaterThan(2);
        const source = sourceDuration(original);
        for (const k of keys) {
          expect(k.t as number, original.name).toBeGreaterThanOrEqual(0);
          expect(k.t as number, original.name).toBeLessThanOrEqual(source + 1e-6);
          for (const v of Object.values(k)) if (typeof v === 'number') expect(Number.isFinite(v), original.name).toBe(true);
          // Every move is written as metres from the aircraft (or a look), never as a half-way orbit that another move could fight.
          expect(k.orbitR, original.name).toBeUndefined();
          if (original.camera.mode === 'free') expect(k.fov as number, original.name).toBeGreaterThan(5);
          if (typeof k.fov === 'number') expect(k.fov, original.name).toBeLessThan(110);
        }
      });
    });
    it(`${trailer.name}: every frame can be described, and the camera is never inside the aircraft`, () => {
      const prepared = prepareTrailer(trailer);
      for (const { segment } of timeline(prepared).segments) {
        for (let t = 0; t <= segment.duration; t += segment.duration / 12) {
          const f = frameSpec(segment, t, t, 1 / 30);
          expect(Number.isFinite(f.state.lat ?? 0) && Number.isFinite(f.state.lon ?? 0), segment.name).toBe(true);
          if (f.look.free) {
            const c = f.look.free;
            for (const v of [c.east, c.north, c.up, c.heading, c.pitch, c.roll, c.fov]) expect(Number.isFinite(v), segment.name).toBe(true);
            // Close enough to see the cockpit from the window is allowed (the dolly ends at the pilot's eye); otherwise the camera keeps its distance.
            const inside = /window-dolly|lake-cockpit/.test(segment.name);
            if (!inside) expect(Math.hypot(c.east, c.north, c.up), `${segment.name} at ${t}`).toBeGreaterThan(5);
          }
        }
      }
    });
    it(`${trailer.name}: overlapping transitions fit inside their segments and the film is as long as its timeline says`, () => {
      const plan = timeline(prepareTrailer(trailer));
      let overlap = 0;
      for (const e of plan.segments) {
        if (e.overlap > 0) overlap += e.overlap;
        expect(e.frames).toBeGreaterThan(e.overlap * 2 - 1);
      }
      const sum = plan.segments.reduce((a: number, e: { frames: number }) => a + e.frames, 0);
      expect(plan.frames).toBe(sum - overlap);
      // A cut or a match cut needs no time; a dissolve, whip or zoom shortens the film by its length.
      const lengths = trailer.segments.reduce((a: number, s: { duration: number }) => a + s.duration, 0);
      expect(plan.seconds).toBeLessThanOrEqual(lengths + 1e-9);
    });
  }
  it('catches mistakes in a film', () => {
    const bad = { name: 'Bad', fps: 500, segments: [{ name: 'a', link: 'aircraft=c172', duration: -1, aircraft: [{ t: 9, ease: 'sideways' }] }, { name: 'a', duration: 2 }], overlays: [{ text: 'x', from: 3, to: 1 }] };
    const problems = validateTrailer(bad, { parseLink: readLink }).join('\n');
    for (const word of ['name must be', 'fps 500', 'duration must be above 0', 'no valid lat and lon', 'name missing or repeated', 'needs a link', 'unknown ease', 'overlay']) expect(problems).toContain(word);
    const seg = (name: string, d: number) => ({ name, duration: d, link: 'lat=64&lon=-147', aircraft: [{ t: 0, lat: 64, lon: -147 }] });
    const tooLong = { name: 'x', fps: 30, segments: [seg('a', 4), { ...seg('b', 2), in: { type: 'dissolve', d: 3 } }] };
    expect(validateTrailer(tooLong).join()).toContain('longer than half');
    const unknown = { name: 'x', fps: 30, segments: [seg('a', 4), { ...seg('b', 4), in: 'spin' }] };
    expect(validateTrailer(unknown).join()).toContain('unknown transition');
    const badMove = { ...seg('a', 4), camera: { mode: 'free', moves: [{ move: 'wobble' }] } };
    expect(validateTrailer({ name: 'x', fps: 30, segments: [badMove] }, { expand: expandSegment }).join()).toContain('unknown camera move');
    const outside = { ...seg('a', 4), camera: { mode: 'free', moves: [{ move: 'orbit', from: 0, to: 9 }] } };
    expect(validateTrailer({ name: 'x', fps: 30, segments: [outside] }, { expand: expandSegment }).join()).toContain('outside the segment');
  });
});

describe('the camera-move library', () => {
  const base = (over = {}) => ({
    name: 's', duration: 6, link: 'lat=64.8&lon=-147.8',
    aircraft: [{ t: 0, lat: 64.8, lon: -147.8, alt: 2000, hdg: 90, ease: 'linear' }, { t: 6, lat: 64.8, lon: -147.79, alt: 2000, hdg: 90 }],
    camera: { view: 'outside', mode: 'free', moves: [] as object[] }, ...over,
  });
  const expand = (moves: object[], over = {}) => expandSegment({ ...base(over), camera: { view: 'outside', mode: 'free', moves } }).camera.keys as Record<string, number>[];
  const at = (keys: Record<string, number>[], t: number) => sampleAll(keys, t);

  it('has every move the films use, and rejects a name it does not know', () => {
    for (const m of ['orbit', 'push', 'crane', 'flyby', 'track', 'dolly', 'hold', 'whip', 'look']) expect(MOVE_NAMES).toContain(m);
    expect(() => expand([{ move: 'spin' }])).toThrow(/unknown camera move "spin"/);
    expect(() => expand([{ move: 'orbit', ease: 'wild' }])).toThrow(/unknown ease/);
    expect(() => expand([{ move: 'orbit', from: 4, to: 2 }])).toThrow(/must be after/);
    expect(() => expand([{ move: 'look' }])).toThrow(/does not fit/);
  });
  it('orbit: a drone circling the aircraft at the asked distance, height and angle', () => {
    const keys = expand([{ move: 'orbit', r: [60, 30], az: [0, 90], el: [0, 30], fov: 40, ease: 'linear' }]);
    const c0 = freeCamera(at(keys, 0), sampleAll(base().aircraft, 0)), c1 = freeCamera(at(keys, 6), sampleAll(base().aircraft, 6));
    // Aircraft heads east: straight behind is west.
    expect(c0.east).toBeCloseTo(-60, 1);
    expect(Math.hypot(c1.east, c1.north, c1.up)).toBeCloseTo(30, 1);
    expect(c1.up).toBeCloseTo(15, 1);
    expect(c1.north).toBeLessThan(0);
    expect(keys.every(k => k.fov === 40)).toBe(true);
    // The radius moves smoothly and steadily: no jumps between the samples.
    const radius = (t: number) => { const c = freeCamera(at(keys, t), sampleAll(base().aircraft, t)); return Math.hypot(c.east, c.north, c.up); };
    for (let t = 0; t < 5.9; t += 0.1) expect(Math.abs(radius(t + 0.1) - radius(t))).toBeLessThan(1.2);
  });
  it('push: moves in (or out) along one line, and a dolly zoom holds the size of the subject', () => {
    const keys = expand([{ move: 'push', r: [80, 20], az: 0, el: 0, fov: 50, ease: 'linear' }]);
    const r = (t: number) => { const c = freeCamera(at(keys, t), sampleAll(base().aircraft, t)); return Math.hypot(c.east, c.north, c.up); };
    expect(r(0)).toBeCloseTo(80, 0);
    expect(r(6)).toBeCloseTo(20, 0);
    const zoom = expand([{ move: 'push', r: [80, 20], az: 0, el: 0, fov: 30, dollyZoom: true, ease: 'linear' }]);
    const size = (t: number) => { const d = Math.hypot(...['dx', 'dy', 'dz'].map(k => at(zoom, t)[k])); return d * Math.tan((at(zoom, t).fov * Math.PI) / 360); };
    expect(size(0)).toBeCloseTo(size(3), 0);
    expect(size(0)).toBeCloseTo(size(6), 0);
    expect(at(zoom, 6).fov).toBeGreaterThan(at(zoom, 0).fov * 2);
  });
  it('crane: stays over one spot of the ground while the aircraft flies on, and rises', () => {
    const keys = expand([{ move: 'crane', az: 90, r: 40, up: [2, 30], ease: 'linear' }]);
    const ac = (t: number) => sampleAll(base().aircraft, t);
    const world = (t: number) => { const c = freeCamera(at(keys, t), ac(t)); const a = ac(t); return { e: c.east + (a.lon + 147.8) * 111320 * Math.cos(64.8 * Math.PI / 180), n: c.north + (a.lat - 64.8) * 111320, u: c.up }; };
    expect(world(0).e).toBeCloseTo(world(6).e, 0);
    expect(world(0).n).toBeCloseTo(world(6).n, 0);
    expect(world(0).u).toBeCloseTo(2, 1);
    expect(world(6).u).toBeCloseTo(30, 1);
    // It looks at the aircraft all the way.
    expect(at(keys, 3).lookAt).toBe('aircraft');
  });
  it('flyby: the camera stands still while the aircraft goes past, closest at the asked moment', () => {
    const keys = expand([{ move: 'flyby', at: 3, side: 50, up: 5, fov: 30 }]);
    const ac = (t: number) => sampleAll(base().aircraft, t);
    const distance = (t: number) => { const c = freeCamera(at(keys, t), ac(t)); return Math.hypot(c.east, c.north, c.up); };
    const best = [0, 1, 2, 2.5, 3, 3.5, 4, 5, 6].map(t => [distance(t), t]).sort((a, b) => a[0] - b[0])[0];
    expect(best[1]).toBe(3);
    expect(best[0]).toBeCloseTo(Math.hypot(50, 5), 0);
    // Fixed in the world: aircraft moves east, so the offset east changes by what it moved.
    const e = (t: number) => freeCamera(at(keys, t), ac(t)).east + (ac(t).lon + 147.8) * 111320 * Math.cos(64.8 * Math.PI / 180);
    expect(e(0)).toBeCloseTo(e(6), 0);
    // Passing on its right: the aircraft heads east, so that side is south.
    expect(freeCamera(at(keys, 3), ac(3)).north).toBeCloseTo(-50, 0);
  });
  it('track and dolly: follow the aircraft in its own frame, aimed at it or along a heading, and pass through the eye', () => {
    const track = expand([{ move: 'track', fromPos: { right: 10, fwd: -20, up: 2 }, toPos: { right: 10, fwd: 20, up: 2 }, ease: 'linear' }]);
    const c = freeCamera(at(track, 3), sampleAll(base().aircraft, 3));
    expect(c.north).toBeCloseTo(-10, 1);
    expect(c.east).toBeCloseTo(0, 1);
    expect(c.up).toBeCloseTo(2, 1);
    const dolly = expand([{ move: 'dolly', fromPos: { right: -6, fwd: 0, up: 1 }, toPos: { right: -0.25, fwd: -0.1, up: 0.3 }, aim: { yaw: [80, 0], pitch: 0 }, ground: 0.3 }]);
    const end = at(dolly, 6);
    expect(end.dz).toBeCloseTo(0.3, 2);
    expect(end.hdg).toBeCloseTo(90, 1);
    expect(end.lookAt).toBe('none');
    expect(end.ground).toBe(0.3);
    expect(at(dolly, 0).hdg).toBeCloseTo(170, 1);
    // Ease: a dolly is slow at both ends.
    expect(Math.abs(at(dolly, 0.3).dz - 1)).toBeLessThan(0.05);
  });
  it('hold and whip: a fixed camera in the aircraft frame, and a fast swing that starts where the last move ended', () => {
    const keys = expand([
      { move: 'hold', to: 3, pos: { right: 8, fwd: 0, up: 1 } },
      { move: 'whip', yaw: 90, ease: 'in' },
    ]);
    expect(at(keys, 1).dy).toBeCloseTo(-8, 1);
    expect(at(keys, 5.9).lookAt).toBe('none');
    const before = at(keys, 3), after = at(keys, 6);
    expect(Math.abs(((after.hdg - before.hdg + 540) % 360) - 180)).toBeGreaterThan(60);
  });
  it('moves of one shot follow each other in order, and look moves drive the cockpit and chase views', () => {
    const keys = expand([{ move: 'orbit', to: 3, r: 50, az: 0, el: 5 }, { move: 'track', fromPos: { right: 5, fwd: -30, up: 2 }, toPos: { right: 5, fwd: 0, up: 2 } }]);
    expect(keys.some(k => k.t === 3)).toBe(true);
    expect(keys.every(k => k.orbitR === undefined)).toBe(true);
    const look = expandSegment({ ...base(), camera: { view: 'cockpit', mode: 'look', moves: [{ move: 'look', yaw: [-20, 20], pitch: -5, lens: [0.6, 1], ease: 'linear' }] } }).camera.keys as Record<string, number>[];
    expect(at(look, 3)).toMatchObject({ yaw: 0, pitch: -5 });
    expect(at(look, 3).lens).toBeCloseTo(0.8, 2);
  });
  it('is deterministic: the same segment gives the same keys every time', () => {
    const moves = [{ move: 'orbit', r: [60, 30], az: [0, 90], el: 10 }];
    expect(expand(moves)).toEqual(expand(moves));
  });
});

describe('handheld, speed ramps and sub-frames', () => {
  it('handheld shake depends only on the time and the seed, stays small, and moves smoothly', () => {
    const o = { pos: 0.05, rot: 0.1, hz: 0.6, seed: 3 };
    expect(handheldAt(1.234, o)).toEqual(handheldAt(1.234, o));
    expect(handheldAt(1.234, o)).not.toEqual(handheldAt(1.234, { ...o, seed: 4 }));
    let biggest = 0, step = 0;
    for (let t = 0; t < 30; t += 1 / 60) {
      const s = handheldAt(t, o), n = handheldAt(t + 1 / 60, o);
      biggest = Math.max(biggest, Math.abs(s.east), Math.abs(s.heading), Math.abs(s.roll));
      step = Math.max(step, Math.abs(n.east - s.east), Math.abs(n.heading - s.heading));
    }
    expect(biggest).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(step).toBeLessThan(0.01);
    expect(Math.abs(handheldAt(0, { pos: 0, rot: 0 }).east)).toBe(0);
  });
  it('handheld is independent of the frame rate: the same moment gives the same shake at 24, 30 and 60 fps', () => {
    const seg = { name: 's', duration: 6, link: 'lat=64&lon=-147', aircraft: [{ t: 0, lat: 64, lon: -147, alt: 1000, hdg: 0 }], camera: { view: 'outside', mode: 'free', keys: [{ t: 0, dx: 0, dy: -30, dz: 5, lookAt: 'aircraft' }], handheld: { pos: 0.05, rot: 0.1, seed: 2 } } };
    const a = frameSpec(seg, 2, 102, 1 / 24).look.free, b = frameSpec(seg, 2, 102, 1 / 60).look.free;
    expect(a).toEqual(b);
    expect(frameSpec(seg, 2.5, 102, 1 / 60).look.free).not.toEqual(a);
  });
  it('a speed ramp is the integral of its rate: slow motion stretches time, fast compresses it', () => {
    expect(rampTime(undefined, 3)).toBe(3);
    expect(rampTime([{ t: 0, rate: 0.5 }], 4)).toBeCloseTo(2);
    expect(rampTime([{ t: 0, rate: 1 }, { t: 2, rate: 3 }], 2)).toBeCloseTo(4);
    expect(rampTime([{ t: 0, rate: 1 }, { t: 2, rate: 1 }, { t: 4, rate: 0.5 }], 4)).toBeCloseTo(3.5);
    let last = 0;
    for (let t = 0; t <= 6; t += 0.25) { const v = rampTime([{ t: 0, rate: 1 }, { t: 3, rate: 0.4 }, { t: 6, rate: 1 }], t); expect(v).toBeGreaterThan(last - 1e-12); last = v; }
    const seg = { name: 's', duration: 4, ramp: [{ t: 0, rate: 0.5 }], link: 'lat=64&lon=-147', aircraft: [{ t: 0, lat: 64, lon: -147, alt: 0, ease: 'linear' }, { t: 2, lat: 64, lon: -147, alt: 200 }] };
    expect(frameSpec(seg, 2, 2, 1).state.altFt).toBeCloseTo(100);
    expect(sourceDuration(seg)).toBeCloseTo(2);
  });
  it('sub-frames sit inside a 180-degree shutter centred on the frame, in order, and one frame has none to blend', () => {
    expect(subframeOffsets(1, 30)).toEqual([0]);
    const o = subframeOffsets(3, 30);
    expect(o).toHaveLength(3);
    expect(o[1]).toBeCloseTo(0);
    expect(o[0]).toBeLessThan(o[1]);
    expect(o[2] - o[0]).toBeLessThan(0.5 / 30);
    expect(o[0] + o[2]).toBeCloseTo(0);
    expect(SHUTTER).toBe(0.5);
    expect(subframeOffsets(2, 60)).toEqual(subframeOffsets(2, 60));
  });
  it('the blend picks one output frame from every N sub-frames, at the film frame rate', () => {
    const args: string[] = clipArgs({ pattern: 'f%07d.png', fps: 30, blur: 2, out: 'c.mkv' });
    expect(args.join(' ')).toContain('-framerate 60');
    expect(args.join(' ')).toContain('tmix=frames=2');
    expect(args.join(' ')).toContain('select=');
    expect(args.join(' ')).toContain('-r 30');
    expect(clipArgs({ pattern: 'f%07d.png', fps: 30, blur: 1, out: 'c.mkv' }).join(' ')).not.toContain('tmix');
  });
});

describe('the film look and the ffmpeg graph', () => {
  const mk = (transitions: (string | { type: string; d: number } | null)[], durations: number[], extra = {}) => {
    const trailer = { name: 'x', fps: 30, segments: durations.map((d, i) => ({ name: `s${i}`, duration: d, link: 'lat=64&lon=-147', ...(transitions[i] ? { in: transitions[i] } : {}) })), ...extra };
    const plan = timeline(trailer);
    return { trailer, plan, rendered: plan.segments.map((e: { frames: number }) => e.frames) };
  };
  const opts = (dir: string) => ({ width: 2560, height: 1440, fontPath: '/x/f.ttf', textDir: dir });
  it('grades gently: an S-curve, teal shadows, warm highlights, and nothing at 0', () => {
    expect(gradeFilters(0)).toEqual([]);
    const f = gradeFilters(1).join(',');
    expect(f).toContain('curves=');
    expect(f).toContain('colorbalance=');
    expect(f).toMatch(/eq=saturation=1\.0[0-9]+/);
    // Shadows sink and highlights lift, middle grey stays.
    expect(f).toMatch(/0\.25\/0\.2[0-4]/);
    expect(f).toMatch(/0\.75\/0\.7[6-9]/);
    expect(f).toContain('0.5/0.5000');
    expect(gradeFilters(2).join(',')).not.toEqual(f);
    expect(vignetteFilter(0)).toBeNull();
    expect(vignetteFilter(1)).toContain('vignette=');
    expect(grainFilter(0)).toBeNull();
    // Grain is seeded, so that two renders of the film are the same.
    expect(grainFilter(1)).toContain('all_seed=');
  });
  it('joins clips with cuts, dips, dissolves, whips and zooms of the right length', () => {
    const dir = mkdtempSync(join(tmpdir(), 'media-'));
    const t = mk([null, 'cut', { type: 'dissolve', d: 1 }, { type: 'whip', d: 0.5 }, { type: 'dip', d: 0.8 }, { type: 'zoom', d: 0.6 }, 'match'], [4, 4, 4, 4, 4, 4, 4]);
    const { graph, seconds } = buildGraph(t.trailer, t.plan, t.rendered, opts(dir));
    expect(graph).toContain('concat=n=2');
    expect(graph).toContain('xfade=transition=fade:duration=1.000');
    expect(graph).toContain('xfade=transition=slideleft:duration=0.500');
    expect(graph).toContain('xfade=transition=zoomin:duration=0.600');
    expect(graph).toContain('fade=t=out');
    expect(graph).toContain('gblur=');
    // The length is the sum, less what the three overlaps take.
    expect(seconds).toBeCloseTo(28 - 1 - 0.5 - 0.6, 3);
    expect(seconds).toBeCloseTo(t.plan.seconds, 3);
    // The xfade of a dissolve starts where the first clip, less the overlap, ends: after 4 + 4 - 0 s, less 1 s.
    expect(graph).toContain('offset=7.000');
    expect(graph).toContain('out_color_matrix=bt709');
    expect(graph.trim().endsWith('[film]')).toBe(true);
  });
  it('a dip fades out and in over half its length each, and none of the overlap happens for a cut', () => {
    const dir = mkdtempSync(join(tmpdir(), 'media-'));
    const t = mk([null, { type: 'dip', d: 1 }], [3, 3]);
    const { graph, seconds } = buildGraph(t.trailer, t.plan, t.rendered, opts(dir));
    expect(graph).toContain('fade=t=out:st=2.500:d=0.500');
    expect(graph).toContain('fade=t=in:st=0:d=0.500');
    expect(seconds).toBe(6);
    const cut = mk([null, 'cut'], [3, 3]);
    expect(buildGraph(cut.trailer, cut.plan, cut.rendered, opts(dir)).graph).not.toContain('xfade');
  });
  it('draws the captions from files (no character can break the filter), fades the film in and out, and the look can be switched off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'media-'));
    const t = mk([null, 'cut'], [4, 4], { fadeIn: 1, fadeOut: 2, overlays: [{ text: '100% "x": it\'s free', from: 1, to: 3, at: 'center', size: 80, sub: 'second line' }] });
    const { graph } = buildGraph(t.trailer, t.plan, t.rendered, opts(dir));
    expect(graph).toContain('drawtext=');
    expect(graph).toContain('fade=t=in:st=0:d=1.000');
    expect(graph).toContain('fade=t=out:st=6.000:d=2.000');
    expect(graph).toContain('vignette=');
    expect(graph).toContain('noise=');
    expect(graph).not.toContain('"x"');
    expect(readFileSync(join(dir, 'overlay-0a.txt'), 'utf8')).toContain('100% "x"');
    expect(readFileSync(join(dir, 'overlay-0b.txt'), 'utf8')).toBe('second line');
    const plain = mk([null, 'cut'], [4, 4], { look: { grade: 0, vignette: 0, grain: 0 } });
    const flat = buildGraph(plain.trailer, plain.plan, plain.rendered, opts(dir)).graph;
    for (const w of ['curves=', 'vignette=', 'noise=']) expect(flat).not.toContain(w);
    expect(() => buildGraph(mk([null, 'cut'], [4, 4], { overlays: [{ text: 'x', from: 0, to: 2, at: 'sideways' }] }).trailer, t.plan, t.rendered, opts(dir))).toThrow();
  });
  it('a segment caption counts from the start of its segment, even after an overlapping transition', () => {
    const t = mk([null, { type: 'dissolve', d: 1 }], [4, 4]);
    (t.trailer.segments[1] as { captions?: object[] }).captions = [{ text: 'hi', from: 0.5, to: 2 }];
    const list = filmOverlays(t.trailer, t.plan);
    expect(list[0].from).toBeCloseTo(3.5);
    expect(list[0].to).toBeCloseTo(5);
  });
  it('letterboxes a 2.39:1 film at its own shape, and pads only when asked to', () => {
    const s = resolveSettings({ aspect: 2.39 }, { width: 2560 });
    expect(s.width).toBe(2560);
    expect(s.height).toBe(1072);
    const dir = mkdtempSync(join(tmpdir(), 'media-'));
    const t = mk([null], [4]);
    expect(buildGraph(t.trailer, t.plan, t.rendered, { ...opts(dir), bars: true }).graph).toContain('pad=2560:1440');
    expect(buildGraph(t.trailer, t.plan, t.rendered, opts(dir)).graph).not.toContain('pad=');
  });
  it('builds the whole ffmpeg command: 10-bit colour, the codec, the length, and sound only when asked for', () => {
    const dir = mkdtempSync(join(tmpdir(), 'media-'));
    const t = mk([null, { type: 'dissolve', d: 1 }], [4, 4]);
    const settings = (over = {}) => ({ ...resolveSettings(t.trailer, { width: 2560, ...over }), width: 2560, height: 1440 });
    const make = (over = {}, extra = {}) => assembleArgs({ trailer: t.trailer, plan: t.plan, rendered: t.rendered, clips: ['a.mkv', 'b.mkv'], settings: settings(over), textDir: dir, fontPath: 'f', out: 'o', frames: t.plan.frames, ...extra });
    const plain = make();
    expect(plain.args).toContain('libx264');
    expect(plain.args.join(' ')).toContain('-crf 15');
    expect(plain.args.join(' ')).not.toContain('-c:a');
    expect(plain.seconds).toBeCloseTo(7, 3);
    expect(plain.args.join(' ')).toContain('format=yuv420p');
    const ten = make({ codec: 'h265', bits: 10 });
    expect(ten.args).toContain('libx265');
    expect(ten.args.join(' ')).toContain('yuv420p10le');
    expect(ten.args).toContain('hvc1');
    expect(make({ codec: 'vp9' }).ext).toBe('webm');
    const sound = make({}, { ambient: true });
    expect(sound.args.join(' ')).toContain('anoisesrc');
    expect(sound.args).toContain('[aud]');
    expect(make({}, { music: 'song.mp3' }).args).toContain('2:a');
  });
  it('the ambient bed is made of ffmpeg generators only (no recorded sound)', () => {
    const g = ambientGraph(30);
    expect(g).toContain('sine=');
    expect(g).toContain('anoisesrc');
    expect(g).not.toMatch(/amovie|movie=|\.wav|\.mp3/);
    expect(g).toContain('afade=t=out');
    expect(g).toContain('[aud]');
  });
  it('sizes a film from the quality and the command line: 1440p by default, 4k with --res, 30 fps, draft is small and unblurred', () => {
    const f = { fps: 30 };
    expect(resolveSettings(f, {})).toMatchObject({ width: 2560, height: 1440, fps: 30, blur: 2, codec: 'h264', bits: 8 });
    expect(resolveSettings(f, { width: 3840, height: 2160 })).toMatchObject({ width: 3840, height: 2160 });
    expect(resolveSettings(f, { quality: 'draft' })).toMatchObject({ width: 960, height: 540, blur: 1 });
    expect(resolveSettings(f, { fps: 60, blur: 3, bits: 10, codec: 'h265' })).toMatchObject({ fps: 60, blur: 3, bits: 10, codec: 'h265' });
  });
  it('unwraps the shipped B612 font so ffmpeg can read it', () => {
    const ttf: Buffer = woff2ToSfnt(readFileSync('public/fonts/B612-Bold.woff2'));
    expect([0x00010000, 0x4f54544f]).toContain(ttf.readUInt32BE(0));
    const tables = ttf.readUInt16BE(4), tags = Array.from({ length: tables }, (_, i) => ttf.toString('latin1', 12 + 16 * i, 16 + 16 * i));
    for (const t of ['cmap', 'glyf', 'head', 'hmtx', 'loca', 'maxp']) expect(tags).toContain(t);
    const head = tags.indexOf('head'), at = ttf.readUInt32BE(12 + 16 * head + 8);
    expect(ttf.readUInt32BE(at + 12)).toBe(0x5f0f3cf5);
  });
});

describe('the command line', () => {
  it('reads the options', () => {
    expect(parseArgs([])).toMatchObject({ quality: 'final', what: { shots: true, trailer: true }, names: null });
    expect(parseArgs(['--only', 'shots']).what).toEqual({ shots: true, trailer: false });
    expect(parseArgs(['--only', 'trailer']).what).toEqual({ shots: false, trailer: true });
    expect(parseArgs(['--only', 'a-b,c']).names).toEqual(['a-b', 'c']);
    expect(parseArgs(['--quality', 'draft', '--res', '4k', '--dsf', '2', '--fps', '30', '--limit', '3', '--blur', '3', '--bits', '10', '--ambient'])).toMatchObject({ quality: 'draft', width: 3840, height: 2160, dsf: 2, fps: 30, limit: 3, blur: 3, bits: 10, ambient: true });
    expect(() => parseArgs(['--blur', '0'])).toThrow();
    expect(() => parseArgs(['--bits', '12'])).toThrow();
    expect(() => parseArgs(['--codec', 'gif'])).toThrow();
    expect(parseArgs(['--segment', 'a,b', '--skip-existing']).segments).toEqual(['a', 'b']);
    expect(parseArgs(['--skip-existing']).skipExisting).toBe(true);
    expect(() => parseArgs(['--quality', 'ok'])).toThrow();
    expect(() => parseArgs(['--res', 'huge'])).toThrow();
    expect(() => parseArgs(['--what'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['--only'])).toThrow(/needs a value/);
  });
});

describe('npm run media with no arguments', () => {
  it('makes the screenshots and then every film that is in tools/media/trailers (and --only trailer keeps that)', () => {
    expect(filmNames()).toEqual(['aircraft', 'showreel', 'teaser']);
    const all = parseArgs([]);
    expect(all.what).toEqual({ shots: true, trailer: true });
    expect(all.names).toBeNull();
    expect(parseArgs(['--only', 'trailer']).what).toEqual({ shots: false, trailer: true });
    expect(parseArgs(['--only', 'showreel']).names).toEqual(['showreel']);
  });
  it('lists each film with its length, segments, size and the pictures it needs', () => {
    const show = describeFilm('showreel', {}), draft = describeFilm('showreel', { quality: 'draft' }), teaser = describeFilm('teaser', {});
    expect(show.seconds).toBeGreaterThan(84);
    expect(show).toMatchObject({ segments: 16, width: 2560, height: 1440, fps: 30, blur: 2 });
    expect(show.pictures).toBeGreaterThan(draft.pictures);
    expect(draft).toMatchObject({ width: 960, height: 540, blur: 1 });
    expect(teaser.seconds).toBeGreaterThan(14.5);
    expect(describeFilm('showreel', { width: 3840, height: 2160 })).toMatchObject({ width: 3840, height: 2160 });
  });
});

describe('the film hook in the page', () => {
  it('is only asked for by ?cine', () => {
    expect(wantsCine('?cine=1&paused=1')).toBe(true);
    expect(wantsCine('?paused=1')).toBe(false);
    expect(wantsCine('')).toBe(false);
  });
  const base = { altFt: 500, aglFt: 60, onGround: false };
  it('turns height above the wheels into height above the sea, once the ground is known', () => {
    const r = resolveState(base, { agl: 10 }, 100, 4.5);
    expect(r.grounded).toBe(true);
    expect(r.state.altFt).toBeCloseTo(100 / 0.3048 + 4.5 + 10);
    expect(r.state.onGround).toBe(false);
    expect(resolveState(base, { agl: 0 }, 100, 4.5).state.onGround).toBe(true);
    expect(resolveState(base, { agl: 0 }, null, 4.5).grounded).toBe(false);
  });
  it('keeps a height above the sea and works out the rest', () => {
    const r = resolveState(base, { altFt: 1000 }, 100, 4.5);
    expect(r.state.aglFt).toBeCloseTo(1000 - 100 / 0.3048);
    expect(r.state.onGround).toBe(false);
    expect(resolveState(base, { altFt: 330, onGround: true }, 100, 4.5).state.onGround).toBe(true);
    expect(resolveState(base, {}, null, 4.5).state).toMatchObject(base);
  });
  it('is in the built page only behind the link flag (src is not touched when it is off)', () => {
    const main = readFileSync('src/main.ts', 'utf8');
    expect(main).toContain('wantsCine(location.search)');
    expect(main).toMatch(/cine\?\.dt \?\? \(/);
    expect(existsSync('src/cine.ts')).toBe(true);
  });
});
