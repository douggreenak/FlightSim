/**
 * The baked physical sky: lookup tables made on the graphics card, after Hillaire (2020), "A Scalable and
 * Production Ready Sky and Atmosphere Rendering Technique". Original code from the published method.
 *
 *  transmittance 256x64   how much of the sun's light reaches a height at a given sun angle
 *  multi-scatter 32x32    light scattered more than once, as a function of height and sun angle
 *  sky view 192x108       the sky as seen from the camera's height: azimuth from the sun by elevation
 *  aerial atlas 1024x64   in-scattered light and transmittance to 32 distances, for every direction (aerial.ts uses it)
 *
 * Nothing is drawn per frame: the first two bake when the air or the snow changes, the others when the sun
 * moves or the aircraft has climbed or descended enough to matter. Each bake is a few thousand texels.
 * Where the card cannot draw to floating-point textures, `supported` is false and the sim keeps its gradient sky and linear fog.
 */
import * as THREE from 'three';
import { AERIAL, LAYER_GLSL } from './aerial';
import { AERIAL_KM, AERIAL_SLICES, EARTH_KM, SKY_RES, MIE_CLEAN_EXT, OZONE, RAYLEIGH, RAYLEIGH_HEIGHT_KM, TOP_KM, airFor, luminance, sunColorFor, sunStrength, type AirState, type V3 } from './atmos';
import { lightFor } from './sky';
import type { Atmosphere } from './atmosphere';

const f = (n: number) => n.toExponential(5);
const v3 = (v: V3) => `vec3(${v.map(f).join(', ')})`;
const TRANS = [256, 64], MULTI = 32, SKY = SKY_RES, ATLAS = [AERIAL_SLICES * 32, 64];

const COMMON = /* glsl */ `
  #define PI 3.14159265359
  const float RE = ${EARTH_KM.toFixed(1)};
  const float RT = ${TOP_KM.toFixed(1)};
  const vec3 RAY = ${v3(RAYLEIGH)};
  const vec3 OZ = ${v3(OZONE)};
  const float RAY_H = ${RAYLEIGH_HEIGHT_KM.toFixed(1)};
  const vec2 TRANS_RES = vec2(${TRANS[0]}.0, ${TRANS[1]}.0);
  const vec2 MS_RES = vec2(${MULTI}.0);
  const vec2 SKY_RES = vec2(${SKY[0]}.0, ${SKY[1]}.0);
  uniform vec3 uMieExt;
  uniform float uMieAlbedo, uMieH, uMieG, uGroundAlbedo;
  uniform float uSunMu, uCamR;
  vec2 toTex(vec2 x, vec2 res) { return (x * (res - 1.0) + 0.5) / res; }
  float raySphere(vec3 o, vec3 d, float R) {
    float b = dot(o, d), c = dot(o, o) - R * R, disc = b * b - c;
    if (disc < 0.0) return -1.0;
    float s = sqrt(disc), t0 = -b - s, t1 = -b + s;
    return t0 > 0.0 ? t0 : (t1 > 0.0 ? t1 : -1.0);
  }
  void medium(float r, out vec3 scatR, out vec3 scatM, out vec3 ext) {
    float h = max(r - RE, 0.0);
    float dR = exp(-h / RAY_H), dM = exp(-h / uMieH), dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
    vec3 mieE = uMieExt * dM;
    scatR = RAY * dR;
    scatM = mieE * uMieAlbedo;
    ext = scatR + mieE + OZ * dO;
  }
  float phaseR(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
  float phaseM(float c) {
    float g = uMieG;
    return 3.0 / (8.0 * PI) * (1.0 - g * g) / (2.0 + g * g) * (1.0 + c * c) / pow(1.0 + g * g - 2.0 * g * c, 1.5);
  }
`;

