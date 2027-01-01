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

export const EASE_FNS = {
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
    const f = EASE_FNS[mode];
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

export const M_PER_DEG = 111320;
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
  if (cam.lookAt !== undefined && cam.lookAt !== 'none') {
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
  const out = { east, north, up, heading, pitch, roll, fov: cam.fov ?? 60 };
  if (cam.ground !== undefined) out.ground = cam.ground;
  return out;
}


/**
 * A speed ramp: `ramp` is [{ t, rate }] in seconds of the film segment, the rate (1 is normal speed, 0.3 slow motion, 3 fast) changing
 * linearly between the keys. The time in the segment's keys ("source time") that film time t has reached is the integral of the rate.
 */
export function rampTime(ramp, t) {
  if (!ramp?.length) return t;
  const keys = [...ramp].sort((a, b) => a.t - b.t);
  const rateAt = x => {
    if (x <= keys[0].t) return keys[0].rate;
    const last = keys[keys.length - 1];
    if (x >= last.t) return last.rate;
    let i = 0;
    while (keys[i + 1].t <= x) i++;
    const u = (x - keys[i].t) / (keys[i + 1].t - keys[i].t);
    return keys[i].rate + (keys[i + 1].rate - keys[i].rate) * u;
  };
  // Exact: the rate is piecewise linear, so the integral is a sum of trapezoids between the keys and t.
  const points = [0, ...keys.map(k => k.t).filter(x => x > 0 && x < t), t].sort((a, b) => a - b);
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) total += ((rateAt(points[i]) + rateAt(points[i + 1])) / 2) * (points[i + 1] - points[i]);
  return total;
}

/** How long the keys of a segment run, in source seconds (its duration unless it has a speed ramp). */
export const sourceDuration = segment => rampTime(segment.ramp, segment.duration);

/** The shake of a handheld camera at time t: { east, north, up } in metres and { heading, pitch, roll } in degrees. */
export function handheldAt(t, { pos = 0.04, rot = 0.1, hz = 0.6, seed = 1 } = {}) {
  // Each axis is a sum of three sines of unrelated frequencies and phases taken from a hash of the seed and the axis:
  // smooth, never repeating within a shot, and a pure function of the time, so the same in every render.
  const axis = i => {
    let sum = 0, norm = 0;
    for (let j = 0; j < 3; j++) {
      const h = Math.sin((seed * 127.1 + i * 311.7 + j * 74.7) * 43758.5453) * 43758.5453;
      const phase = (h - Math.floor(h)) * 2 * Math.PI, freq = hz * [1, 1.73, 2.91][j] * (0.85 + 0.3 * (((h * 7) % 1 + 1) % 1)), amp = [1, 0.5, 0.25][j];
      sum += amp * Math.sin(2 * Math.PI * freq * t + phase);
      norm += amp;
    }
    return sum / norm;
  };
  return { east: pos * axis(0), north: pos * axis(1), up: pos * 0.7 * axis(2), heading: rot * axis(3), pitch: rot * 0.8 * axis(4), roll: rot * 0.6 * axis(5) };
}

