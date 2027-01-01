import * as THREE from 'three';
import { SKY_LOOKUP } from './skyLut';
import { BAKE_LOOKUP } from './skyBake';

/** Colours and sun used by the sky, the ground shading and the water. */
export function createAtmosphere() {
  return {
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    sunColor: { value: new THREE.Color(1, 1, 1) },
    horizon: { value: new THREE.Color('#b9d2ea') },
    zenith: { value: new THREE.Color('#4d83c4') },
    /** 1 in full daylight, near 0 at night. */
    daylight: { value: 1 },
    /** 0 under clear sky to 1 when overcast or inside cloud: no sun, no shadows. */
    dull: { value: 0 },
    snow: { value: 0 },
    autumn: { value: 0 },
    /** How brightly the northern lights show: only in a properly dark sky. */
    aurora: { value: 0 },
    /** Where the main arc lies: kilometres north of the observer along magnetic north, the magnetic declination in radians, and how widely the curtains spread (1 quiet, up to 4 in a storm). */
    auroraAt: { value: new THREE.Vector3(200, 0.26, 1) },
    /** Surface wind for the water: x and z (the way it blows toward, scene axes) in metres per second. */
    wind: { value: new THREE.Vector2(0, 0) },
    /** 1 for the fuller sky, 0 on the Low tier: fewer aurora arcs and no Milky Way. */
    skyDetail: { value: 1 },
    /** The sky at night: the stars' turn (J2000 equatorial to scene), the Milky Way and Moon pictures and whether they have arrived. */
    skyTurn: { value: new THREE.Matrix3() },
    milkyWay: { value: null as THREE.Texture | null },
    milkyOn: { value: 0 },
    moonMap: { value: null as THREE.Texture | null },
    moonMapOn: { value: 0 },
    /** Toward the celestial north pole, to turn the Moon's picture as it is seen. */
    skyPole: { value: new THREE.Vector3(0, 1, 0) },
    /** How much the stars show, 0 to 1, and how many pixels per radian of the pointer's size. */
    starShow: { value: 0 },
    starScale: { value: 1 },
    time: { value: 0 },
    /** Where today's thin high cloud pattern sits, and how much of the sky it covers. */
    veilSeed: { value: new THREE.Vector2() },
    veilCover: { value: 0.6 },
    /** Shadows of the broken cloud: a picture of cover from above, the square it shows and the height of the cloud. */
    cloudMap: { value: null as THREE.Texture | null },
    cloudArea: { value: new THREE.Vector3(0, 0, 1) },
    cloudBase: { value: 0 },
    cloudShade: { value: 0 },
    /** Toward the moon, and how much of its face is lit. */
    moonDir: { value: new THREE.Vector3(0, -1, 0) },
    moonLit: { value: 0 },
    /** The landing light: where it is, where it points and whether it is on. */
    lampPos: { value: new THREE.Vector3() },
    lampDir: { value: new THREE.Vector3(0, 0, -1) },
    lamp: { value: 0 },
    /** Wet pavement (wet.ts): how much of a thin film of water lies on it, how much of it stands in puddles, and how much of it is glazed with ice; each 0 to 1. */
    wetFilm: { value: 0 },
    wetPuddle: { value: 0 },
    wetIce: { value: 0 },
    /** The baked physical sky (skyLut.ts): on once it exists, the exposure that shows it, the horizon dip of the camera's height, and the table. */
    lutOn: { value: 0 },
    exposure: { value: 1 },
    skyBeta: { value: 0.01 },
    skyView: { value: null as THREE.Texture | null },
    /** The high cloud and the aurora, drawn now and then into a small picture (skyBake.ts). */
    skyBake: { value: null as THREE.Texture | null },
    /** How much cloud or murk hides the sky, 0 to 1 (haze is already in the physical sky). */
    skyDull: { value: 0 },
    /** How bright the sun's disc is, less in smoke. */
    sunDisc: { value: 1 },
    /** Inside a cloud layer: 0 in clear air to 1 near the layer's top, where the sun shows through as a soft glow in the murk. */
    murkGlow: { value: 0 },
    /** The Earth's shadow and the belt of Venus after sunset: how strong (0 in day and in the dark) and the shadow's angular radius in degrees (earthShadowBand in sky.ts). */
    twilightBand: { value: new THREE.Vector2(0, 0) },
  };
}

