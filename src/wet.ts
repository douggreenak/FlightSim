/**
 * Wet pavement: the state that rain and melting snow leave on it, and how it shows.
 *
 *  - `wetStep` is the weather's effect on the ground over time (a film of water, standing puddles, a glaze of ice).
 *  - `WET_GLSL` is what a pavement shader adds: darker colour, the sky mirrored more the lower one looks (Fresnel),
 *    flat puddles that mirror it better, the sun, moon and landing light as stretched highlights (GGX), and the glitter of
 *    snow crystals and ice. `pavementLit` puts it on the basic materials of runways, taxiways and aprons; the terrain's own
 *    shader uses the same chunk for roads.
 *  - `createStreaks` draws the classic long reflections of runway, approach and apron lights on wet pavement: each lamp
 *    gets a strip of the ground that runs from its foot toward the viewer, lit by the same GGX highlight, so the streak
 *    has the right length and width for where the eye is (long and thin from a low angle, short and wide from above).
 *    It is off when the pavement is dry and on the Low tier.
 */
import * as THREE from 'three';
import { lampLit, type Atmosphere } from './atmosphere';
import { pavementGrain } from './terrain/pavementGrain';

export interface Wetness {
  /** A thin film of water over the pavement, 0 to 1. */
  film: number;
  /** How much of the surface stands in puddles, 0 to 1. */
  puddle: number;
  /** A glaze of ice over it, 0 to 1 (where the water froze). */
  ice: number;
}

export interface WetInput {
  /** Rain (not snow) is falling over the field. */
  rain: boolean;
  /** Snow is falling over the field. */
  snowfall: boolean;
  /** Air temperature at the field, null when unknown (taken as mild). */
  tempC: number | null;
  /** How much snow lies on the ground, 0 to 1. */
  snowLying: number;
}

/** Seconds of real time: rain soaks the pavement in a little under a minute, puddles gather over a few minutes, and it all dries over a quarter of an hour or so. */
export const WET_TIMES = { soak: 20, dry: 900, gather: 150, drain: 1500, freeze: 40, thaw: 60 };

/** Where the pavement settles if the weather stays as it is: a film, puddles, and whether it freezes. */
export function wetTarget(i: WetInput): Wetness {
  const t = i.tempC ?? 10;
  const melting = i.snowLying > 0.05 && i.snowLying < 0.9 && t > 0.5;
  // Rain wets it through. Snow on ground above freezing melts into a film, and a light fall landing on warm pavement makes slush.
  const film = i.rain ? 1 : i.snowfall && t > 0.5 ? 0.7 : melting ? Math.min(0.65, 0.2 + t * 0.1) : 0;
  const puddle = i.rain ? 0.9 : melting ? Math.min(0.5, t * 0.08) : 0;
  return { film, puddle, ice: 0 };
}

/**
 * Moves the state on by `dt` seconds. Returns the same object. Ice forms where there is water and the air is below freezing, and a
 * frozen film does not dry; it thaws when the air warms.
 */
export function wetStep(w: Wetness, dt: number, i: WetInput): Wetness {
  const t = i.tempC ?? 10, target = wetTarget(i), step = Math.max(0, dt);
  const freezing = t < -0.5;
  if (target.film > w.film) w.film += (target.film - w.film) * (1 - Math.exp(-step / WET_TIMES.soak));
  else if (!(freezing && w.ice > 0.05)) w.film = Math.max(target.film, w.film - step / WET_TIMES.dry);
  if (target.puddle > w.puddle) w.puddle = Math.min(target.puddle, w.puddle + step / WET_TIMES.gather);
  else if (!(freezing && w.ice > 0.05)) w.puddle = Math.max(target.puddle, w.puddle - step / WET_TIMES.drain);
  w.puddle = Math.min(w.puddle, w.film);
  // Freezing rain glazes at once; a wet surface freezes over a little while.
  if (freezing && w.film > 0.05) w.ice = Math.min(1, w.ice + step / WET_TIMES.freeze);
  else if (t > 0.5) w.ice = Math.max(0, w.ice - step / WET_TIMES.thaw);
  return w;
}

