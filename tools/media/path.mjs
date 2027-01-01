/**
 * Camera paths and film timelines for tools/media (no browser needed, so the tests run fast).
 *
 * A trailer (tools/media/trailers/*.json) is a list of segments. Each segment opens one link in the
 * simulator (aircraft, place to start, graphics tier) and then, frame by frame, says where the aircraft
 * and the camera are, what the weather and the time of day are, by KEYFRAMES:
 *
 *   { "t": 4.0, "lat": 64.8, "lon": -147.8, "alt": 3000, "hdg": 90, "ease": "smooth" }
 *
 * A property is interpolated between the keys that mention it, so a key need not give every property.
 * `ease` (or `mode`) on a key says how the stretch from that key to the next is travelled:
 *   spline   (default) smooth curve through the keys with no stops, like a camera on a crane
 *   linear   constant speed;  smooth / in / out / inOut   eased, slow at one or both ends;  hold   jumps at the next key
 * Angles (hdg, yaw, roll ...) take the short way round. Times are seconds from the start of the segment.
 */

const TAU = 360;
export const EASES = ['spline', 'linear', 'smooth', 'in', 'out', 'inOut', 'hold'];

const ease = {
  linear: u => u,
  smooth: u => u * u * (3 - 2 * u),
  in: u => u * u,
  out: u => 1 - (1 - u) * (1 - u),
  inOut: u => (u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u)),
  hold: () => 0,
};

/** Properties that are angles in degrees (shortest way round). */
export const ANGLES = new Set(['hdg', 'yaw', 'roll', 'orbitAz', 'camHdg', 'camRoll']);
/** Properties that never blend: they change at their key. */
export const STEPPED = new Set(['month', 'clouds', 'visibility', 'air']);

const wrap360 = a => ((a % TAU) + TAU) % TAU;

/** The value of one property at time t from the keys that have it (undefined if none has). */
export function sample(keys, prop, t) {
  const list = keys.filter(k => k[prop] !== undefined && k[prop] !== null).sort((a, b) => a.t - b.t);
  if (!list.length) return undefined;
  if (t <= list[0].t) return list[0][prop];
  const last = list[list.length - 1];
  if (t >= last.t) return last[prop];
  let i = 0;
  while (list[i + 1].t <= t) i++;
  const k0 = list[i], k1 = list[i + 1];
  if (STEPPED.has(prop) || typeof k0[prop] !== 'number') return k0[prop];
  const mode = k0.ease ?? k0.mode ?? 'spline';
  const h = k1.t - k0.t, u = (t - k0.t) / h;
  const angle = ANGLES.has(prop);
  // Angles are unrolled so that 350 to 10 is a turn of 20 degrees.
  const values = list.map(k => k[prop]);
  if (angle) for (let j = 1; j < values.length; j++) values[j] = values[j - 1] + (((values[j] - values[j - 1] + 540) % TAU) - 180);
  const v0 = values[i], v1 = values[i + 1];
  let out;
  if (mode === 'spline') {
    // Hermite through the keys with Catmull-Rom slopes (worked out for uneven spacing).
    const slope = j => {
      const a = Math.max(0, j - 1), b = Math.min(values.length - 1, j + 1);
      return (values[b] - values[a]) / (list[b].t - list[a].t);
    };
    const u2 = u * u, u3 = u2 * u;
    out = (2 * u3 - 3 * u2 + 1) * v0 + (u3 - 2 * u2 + u) * h * slope(i) + (-2 * u3 + 3 * u2) * v1 + (u3 - u2) * h * slope(i + 1);
  } else {
    const f = ease[mode];
    if (!f) throw new Error(`Unknown ease "${mode}" (use ${EASES.join(', ')})`);
    out = v0 + (v1 - v0) * f(u);
  }
  return angle ? wrap360(out) : out;
}

/** Every property name the keys mention. */
export const propsOf = keys => [...new Set(keys.flatMap(k => Object.keys(k)))].filter(p => p !== 't' && p !== 'ease' && p !== 'mode');

/** All the properties of a key list at time t, as an object. */
export function sampleAll(keys = [], t) {
  const out = {};
  for (const p of propsOf(keys)) out[p] = sample(keys, p, t);
  return out;
}

const M_PER_DEG = 111320;
const rad = Math.PI / 180;

