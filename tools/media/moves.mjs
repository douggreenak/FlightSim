/**
 * The camera-move library of the films (no browser needed, so the tests run fast).
 *
 * A film segment may say what its camera does with NAMED, PARAMETERISED MOVES instead of writing keyframes by hand:
 *
 *   "camera": { "view": "outside", "mode": "free",
 *               "moves": [ { "move": "orbit", "from": 0, "to": 6, "r": [60, 40], "az": [-60, 60], "el": [4, 12], "fov": 40 } ],
 *               "handheld": { "pos": 0.05, "rot": 0.12 } }
 *
 * `expandSegment` turns every move into the keyframes of tools/media/path.mjs (orbitR, orbitAz, dx, dy, hdg, fov ...), sampled
 * finely so that the spline through them is the move. Moves of one segment run one after the other (`from` and `to` in seconds
 * of the segment; `from` defaults to where the previous one stopped, `to` to the end). A number that is a pair [a, b] goes from
 * a to b over the move; `ease` shapes the progress (linear, smooth, in, out, inOut).
 *
 * Moves (all in metres and degrees):
 *   orbit    round the aircraft: r, az (0 is straight behind, 90 off the right wing), el, fov, lookUp. A drone circling it.
 *   push     a slow push-in or pull-out: az, el, r [from, to], fov; `dollyZoom: true` keeps the aircraft's size while the view stretches.
 *   crane    a camera that stays over one spot of the ground and rises: az, r (where it stands, from the aircraft at `at`), up [from, to] above the aircraft, lookUp.
 *   flyby    a camera that stands still while the aircraft passes it: at (second of the closest pass), side (metres to the right of the
 *            track, negative left), up, ahead, fov. The aircraft flies by, and the camera turns to follow it.
 *   track    alongside the aircraft (moving with it): fromPos / toPos as { right, fwd, up } in metres in the aircraft's own frame; aim "aircraft" (default) or { yaw, pitch } (degrees from the nose; a pair [a, b] moves).
 *   dolly    the same, eased at both ends, for going in through a window (the last pose is the pilot's eye).
 *   hold     a camera fixed in the aircraft's frame: pos { right, fwd, up }.
 *
 * Any move may add `ground` (metres): how close to the ground the camera may come (default 2; a runway-level shot asks for 0.4).
 *   whip     a fast swing of the view, from the pose the last move ended at: yaw (degrees), pitch; ease "in" (into a cut) or "out".
 *   look     a look around in the cockpit or from the outside chase view ("look" camera mode): yaw / pitch / lens / distance pairs.
 *
 * `camera.handheld` ({ pos metres, rot degrees, hz, seed }) adds a low-amplitude smooth shake that depends only on the time in the
 * segment, so it is the same in every render, whatever the frame rate. `ramp` on a segment ([{ t, rate }]) is a speed ramp.
 */
import { TAGLINE } from './title.mjs';
import { EASE_FNS, freeCamera, handheldAt, M_PER_DEG, rampTime, sample, sampleAll, sourceDuration } from './path.mjs';

const rad = Math.PI / 180;
const FT = 0.3048;

/** A number that may be a pair [from, to]: its value at progress u. */
export const span = (v, u) => (Array.isArray(v) ? v[0] + (v[1] - v[0]) * u : v);
const has = v => v !== undefined && v !== null;
const round = (x, n = 5) => Math.round(x * 10 ** n) / 10 ** n;

/** Offsets in the aircraft's own frame (right, forward, up metres) as east, north, up for an aircraft heading hdg degrees. */
export function bodyToWorld({ right = 0, fwd = 0, up = 0 }, hdg) {
  const h = hdg * rad;
  return { east: right * Math.cos(h) + fwd * Math.sin(h), north: -right * Math.sin(h) + fwd * Math.cos(h), up };
}

/** Metres (east, north, up) from b to a, both with lat, lon and alt (or agl) in feet. */
export function between(a, b) {
  const lat = b.lat ?? 0, lon = b.lon ?? 0;
  return {
    east: ((a.lon ?? 0) - lon) * M_PER_DEG * Math.cos(lat * rad),
    north: ((a.lat ?? 0) - lat) * M_PER_DEG,
    up: ((a.alt ?? a.agl ?? 0) - (b.alt ?? b.agl ?? 0)) * FT,
  };
}

const look = (p, u) => {
  const out = { lookAt: p.lookAt ?? 'aircraft' };
  if (has(p.lookUp)) out.lookUp = span(p.lookUp, u);
  if (has(p.roll)) out.roll = span(p.roll, u);
  return out;
};