/** The share of the wet look each tier gets: none on Low, the lamps' streaks and puddles from Medium up. */
export const WET_TIER = { low: 0, medium: 1, normal: 1, high: 1 } as const;
/** How far the streaks of lamps are drawn, metres, by tier. */
export const STREAK_REACH = { low: 0, medium: 1400, normal: 3500, high: 6000 } as const;

/** Creates the state and writes it, scaled for the tier, to the shared uniforms each frame. */
export function createWetness(air: Atmosphere) {
  const state: Wetness = { film: 0, puddle: 0, ice: 0 };
  let known = false, held: Wetness | null = null, tier: keyof typeof WET_TIER = 'normal';
  const write = () => {
    const w = held ?? state, on = WET_TIER[tier];
    air.wetFilm.value = w.film * on;
    air.wetPuddle.value = w.puddle * on;
    air.wetIce.value = w.ice * on;
  };
  return {
    state,
    /** Call every frame (with dt 0 while paused). The first call starts from where the weather would have left the ground. */
    update(dt: number, input: WetInput) {
      if (!known) {
        known = true;
        Object.assign(state, wetTarget(input));
        state.ice = (input.tempC ?? 10) < -0.5 && state.film > 0.05 ? 1 : 0;
      } else wetStep(state, dt, input);
      write();
    },
    /** A link can hold the pavement as it is, to look at it (wet=1, ice=1); null lets the weather decide again. */
    hold(value: Wetness | null) {
      held = value;
      write();
    },
    setTier(name: keyof typeof WET_TIER) {
      tier = name;
      write();
    },
    /** What is showing: a link's held state, or the weather's. */
    get effective(): Wetness { return held ?? state; },
    /** Whether any wet look is showing at all, so that the cost can be left out when dry. */
    get showing() { return air.wetFilm.value + air.wetIce.value > 0.01; },
  };
}

/** What the shaders below read, declared for materials that do not have them already (the terrain's shader does). */
export const WET_UNIFORMS = /* glsl */ `
  uniform vec3 sunDir, sunColor, horizon, zenith, moonDir;
  uniform float daylight, dull, aurora, moonLit;
  uniform float wetFilm, wetPuddle, wetIce;
`;

/** The noise, puddles and GGX highlight, for any shader that has declared the wet uniforms (`WET_UNIFORMS`, or `wetFilm, wetPuddle, wetIce`). */
export const WET_NOISE_GLSL = /* glsl */ `
  float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float wNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  // Where water stands: patches a few metres across, more of them the longer it has rained.
  float puddleAt(vec2 p) {
    float n = wNoise(p / 6.5) * 0.55 + wNoise(p / 1.9 + 5.3) * 0.3 + wNoise(p / 0.6 + 1.7) * 0.15;
    float edge = 0.72 - 0.11 * wetPuddle;
    return smoothstep(edge, edge + 0.07, n) * step(0.001, wetPuddle);
  }
  // The GGX highlight of a light in direction l on a level surface seen from the direction eye (both unit, pointing away from it), with Fresnel
  // and the view term. 'tilt' is the small slope of the ripples. The surface is rougher along the line of sight than across it (wet asphalt
  // scatters more that way), so at a low angle a lamp's highlight is a long, thin streak toward the viewer, not a round blob.
  float wetLobe(vec2 tilt, vec3 eye, vec3 l, float a) {
    vec3 h = normalize(eye + l);
    h.xz -= tilt * h.y;
    vec2 f = eye.xz / max(length(eye.xz), 1e-3), s = vec2(-f.y, f.x);
    float ax = a * 0.45, ay = a, hx = dot(h.xz, s), hy = dot(h.xz, f);
    float k = (hx * hx) / (ax * ax) + (hy * hy) / (ay * ay) + h.y * h.y;
    float D = 1.0 / (3.14159 * ax * ay * k * k);
    float nv = max(eye.y, 0.05), vh = max(dot(eye, h), 0.0);
    float F = 0.03 + 0.97 * pow(1.0 - vh, 5.0);
    return min(D * F * 0.25 / nv, 10.0);
  }
`;