/** What the flight model's figures are, from the aircraft's keys at one moment (a fuller set than the keys give). */
export function aircraftState(ac) {
  const state = {};
  const copy = { lat: 'lat', lon: 'lon', alt: 'altFt', agl: 'agl', hdg: 'headingTrue', pitch: 'pitch', roll: 'roll', ias: 'ias', gs: 'groundKts', vs: 'vsFpm', gear: 'gearPos', flaps: 'flapsNorm', rpm: 'rpm', n1: 'n1', speedbrake: 'speedbrakePos', reverser: 'reverserPos', reverse: 'reverserPos' };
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
export function frameSpec(segment, filmT, film, dt) {
  const t = rampTime(segment.ramp, filmT);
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
  if (ac.speedbrake !== undefined) controls.speedbrake = ac.speedbrake;
  if (ac.reverse !== undefined) controls.reverse = ac.reverse;
  if (Object.keys(controls).length) spec.controls = controls;
  if (Object.keys(world).length) {
    spec.world = { ...world };
    if (world.hour !== undefined) spec.world.hour = Math.round(world.hour * 1000) / 1000;
  }
  if (segment.camera?.mode === 'free') {
    // Look keys are ignored in a free camera; the aircraft's place is what the camera offsets are measured from.
    const free = freeCamera(cam, ac), hh = segment.camera.handheld;
    if (hh) {
      const amount = cam.shake ?? 1, s = handheldAt(filmT, hh);
      free.east += s.east * amount; free.north += s.north * amount; free.up += s.up * amount;
      free.heading += s.heading * amount; free.pitch += s.pitch * amount; free.roll += s.roll * amount;
    }
    spec.look = { free };
  } else {
    const look = {};
    const hh = segment.camera?.handheld, s = hh ? handheldAt(filmT, hh) : null, amount = cam.shake ?? 1;
    if (cam.yaw !== undefined || s) look.yaw = ((cam.yaw ?? 0) + (s ? s.heading * amount : 0)) * rad;
    if (cam.pitch !== undefined || s) look.pitch = ((cam.pitch ?? 0) + (s ? s.pitch * amount : 0)) * rad;
    for (const k of ['distance', 'tele', 'lens']) if (cam[k] !== undefined) look[k] = cam[k];
    if (cam.aimX !== undefined || cam.aimY !== undefined || cam.aimZ !== undefined) look.aim = [cam.aimX ?? 0, cam.aimY ?? 0, cam.aimZ ?? 0];
    spec.look = look;
  }
  return spec;
}

/** Frames in a segment at a frame rate. */
export const framesOf = (segment, fps) => Math.max(1, Math.round(segment.duration * fps));

/**
 * How one segment follows the one before it:
 *   cut, match   straight cut (a match cut is a cut between two segments that were made to line up: same pose, same shape)
 *   dip, dipwhite   dip to black (or white): the end fades out over d/2 and the next fades in over d/2, no overlap
 *   dissolve     crossfade over d seconds, the two segments overlap by d
 *   whip         a sideways swipe with horizontal blur over d (overlaps by d), for a quick cut between landscapes
 *   zoom         a push into the next shot over d (overlaps by d)
 */
export const TRANSITIONS = ['cut', 'match', 'dip', 'dipwhite', 'dissolve', 'whip', 'zoom'];
/** The transitions in which the two segments overlap in time (the film is shorter by d for each). */
export const OVERLAPPING = new Set(['dissolve', 'whip', 'zoom']);
const DEFAULT_TRANSITION = { type: 'dip', d: 0.8 };

/** The transition into segment `index`: its own `in`, else the film's `transition`, else a dip to black. The first one has none. */
export function transitionOf(trailer, segment, index) {
  if (index === 0) return null;
  const t = segment.in ?? trailer.transition ?? DEFAULT_TRANSITION;
  const type = typeof t === 'string' ? t : t.type;
  const d = type === 'cut' || type === 'match' ? 0 : (typeof t === 'string' ? DEFAULT_TRANSITION.d : t.d ?? DEFAULT_TRANSITION.d);
  return { type, d };
}

/** The film as a list of segments with the frame each starts at (overlapping transitions pull the next one back), and the total. */
export function timeline(trailer, fps = trailer.fps ?? 60) {
  let at = 0, prevEnd = 0;
  const segments = trailer.segments.map((segment, index) => {
    const frames = framesOf(segment, fps), transition = transitionOf(trailer, segment, index);
    const overlap = transition && OVERLAPPING.has(transition.type) ? Math.min(frames, Math.round(transition.d * fps)) : 0;
    at = index === 0 ? 0 : prevEnd - overlap;
    prevEnd = at + frames;
    return { segment, index, start: at, frames, overlap, transition };
  });
  const total = segments.length ? Math.max(...segments.map(s => s.start + s.frames)) : 0;
  return { fps, segments, frames: total, seconds: total / fps };
}

/** The film's captions as absolute times: a segment's `captions` count from where the segment starts, the film's own `overlays` are absolute. */
export function filmOverlays(trailer, plan) {
  const list = [...(trailer.overlays ?? [])];
  for (const { segment, start } of plan.segments) {
    for (const c of segment.captions ?? []) list.push({ ...c, from: c.from + start / plan.fps, to: c.to + start / plan.fps });
  }
  return list;
}

const nums = (o, ...names) => names.every(n => o[n] === undefined || Number.isFinite(o[n]));

/** Checks a trailer description; returns a list of problems (empty when it is fine). `expand` is expandSegment from moves.mjs (to check the moves too). */
export function validateTrailer(trailer, { parseLink, expand } = {}) {
  const bad = [];
  if (typeof trailer.name !== 'string' || !/^[a-z0-9-]+$/.test(trailer.name)) bad.push('name must be lowercase letters, digits and dashes');
  if (!Array.isArray(trailer.segments) || !trailer.segments.length) bad.push('needs at least one segment');
  const fps = trailer.fps ?? 30;
  if (!(fps >= 1 && fps <= 120)) bad.push(`fps ${fps} is out of range`);
  if (trailer.aspect !== undefined && !(trailer.aspect >= 1 && trailer.aspect <= 3)) bad.push(`aspect ${trailer.aspect} is out of range (1 to 3)`);
  for (const k of ['fadeIn', 'fadeOut']) if (trailer[k] !== undefined && !(trailer[k] >= 0 && trailer[k] < 10)) bad.push(`${k} must be 0 to 10 seconds`);
  const names = new Set();
  const segments = trailer.segments ?? [];
  segments.forEach((s, i) => {
    const where = `segment ${i} (${s.name ?? '?'})`;
    if (!s.name || names.has(s.name)) bad.push(`${where}: name missing or repeated`);
    names.add(s.name);
    if (!(s.duration > 0)) bad.push(`${where}: duration must be above 0`);
    if (typeof s.link !== 'string') bad.push(`${where}: needs a link query`);
    else if (parseLink) {
      const l = parseLink(s.link);
      if (!l.start) bad.push(`${where}: the link has no valid lat and lon`);
    }
    for (const r of s.ramp ?? []) if (!(r.t >= 0 && r.t <= s.duration) || !(r.rate > 0 && r.rate <= 8)) bad.push(`${where}: a speed ramp key needs t inside the segment and a rate above 0 and up to 8`);
    let expanded = s;
    if (expand && s.camera?.moves?.length) {
      try { expanded = expand(s); } catch (e) { bad.push(`${where}: ${e.message}`); }
    }
    const source = sourceDuration(s);
    for (const list of ['aircraft', 'camera', 'world']) {
      const keys = list === 'camera' ? expanded.camera?.keys : s[list];
      if (keys === undefined) continue;
      if (!Array.isArray(keys)) { bad.push(`${where}: ${list} needs a list of keys`); continue; }
      keys.forEach((k, j) => {
        if (typeof k.t !== 'number' || k.t < 0 || k.t > source + 1e-6) bad.push(`${where}: ${list} key ${j} has t outside 0 to ${source}`);
        const mode = k.ease ?? k.mode;
        if (mode !== undefined && !EASES.includes(mode)) bad.push(`${where}: ${list} key ${j} has unknown ease "${mode}"`);
        for (const [prop, v] of Object.entries(k)) if (typeof v === 'number' && !Number.isFinite(v)) bad.push(`${where}: ${list} key ${j} ${prop} is not a number`);
      });
    }
    if (s.camera?.mode === 'free' && !(expanded.camera?.keys ?? []).length) bad.push(`${where}: a free camera needs keys or moves`);
    if (s.camera?.view && !['cockpit', 'outside', 'flyby'].includes(s.camera.view)) bad.push(`${where}: unknown view ${s.camera.view}`);
    if (s.camera?.handheld && !nums(s.camera.handheld, 'pos', 'rot', 'hz', 'seed')) bad.push(`${where}: handheld needs numbers`);
    for (const c of s.captions ?? []) if (!c.text || !(c.to > c.from) || c.to > s.duration + 1e-9 || c.from < 0) bad.push(`${where}: caption "${c.text}" needs text and 0 <= from < to <= duration`);
  });
  // Transitions: known kinds, and the overlaps must fit inside their segments without meeting each other.
  segments.forEach((s, i) => {
    const t = transitionOf(trailer, s, i);
    if (!t) return;
    const where = `segment ${i} (${s.name ?? '?'})`;
    if (!TRANSITIONS.includes(t.type)) { bad.push(`${where}: unknown transition "${t.type}" (use ${TRANSITIONS.join(', ')})`); return; }
    if (t.type !== 'cut' && t.type !== 'match' && !(t.d > 0 && t.d <= 5)) bad.push(`${where}: transition needs a length d between 0 and 5 seconds`);
    const half = OVERLAPPING.has(t.type) ? t.d : t.d / 2;
    const prev = segments[i - 1], next = segments[i + 1];
    if (prev && half > prev.duration / 2 + 1e-9) bad.push(`${where}: the transition is longer than half of the segment before`);
    if (half > s.duration / 2 + 1e-9) bad.push(`${where}: the transition is longer than half of the segment`);
    // The overlap with the next segment, plus this one's own, must leave the segment some time of its own.
    if (next) {
      const n = transitionOf(trailer, next, i + 1), own = OVERLAPPING.has(t.type) ? t.d : t.d / 2, out = n && (OVERLAPPING.has(n.type) ? n.d : n.d / 2);
      if (out !== null && own + out > s.duration + 1e-9) bad.push(`${where}: its two transitions (${own + out} s) do not fit in ${s.duration} s`);
    }
  });
  for (const o of trailer.overlays ?? []) {
    if (!o.text || !(o.to > o.from)) bad.push(`overlay "${o.text}" needs text and from < to`);
  }
  return bad;
}
