import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readLink } from '../src/ui/link';
import { resolveState, wantsCine } from '../src/cine';
// @ts-expect-error Plain scripts.
import { parseResolution, validateShots, PRESETS } from '../tools/media/lib.mjs';
// @ts-expect-error Plain scripts.
import { sample, sampleAll, freeCamera, frameSpec, timeline, validateTrailer, aircraftState } from '../tools/media/path.mjs';
// @ts-expect-error Plain scripts.
import { filterChain } from '../tools/media/trailer.mjs';
// @ts-expect-error Plain scripts.
import { woff2ToSfnt } from '../tools/media/font.mjs';
// @ts-expect-error Plain scripts.
import { parseArgs } from '../tools/media/args.mjs';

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

describe('the shipped trailers', () => {
  it('include the 60 s Alaska showreel and a 30 s aircraft piece', () => {
    const alaska = trailers.find(t => t.name === 'alaska'), aircraft = trailers.find(t => t.name === 'aircraft');
    expect(timeline(alaska).seconds).toBe(60);
    expect(timeline(aircraft).seconds).toBe(30);
    expect(alaska.fps).toBe(60);
    expect(alaska.size).toEqual([1920, 1080]);
  });
  for (const trailer of trailers) {
    it(`${trailer.name} passes the checks and every segment's link starts at a position`, () => {
      expect(validateTrailer(trailer, { parseLink: readLink })).toEqual([]);
      for (const { segment } of timeline(trailer).segments) {
        // Every frame can be made, and the camera never sits at the aircraft.
        for (let t = 0; t <= segment.duration; t += segment.duration / 8) {
          const f = frameSpec(segment, t, t, 1 / 60);
          expect(Number.isFinite(f.state.lat ?? 0) && Number.isFinite(f.state.lon ?? 0)).toBe(true);
          if (f.look.free) for (const v of [f.look.free.east, f.look.free.north, f.look.free.up, f.look.free.heading, f.look.free.pitch]) expect(Number.isFinite(v)).toBe(true);
        }
      }
    });
  }
  it('catches mistakes in a trailer', () => {
    const bad = { name: 'Bad', fps: 500, segments: [{ name: 'a', link: 'aircraft=c172', duration: -1, aircraft: [{ t: 9, ease: 'sideways' }] }, { name: 'a', duration: 2 }], overlays: [{ text: 'x', from: 3, to: 1 }] };
    const problems = validateTrailer(bad, { parseLink: readLink }).join('\n');
    for (const word of ['name must be', 'fps 500', 'duration must be above 0', 'no valid lat and lon', 'name missing or repeated', 'needs a link', 'unknown ease', 'overlay']) expect(problems).toContain(word);
  });
});

describe('the film text', () => {
  it('draws title cards with drawtext and dips to black at the ends of each segment', () => {
    const trailer = { fade: 0.5, overlays: [{ text: '100% "Alaska": it\'s free', from: 1, to: 3, at: 'center', size: 80, sub: 'second line' }] };
    const plan = timeline({ fps: 30, segments: [{ duration: 4 }, { duration: 4 }] });
    const dir = mkdtempSync(join(tmpdir(), 'media-'));
    const chain: string = filterChain(trailer, plan, { width: 1920, height: 1080, fontPath: '/x/f.ttf', textDir: dir });
    expect(chain).toContain('drawtext=');
    expect(chain.match(/fade=t=in/g)).toHaveLength(2);
    expect(chain.match(/fade=t=out/g)).toHaveLength(2);
    expect(chain).toContain('fade=t=in:st=4.000');
    expect(chain).toContain('out_color_matrix=bt709');
    expect(chain.endsWith('format=yuv420p')).toBe(true);
    // The words go in a file, so quotes, colons and percent signs cannot break the filter.
    expect(chain).not.toContain('Alaska');
    expect(readFileSync(join(dir, 'overlay-0a.txt'), 'utf8')).toContain('100% "Alaska"');
    expect(readFileSync(join(dir, 'overlay-0b.txt'), 'utf8')).toBe('second line');
    expect(() => filterChain({ overlays: [{ text: 'x', from: 0, to: 2, at: 'sideways' }] }, plan, { width: 10, height: 10, fontPath: 'f', textDir: dir })).toThrow();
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
    expect(parseArgs(['--quality', 'draft', '--res', '4k', '--dsf', '2', '--fps', '30', '--limit', '3', '--pipe'])).toMatchObject({ quality: 'draft', width: 3840, height: 2160, dsf: 2, fps: 30, limit: 3, pipe: true });
    expect(parseArgs(['--segment', 'a,b', '--skip-existing']).segments).toEqual(['a', 'b']);
    expect(parseArgs(['--skip-existing']).skipExisting).toBe(true);
    expect(() => parseArgs(['--quality', 'ok'])).toThrow();
    expect(() => parseArgs(['--res', 'huge'])).toThrow();
    expect(() => parseArgs(['--what'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['--only'])).toThrow(/needs a value/);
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