const TABLES = /* glsl */ `
  uniform sampler2D uTrans, uMS;
  vec3 transLUT(float r, float mu) {
    float H = sqrt(RT * RT - RE * RE), rho = sqrt(max(r * r - RE * RE, 0.0));
    float disc = r * r * (mu * mu - 1.0) + RT * RT;
    float d = max(0.0, -r * mu + sqrt(max(disc, 0.0))), dmin = RT - r, dmax = rho + H;
    return texture2D(uTrans, toTex(vec2((d - dmin) / (dmax - dmin), rho / H), TRANS_RES)).rgb;
  }
  vec3 msLUT(float r, float muS) {
    return texture2D(uMS, toTex(vec2(0.5 + 0.5 * muS, (r - RE) / (RT - RE)), MS_RES)).rgb;
  }
  // Light scattered towards the eye along a ray, in units of the sun's strength; T is what is left of the light behind it.
  void integrate(vec3 o, vec3 d, float tMax, vec3 sunC, int steps, bool onlyT, out vec3 L, out vec3 T) {
    float n = float(steps), c = dot(d, sunC), pR = phaseR(c), pM = phaseM(c);
    L = vec3(0.0);
    vec3 thr = vec3(1.0);
    for (int i = 0; i < 64; i++) {
      if (i >= steps) break;
      float f0 = float(i) / n, f1 = float(i + 1) / n, t0 = tMax * f0 * f0, t1 = tMax * f1 * f1, dt = t1 - t0;
      vec3 P = o + d * (0.5 * (t0 + t1));
      float rr = length(P);
      if (rr < RE + 0.001) { P *= (RE + 0.001) / rr; rr = RE + 0.001; }
      vec3 sR, sM, ext;
      medium(rr, sR, sM, ext);
      vec3 stepT = exp(-ext * dt);
      if (onlyT) { thr *= stepT; continue; }
      float muS = dot(P / rr, sunC);
      float shadow = raySphere(P, sunC, RE) > 0.0 ? 0.0 : 1.0;
      vec3 S = shadow * transLUT(rr, muS) * (sR * pR + sM * pM) + msLUT(rr, muS) * (sR + sM);
      L += thr * (S - S * stepT) / max(ext, vec3(1e-7));
      thr *= stepT;
    }
    T = thr;
  }
`;

const VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';

const TRANSMITTANCE = `${COMMON}
  void main() {
    vec2 x = (gl_FragCoord.xy - 0.5) / (TRANS_RES - 1.0);
    float H = sqrt(RT * RT - RE * RE), rho = H * x.y, r = sqrt(rho * rho + RE * RE);
    float dmin = RT - r, dmax = rho + H, d = dmin + x.x * (dmax - dmin);
    float mu = d < 1e-4 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
    vec3 o = vec3(0.0, r, 0.0), dir = vec3(sqrt(max(1.0 - mu * mu, 0.0)), mu, 0.0);
    float tTop = raySphere(o, dir, RT);
    vec3 depth = vec3(0.0);
    for (int i = 0; i < 48; i++) {
      float f0 = float(i) / 48.0, f1 = float(i + 1) / 48.0, t0 = tTop * f0 * f0, t1 = tTop * f1 * f1;
      vec3 P = o + dir * (0.5 * (t0 + t1));
      vec3 sR, sM, ext;
      medium(length(P), sR, sM, ext);
      depth += ext * (t1 - t0);
    }
    gl_FragColor = vec4(exp(-depth), 1.0);
  }`;