/** The wet look of a level pavement, and the glitter of snow and ice. Needs `BEAM` and `WET_UNIFORMS` (or the terrain's own declarations) first. */
export const WET_GLSL = /* glsl */ `
  ${WET_NOISE_GLSL}
  // The sky as a wet surface mirrors it.
  vec3 wetSky(vec3 r) {
    float up = max(r.y, 0.0);
    vec3 sky = mix(horizon, zenith, pow(up, 0.5));
    sky += vec3(0.004, 0.03, 0.012) * aurora * up;
    // Dirty water mirrors the sky's brightness, not its colour: a sunset's red horizon in a puddle read as spilled paint on the runway
    // (#wet-rwy-dusk). Most of the colour is taken out and what is left leans to the cool grey-blue of wet asphalt.
    float l = dot(sky, vec3(0.299, 0.587, 0.114));
    // (What is left of the colour is capped so that red never outweighs blue: the puddles mirror a dusk sky, never a warm one.)
    vec3 cool = vec3(min(sky.r, sky.b * 1.02 + 0.01), sky.g, sky.b);
    return mix(vec3(l) * vec3(0.86, 0.95, 1.08), cool, 0.25);
  }
  // col is the dry colour of a level pavement at 'at'; the result is what it looks like with the water, ice and light on it.
  vec3 wetPave(vec3 col, vec3 at, float glossy) {
    float water = wetFilm * (1.0 - wetIce), glaze = wetIce;
    if (max(water, glaze) <= 0.002) return col;
    vec3 toEye = cameraPosition - at;
    float dist = length(toEye);
    vec3 eye = toEye / max(dist, 0.01);
    float pool = puddleAt(at.xz) * water;
    float calm = max(pool, glaze);
    // A film ripples a little; puddles and ice lie flat. The ripples are left out far off, where they would only shimmer.
    vec2 t = vec2(wNoise(at.xz * 1.7), wNoise(at.zx * 1.7 + 9.0)) - 0.5;
    vec2 tilt = t * mix(0.16, 0.02, calm) * (1.0 - smoothstep(80.0, 400.0, dist));
    vec3 n = normalize(vec3(tilt.x, 1.0, tilt.y));
    // Wet asphalt is darker than dry, and water over it darker still; ice hardly darkens it.
    col *= 1.0 - (0.42 * water + 0.25 * pool + 0.08 * glaze) * mix(0.55, 1.0, glossy);
    // Standing water over asphalt is a dark neutral grey-blue whatever tint the dry surface or the light carries (no maroon).
    col = mix(col, vec3(dot(col, vec3(0.299, 0.587, 0.114))) * vec3(0.9, 0.97, 1.06), clamp(pool * 0.85 * glossy, 0.0, 0.85));
    if (glossy <= 0.0) return col;
    float nv = max(dot(n, eye), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - nv, 5.0);
    vec3 r = reflect(-eye, n);
    float cover = clamp(water * 0.55 + pool * 0.45 + glaze * 0.9, 0.0, 1.0) * glossy;
    // A film on asphalt is a sheen, not a mirror: the sky shows only at a graze and only weakly. Puddles and ice still mirror.
    col = mix(col, wetSky(r), clamp(fresnel * (0.22 + 1.0 * calm) * cover * 1.4, 0.0, 0.9));
    // Rougher on a film than before (a wider, softer highlight), still glassy in a puddle.
    float alpha = mix(0.34, 0.05, calm);
    vec3 spec = vec3(0.0);
    float lit = 1.0 - dull;
    if (sunDir.y > 0.0) spec += sunColor * lit * wetLobe(tilt, eye, sunDir, alpha) * sunDir.y * 1.1;
    if (moonDir.y > 0.0) spec += vec3(0.6, 0.68, 0.9) * moonLit * lit * (1.0 - smoothstep(0.1, 0.4, daylight)) * wetLobe(tilt, eye, moonDir, alpha) * moonDir.y * 0.5;
    if (lamp > 0.0) spec += vec3(1.0, 0.9, 0.74) * wetLobe(tilt, eye, normalize(lampPos - at), mix(alpha, 0.5, 0.3)) * beam(at) * 0.9;
    return col + spec * cover;
  }
  // Glitter of crystals in snow and on ice: single flakes that catch the sun, the moon or the landing light as the eye moves.
  vec3 snowGlint(vec3 at, float amount, float pixM) {
    vec3 toEye = cameraPosition - at;
    float dist = length(toEye);
    // The size of a pixel on the ground in cells (one cell is 17 cm), read by the caller where every pixel of a block takes the same path.
    // A flake is a couple of centimetres across: once a pixel is wider than that it may only add the light of the flake's share of the pixel
    // (area over area, what a mip level would give) and is gone a few pixel-widths on, or it flickers as hard square dots.
    const float cellsPerMetre = 6.0, radius = 0.14;
    float px = pixM * cellsPerMetre;
    float share = min(1.0, (radius * radius) / max(px * px * 2.25, 1e-6));
    float fade = share * (1.0 - smoothstep(0.3, 0.6, px)) * (1.0 - smoothstep(60.0, 160.0, dist));
    if (amount * fade <= 0.001) return vec3(0.0);
    vec3 eye = toEye / dist;
    vec2 cp = at.xz * cellsPerMetre, cell = floor(cp);
    float present = step(0.86, wHash(cell + 41.7));
    if (present <= 0.0) return vec3(0.0);
    // A flake is a soft round spot somewhere in its cell (the same cell its tilt is taken from); its edge is at least a pixel wide, and it
    // falls off smoothly from the middle, so that the bright core is not a clipped disc.
    vec2 spot = vec2(wHash(cell + 5.1), wHash(cell + 9.7)) * 0.3 + 0.35;
    float d = length(fract(cp) - spot) / (radius + px);
    float disc = 1.0 - smoothstep(0.0, 1.0, d);
    disc *= disc;
    if (disc <= 0.0) return vec3(0.0);
    vec3 n = normalize(vec3((wHash(cell) - 0.5) * 1.3, 1.0, (wHash(cell + 17.3) - 0.5) * 1.3));
    vec3 g = vec3(0.0);
    float lit = 1.0 - dull;
    if (sunDir.y > 0.02) g += sunColor * lit * pow(max(dot(n, normalize(eye + sunDir)), 0.0), 120.0) * 1.3;
    if (moonDir.y > 0.02) g += vec3(0.6, 0.68, 0.9) * moonLit * lit * (1.0 - smoothstep(0.1, 0.4, daylight)) * pow(max(dot(n, normalize(eye + moonDir)), 0.0), 120.0) * 0.8;
    if (lamp > 0.0) g += vec3(1.0, 0.9, 0.74) * pow(max(dot(n, normalize(eye + normalize(lampPos - at))), 0.0), 120.0) * beam(at) * 1.6;
    return g * present * disc * amount * fade;
  }
`;

