/**
 * The physics of the air above Alaska, on the processor: the numbers the sky and aerial-perspective
 * shaders (skyLut.ts) are baked from, the Alaska weather presets (smoke, ice fog, inversion haze),
 * and a few closed forms that the shaders repeat, kept here so that they can be tested.
 *
 * The model is the one in Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering
 * Technique" (2020): Rayleigh and Mie scattering and ozone absorption in a spherical shell. The
 * coefficients below are the published ones for Earth. The code is original.
 */

export type V3 = [number, number, number];

/** Kilometres. */
export const EARTH_KM = 6360;
export const TOP_KM = 6460;
/** Rayleigh scattering at sea level, per km, red green blue; scale height 8 km. */
export const RAYLEIGH: V3 = [5.802e-3, 13.558e-3, 33.1e-3];
export const RAYLEIGH_HEIGHT_KM = 8;
/** Ozone absorption per km at its peak; a tent 25 km high and 15 km each side. It makes the twilight sky blue. */
export const OZONE: V3 = [0.65e-3, 1.881e-3, 0.085e-3];
/** Mie extinction of ordinary clean air at sea level, per km, and the share of it that scatters. */
export const MIE_CLEAN_EXT = 4.44e-3;
export const MIE_CLEAN_ALBEDO = 3.996 / 4.44;
export const MIE_CLEAN_HEIGHT_KM = 1.2;
/** Rayleigh extinction at 550 nm, per km at sea level. */
export const RAYLEIGH_550 = 13.558e-3;

/** What the air is made of, close to the ground. */
export interface AirParams {
  /** Mie (haze, smoke) extinction at sea level per km for red, green and blue. */
  mieExt: V3;
  /** Share of it that scatters rather than absorbs: smoke is darker than haze. */
  mieAlbedo: number;
  /** How high the haze reaches: e-folding height, km. */
  mieHeightKm: number;
  /** Cornette-Shanks asymmetry: the forward glare round the sun. */
  mieG: number;
}

/** A ground-hugging layer (ice fog, inversion haze): thick up to `topM`, thinning above it over `tailM`. */
export interface Layer {
  /** Extinction per metre inside it. */
  k: number;
  /** Metres above sea level up to which it is full, and the e-folding depth above that. */
  topM: number;
  tailM: number;
  /** How white the light it scatters is: 1 is the grey-white of the sky, below 1 is browner. */
  warmth: number;
}

export type AirKind = 'auto' | 'smoke' | 'fog' | 'inversion';
export const AIR_KINDS: AirKind[] = ['auto', 'smoke', 'fog', 'inversion'];

export interface AirState { params: AirParams; layer: Layer | null }

/**
 * Single-scattering albedo of haze for a given extinction (per km at 550 nm): the clean-air 0.9 for the faintest haze, 0.99 once the haze is
 * about eight times thicker than clean air (visibility under about 25 miles), because droplets scatter and do not absorb.
 */
export function hazeAlbedo(ext550: number): number {
  const k = Math.min(1, Math.max(0, Math.log(Math.max(ext550, MIE_CLEAN_EXT) / MIE_CLEAN_EXT) / Math.log(8)));
  return MIE_CLEAN_ALBEDO + (0.99 - MIE_CLEAN_ALBEDO) * k;
}

/** Extinction at 550 nm, per km, that a given meteorological visibility means (Koschmieder: 2 percent contrast). */
export const koschmieder = (visibilityKm: number) => 3.912 / Math.max(visibilityKm, 0.02);

/** Interior Alaska's ground at Fairbanks, metres above sea level: layers are measured from here. */
export const FIELD_M = 134;
/** Cold enough for fog made of ice crystals. */
export const ICE_FOG_C = -25;

/**
 * The air for a visibility in statute miles (50 or more is clear air), a kind of weather and the
 * temperature at the field.
 *
 * - auto: haze follows the visibility; in ice-fog cold with poor visibility it is ice fog.
 * - smoke: wildfire smoke, a deep brown haze 3 km thick that reddens the sun.
 * - fog: ice fog, a layer a hundred metres or so deep on the ground, clear above it.
 * - inversion: haze trapped under a lid a few hundred metres up, with a sharp top.
 */