const MULTIPLE = `${COMMON}
  ${'uniform sampler2D uTrans;'}
  vec3 transLUT(float r, float mu) {
    float H = sqrt(RT * RT - RE * RE), rho = sqrt(max(r * r - RE * RE, 0.0));
    float disc = r * r * (mu * mu - 1.0) + RT * RT;
    float d = max(0.0, -r * mu + sqrt(max(disc, 0.0))), dmin = RT - r, dmax = rho + H;
    return texture2D(uTrans, toTex(vec2((d - dmin) / (dmax - dmin), rho / H), TRANS_RES)).rgb;
  }
  void main() {
    vec2 x = (gl_FragCoord.xy - 0.5) / (MS_RES - 1.0);
    float muS = 2.0 * x.x - 1.0, r = max(RE + x.y * (RT - RE), RE + 0.0005);
    vec3 sunC = vec3(sqrt(max(1.0 - muS * muS, 0.0)), muS, 0.0), o = vec3(0.0, r, 0.0);
    vec3 Lsum = vec3(0.0), fsum = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      for (int j = 0; j < 8; j++) {
        float ct = 1.0 - 2.0 * (float(i) + 0.5) / 8.0, st = sqrt(max(1.0 - ct * ct, 0.0)), ph = 2.0 * PI * (float(j) + 0.5) / 8.0;
        vec3 d = vec3(st * cos(ph), ct, st * sin(ph));
        float tG = raySphere(o, d, RE), tMax = tG > 0.0 ? tG : raySphere(o, d, RT);
        vec3 L = vec3(0.0), F = vec3(0.0), thr = vec3(1.0);
        for (int s = 0; s < 20; s++) {
          float f0 = float(s) / 20.0, f1 = float(s + 1) / 20.0, t0 = tMax * f0 * f0, t1 = tMax * f1 * f1, dt = t1 - t0;
          vec3 P = o + d * (0.5 * (t0 + t1));
          float rr = max(length(P), RE + 0.001);
          vec3 sR, sM, ext;
          medium(rr, sR, sM, ext);
          vec3 sc = sR + sM, stepT = exp(-ext * dt);
          float mu = dot(P / length(P), sunC);
          float shadow = raySphere(P, sunC, RE) > 0.0 ? 0.0 : 1.0;
          vec3 S = shadow * transLUT(rr, mu) * sc * (1.0 / (4.0 * PI));
          L += thr * (S - S * stepT) / max(ext, vec3(1e-7));
          F += thr * (sc - sc * stepT) / max(ext, vec3(1e-7));
          thr *= stepT;
        }
        if (tG > 0.0) {
          vec3 P = o + d * tG;
          float mu = dot(P / RE, sunC);
          L += thr * transLUT(RE, mu) * max(mu, 0.0) * uGroundAlbedo / PI;
        }
        Lsum += L;
        fsum += F;
      }
    }
    vec3 L2 = Lsum / 64.0, fms = fsum / 64.0;
    gl_FragColor = vec4(L2 / (1.0 - fms), 1.0);
  }`;

const SKY_VIEW = `${COMMON}${TABLES}
  void main() {
    vec2 x = (gl_FragCoord.xy - 0.5) / (SKY_RES - 1.0);
    float r = uCamR, beta = acos(min(1.0, sqrt(max(r * r - RE * RE, 0.0)) / r)), zh = PI - beta;
    float c1 = 1.0 - 2.0 * x.y, c2 = 2.0 * x.y - 1.0;
    float theta = x.y < 0.5 ? zh * (1.0 - c1 * c1) : zh + beta * c2 * c2;
    float cosPhi = 1.0 - 2.0 * x.x * x.x, sinPhi = sqrt(max(1.0 - cosPhi * cosPhi, 0.0));
    vec3 d = vec3(sin(theta) * cosPhi, cos(theta), sin(theta) * sinPhi);
    vec3 sunC = vec3(sqrt(max(1.0 - uSunMu * uSunMu, 0.0)), uSunMu, 0.0), o = vec3(0.0, r, 0.0);
    float tG = raySphere(o, d, RE), tMax = tG > 0.0 ? tG : raySphere(o, d, RT);
    vec3 L, T;
    integrate(o, d, tMax, sunC, 48, false, L, T);
    gl_FragColor = vec4(L, 1.0);
  }`;

const AERIAL_BAKE = `${COMMON}${TABLES}
  void main() {
    vec2 p = gl_FragCoord.xy;
    bool lower = p.y >= 32.0;
    float row = lower ? p.y - 32.0 : p.y, slice = floor(p.x / 32.0), lx = p.x - slice * 32.0;
    float s = (2.0 * lx / 31.0 - 1.0);
    float sine = sign(s) * s * s, sl = (slice + 1.0) / ${AERIAL_SLICES.toFixed(1)};
    float km = ${AERIAL_KM.toFixed(1)} * sl * sl;
    // The scene is flat but the planet is not: aim lower by the way the ground falls away, to keep the same height.
    float s2 = clamp(sine - km / (2.0 * RE), -1.0, 1.0), c = sqrt(1.0 - s2 * s2), phi = PI * row / 31.0;
    vec3 d = vec3(c * cos(phi), s2, c * sin(phi));
    vec3 sunC = vec3(sqrt(max(1.0 - uSunMu * uSunMu, 0.0)), uSunMu, 0.0), o = vec3(0.0, uCamR, 0.0);
    float tMax = min(km, raySphere(o, d, RT));
    vec3 L, T;
    integrate(o, d, tMax, sunC, 32, lower, L, T);
    gl_FragColor = vec4(lower ? T : L, 1.0);
  }`;