/**
 * Where a free camera is, in metres east, north and up from the aircraft, and which way it looks.
 * Camera keys may give a place (lat, lon, alt in feet above the sea), or metres from the aircraft (dx east, dy north, dz up),
 * or an orbit round it (orbitR metres, orbitAz degrees from straight behind towards the aircraft's right (90 is off the right wing, 180 dead ahead, negative is the left), orbitEl degrees up).
 * The way it looks is hdg, pitch, roll, or lookAt: "aircraft" (or { "lat", "lon", "alt" }) with an optional roll.
 */
export function freeCamera(cam, ac) {
  let east, north, up;
  if (cam.orbitR !== undefined) {
    const az = (180 + (ac.hdg ?? 0) - (cam.orbitAz ?? 0)) * rad, el = (cam.orbitEl ?? 0) * rad;
    east = Math.sin(az) * Math.cos(el) * cam.orbitR;
    north = Math.cos(az) * Math.cos(el) * cam.orbitR;
    up = Math.sin(el) * cam.orbitR;
  } else if (cam.lat !== undefined && cam.lon !== undefined) {
    east = (cam.lon - ac.lon) * M_PER_DEG * Math.cos(ac.lat * rad);
    north = (cam.lat - ac.lat) * M_PER_DEG;
    up = ((cam.alt ?? ac.alt ?? 0) - (ac.alt ?? 0)) * 0.3048;
  } else {
    [east, north, up] = [cam.dx ?? 0, cam.dy ?? 0, cam.dz ?? 0];
  }
  let heading = cam.camHdg ?? cam.hdg ?? 0, pitch = cam.pitch ?? 0;
  const roll = cam.camRoll ?? cam.roll ?? 0;
  if (cam.lookAt !== undefined) {
    // Towards the aircraft (its offset is the negative of ours), or a place, or a point moved along the aircraft's nose.
    let tx = -east, ty = -north, tz = -up;
    const at = cam.lookAt;
    if (typeof at === 'object' && at !== null) {
      tx = (at.lon - ac.lon) * M_PER_DEG * Math.cos(ac.lat * rad) - east;
      ty = (at.lat - ac.lat) * M_PER_DEG - north;
      tz = ((at.alt ?? ac.alt ?? 0) - (ac.alt ?? 0)) * 0.3048 - up;
    }
    tz += cam.lookUp ?? 0;
    heading = wrap360(Math.atan2(tx, ty) / rad);
    pitch = Math.atan2(tz, Math.hypot(tx, ty)) / rad;
  }
  return { east, north, up, heading, pitch, roll, fov: cam.fov ?? 60 };
}

/** What the flight model's figures are, from the aircraft's keys at one moment (a fuller set than the keys give). */
export function aircraftState(ac) {
  const state = {};
  const copy = { lat: 'lat', lon: 'lon', alt: 'altFt', agl: 'agl', hdg: 'headingTrue', pitch: 'pitch', roll: 'roll', ias: 'ias', gs: 'groundKts', vs: 'vsFpm', gear: 'gearPos', flaps: 'flapsNorm', rpm: 'rpm', n1: 'n1', speedbrake: 'speedbrakePos', reverser: 'reverserPos' };
  for (const [from, to] of Object.entries(copy)) if (ac[from] !== undefined) state[to] = ac[from];
  if (ac.hdg !== undefined) state.trackTrue = ac.hdg;
  if (ac.ias !== undefined && ac.gs === undefined) state.groundKts = ac.ias;
  if (ac.n1 !== undefined) {
    const n1 = ac.n1;
    state.engines = [0, 1].map(() => ({ n1, n2: 55 + 0.45 * n1, fuelPph: 400 + 55 * n1, egtC: 300 + 4.5 * n1 }));
  }
  return state;
}