/** Every move: (parameters, context) gives (u, t) => the camera properties at progress u and segment time t. */
export const MOVES = {
  orbit: p => u => ({ orbitR: span(p.r ?? 60, u), orbitAz: span(p.az ?? 0, u), orbitEl: span(p.el ?? 5, u), fov: span(p.fov ?? 50, u), ...look(p, u) }),

  push: p => u => {
    const r = span(p.r ?? [70, 35], u);
    let fov = span(p.fov ?? 45, u);
    if (p.dollyZoom) {
      // The field of view that keeps the subject the same size as the camera moves: the background stretches or squeezes.
      const r0 = Array.isArray(p.r) ? p.r[0] : r, f0 = Array.isArray(p.fov) ? p.fov[0] : (p.fov ?? 45);
      fov = (2 * Math.atan((Math.tan((f0 * rad) / 2) * r0) / r)) / rad;
    }
    return { orbitR: r, orbitAz: span(p.az ?? 20, u), orbitEl: span(p.el ?? 6, u), fov, ...look(p, u) };
  },

  crane: (p, ctx) => {
    const at = p.at ?? 0, ac0 = ctx.ac(at), home = bodyToWorld({ right: Math.sin((p.az ?? 0) * rad) * p.r, fwd: -Math.cos((p.az ?? 0) * rad) * p.r }, ac0.hdg ?? 0);
    return (u, t) => {
      const d = between(ac0, ctx.ac(t));
      return { dx: round(d.east + home.east), dy: round(d.north + home.north), dz: round(d.up + span(p.up ?? [1.5, 40], u)), fov: span(p.fov ?? 45, u), ...look(p, u) };
    };
  },

  flyby: (p, ctx) => {
    const at = p.at ?? ctx.duration / 2, ac0 = ctx.ac(at);
    const spot = bodyToWorld({ right: p.side ?? 60, fwd: p.ahead ?? 0, up: p.up ?? 4 }, ac0.hdg ?? 0);
    return (u, t) => {
      const d = between(ac0, ctx.ac(t));
      return { dx: round(d.east + spot.east), dy: round(d.north + spot.north), dz: round(d.up + spot.up), fov: span(p.fov ?? 35, u), ...look(p, u) };
    };
  },

  track: (p, ctx) => bodyMove(p, ctx, { ease: 'linear', aim: 'aircraft' }),
  dolly: (p, ctx) => bodyMove(p, ctx, { ease: 'smooth', aim: 'aircraft' }),
  hold: (p, ctx) => bodyMove({ ...p, toPos: p.pos }, ctx, { ease: 'linear', aim: 'aircraft' }),

  whip: (p, ctx) => {
    const start = p.from ?? 0, pose = freeCamera(sampleAll(ctx.keys, start), ctx.ac(start));
    return u => ({ lookAt: 'none', hdg: pose.heading + (p.yaw ?? 70) * u, pitch: pose.pitch + (p.pitch ?? 0) * u, roll: pose.roll, fov: span(p.fov ?? pose.fov, u) });
  },
};

/** track / dolly / hold: a camera that moves in the aircraft's own frame. */
function bodyMove(p, ctx, def) {
  const aim = p.aim ?? def.aim, from = p.fromPos ?? p.pos ?? {}, to = p.toPos ?? from;
  return (u, t) => {
    const ac = ctx.ac(t), o = bodyToWorld({ right: span([from.right ?? 0, to.right ?? 0], u), fwd: span([from.fwd ?? 0, to.fwd ?? 0], u), up: span([from.up ?? 0, to.up ?? 0], u) }, ac.hdg ?? 0);
    const out = { dx: round(o.east), dy: round(o.north), dz: round(o.up), fov: span(p.fov ?? 45, u) };
    if (aim === 'aircraft') return { ...out, ...look(p, u) };
    return { ...out, lookAt: 'none', hdg: (ac.hdg ?? 0) + span(aim.yaw ?? 0, u), pitch: span(aim.pitch ?? 0, u), roll: span(p.roll ?? 0, u) };
  };
}

/** The moves that are not camera placements but looks in the simulator's own views ("look" camera mode): yaw, pitch, lens, distance. */
export const LOOK_MOVES = {
  look: p => u => {
    const out = {};
    for (const k of ['yaw', 'pitch', 'lens', 'tele', 'distance']) if (has(p[k])) out[k] = span(p[k], u);
    return out;
  },
};