/** Sky radiance in a few directions, read back to the processor: colours for the things that borrow the sky's. */
const PROBE = `${COMMON}
  uniform sampler2D uSky;
  const float DEG = 0.0174533;
  void main() {
    int i = int(gl_FragCoord.x);
    float e = 88.0, az = 0.0;
    if (i == 1) { e = 2.0; az = 45.0; } else if (i == 2) { e = 2.0; az = 90.0; } else if (i == 3) { e = 2.0; az = 135.0; }
    else if (i == 4) { e = 2.0; az = 180.0; } else if (i == 5) { e = 40.0; az = 90.0; } else if (i == 6) { e = 3.0; az = 0.0; }
    else if (i == 7) { e = 60.0; az = 150.0; }
    float c = cos(e * DEG), cosPhi = cos(az * DEG), r = uCamR;
    vec3 d = vec3(c * cosPhi, sin(e * DEG), c * sin(az * DEG));
    float beta = acos(min(1.0, sqrt(max(r * r - RE * RE, 0.0)) / r)), zh = PI - beta, theta = acos(clamp(d.y, -1.0, 1.0));
    float v = theta < zh ? 0.5 * (1.0 - sqrt(max(1.0 - theta / zh, 0.0))) : 0.5 * (1.0 + sqrt(max((theta - zh) / beta, 0.0)));
    float u = sqrt(max((1.0 - cosPhi) * 0.5, 0.0));
    gl_FragColor = vec4(texture2D(uSky, toTex(vec2(u, v), SKY_RES)).rgb, 1.0);
  }`;

/** Looks the sky up in a direction (for the dome's fragment shader). */
export const SKY_VIEW_LOOKUP = /* glsl */ `
  uniform sampler2D skyView;
  uniform float skyBeta, skyR;
  vec3 skyLookup(vec3 d, vec3 sunDir) {
    float beta = skyBeta, zh = 3.14159265 - beta, theta = acos(clamp(d.y, -1.0, 1.0));
    float v = theta < zh ? 0.5 * (1.0 - sqrt(max(1.0 - theta / zh, 0.0))) : 0.5 * (1.0 + sqrt(max((theta - zh) / beta, 0.0)));
    vec2 sh = sunDir.xz;
    float sl = length(sh), hl = length(d.xz);
    sh = sl > 1e-4 ? sh / sl : vec2(1.0, 0.0);
    float cosPhi = hl > 1e-4 ? dot(d.xz / hl, sh) : 1.0;
    float u = sqrt(max((1.0 - cosPhi) * 0.5, 0.0));
    vec2 res = vec2(${SKY[0]}.0, ${SKY[1]}.0);
    return texture2D(skyView, (vec2(u, v) * (res - 1.0) + 0.5) / res).rgb;
  }
`;
/** The same, and the fog layer's depth function (for the sky dome, which is not a fogged material). */
export const SKY_LOOKUP = /* glsl */ `
  ${SKY_VIEW_LOOKUP}
  uniform vec4 aerLayer;
  ${LAYER_GLSL}
`;

export interface SkyLut {
  /** False where floating-point targets are unavailable: nothing below does anything, and the dome keeps its gradient. */
  supported: boolean;
  /** What the table is baked for: the air, snow on the ground (it lights the sky from below), and the sun. */
  setAir(state: AirState, snow: number): void;
  setSun(elevationDeg: number): void;
  /** Whether the ground and distant scene use the baked aerial perspective (Normal and High) or the linear fog (Low). */
  setAerial(on: boolean): void;
  /** Call every frame with the camera's height above sea level, in metres; bakes what is out of date. Returns true if sky colours changed. */
  update(altitudeM: number): boolean;
  /** Colours the sky has at the horizon (away from the sun) and overhead, in linear light, and the sun's colour, once baked. */
  colours(): { horizon: THREE.Color; zenith: THREE.Color; sun: THREE.Color } | null;
}