export type Atmosphere = ReturnType<typeof createAtmosphere>;

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/**
 * The same landing light in plain code, for the tests (keep it in step with `beam` below): `cosOff` is the cosine of the angle
 * from the beam's axis, `metres` the distance, `sinkY` the downward part of the direction to the ground point (0 level, 1 straight down).
 */
export function landingBeam(cosOff: number, metres: number, sinkY: number, on = 1) {
  const far = Math.max(metres, 1);
  return on * smooth(0.945, 0.985, cosOff) * (0.3 + 0.7 * Math.min(1, Math.max(0, sinkY * 5))) * (1 / (1 + (far * far) / 16000)) * (1 - smooth(450, 900, far)) * 1.9;
}
/** The light the beam adds to a surface of colour `albedo` (one channel), rolled off so that it never reaches white. */
export const beamAdded = (albedo: number, strength: number, tint = 1) => 0.65 * (1 - Math.exp(-(albedo * tint * strength) / 0.65));

/**
 * The landing and taxi light, in GLSL. `beam(at)` is how strongly a ground point is lit, about 0 to 1: a cone with a soft
 * edge (the penumbra is the outer third of it), a pool that thins out with distance and is gone by about 900 m (so it never
 * touches the horizon or the sky), and less on ground seen at a grazing angle. `beamAdd(albedo, at)` is the light to add: warm,
 * multiplied by the surface's own colour and rolled off towards 0.65, so that snow and paint glow but never clip to white.
 */
export const BEAM = `
  uniform vec3 lampPos, lampDir;
  uniform float lamp;
  float beam(vec3 at) {
    vec3 d = at - lampPos;
    float far = max(length(d), 1.0);
    vec3 way = d / far;
    float cone = smoothstep(0.945, 0.985, dot(way, lampDir));
    float grazing = 0.3 + 0.7 * clamp(-way.y * 5.0, 0.0, 1.0);
    float reach = 1.0 / (1.0 + far * far / 16000.0) * (1.0 - smoothstep(450.0, 900.0, far));
    return lamp * cone * grazing * reach * 1.9;
  }
  vec3 beamAdd(vec3 albedo, vec3 at) {
    vec3 e = albedo * vec3(1.0, 0.9, 0.74) * beam(at);
    return 0.65 * (1.0 - exp(-e / 0.65));
  }
`;