export function airFor(visibilitySm: number, kind: AirKind = 'auto', tempC = 10): AirState {
  const clear = visibilitySm >= 50;
  const km = clear ? Infinity : visibilitySm * 1.609;
  const hazeExt = clear ? 0 : Math.max(0, koschmieder(km) - RAYLEIGH_550);
  // Haze and fog are water and salts: they scatter and hardly absorb (single-scattering albedo 0.98 to 1), so the thicker it gets the whiter and
  // brighter it is (a charcoal fog is the bug, not the model). Only smoke, which is soot, keeps a real share of absorption.
  const haze = (ext550: number, height = MIE_CLEAN_HEIGHT_KM, albedo = hazeAlbedo(ext550), g = 0.8, spectral: V3 = [1, 1, 1]): AirParams => ({
    mieExt: spectral.map(s => Math.max(MIE_CLEAN_EXT, ext550) * s) as V3, mieAlbedo: albedo, mieHeightKm: height, mieG: g,
  });
  if (kind === 'auto' && tempC <= ICE_FOG_C && visibilitySm <= 6) kind = 'fog';
  switch (kind) {
    case 'smoke': {
      // At least 12 km of sight (a light event); the select can make it thicker. Smoke scatters blue best, so the sun goes red.
      const ext = Math.max(hazeExt, koschmieder(12) - RAYLEIGH_550);
      return { params: haze(ext, 3, 0.88, 0.72, [0.62, 1, 1.7]), layer: null };
    }
    case 'fog': {
      // Sight inside it: the select's, but never better than 4 km nor worse than 150 m.
      const sightM = Math.min(Math.max(km * 1000, 150), 4000);
      const sight = clear ? 800 : sightM;
      return { params: haze(0), layer: { k: koschmieder(sight / 1000) / 1000, topM: FIELD_M, tailM: 130, warmth: 1 } };
    }
    case 'inversion': {
      const sight = Math.min(clear ? 5 : km, 5);
      return { params: haze(hazeExt), layer: { k: koschmieder(sight) / 1000, topM: FIELD_M + 450, tailM: 45, warmth: 0.8 } };
    }
    default:
      return { params: haze(hazeExt), layer: null };
  }
}

const norm = (v: V3): V3 => v.map(x => x) as V3;

/** Optical depth along a straight path from sea level at `elevationDeg` out of the atmosphere, per channel, for the given air. */
export function opticalDepth(elevationDeg: number, altitudeM: number, air: AirParams): V3 {
  const r0 = EARTH_KM + altitudeM / 1000, mu = Math.sin((elevationDeg * Math.PI) / 180);
  // Distance to the top of the shell.
  const b = r0 * mu, c = r0 * r0 - TOP_KM * TOP_KM;
  const tTop = -b + Math.sqrt(b * b - c);
  // A path into the planet is blocked: infinite depth.
  const bg = r0 * mu, cg = r0 * r0 - EARTH_KM * EARTH_KM, disc = bg * bg - cg;
  if (mu < 0 && disc > 0 && -bg - Math.sqrt(disc) > 0) return [Infinity, Infinity, Infinity];
  const n = 160, depth: V3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    // Steps grow with distance: the air is thick near the ground.
    const t0 = tTop * (i / n) ** 2, t1 = tTop * ((i + 1) / n) ** 2, tm = (t0 + t1) / 2, dt = t1 - t0;
    const r = Math.sqrt(r0 * r0 + tm * tm + 2 * r0 * tm * mu), h = Math.max(r - EARTH_KM, 0);
    const dR = Math.exp(-h / RAYLEIGH_HEIGHT_KM), dM = Math.exp(-h / air.mieHeightKm), dO = Math.max(0, 1 - Math.abs(h - 25) / 15);
    for (let k = 0; k < 3; k++) depth[k] += (RAYLEIGH[k] * dR + air.mieExt[k] * dM + OZONE[k] * dO) * dt;
  }
  return depth;
}

/** The share of the sun's light that gets through to a point at `altitudeM`, per channel. */
export function sunTransmittance(elevationDeg: number, altitudeM: number, air: AirParams): V3 {
  return opticalDepth(elevationDeg, altitudeM, air).map(d => Math.exp(-d)) as V3;
}

/**
 * The colour of the sun's direct light, as a multiplier with its strongest channel at 1: white overhead,
 * orange near the horizon, deep red through smoke. (How bright the light is comes from the lighting tables.)
 * Refraction lifts the sun's image about half a degree at the horizon.
 */
export function sunColorFor(elevationDeg: number, altitudeM: number, air: AirParams, layer: Layer | null = null): V3 {
  const refracted = elevationDeg + (elevationDeg < 5 ? 0.5 * Math.max(0, 1 - Math.max(elevationDeg, -1) / 5) + 0.1 : 0);
  const t = sunTransmittance(Math.max(refracted, -2), altitudeM, air);
  if (layer) {
    // The sun through a ground layer: slanting through it, from a height inside or above.
    const through = layerDepthAlong(layer, altitudeM, Math.max(refracted, 0.5), 200000);
    for (let k = 0; k < 3; k++) t[k] *= Math.exp(-through);
  }
  const top = Math.max(...t, 1e-9);
  return norm(t.map(x => x / top) as V3);
}

/** How strongly the sun's light is cut by the air along its path, as a share of what comes through overhead. */
export function sunStrength(elevationDeg: number, altitudeM: number, air: AirParams): number {
  const low = sunTransmittance(Math.max(elevationDeg, -2), altitudeM, air), up = sunTransmittance(90, altitudeM, air);
  const lum = (t: V3) => 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
  return lum(low) / lum(up);
}