/** The whole description of one frame, as `window.__cine.frame` takes it. `film` is the film's clock in seconds, `dt` the time since the last frame. */
export function frameSpec(segment, t, film, dt) {
  const ac = sampleAll(segment.aircraft, t);
  const world = sampleAll(segment.world, t);
  const cam = sampleAll(segment.camera?.keys, t);
  const spec = { t: film, dt, state: aircraftState(ac), view: segment.camera?.view ?? 'outside' };
  // Levers follow the aircraft's own settings unless they are given.
  const controls = {};
  if (ac.throttle !== undefined) controls.throttle = ac.throttle;
  if (ac.mixture !== undefined) controls.mixture = ac.mixture;
  if (ac.flaps !== undefined) controls.flaps = ac.flaps;
  if (ac.gear !== undefined) controls.gear = ac.gear;
  if (Object.keys(controls).length) spec.controls = controls;
  if (Object.keys(world).length) {
    spec.world = { ...world };
    if (world.hour !== undefined) spec.world.hour = Math.round(world.hour * 1000) / 1000;
  }
  if (segment.camera?.mode === 'free') {
    // Look keys are ignored in a free camera; the aircraft's place is what the camera offsets are measured from.
    spec.look = { free: freeCamera(cam, ac) };
  } else {
    const look = {};
    if (cam.yaw !== undefined) look.yaw = cam.yaw * rad;
    if (cam.pitch !== undefined) look.pitch = cam.pitch * rad;
    for (const k of ['distance', 'tele', 'lens']) if (cam[k] !== undefined) look[k] = cam[k];
    if (cam.aimX !== undefined || cam.aimY !== undefined || cam.aimZ !== undefined) look.aim = [cam.aimX ?? 0, cam.aimY ?? 0, cam.aimZ ?? 0];
    spec.look = look;
  }
  return spec;
}

/** Frames in a segment at a frame rate. */
export const framesOf = (segment, fps) => Math.max(1, Math.round(segment.duration * fps));

/** The film as a list of segments with the frame each starts at, and the total. */
export function timeline(trailer, fps = trailer.fps ?? 60) {
  let at = 0;
  const segments = trailer.segments.map(segment => {
    const frames = framesOf(segment, fps), entry = { segment, start: at, frames };
    at += frames;
    return entry;
  });
  return { fps, segments, frames: at, seconds: at / fps };
}

/** Checks a trailer description; returns a list of problems (empty when it is fine). */
export function validateTrailer(trailer, { parseLink } = {}) {
  const bad = [];
  if (typeof trailer.name !== 'string' || !/^[a-z0-9-]+$/.test(trailer.name)) bad.push('name must be lowercase letters, digits and dashes');
  if (!Array.isArray(trailer.segments) || !trailer.segments.length) bad.push('needs at least one segment');
  const fps = trailer.fps ?? 60;
  if (!(fps >= 1 && fps <= 120)) bad.push(`fps ${fps} is out of range`);
  const names = new Set();
  (trailer.segments ?? []).forEach((s, i) => {
    const where = `segment ${i} (${s.name ?? '?'})`;
    if (!s.name || names.has(s.name)) bad.push(`${where}: name missing or repeated`);
    names.add(s.name);
    if (!(s.duration > 0)) bad.push(`${where}: duration must be above 0`);
    if (typeof s.link !== 'string') bad.push(`${where}: needs a link query`);
    else if (parseLink) {
      const l = parseLink(s.link);
      if (!l.start) bad.push(`${where}: the link has no valid lat and lon`);
    }
    for (const list of ['aircraft', 'camera', 'world']) {
      const keys = list === 'camera' ? s.camera?.keys : s[list];
      if (keys === undefined) continue;
      if (!Array.isArray(keys)) { bad.push(`${where}: ${list} needs a list of keys`); continue; }
      keys.forEach((k, j) => {
        if (typeof k.t !== 'number' || k.t < 0 || k.t > s.duration + 1e-9) bad.push(`${where}: ${list} key ${j} has t outside 0 to ${s.duration}`);
        const mode = k.ease ?? k.mode;
        if (mode !== undefined && !EASES.includes(mode)) bad.push(`${where}: ${list} key ${j} has unknown ease "${mode}"`);
      });
    }
    if (s.camera?.mode === 'free' && !(s.camera.keys ?? []).length) bad.push(`${where}: a free camera needs keys`);
    if (s.camera?.view && !['cockpit', 'outside', 'flyby'].includes(s.camera.view)) bad.push(`${where}: unknown view ${s.camera.view}`);
  });
  for (const o of trailer.overlays ?? []) {
    if (!o.text || !(o.to > o.from)) bad.push(`overlay "${o.text}" needs text and from < to`);
  }
  return bad;
}