/** Lets the landing light show on a material that otherwise ignores lamps. */
export function lampLit<M extends THREE.Material>(material: M, air: Atmosphere): M {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { lampPos: air.lampPos, lampDir: air.lampDir, lamp: air.lamp });
    shader.vertexShader = 'varying vec3 vAt;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    // A sign or a board is dimmed at night to its own floor; the beam brings it back up towards its day colour, no further.
    shader.fragmentShader = 'varying vec3 vAt;\n' + BEAM + shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
       diffuseColor.rgb = min(diffuseColor.rgb * (1.0 + beam(vAt) / max(diffuse.g, 0.08)), max(diffuseColor.rgb, vec3(0.85)));`);
  };
  return material;
}

/** A dome that follows the camera: the physical sky from its baked table (or a graded blue where there is none), the sun and its glow, and stars at night. */
export function createSkyDome(air: Atmosphere) {
  const material = new THREE.ShaderMaterial({
    uniforms: air,
    side: THREE.BackSide,
    depthWrite: false,
    // Drawn after the ground, on the far plane: the pixels the ground covers are never shaded.
    depthTest: true,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
      }`,
    fragmentShader: `
      uniform vec3 sunDir, sunColor, horizon, zenith;
      uniform float daylight, dull, aurora, lutOn, exposure, skyDull, sunDisc, murkGlow, skyDetail, milkyOn, moonMapOn, starShow;
      uniform vec3 auroraAt;
      uniform vec2 twilightBand;
      uniform mat3 skyTurn;
      uniform sampler2D milkyWay, moonMap;
      uniform vec3 skyPole;
      uniform vec3 moonDir;
      uniform float moonLit;
      uniform float time;
      uniform vec3 aerTint;
      varying vec3 vDir;
      ${SKY_LOOKUP}
      ${BAKE_LOOKUP}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      float layers(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.52; }
        return v;
      }
      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        float near = max(dot(d, sunDir), 0.0);
        vec3 colour;
        float clear;
        if (lutOn > 0.5) {
          // The physical sky. Where the sun is far below the horizon the table is dark, and a faint blue takes over.
          clear = 1.0 - skyDull;
          float lit = smoothstep(-0.30, -0.18, sunDir.y);
          colour = skyLookup(d, sunDir) * exposure * lit + vec3(0.0024, 0.0037, 0.0103) * (1.0 - lit);
          // Under cloud or inside it the sky is the grey of the murk.
          colour = mix(colour, mix(horizon, zenith, pow(up, 0.55)), skyDull);
          // After sunset: the Earth's own shadow rises in the east as a blue-grey segment centred opposite the sun, with the pink belt of Venus above it.
          if (twilightBand.x > 0.0 && d.y > -0.02) {
            float angle = degrees(acos(clamp(dot(d, -sunDir), -1.0, 1.0))), radius = twilightBand.y;
            float inside = 1.0 - smoothstep(radius - 1.6, radius + 0.5, angle);
            float belt = smoothstep(radius - 0.6, radius + 1.8, angle) * (1.0 - smoothstep(radius + 1.8, radius + 9.0, angle));
            float low = 1.0 - smoothstep(0.12, 0.42, d.y);
            float away = smoothstep(0.2, 0.9, 0.5 - 0.5 * dot(normalize(d.xz + 1e-4), normalize(sunDir.xz + 1e-4)));
            float k = twilightBand.x * clear * low * away;
            colour *= mix(vec3(1.0), vec3(0.62, 0.7, 0.92), inside * k * 0.7);
            colour = mix(colour, colour * vec3(1.4, 0.9, 0.98), belt * k * 0.6);
          }
          // The sun's forward-scattered glare: a wide soft halo round it (wider and brighter in haze and smoke, which scatter forward), more than the table's own narrow lobe.
          float hazy = 1.0 + 2.2 * (1.0 - sunDisc);
          float above = smoothstep(-0.03, 0.08, sunDir.y);
          colour += sunColor * clear * above * hazy * skyDetail * (pow(near, 400.0) * 0.55 + pow(near, 64.0) * 0.07 + pow(near, 12.0) * 0.016) * (0.6 + 0.4 * smoothstep(-0.02, 0.2, d.y));
          // Inside cloud the sun is a bright smear in the murk, and the ceiling is brighter above than at the horizon (which stays exactly the fog's colour, so that no seam shows).
          float murkUp = smoothstep(0.0, 0.35, d.y);
          colour += sunColor * skyDull * murkGlow * above * murkUp * (0.05 + 0.5 * pow(near, 14.0)) * min(daylight * 1.5, 1.0);
          // Ice fog or haze trapped near the ground, seen from inside it or from above.
          float od = aerLayerDepth(cameraPosition.y, cameraPosition.y + d.y * 60000.0, 60000.0);
          if (od > 0.0) colour = mix(aerTint * (1.0 + 0.9 * pow(near, 8.0)), colour, exp(-od));
        } else {
          clear = 1.0 - dull;
          colour = mix(horizon, zenith, pow(up, 0.55));
          colour += sunColor * clear * (pow(near, 8.0) * 0.12 + pow(near, 200.0) * 0.5);
          // A low sun warms the sky around it, most near the horizon.
          float low = (1.0 - smoothstep(0.0, 0.45, sunDir.y)) * smoothstep(-0.12, 0.0, sunDir.y);
          colour += sunColor * clear * pow(near, 3.0) * low * 0.32 * (1.0 - 0.55 * up);
        }
        if (d.y > 0.0) {
          vec4 baked = bakedSky(d);
          // Thin high cloud, lit by the sun and the sky.
          vec3 lit = mix(horizon * 1.15, sunColor * 1.05, 0.55 * smoothstep(0.1, 0.5, daylight)) * max(daylight, 0.03) + sunColor * pow(near, 6.0) * 0.35 * daylight;
          colour = mix(colour, lit, baked.a * clear * 0.6);
        }
        // Kept a warm yellow-orange when low, rather than blown out to white.
        colour = mix(colour, sunColor * 4.0 * sunDisc, clear * smoothstep(0.99985, 0.99993, near) * step(-0.01, sunDir.y));
        // The moon: a ball lit by the sun, so that it shows the right phase. A touch larger than life.
        float to = dot(d, moonDir);
        if (to > 0.9999 - 0.00003 && moonDir.y > -0.02) {
          vec3 across = (d - moonDir * to) / 0.0105;
          float r = dot(across, across);
          if (r < 1.0) {
            vec3 face = across - moonDir * sqrt(1.0 - r);
            float light = smoothstep(-0.08, 0.15, dot(face, sunDir));
            float seas = 0.8 + 0.2 * smoothstep(0.35, 0.65, layers(across.xy * 2.3 + across.z * 1.7 + 4.0));
            if (moonMapOn > 0.5) {
              // The near side as the camera sees it: north up as the sky has it, the map's east to the right.
              vec3 north = normalize(skyPole - moonDir * dot(skyPole, moonDir));
              vec3 right = cross(moonDir, north);
              vec3 local = vec3(dot(face, right), dot(face, north), dot(face, -moonDir));
              vec2 uv = vec2(0.5 + atan(local.x, local.z) / 6.2831853, 0.5 + asin(clamp(local.y, -1.0, 1.0)) / 3.14159265);
              seas = dot(texture2D(moonMap, uv).rgb, vec3(0.299, 0.587, 0.114)) * 2.6;
              vec3 tint = texture2D(moonMap, uv).rgb;
              tint = tint / max(dot(tint, vec3(0.333)), 0.01);
              colour = mix(colour, mix(vec3(0.93, 0.92, 0.86) * mix(vec3(1.0), tint, 0.5), colour + 0.3, daylight * 0.8) * seas,
                max(light, 0.025 * (1.0 - daylight)) * (1.0 - smoothstep(0.85, 1.0, r)) * clear * mix(1.0, 0.6, daylight));
            } else
            colour = mix(colour, mix(vec3(0.93, 0.92, 0.86), colour + 0.3, daylight * 0.8) * seas, light * (1.0 - smoothstep(0.85, 1.0, r)) * clear * mix(1.0, 0.6, daylight));
          }
        }
        // The moon's glow, weaker and bluer than the sun's, wider on a full moon.
        float moonGlow = pow(max(to, 0.0), 1500.0) * 0.12 + pow(max(to, 0.0), 150.0) * 0.016 + pow(max(to, 0.0), 24.0) * 0.003;
        colour += vec3(0.55, 0.6, 0.72) * mix(pow(max(to, 0.0), 1500.0) * 0.12, moonGlow, skyDetail) * moonLit * clear * (1.0 - daylight) * smoothstep(-0.03, 0.05, moonDir.y);
        // The Milky Way, from a picture of the sky made from star counts, turned with the stars.
        if (milkyOn > 0.5 && skyDetail > 0.5 && d.y > 0.0) {
          vec3 eq = skyTurn * d;
          vec2 at = vec2(fract(atan(eq.y, eq.x) / 6.2831853), 0.5 + asin(clamp(eq.z, -1.0, 1.0)) / 3.14159265);
          float dim = starShow * clear * (1.0 - 0.85 * moonLit * smoothstep(0.0, 0.35, moonDir.y)) * smoothstep(0.0, 0.25, d.y);
          colour += texture2D(milkyWay, at).rgb * 0.3 * dim * (1.0 - 0.4 * min(aurora, 1.0));
        }
        // The northern lights: thin curtains standing along the magnetic east-west line, seen from below. For each
        // ray from the eye the stretch of its height that lies inside a curtain is found, and the glow of the air along
        // that stretch (bright and green from 100 km, thinning upward, red above 200 km, pink at the lower fringe) is
        // summed over the length of the ray's path through it. The sharp lower edge, the glow growing toward the horizon
        // where the sheet is seen edge-on, the folds and the rays all follow. In a storm (auroraAt.z above 1) the curtains
        // spread, so that some of them come overhead and the whole sky is alive.
        if (aurora > 0.0 && d.y > 0.015) {
          float k = length(d.xz) / d.y;            // Kilometres along the ground per kilometre of height.
          float bearing = atan(d.x, -d.z) - auroraAt.y;
          vec2 along = vec2(sin(bearing), cos(bearing)); // East and north in magnetic terms.
          float den = k * along.y;
          den = abs(den) < 1e-3 ? 1e-3 : den;
          // The glow is measured along the ray, not up it: a ray low in the sky is a long way through a sheet.
          float path = min(sqrt(1.0 + k * k), 7.0);
          vec3 lights = vec3(0.0);
          for (int i = 0; i < 4; i++) {
            if (i > 0 && skyDetail < 0.5) break;
            float j = float(i);
            float offset = (i == 0 ? 0.0 : i == 1 ? -48.0 : i == 2 ? 62.0 : 170.0) * auroraAt.z;
            // The fourth curtain only stands in a stronger display.
            float present = i == 3 ? smoothstep(1.2, 2.2, auroraAt.z) : 1.0;
            if (present <= 0.0) continue;
            float h = 120.0, wall = 0.0;
            // Where the ray meets the curtain depends on the curtain's folds, which depend on where it meets it: settled by a few damped steps.
            for (int s = 0; s < 3; s++) {
              float east = h * k * along.x;
              // Big slow folds, and ripples along the curtain.
              wall = auroraAt.x + offset + (noise(vec2(east / 170.0 + j * 5.0, time * 0.008 + j)) - 0.5) * 100.0 * min(auroraAt.z, 1.3)
                   + (noise(vec2(east / 90.0 + j * 9.0, time * 0.03)) - 0.5) * 9.0
                   + (noise(vec2(east / 22.0 + j * 13.0, time * 0.06)) - 0.5) * 2.5;
              h = mix(h, clamp(wall / den, 95.0, 260.0), 0.75);
            }
            // The stretch of height inside a sheet 10 km thick.
            float h1 = (wall - 5.0) / den, h2 = (wall + 5.0) / den;
            float lo = min(h1, h2), hi = max(h1, h2);
            float gl = clamp(lo, 100.0, 260.0), gh = clamp(hi, 100.0, 260.0);
            float green = 50.0 * (exp(-(gl - 112.0) / 50.0) - exp(-(gh - 112.0) / 50.0)) / 50.0 / 1.22;
            float rl = clamp(lo, 200.0, 420.0), rh = clamp(hi, 200.0, 420.0);
            float red = 0.4 * (exp(-(rl - 200.0) / 90.0) - exp(-(rh - 200.0) / 90.0));
            // The lower edge is the brightest, and pinkish.
            float pink = 0.35 * (clamp(hi, 85.0, 105.0) - clamp(lo, 85.0, 105.0)) / 20.0;
            float edge = exp(-max(lo - 100.0, 0.0) / 9.0) * (hi > 100.0 ? 1.0 : 0.0);
            float reach = h * k;                      // How far off it is, in kilometres.
            float east = h * k * along.x;
            float rays = 0.3 + 1.1 * pow(noise(vec2(east / 2.6 + j * 31.0, time * 0.25 + j * 3.0)), 2.0);
            rays = mix(1.0, rays, 1.0 / (1.0 + reach / 350.0));
            float pulse = 0.75 + 0.25 * sin(time * 0.35 + j * 2.0 + east * 0.02);
            float clump = 0.35 + 0.65 * smoothstep(0.2, 0.7, noise(vec2(east / 240.0 - time * 0.006, j * 3.0)));
            float far = 1.0 - smoothstep(700.0, 1100.0, reach);
            vec3 hue = green * vec3(0.07, 0.9, 0.33) * (1.0 + 0.7 * edge) + red * vec3(0.7, 0.07, 0.2) + pink * vec3(0.55, 0.15, 0.6);
            lights += hue * path * rays * pulse * clump * far * present * (1.0 - 0.2 * j);
          }
          // Quieter on a bright night, but never lost: the moon and the Milky Way are far fainter than a curtain.
          colour += lights * aurora * clear * smoothstep(0.015, 0.05, d.y) * 1.5;
        }
        gl_FragColor = vec4(colour, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), material);
  dome.renderOrder = 1000;
  dome.frustumCulled = false;
  return dome;
}

/** Number of bytes per star in public/data/sky/stars.bin: right ascension, declination, magnitude, colour. */
const STAR_BYTES = 6;

/** Reads the catalogue made by tools/make_sky_data.py into unit directions (J2000), magnitudes and B-V colours. */
export function readStars(data: ArrayBuffer) {
  const n = Math.floor(data.byteLength / STAR_BYTES), view = new DataView(data);
  const direction = new Float32Array(n * 3), magnitude = new Float32Array(n), colour = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const ra = (view.getUint16(i * STAR_BYTES, true) / 65536) * 2 * Math.PI;
    const dec = (view.getInt16(i * STAR_BYTES + 2, true) / 32767) * Math.PI / 2;
    direction.set([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)], i * 3);
    magnitude[i] = view.getUint8(i * STAR_BYTES + 4) / 30 - 1.5;
    colour[i] = view.getUint8(i * STAR_BYTES + 5) / 100 - 0.4;
  }
  return { direction, magnitude, colour, count: n };
}

/** Colour of a star from its B-V index: blue-white for small, orange for large (a blackbody's, roughly). */
export function starColour(bv: number): [number, number, number] {
  const t = Math.max(-0.3, Math.min(1.8, bv));
  const r = t < 0.4 ? 0.62 + 0.38 * (t + 0.3) / 0.7 : 1;
  const g = t < 0.6 ? 0.76 + 0.24 * (t + 0.3) / 0.9 : 1 - 0.28 * (t - 0.6) / 1.2;
  const b = t < 0.4 ? 1 : Math.max(0.35, 1 - 0.65 * (t - 0.4) / 1.2);
  return [r, g, b];
}

/** The catalogued stars as one batch of points, turned by `air.skyTurn`'s inverse: add it to the dome, which follows the camera. */
export function createStars(air: Atmosphere, stars: ReturnType<typeof readStars>) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(stars.direction, 3));
  const rgb = new Float32Array(stars.count * 3);
  for (let i = 0; i < stars.count; i++) rgb.set(starColour(stars.colour[i]), i * 3);
  geometry.setAttribute('tint', new THREE.BufferAttribute(rgb, 3));
  geometry.setAttribute('mag', new THREE.BufferAttribute(stars.magnitude, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
  const material = new THREE.ShaderMaterial({
    uniforms: { turn: { value: new THREE.Matrix3() }, starShow: air.starShow, starScale: air.starScale, dull: air.dull, moonDir: air.moonDir, moonLit: air.moonLit },
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 tint;
      attribute float mag;
      uniform mat3 turn;
      uniform float starShow, starScale, dull, moonLit;
      uniform vec3 moonDir;
      varying vec3 vTint;
      varying float vLevel;
      void main() {
        vec3 d = turn * position;
        // Brighter stars are larger and brighter; low ones are dimmed by the thick air along the way.
        float horizon = smoothstep(0.0, 0.2, d.y) * (0.35 + 0.65 * smoothstep(0.05, 0.4, d.y));
        float moon = 1.0 - 0.8 * moonLit * smoothstep(0.0, 0.35, moonDir.y) * (0.4 + 0.6 * smoothstep(0.9, 0.2, dot(d, moonDir)));
        vLevel = clamp(1.3 * pow(10.0, -0.14 * (mag + 1.0)), 0.0, 1.0) * starShow * (1.0 - dull) * horizon * moon;
        vTint = tint;
        gl_PointSize = (1.6 + 1.5 * clamp(2.0 - 0.45 * mag, 0.0, 3.0)) * starScale;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(d * 900.0, 1.0);
      }`,
    fragmentShader: `
      varying vec3 vTint;
      varying float vLevel;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float disc = smoothstep(1.0, 0.0, r);
        gl_FragColor = vec4(vTint * vLevel * disc * disc * 1.3, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -9;
  return points;
}

/** A small picture of the sky and ground for glossy paint and glass to reflect. */
export function createReflections(renderer: THREE.WebGLRenderer, air: Atmosphere) {
  const scene = new THREE.Scene();
  const dome = createSkyDome(air);
  dome.material.depthTest = true;
  scene.add(dome);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#5f625c' }));
  ground.position.y = -40;
  scene.add(ground);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = new THREE.WebGLCubeRenderTarget(128);
  const camera = new THREE.CubeCamera(1, 2000, target);
  let out: THREE.WebGLRenderTarget | null = null;
  return {
    /** The same texture object is refreshed, so materials need not change. */
    update(snow: number) {
      (ground.material as THREE.MeshBasicMaterial).color.set('#5f625c').lerp(new THREE.Color('#c8ccd4'), snow).multiplyScalar(air.daylight.value);
      camera.update(renderer, scene);
      out = generator.fromCubemap(target.texture, out as THREE.WebGLCubeRenderTarget | null) as THREE.WebGLRenderTarget;
      return out.texture;
    },
  };
}