export function createSkyLut(renderer: THREE.WebGLRenderer, air: Atmosphere): SkyLut {
  const gl = renderer.getContext();
  const floats = renderer.capabilities.isWebGL2 && renderer.extensions.has('EXT_color_buffer_float');
  const off: SkyLut = { supported: false, setAir() {}, setSun() {}, setAerial() {}, update: () => false, colours: () => null };
  if (!floats || !gl) return off;

  const target = (w: number, h: number, type: THREE.TextureDataType = THREE.HalfFloatType) => new THREE.WebGLRenderTarget(w, h, {
    type, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
  });
  const trans = target(TRANS[0], TRANS[1]), multi = target(MULTI, MULTI), sky = target(SKY[0], SKY[1]), atlas = target(ATLAS[0], ATLAS[1]);
  const probe = target(8, 1, THREE.FloatType);
  probe.texture.minFilter = probe.texture.magFilter = THREE.NearestFilter;

  const shared = {
    uMieExt: { value: new THREE.Vector3(MIE_CLEAN_EXT, MIE_CLEAN_EXT, MIE_CLEAN_EXT) }, uMieAlbedo: { value: 0.9 }, uMieH: { value: 1.2 }, uMieG: { value: 0.8 },
    uGroundAlbedo: { value: 0.3 }, uSunMu: { value: 1 }, uCamR: { value: EARTH_KM + 0.134 },
    uTrans: { value: trans.texture }, uMS: { value: multi.texture }, uSky: { value: sky.texture },
  };
  const material = (fragmentShader: string) => new THREE.ShaderMaterial({ uniforms: shared, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false });
  const m = { trans: material(TRANSMITTANCE), multi: material(MULTIPLE), sky: material(SKY_VIEW), atlas: material(AERIAL_BAKE), probe: material(PROBE) };
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m.sky);
  quad.frustumCulled = false;
  scene.add(quad);
  const pass = (mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => {
    quad.material = mat;
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(to);
    renderer.render(scene, camera);
    renderer.setRenderTarget(was);
  };

  air.skyView.value = sky.texture;
  AERIAL.aerAtlas.value = atlas.texture;
  AERIAL.aerSun.value = air.sunDir.value;
  AERIAL.aerBand.value = air.twilightBand.value;
  AERIAL.aerNight.value = air.nightSky.value;
  AERIAL.aerSky.value = sky.texture;

  let state: AirState = airFor(50), snow = 0, sunEl = 45, aerial = true, altM = 134;
  let dirtyAir = true, dirtySun = true, bakedAlt = -1e9, bakedAt = 0, found: ReturnType<SkyLut['colours']> = null;
  const buffer = new Float32Array(8 * 4);

  function bakeTables() {
    const { params } = state;
    shared.uMieExt.value.set(...params.mieExt);
    shared.uMieAlbedo.value = params.mieAlbedo;
    shared.uMieH.value = params.mieHeightKm;
    shared.uMieG.value = params.mieG;
    shared.uGroundAlbedo.value = 0.25 + 0.55 * snow;
    pass(m.trans, trans);
    pass(m.multi, multi);
  }

  function bakeView(readProbe: boolean) {
    shared.uSunMu.value = Math.sin((sunEl * Math.PI) / 180);
    const r = EARTH_KM + Math.max(altM, 0) / 1000;
    shared.uCamR.value = r;
    air.skyBeta.value = Math.acos(Math.min(1, Math.sqrt(Math.max(r * r - EARTH_KM * EARTH_KM, 0)) / r));
    AERIAL.aerCam.value.w = air.skyBeta.value;
    pass(m.sky, sky);
    if (aerial) pass(m.atlas, atlas);
    bakedAlt = altM;
    if (!readProbe) return;
    pass(m.probe, probe);
    renderer.readRenderTargetPixels(probe, 0, 0, 8, 1, buffer);
    const px = (i: number): V3 => [buffer[i * 4], buffer[i * 4 + 1], buffer[i * 4 + 2]];
    if (!buffer.every(Number.isFinite)) { lut.supported = false; air.lutOn.value = 0; AERIAL.aerMode.value = 0; return; }
    const horizon: V3 = [0, 0, 0];
    for (let i = 1; i <= 4; i++) px(i).forEach((x, k) => (horizon[k] += x / 4));
    const zenith = px(0).map((x, k) => (x + px(5)[k] * 0.5) / 1.5) as V3;
    // The eye adapts: twilight is shown as bright as the tuned table has it, less as smoke and murk cut the sun.
    const target = luminance(srgbLinear(lightFor(sunEl).sky)) * 0.8;
    const clean = airFor(50), rel = hazeShare(sunEl, altM, state.params);
    const measured = (luminance(horizon) + luminance(zenith)) / 2;
    const exposure = measured > 1e-9 ? Math.min(Math.max((target * hazeExposure(rel)) / measured, 0.2), 3e4) : 1;
    air.exposure.value = exposure;
    AERIAL.aerCam.value.y = exposure;
    // As in the sky dome: with the sun far below the horizon the table is dark noise, and a faint blue night takes over.
    AERIAL.aerCam.value.z = nightFade(sunEl);
    const sun = sunColorFor(sunEl, altM, state.params, state.layer);
    // In thin air the sky keeps its own gradient; in haze, fog and smoke neither the horizon nor the overhead sky may fall below a share of the day's luminance.
    const floorAt = rel < 0.98 ? target * 0.75 * Math.min(1, hazeExposure(rel)) : 0;
    found = {
      horizon: new THREE.Color().setRGB(...floorLuminance(horizon.map(x => x * exposure) as V3, floorAt), THREE.LinearSRGBColorSpace),
      zenith: new THREE.Color().setRGB(...floorLuminance(zenith.map(x => x * exposure) as V3, floorAt * 0.85), THREE.LinearSRGBColorSpace),
      sun: new THREE.Color().setRGB(sun[0], sun[1], sun[2], THREE.LinearSRGBColorSpace),
    };
  }

  const lut: SkyLut = {
    supported: true,
    setAir(s, snowCover) { state = s; snow = snowCover; dirtyAir = true; },
    setSun(el) { sunEl = el; dirtySun = true; },
    setAerial(on) { if (on !== aerial) dirtySun = true; aerial = on; AERIAL.aerMode.value = on && lut.supported && found ? 1 : 0; },
    update(alt) {
      altM = alt;
      // A climb or descent re-bakes the view tables, but not more than once a second: on a slow card each bake takes a while.
      const now = performance.now(), moved = Math.abs(alt - bakedAlt) > 30 + 0.02 * Math.abs(alt) && now - bakedAt > 1000;
      if (!dirtyAir && !dirtySun && !moved) return false;
      bakedAt = now;
      const full = dirtyAir || dirtySun;
      if (dirtyAir) bakeTables();
      bakeView(full);
      if (found && lut.supported) { air.lutOn.value = 1; AERIAL.aerMode.value = aerial ? 1 : 0; }
      dirtyAir = dirtySun = false;
      return full;
    },
    colours: () => found,
  };
  return lut;
}

