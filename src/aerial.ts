/**
 * Aerial perspective for every fogged material, replacing three.js's one-colour linear fog.
 *
 * Importing this module (first, before any material is made) does two things, once:
 *  1. It rewrites the four fog chunks of three.js, so that MeshBasic, Lambert, Standard, Points and the like
 *     take the distant scene through a baked table of in-scattered light and transmittance (skyLut.ts),
 *     plus an exponential-height layer for ice fog and inversion haze, plus the thick murk inside cloud.
 *  2. It lets every material receive the table's uniforms, whatever its own onBeforeCompile does: the
 *     Material.onBeforeCompile property gets a wrapper that adds them after the material's own function.
 *     (The program cache key is the function's source, as before, so nothing changes there.)
 *
 * With `aerMode` 0 the fog is the old linear fog, exactly: that is the fallback for the Low tier and for
 * computers that cannot draw into floating-point textures.
 */
import * as THREE from 'three';
import { AERIAL_KM, AERIAL_SLICES, SKY_RES } from './atmos';

/** The uniforms every fogged material shares. */
export const AERIAL = {
  /** 0: old linear fog; 1: baked aerial perspective. */
  aerMode: { value: 0 },
  /** 1 when the picture is drawn into a linear half-float target (High, through post.ts), where the shader's output is linear light; 0 when it goes to the screen already encoded as sRGB. */
  aerLinear: { value: 0 },
  aerAtlas: { value: null as THREE.Texture | null },
  /** The sky-view table the dome is drawn from: the haze far land melts into after sunset is read from it, so that land and sky meet without a seam. */
  aerSky: { value: null as THREE.Texture | null },
  /** x: how far great peaks stand above the haze (1 in clear air, 0 under about 8 miles of visibility, in smoke, or in ice fog, where far ranges take the full haze like everything else), y: exposure of the baked light, z: how much of the baked light is used (0 with the sun far below the horizon, where the table is only numerical noise that the exposure would blow up), w: the horizon dip of the camera's height (the sky-view table's `skyBeta`). */
  aerCam: { value: new THREE.Vector4(1, 1, 1, 0) },
  /** Ground layer: extinction per metre, e-folding depth above its top, its top (metres above sea level), and a constant extinction per metre (cloud). */
  aerLayer: { value: new THREE.Vector4(0, 100, 0, 0) },
  aerSun: { value: new THREE.Vector3(0, 1, 0) },
  /** The Earth's shadow after sunset, shared with the sky dome (air.twilightBand): strength and the angular radius in degrees round the point opposite the sun. */
  aerBand: { value: new THREE.Vector2(0, 0) },
  /** The night sky's colour at the horizon, linear: the haze far land melts into when the sun is well down (the sky dome's own floor, `air.nightSky`; skyLut.ts makes the two the same vector). */
  aerNight: { value: new THREE.Vector3(0.0026, 0.0040, 0.0112) },
  /** Colour of the light the layer or cloud scatters, linear. */
  aerTint: { value: new THREE.Color(0.6, 0.65, 0.7) },
};

/** The layer's optical depth between heights h0 and h1 (metres) a `len` apart; layerDepth() in atmos.ts is the same function. */
export const LAYER_GLSL = /* glsl */ `
  float aerLayerDepth(float h0, float h1, float len) {
    float k0 = aerLayer.x, tail = max(aerLayer.y, 1.0), top = aerLayer.z;
    if (k0 <= 0.0) return 0.0;
    float lo = min(h0, h1), hi = max(h0, h1), dh = hi - lo;
    float below = dh < 1e-3 ? (lo <= top ? 1.0 : 0.0) : clamp((top - lo) / dh, 0.0, 1.0);
    float above = 1.0 - below, part = 0.0;
    if (above > 0.0) {
      float a = max(lo, top) - top, b = max(hi, top) - top;
      part = b - a < 1e-3 ? above * exp(-a / tail) : above * tail * (exp(-a / tail) - exp(-b / tail)) / (b - a);
    }
    return k0 * len * (below + part);
  }
`;

const PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vAerial;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  uniform float aerMode;
  uniform float aerLinear;
  uniform sampler2D aerAtlas;
  uniform sampler2D aerSky;
  uniform vec4 aerCam;
  uniform vec4 aerLayer;
  uniform vec3 aerSun;
  uniform vec2 aerBand;
  uniform vec3 aerTint;
  uniform vec3 aerNight;
  ${LAYER_GLSL}
  // Light only: compresses highlights a little, as the tone mapping did, without touching the darks.
  vec3 aerSoft(vec3 c) {
    float peak = max(c.r, max(c.g, c.b));
    if (peak < 0.76) return c;
    float d = 0.24, np = 1.0 - d * d / (peak + d - 0.76);
    return c * (np / peak);
  }
  // The sky in direction d (unit) from the sky-view table, as the dome reads it; cosPhi is the cosine of the azimuth from the sun.
  vec3 aerSkyAt(vec3 d, float cosPhi) {
    float beta = aerCam.w, zh = 3.14159265 - beta, theta = acos(clamp(d.y, -1.0, 1.0));
    float v = theta < zh ? 0.5 * (1.0 - sqrt(max(1.0 - theta / zh, 0.0))) : 0.5 * (1.0 + sqrt(max((theta - zh) / beta, 0.0)));
    float u = sqrt(max((1.0 - cosPhi) * 0.5, 0.0));
    vec2 res = vec2(${SKY_RES[0]}.0, ${SKY_RES[1]}.0);
    return texture2D(aerSky, (vec2(u, v) * (res - 1.0) + 0.5) / res).rgb;
  }
  vec3 aerialApply(vec3 col) {
    if (aerMode < 0.5) {
      #ifdef FOG_EXP2
        float f = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
      #else
        float f = smoothstep(fogNear, fogFar, vFogDepth);
      #endif
      return mix(col, fogColor, f);
    }
    float dist = length(vAerial);
    if (dist < 2.0) return col;
    vec3 dir = vAerial / dist;
    float km = dist * 0.001, w = sqrt(min(km, ${AERIAL_KM.toFixed(1)}) / ${AERIAL_KM.toFixed(1)}) * ${AERIAL_SLICES.toFixed(1)};
    vec2 sh = aerSun.xz;
    float sl = length(sh), hl = length(dir.xz);
    sh = sl > 1e-4 ? sh / sl : vec2(1.0, 0.0);
    float cosPhi = hl > 1e-4 ? dot(dir.xz / hl, sh) : 1.0;
    float vphi = acos(clamp(cosPhi, -1.0, 1.0)) * 0.3183099;
    float xi = 0.5 + (0.5 + 0.5 * sign(dir.y) * sqrt(abs(dir.y))) * 31.0;
    float yS = (0.5 + vphi * 31.0) / 64.0;
    float i0 = floor(w), f = w - i0;
    vec3 S, T;
    if (w < 1.0) {
      float x = xi / ${(AERIAL_SLICES * 32).toFixed(1)};
      S = texture2D(aerAtlas, vec2(x, yS)).rgb * w;
      T = mix(vec3(1.0), texture2D(aerAtlas, vec2(x, yS + 0.5)).rgb, w);
    } else {
      float a = min(i0, ${AERIAL_SLICES.toFixed(1)}) - 1.0, b = min(i0 + 1.0, ${AERIAL_SLICES.toFixed(1)}) - 1.0;
      float xa = (a * 32.0 + xi) / ${(AERIAL_SLICES * 32).toFixed(1)}, xb = (b * 32.0 + xi) / ${(AERIAL_SLICES * 32).toFixed(1)};
      S = mix(texture2D(aerAtlas, vec2(xa, yS)).rgb, texture2D(aerAtlas, vec2(xb, yS)).rgb, f);
      T = mix(texture2D(aerAtlas, vec2(xa, yS + 0.5)).rgb, texture2D(aerAtlas, vec2(xb, yS + 0.5)).rgb, f);
    }
    float lift = 0.0;
#ifdef ALPINE_HAZE
    // Great peaks stand above most of the haze: the baked table is for a ray that stays low, so for high ground far away
    // some of its thickness is taken off, and the Alaska Range keeps its shape and snow against the sky instead of fading to a faint bump.
    lift = smoothstep(600.0, 2300.0, cameraPosition.y + vAerial.y) * smoothstep(30.0, 100.0, km) * aerCam.x;
    // Bright snow carries its light through haze better than dark ground does (the air in front of it is lit by the same sun, and the snow is brighter than the haze):
    // a far snowfield keeps more of its own brightness, so the range reads as a white wall and not a faint lump.
    float snowLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float snowLift = smoothstep(0.55, 0.85, aerLinear > 0.5 ? pow(max(snowLuma, 0.0), 0.4545) : snowLuma) * smoothstep(900.0, 1800.0, cameraPosition.y + vAerial.y) * smoothstep(30.0, 100.0, km) * aerCam.x;
    lift = max(lift, snowLift);
    T = pow(T, vec3(1.0 - 0.85 * lift - 0.12 * snowLift));
    S *= 1.0 - 0.75 * lift - 0.17 * snowLift;
#endif
    S *= aerCam.y * aerCam.z;
    // Below about 6 degrees under the horizon the light on the land is moon and sky, blue-grey: the far hills keep a cold haze, not the sunset's orange that is still in the west.
    float cold = 1.0 - smoothstep(-0.16, -0.05, aerSun.y);
    S = mix(S, vec3(dot(S, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.78, 0.95, 1.3), cold * 0.75);
    // The same haze as the sky dome's: in the Earth's shadow opposite the sun after sunset it is blue-grey, and pink in the belt of Venus just above.
    vec3 bandMul = vec3(1.0);
    if (aerBand.x > 0.0) {
      float shadowAngle = degrees(acos(clamp(dot(dir, -aerSun), -1.0, 1.0)));
      float inShadow = 1.0 - smoothstep(aerBand.y - 1.6, aerBand.y + 0.5, shadowAngle);
      float belt = smoothstep(aerBand.y - 0.6, aerBand.y + 1.8, shadowAngle) * (1.0 - smoothstep(aerBand.y + 1.8, aerBand.y + 9.0, shadowAngle));
      float away = smoothstep(0.2, 0.9, 0.5 - 0.5 * dot(normalize(dir.xz + 1e-4), normalize(aerSun.xz + 1e-4)));
      float kb = aerBand.x * away * (1.0 - smoothstep(0.12, 0.42, dir.y));
      bandMul = mix(vec3(1.0), vec3(0.62, 0.7, 0.92), inShadow * kb * 0.7);
      bandMul = mix(bandMul, bandMul * vec3(1.4, 0.9, 0.98), belt * kb * 0.6);
      S *= bandMul;
    }
    // Ice fog, inversion haze and cloud, in metres.
    // Inside cloud the aircraft itself fades toward the murk too: what is a few metres away is seen through 26 m of cloud more than it is (not the cockpit, within a few metres of the eye), so a close aircraft is half lost in it, not fully lit.
    float od = aerLayerDepth(cameraPosition.y, cameraPosition.y + vAerial.y, dist) + aerLayer.w * (dist + 26.0 * smoothstep(0.0, 0.004, aerLayer.w) * smoothstep(2.5, 7.0, dist));
    if (od > 0.0) {
      float tl = exp(-od);
      vec3 tint = aerTint * (1.0 + 0.9 * pow(max(dot(dir, aerSun), 0.0), 8.0));
      // The more of the thickness is cloud, the less the clear air in between matters: far land is simply the cloud's own light, as the sky is.
      float cloudShare = clamp(1.0 - exp(-aerLayer.w * dist), 0.0, 1.0);
      // Where the layer is nearly opaque its in-scattered light is the whole of the view, exactly the sky dome's (which has no clear-air transmittance in it): a path that ends in the fog
      // is not also dimmed by the clear air it crosses first, or far ground is a shade darker than the sky it meets and the horizon shows as a line (fog at 1 mile).
      S = S * tl + mix(T, vec3(1.0), max(cloudShare, 1.0 - tl)) * tint * (1.0 - tl);
      T *= tl;
    }
    // After sunset, and all night, the air between is lit by what is left of the sky and is not the table's sunlit air: the land's colour turns neutral
    // (blue light is taken out of a long path, so a plain multiply by the table's transmittance turns far hills olive) and the haze gives the blue back.
    float gone = 1.0 - smoothstep(-0.10, -0.01, aerSun.y);
    T = mix(T, vec3(dot(T, vec3(0.3333))), gone * 0.9);
    // The haze far land melts into is the sky's own colour at the horizon in this direction. In daylight that is the far end of the aerial table; once the sun is down
    // it is read from the sky-view table itself, at the horizon (the table of aerial slices only reaches 160 km, and the light that makes the horizon glow at dusk
    // comes from air far beyond that). With the sun far down the tables are noise and the dome uses the faint blue night (lit by the moon if it is up): the same blend here.
    float xFar = (${(AERIAL_SLICES - 1).toFixed(1)} * 32.0 + xi) / ${(AERIAL_SLICES * 32).toFixed(1)};
    vec3 haze = texture2D(aerAtlas, vec2(xFar, yS)).rgb;
    if (gone > 0.0) haze = mix(haze, aerSkyAt(normalize(vec3(dir.x, max(dir.y, 0.0) + 0.003, dir.z)), cosPhi) * bandMul, gone);
    haze = mix(aerNight, haze * aerCam.y, aerCam.z);
    // The colour arrives sRGB-encoded when drawing to the screen, and as linear light when drawing into post.ts's target (which encodes it afterwards).
    vec3 lin = (aerLinear > 0.5 ? max(col, vec3(0.0)) : pow(max(col, vec3(0.0)), vec3(2.2))) * T + S;
    // Far land in twilight and at night: a glowing haze in the sky's colour, thicker the farther off, not black ridges and not the table's in-scattering (which is almost none with the sun down).
    float thick = smoothstep(10.0, 120.0, km) * 0.95 * gone * exp(-od);
    lin = mix(lin, haze * (0.7 + 0.3 * smoothstep(30.0, 120.0, km)), thick);
    // Low sun: the far land is seen through air that glows in the sun's colour (gold, then pink), strongest toward the sun, so that the ridges melt into the sunset
    // instead of standing dark against it, and their edge is soft (the light scattered in front of them lies over them in proportion to how far off they are).
    float duskK = smoothstep(-0.07, 0.0, aerSun.y) * (1.0 - smoothstep(0.03, 0.24, aerSun.y));
    if (duskK > 0.0) lin = mix(lin, haze, smoothstep(3.0, 45.0, km) * 0.95 * duskK * (0.45 + 0.55 * pow(max(cosPhi, 0.0), 1.5)) * exp(-od));
    // The farthest land melts into the haze of the horizon, so that the edge of the world is a soft band and not a line: past 100 km it takes the colour of the sky it meets.
    if (km > 100.0) lin = mix(lin, haze, smoothstep(100.0, 190.0, km) * 0.9 * (1.0 - 0.95 * lift) * exp(-od));
    // The sky dome is not run through the highlight shoulder, so where the air is nearly opaque (far land in fog, in haze at the horizon) the shoulder must not dim the land either:
    // with it, fog at 1 mile left the far ground 3 percent darker than the sky, a faint line along the horizon.
    float opaque = smoothstep(0.35, 0.92, 1.0 - dot(T, vec3(0.3333)));
    vec3 mapped = mix(aerSoft(lin), lin, opaque);
    return aerLinear > 0.5 ? mapped : pow(mapped, vec3(0.4545));
  }
#endif
`;

let installed = false;

/** Installs the chunks and the hook; harmless to call more than once. */
export function installAerial() {
  if (installed) return;
  installed = true;
  const chunks = THREE.ShaderChunk as Record<string, string>;
  chunks.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vAerial;
#endif
`;
  chunks.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // The offset from the camera in world axes (the view matrix is a rotation, so its transpose undoes it).
  vAerial = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif
`;
  chunks.fog_pars_fragment = PARS_FRAGMENT;
  chunks.fog_fragment = `
#ifdef USE_FOG
  gl_FragColor.rgb = aerialApply(gl_FragColor.rgb);
  {
    // A little triangular noise (under one step of 8 bits): the fog's slow gradients (the murk inside cloud, far haze) would otherwise show as rings and stripes.
    float aerGrain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) + fract(0.7548776662 * gl_FragCoord.x + 0.5698402910 * gl_FragCoord.y) - 1.0;
    gl_FragColor.rgb += aerGrain * (aerLinear > 0.5 ? 1.6 * pow(max(gl_FragColor.rgb, vec3(0.0004)), vec3(0.545)) : vec3(1.2)) / 255.0;
  }
#endif
`;
  type Compile = (this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void;
  const proto = THREE.Material.prototype as unknown as { onBeforeCompile: Compile };
  const noop = proto.onBeforeCompile;
  const own = new WeakMap<object, Compile>();
  const wrapped = new WeakMap<Compile, Compile>();
  const wrap = (fn: Compile): Compile => {
    let w = wrapped.get(fn);
    if (!w) {
      w = function (this: THREE.Material, shader, renderer) {
        fn.call(this, shader, renderer);
        Object.assign(shader.uniforms, AERIAL);
      };
      // The program cache is keyed on the function's source.
      w.toString = () => fn.toString();
      wrapped.set(fn, w);
    }
    return w;
  };
  const plain = wrap(noop);
  Object.defineProperty(THREE.Material.prototype, 'onBeforeCompile', {
    configurable: true,
    get(this: object) { return own.get(this) ?? plain; },
    set(this: object, fn: Compile | null | undefined) { if (typeof fn === 'function') own.set(this, wrap(fn)); else own.delete(this); },
  });
}

installAerial();