/**
 * Optical depth through a layer along a straight ray, closed form: `h0` and `h1` are the heights (metres above sea level)
 * of the two ends and `length` the distance between them. The density is `k` up to the layer's top and falls away
 * exponentially above it. The shaders (skyLut.ts, aerialChunks) repeat this function.
 */
export function layerDepth(layer: Layer, h0: number, h1: number, length: number): number {
  if (layer.k <= 0) return 0;
  const lo = Math.min(h0, h1), hi = Math.max(h0, h1), dh = hi - lo, top = layer.topM, tail = layer.tailM;
  const below = dh < 1e-3 ? (lo <= top ? 1 : 0) : Math.min(1, Math.max(0, (top - lo) / dh));
  const above = 1 - below;
  let tailPart = 0;
  if (above > 0) {
    const a = Math.max(lo, top) - top, b = Math.max(hi, top) - top;
    tailPart = b - a < 1e-3 ? above * Math.exp(-a / tail) : (above * tail * (Math.exp(-a / tail) - Math.exp(-b / tail))) / (b - a);
  }
  return layer.k * length * (below + tailPart);
}

/** The same, along a ray that leaves a point `altitudeM` up at `elevationDeg` above the horizon. */
export function layerDepthAlong(layer: Layer, altitudeM: number, elevationDeg: number, length: number): number {
  const s = Math.sin((elevationDeg * Math.PI) / 180);
  return layerDepth(layer, altitudeM, altitudeM + s * length, length);
}

/** Relative luminance of a linear colour. */
export const luminance = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * How much to scale the baked sky (radiance for a sun of strength 1) so that its brightness matches a target:
 * the eye adapts, so a twilight sky is shown as bright as the tuned table says it is. Capped so that deep night
 * stays dark rather than amplifying noise.
 */
export function exposureFor(bakedLuminance: number, targetLuminance: number): number {
  if (!(bakedLuminance > 0)) return 1;
  return Math.min(Math.max(targetLuminance / bakedLuminance, 0.2), 3e4);
}

// The lookup-table coordinates. The shaders repeat these; they are here to be tested for being their own inverses.

/** Where a view direction lands in the sky-view table, for a camera `r` km from the planet's centre. u: sun-relative azimuth, v: elevation, finest at the horizon. */
export function skyViewCoords(cosZenith: number, cosAzimuthFromSun: number, r: number): [number, number] {
  const beta = Math.acos(Math.min(1, Math.sqrt(Math.max(r * r - EARTH_KM * EARTH_KM, 0)) / r)), horizon = Math.PI - beta;
  const theta = Math.acos(Math.max(-1, Math.min(1, cosZenith)));
  const v = theta < horizon ? 0.5 * (1 - Math.sqrt(Math.max(1 - theta / horizon, 0))) : 0.5 * (1 + Math.sqrt(Math.max((theta - horizon) / Math.max(beta, 1e-6), 0)));
  return [Math.sqrt(Math.max((1 - cosAzimuthFromSun) / 2, 0)), v];
}

/** The inverse: the zenith angle (radians) and the cosine of the azimuth from the sun for table coordinates. */
export function skyViewDirection(u: number, v: number, r: number): { theta: number; cosAzimuth: number } {
  const beta = Math.acos(Math.min(1, Math.sqrt(Math.max(r * r - EARTH_KM * EARTH_KM, 0)) / r)), horizon = Math.PI - beta;
  const theta = v < 0.5 ? horizon * (1 - (1 - 2 * v) ** 2) : horizon + beta * (2 * v - 1) ** 2;
  return { theta, cosAzimuth: 1 - 2 * u * u };
}

/** Aerial-perspective table: slices of distance, finer near, out to `AERIAL_KM`. */
export const AERIAL_SLICES = 32;
export const AERIAL_KM = 160;
/** Size of the sky-view table: how many steps across (azimuth from the sun) and down (from straight up to straight down). */
export const SKY_RES = [192, 108];
export const aerialSliceKm = (slice: number) => AERIAL_KM * (slice / AERIAL_SLICES) ** 2;
export const aerialSliceAt = (km: number) => Math.sqrt(Math.min(Math.max(km, 0), AERIAL_KM) / AERIAL_KM) * AERIAL_SLICES;
/** Elevation coordinate: the sine of the angle, spread so that the horizon gets the most texels. */
export const aerialElevationCoord = (sine: number) => 0.5 + 0.5 * Math.sign(sine) * Math.sqrt(Math.abs(sine));
export const aerialElevationSine = (u: number) => Math.sign(2 * u - 1) * (2 * u - 1) ** 2;
/** Earth's curve: a path of `km` that is level in the flat scene bends away; aiming this much lower (sine) keeps it at the same height. */
export const curvature = (km: number) => km / (2 * EARTH_KM);

/** How far great far peaks stand above the haze for a visibility in miles: 0 under 8, 1 from 20 (smooth between). The far range and its ground take the same haze as all else when the air is thick. */
export function alpineClear(visibilitySm: number): number {
  const t = Math.min(1, Math.max(0, (visibilitySm - 8) / 12));
  return t * t * (3 - 2 * t);
}