/** How much of the sun's light the haze and smoke leave, against clean air, 0 to 1 (measured at 1 degree up at the lowest, as below that the sun is hidden). */
export function hazeShare(elevationDeg: number, altM: number, params: AirState['params']): number {
  const el = Math.max(elevationDeg, 1);
  return Math.min(1, sunStrength(el, altM, params) / Math.max(sunStrength(el, altM, airFor(50).params), 1e-9));
}

/**
 * How bright the sky is shown, against the tuned clear-sky target, for the share `rel` (0 to 1) of the sun's light that the haze leaves.
 * Fog, haze and smoke are luminous in daylight: the eye adapts and the light the droplets scatter is a bright white-grey, not a dark one.
 * So the exposure does not fall with the sun's direct light; it rises as the visibility falls (1 in clear air, about 1.4 at 3 miles, 2.3 at most in dense fog).
 */
export function hazeExposure(rel: number): number {
  const r = Math.min(1, Math.max(rel, 0));
  return Math.min(2.3, 1 + 2 * (1 - Math.pow(r, 0.7)));
}

/** A linear colour scaled up, if need be, so that its luminance is at least `min` (its hue kept). */
export function floorLuminance(c: V3, min: number): V3 {
  const l = luminance(c);
  if (!(min > 0) || l >= min) return c;
  if (l < 1e-9) return [min, min, min];
  const k = min / l;
  return [c[0] * k, c[1] * k, c[2] * k];
}

/** 0 with the sun well below the horizon (the baked sky is only noise there) to 1 from about 10 degrees under; the same ramp as the sky dome's. */
export function nightFade(elevationDeg: number): number {
  const s = Math.sin((elevationDeg * Math.PI) / 180), t = Math.max(0, Math.min(1, (s + 0.3) / 0.12));
  return t * t * (3 - 2 * t);
}

/** sRGB bytes to linear light. */
function srgbLinear(c: [number, number, number]): V3 {
  return c.map(x => { const s = x / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as V3;
}
export { srgbLinear };