/**
 * What asphalt looks like from a few metres: the stones lit by the sun (a tileable slope picture read at two turns and sizes, the place it is read
 * from bent by soft noise so that no repeat shows), its grain, patches of newer or older pavement with a seam crack round their edge, and winding
 * tar-sealed cracks. The relief and cracks are there within about 120 m; the patches fade out by 300 m. Needs `WET_NOISE_GLSL`, `sunDir` and `dull`.
 */
export const PAVE_DETAIL_GLSL = /* glsl */ `
  uniform sampler2D padGrain;
  uniform float padSnow;
  vec3 padDetail(vec3 col, vec3 at) {
    // The size of a pixel on the ground, read before any branch (derivatives are only safe where every pixel of a block takes the same path).
    vec2 dp = fwidth(at.xz);
    float px = dp.x + dp.y;
    // The crack noise and how fast it changes over the ground, before any branch: the lines are drawn a fixed width in metres, not a fixed step of the noise.
    float cn = wNoise(at.xz * 0.21) * 0.7 + wNoise(at.xz * 0.83 + 7.0) * 0.3;
    float slopeN = max(fwidth(cn) / max(px, 1e-4), 0.05);
    float d = distance(cameraPosition, at);
    // Snow and frost bury the relief, the cracks and the patches.
    float bare = 1.0 - 0.9 * padSnow;
    float mid = (1.0 - smoothstep(70.0, 320.0, d)) * bare;
    if (mid <= 0.0) return col;
    float near = (1.0 - smoothstep(30.0, 125.0, d)) * bare;
    // Patches: about one cell in five of 17 m holds a rectangle of pavement laid at another time, with a crack round its seam.
    vec2 cell = floor(at.xz / 17.0);
    if (wHash(cell + 3.7) > 0.8) {
      vec2 centre = (cell + 0.3 + 0.4 * vec2(wHash(cell + 11.3), wHash(cell + 23.9))) * 17.0;
      float turn = (wHash(cell + 31.1) - 0.5) * 0.9 + (wHash(cell + 2.2) > 0.5 ? 1.5708 : 0.0);
      vec2 q = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * (at.xz - centre);
      vec2 hs = vec2(1.0 + 1.6 * wHash(cell + 5.9), 0.7 + 1.0 * wHash(cell + 8.4));
      vec2 e = abs(q) - hs;
      float sd = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0);
      float fw = max(px * 0.7, 0.02);
      float inside = 1.0 - smoothstep(-fw, fw, sd);
      float seam = 1.0 - smoothstep(fw * 0.5, fw * 1.6 + 0.03, abs(sd));
      col *= mix(1.0, wHash(cell + 19.0) > 0.3 ? 0.9 : 1.07, inside * mid);
      col *= 1.0 - 0.26 * seam * mid;
    }
    if (near <= 0.0) return col;
    // Tar-sealed cracks: thin dark lines where a soft noise crosses one value, in stretches rather than everywhere.
    float toLine = abs(cn - 0.54) / slopeN;
    float crack = (1.0 - smoothstep(0.004 + px * 0.3, 0.02 + px * 0.9, toLine)) * smoothstep(0.5, 0.72, wNoise(at.xz / 23.0 + 3.0));
    col *= 1.0 - 0.3 * crack * near;
    // The stones: slopes lit by the sun, and the grain's own light and dark. The sun's light matters less under cloud, and none at night.
    vec2 bend = vec2(wNoise(at.xz / 9.0), wNoise(at.zx / 9.0 + 4.0)) - 0.5;
    vec4 a = texture2D(padGrain, at.xz / 2.9 + bend * 0.5), b = texture2D(padGrain, mat2(0.8, 0.6, -0.6, 0.8) * at.xz / 1.7 + 0.37);
    vec2 slope = (a.xy + b.xy - 1.0) * 1.1;
    vec3 nn = normalize(vec3(slope.x, 1.0, slope.y));
    float sunny = (1.0 - dull) * step(0.0, sunDir.y);
    float relief = 1.0 + (dot(nn, sunDir) - sunDir.y) * 2.6 * sunny / max(sunDir.y, 0.25);
    float grain = (a.b + b.b - 1.0) * 1.3;
    col *= mix(1.0, clamp(relief, 0.6, 1.4) * (1.0 + grain * 0.35), near);
    return col;
  }
`;