const DEFAULT_EASE = { orbit: 'linear', push: 'smooth', crane: 'smooth', flyby: 'linear', track: 'linear', dolly: 'smooth', hold: 'linear', whip: 'in', look: 'smooth' };
export const MOVE_NAMES = [...Object.keys(MOVES), ...Object.keys(LOOK_MOVES)];

/** How many keys a move is sampled at: dense enough that the spline through them is the move. */
export const samplesFor = (seconds, name) => Math.max(3, Math.ceil(seconds * (name === 'flyby' || name === 'whip' ? 12 : 6)) + 1);

/**
 * The camera keys of one move. `ctx`: { duration, ac(t) (the aircraft's keys at t), keys (the camera keys made so far) }.
 * Problems are thrown as errors with the move named.
 */
export function expandMove(move, ctx) {
  const name = move.move, make = MOVES[name] ?? LOOK_MOVES[name];
  if (!make) throw new Error(`unknown camera move "${name}" (use ${MOVE_NAMES.join(', ')})`);
  const from = move.from ?? 0, to = move.to ?? ctx.duration;
  if (!(to > from)) throw new Error(`move ${name}: "to" (${to}) must be after "from" (${from})`);
  if (from < -1e-9 || to > ctx.duration + 1e-9) throw new Error(`move ${name}: ${from} to ${to} is outside the segment (0 to ${ctx.duration})`);
  const easeName = move.ease ?? DEFAULT_EASE[name] ?? 'smooth';
  const ease = EASE_FNS[easeName];
  if (!ease) throw new Error(`move ${name}: unknown ease "${easeName}"`);
  const f = make({ ...move, from }, ctx);
  const n = samplesFor(to - from, name);
  const keys = [];
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1), t = from + (to - from) * s;
    let props = f(ease(s), t);
    // Every move is written as metres from the aircraft, so that moves of different kinds can follow one another in one shot.
    if (props.orbitR !== undefined) {
      const c = freeCamera(props, ctx.ac(t));
      const { orbitR, orbitAz, orbitEl, ...rest } = props;
      props = { dx: round(c.east), dy: round(c.north), dz: round(c.up), ...rest };
      void orbitR; void orbitAz; void orbitEl;
    }
    if (move.ground !== undefined) props = { ...props, ground: move.ground };
    for (const [k, v] of Object.entries(props)) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`move ${name}: ${k} is not a number at ${t.toFixed(2)} s`);
    keys.push({ t: Math.min(round(t, 4), ctx.duration), ...props, ease: 'spline' });
  }
  return keys;
}

/** Joins the keys of a later move onto the earlier ones: at a shared moment the later properties win and the earlier ones that it does not set stay. */
export function joinKeys(all, more) {
  const out = [...all];
  for (const k of more) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.t - k.t) < 1e-6) out[out.length - 1] = { ...last, ...k };
    else out.push(k);
  }
  return out;
}

/** A segment with its camera `moves` turned into keys (a segment without moves is returned as it is). */
export function expandSegment(segment) {
  const cam = segment.camera;
  if (!cam?.moves?.length) return segment;
  const duration = sourceDuration(segment);
  const ctx = { duration, ac: t => sampleAll(segment.aircraft, t), keys: [] };
  const free = cam.mode === 'free';
  let keys = [...(cam.keys ?? [])].sort((a, b) => a.t - b.t);
  let cursor = 0;
  for (const move of cam.moves) {
    const isLook = move.move in LOOK_MOVES;
    if (isLook === free) throw new Error(`segment ${segment.name}: move "${move.move}" does not fit camera mode "${cam.mode ?? 'look'}"`);
    const m = { ...move, from: move.from ?? cursor };
    ctx.keys = keys;
    const made = expandMove(m, ctx);
    keys = joinKeys(keys, made);
    cursor = m.to ?? duration;
  }
  return { ...segment, camera: { ...cam, moves: undefined, keys } };
}

/** Film-wide constants in text (tools/media/title.mjs): `{tagline}` becomes the tagline. */
export function fillText(text, vars) {
  return String(text).replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? all);
}

/** A film ready to draw: the moves turned into keys and `{tagline}` filled in (from tools/media/title.mjs unless given). */
export function prepareTrailer(trailer, vars = { tagline: TAGLINE }) {
  const fill = o => ({ ...o, text: fillText(o.text, vars), ...(o.sub !== undefined ? { sub: fillText(o.sub, vars) } : {}) });
  return {
    ...trailer,
    overlays: (trailer.overlays ?? []).map(fill),
    segments: trailer.segments.map(s => {
      const e = expandSegment(s);
      return s.captions ? { ...e, captions: s.captions.map(fill) } : e;
    }),
  };
}

export { handheldAt, rampTime, sample };