export type PavementKind = 'pave' | 'gravel' | 'snow';

/**
 * Makes a basic material of the airports' pavement answer to rain, ice and light: `pave` (asphalt and its paint) darkens and mirrors,
 * `gravel` only darkens, `snow` glitters. It keeps what `lampLit` does (the landing light's pool).
 */
export function pavementLit<M extends THREE.MeshBasicMaterial>(material: M, air: Atmosphere, kind: PavementKind, detail = false): M {
  lampLit(material, air, true);
  const lamped = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    lamped.call(material, shader, renderer);
    Object.assign(shader.uniforms, {
      sunDir: air.sunDir, sunColor: air.sunColor, horizon: air.horizon, zenith: air.zenith, moonDir: air.moonDir, daylight: air.daylight, dull: air.dull,
      aurora: air.aurora, moonLit: air.moonLit, wetFilm: air.wetFilm, wetPuddle: air.wetPuddle, wetIce: air.wetIce,
    });
    const grainy = detail && kind === 'pave';
    if (grainy) Object.assign(shader.uniforms, { padGrain: { value: pavementGrain() }, padSnow: air.snow });
    const last = kind === 'snow'
      ? 'outgoingLight += snowGlint(vAt, 1.0, length(fwidth(vAt.xz))) * diffuseColor.a;'
      : `${grainy ? 'outgoingLight = padDetail(outgoingLight, vAt);\n' : ''}outgoingLight = wetPave(outgoingLight, vAt, ${kind === 'pave' ? '1.0' : '0.0'});`;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${WET_UNIFORMS}\n${WET_GLSL}\n${grainy ? PAVE_DETAIL_GLSL : ''}\nvoid main() {`)
      .replace('#include <opaque_fragment>', `${last}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `pavement-${kind}${detail && kind === 'pave' ? '-detail' : ''}`;
  return material;
}

/** What a lamp tags its Points with, to have its reflection drawn on wet ground: how high it stands over the pavement, and how strongly it reflects. */
export interface Reflecting { lift: number; gain?: number; colour?: string }

const STREAK_VERTEX = /* glsl */ `
  attribute vec3 aAt;
  attribute vec3 aTint;
  attribute vec3 aBack;
  attribute vec3 aAim;
  uniform float aLift, aGain, reach, maxDist;
  varying vec2 vLobe;
  varying vec3 vWorld, vLamp, vTint;
  varying float vGain;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vec3 lamp = (modelMatrix * vec4(aAt, 1.0)).xyz;
    // Just above the paint, so that the strip is never hidden in the pavement.
    float lift = max(aLift, 0.05);
    vec3 foot = vec3(lamp.x, lamp.y - lift + 0.16, lamp.z);
    vec3 toEye = cameraPosition - foot;
    float d = max(length(toEye.xz), 0.5);
    float e = max(toEye.y, 0.25);
    float far = length(vec2(d, e));
    // Lamps that show another colour each way (runway edge and centreline lamps, threshold lamps) mirror the colour the eye sees.
    vTint = dot(aAim, aAim) > 0.01 && dot(aAim, toEye) < 0.0 ? aBack : aTint;
    vLobe = position.xy;
    if (far > maxDist) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec2 u = toEye.xz / d;
    vec2 side = vec2(-u.y, u.x);
    // The strip runs from a little behind the lamp's foot to where the lamp's image has dropped, toward the eye.
    float aFoot = atan(e, d);
    // Short: a sheen under the lamp, not a road of light (it was 0.45 rad of elevation past the foot, then 0.17).
    float aNear = min(aFoot + 0.1, 1.25);
    float sNear = e / tan(aNear);
    float along = mix(-1.0, max(d - sNear, 1.0), position.y);
    float s = max(d - along, 0.1);
    float ro = length(vec2(s, e)), ri = length(vec2(along, lift));
    // Half width: where the sideways tilt of the surface still throws the lamp to the eye (a few times the roughness).
    float w = clamp(1.1 / (1.0 / ro + 1.0 / ri), 0.0, 2.6);
    // Never thinner than a pixel or two, or it would break up into dashes.
    w = max(w, 0.0034 * ro);
    vec3 at = foot + vec3(u.x, 0.0, u.y) * along + vec3(side.x, 0.0, side.y) * position.x * w;
    vWorld = at;
    vLamp = lamp;
    vGain = aGain;
    // The lamps' own haze: a lamp is seen through less air than the ground it lights.
    vTint *= exp(-pow(far / max(reach * 1.5, 1.0), 2.0) * 3.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const STREAK_FRAGMENT = /* glsl */ `
  uniform float wetFilm, wetPuddle, wetIce;
  varying vec2 vLobe;
  varying vec3 vWorld, vLamp, vTint;
  varying float vGain;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  ${WET_NOISE_GLSL}
  void main() {
    #include <logdepthbuf_fragment>
    vec3 toEye = cameraPosition - vWorld;
    float dist = length(toEye);
    vec3 eye = toEye / dist;
    vec3 toLamp = vLamp - vWorld;
    float ri = length(toLamp);
    vec3 l = toLamp / ri;
    float water = wetFilm * (1.0 - wetIce);
    float pool = puddleAt(vWorld.xz) * water;
    float calm = max(pool, wetIce);
    float cover = clamp(water * 0.4 + pool * 0.6 + wetIce * 0.9, 0.0, 1.0);
    vec2 t = vec2(wNoise(vWorld.xz * 1.7), wNoise(vWorld.zx * 1.7 + 9.0)) - 0.5;
    vec2 tilt = t * mix(0.16, 0.02, calm) * (1.0 - smoothstep(80.0, 400.0, dist));
    float lobe = wetLobe(tilt, eye, l, mix(0.34, 0.06, calm));
    // A lamp's light falls off with distance squared; a soft floor keeps the far rows visible and the near ones from blowing out.
    float lit = vGain / (1.0 + (ri * ri) / 4900.0);
    // Fade where the strip ends, so that its edge is never a line.
    float across = 1.0 - vLobe.x * vLobe.x;
    float ends = smoothstep(0.0, 0.12, vLobe.y) * (1.0 - smoothstep(0.1, 1.0, vLobe.y));
    vec3 colour = vTint * lobe * lit * cover * across * across * ends * 0.3;
    // Rolled off by the brightest channel, so that a near lamp's streak goes white-hot, not a flat blue or yellow.
    colour *= 1.0 / (1.0 + 0.8 * max(colour.r, max(colour.g, colour.b)));
    if (max(colour.r, max(colour.g, colour.b)) < 0.002) discard;
    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * The streaks of lamps on wet pavement. Lamps are found by their tag (`userData.reflects`, a `Reflecting`) on the Points that draw them,
 * wherever those are in the trees given to `sync`, so the airport code does not have to know about this. `update` hides them all when dry.
 */
export function createStreaks(air: Atmosphere, reach: { value: number }) {
  const group = new THREE.Group();
  group.visible = false;
  const quad = new THREE.InstancedBufferGeometry();
  // x across the strip, -1 to 1; y along it, 0 (behind the lamp) to 1 (toward the eye).
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 2, 1, 3]);
  const maxDist = { value: 3500 as number };
  interface Entry { mesh: THREE.Mesh; geometry: THREE.InstancedBufferGeometry; material: THREE.ShaderMaterial; source: THREE.Points }
  const entries = new Map<string, Entry>();
  const floods: THREE.Points[] = [];
  const shared = { wetFilm: air.wetFilm, wetPuddle: air.wetPuddle, wetIce: air.wetIce, reach, maxDist };

  const forget = (id: string) => {
    const e = entries.get(id);
    if (!e) return;
    group.remove(e.mesh);
    e.geometry.dispose();
    e.material.dispose();
    entries.delete(id);
  };
  const shown = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    const m = (o as THREE.Points).material as THREE.Material | undefined;
    return !m || m.visible;
  };
  const make = (points: THREE.Points, tag: Reflecting): Entry | null => {
    const position = points.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!position || position.itemSize !== 3 || !(position.array instanceof Float32Array)) return null;
    const count = position.count;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('aAt', new THREE.InstancedBufferAttribute(position.array, 3));
    const colours = points.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (colours && colours.itemSize === 3 && colours.array instanceof Float32Array) geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(colours.array, 3));
    else {
      const c = new THREE.Color(tag.colour ?? (points.material as THREE.PointsMaterial).color ?? '#ffffff'), tint = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) tint.set([c.r, c.g, c.b], i * 3);
      geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
    }
    const back = points.geometry.getAttribute('colourBack') as THREE.BufferAttribute | undefined;
    const aim = points.geometry.getAttribute('aim') as THREE.BufferAttribute | undefined;
    const plain = (a: THREE.BufferAttribute | undefined) => !!a && a.itemSize === 3 && a.array instanceof Float32Array && a.count === count;
    geometry.setAttribute('aBack', new THREE.InstancedBufferAttribute(plain(back) ? back!.array as Float32Array : (geometry.getAttribute('aTint') as THREE.BufferAttribute).array as Float32Array, 3));
    geometry.setAttribute('aAim', new THREE.InstancedBufferAttribute(plain(aim) ? aim!.array as Float32Array : new Float32Array(count * 3), 3));
    geometry.instanceCount = count;
    const material = new THREE.ShaderMaterial({
      uniforms: { ...shared, aLift: { value: tag.lift }, aGain: { value: tag.gain ?? 1 } },
      vertexShader: STREAK_VERTEX, fragmentShader: STREAK_FRAGMENT,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 5;
    group.add(mesh);
    return { mesh, geometry, material, source: points };
  };

  return {
    group,
    /** Finds the tagged lamps in these trees (call now and then: airfields build and drop their lamps as the aircraft moves). */
    sync(roots: THREE.Object3D[]) {
      const seen = new Set<string>();
      floods.length = 0;
      for (const root of roots) {
        root.updateWorldMatrix(true, false);
        root.traverse(o => {
          const points = o as THREE.Points;
          if (!points.isPoints) return;
          if (points.userData.flood) floods.push(points);
          const tag = points.userData.reflects as Reflecting | undefined;
          if (!tag) return;
          seen.add(points.uuid);
          let entry = entries.get(points.uuid);
          if (entry && entry.source.geometry !== points.geometry) { forget(points.uuid); entry = undefined; }
          if (!entry) {
            entry = make(points, tag) ?? undefined;
            if (!entry) return;
            entries.set(points.uuid, entry);
          }
          entry.mesh.visible = shown(points);
          points.updateWorldMatrix(true, false);
          entry.mesh.matrix.copy(points.matrixWorld);
          entry.mesh.matrixWorld.copy(points.matrixWorld);
        });
      }
      for (const id of [...entries.keys()]) if (!seen.has(id)) forget(id);
    },
    /** The closest apron floodlight lamp heads within `within` metres of a point (world coordinates), or null. */
    nearestFlood(at: THREE.Vector3, within: number): THREE.Vector3 | null {
      let best: THREE.Vector3 | null = null, bestD = within * within;
      const p = new THREE.Vector3();
      for (const points of floods) {
        const pos = points.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i).applyMatrix4(points.matrixWorld);
          const d = p.distanceToSquared(at);
          if (d < bestD) { bestD = d; best = (best ?? new THREE.Vector3()).copy(p); }
        }
      }
      return best;
    },
    /** Shows the streaks when the pavement is wet or icy, out to `tier`'s reach. */
    update(tier: keyof typeof STREAK_REACH) {
      maxDist.value = STREAK_REACH[tier];
      group.visible = STREAK_REACH[tier] > 0 && air.wetFilm.value + air.wetIce.value > 0.02;
    },
    dispose() {
      for (const id of [...entries.keys()]) forget(id);
      quad.dispose();
    },
  };
}
