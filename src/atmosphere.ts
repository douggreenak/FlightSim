import * as THREE from 'three';
import { SKY_LOOKUP } from './skyLut';
import { BAKE_LOOKUP } from './skyBake';
import { AURORA_GLSL } from './auroraShader';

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
    /** Height in metres of the seasonal snow line on the high ranges (see terrain/snowline.ts); 0 in winter. */
    snowLine: { value: 1700 },
    autumn: { value: 0 },
    /** How brightly the northern lights show: only in a properly dark sky. */
    aurora: { value: 0 },
    /** Where the main arc lies: kilometres north of the observer along magnetic north, the magnetic declination in radians, and how widely the curtains spread (1 quiet, up to 4 in a storm). */
    auroraAt: { value: new THREE.Vector3(200, 0.26, 1) },
    /** How the aurora leans with the magnetic field (x, km south per km up) and how active it is (y, 0 to 1), the distance to the low northern curtain in km (z) and its brightness (w). */
    auroraStyle: { value: new THREE.Vector4(0.23, 0.3, 700, 0.7) },
    /** Surface wind for the water: x and z (the way it blows toward, scene axes) in metres per second. */
    wind: { value: new THREE.Vector2(0, 0) },
    /** The colour of the night sky at the horizon in linear light (no sun, moon-lifted when the moon is up): the dome's floor, and the haze that far land melts into (aerial.ts shares this very vector). */
    nightSky: { value: new THREE.Vector3(0.0026, 0.0040, 0.0112) },
    /** The colour cast of the ground at full night (brightness-preserving, about 1 each): a cool neutral from starlight, a little whiter with the moon up, a touch of green under the aurora (`nightCast` in night.ts). */
    nightCast: { value: new THREE.Vector3(0.92, 0.99, 1.1) },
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
    /** The lit share of the moon's face when a link sets it (moon=phase,az,el); below 0 the face is lit by where the sun really is. */
    moonPhase: { value: -1 },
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
    /** 0 to 1: under an overcast with the sun low, the clear gap at the horizon keeps the sky's own glow, fading up into the grey (no straight edge). */
    skyGap: { value: 0 },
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

/** The least reflectance (linear) that pavement has for the landing light: dark asphalt is about this, and the ground beside it is lit with the same light. */
export const PAVEMENT_ALBEDO = '0.19';

/** Lets the landing light show on a material that otherwise ignores lamps; `pavement` gives it the ground's warm, rolled-off response (see above) instead of a return to the day colour. */
export function lampLit<M extends THREE.Material>(material: M, air: Atmosphere, pavement = false): M {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { lampPos: air.lampPos, lampDir: air.lampDir, lamp: air.lamp });
    shader.vertexShader = 'varying vec3 vAt;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    // A sign or a board is dimmed at night to its own floor; the beam brings it back up towards its day colour, no further.
    shader.fragmentShader = 'varying vec3 vAt;\n' + BEAM + shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
       ${pavement
    // Pavement takes the light the way the ground does: warm, added to its own colour and rolled off before white, and never less than dark asphalt's
    // reflectance (so that a black runway and its shoulder answer the beam as the ground beside them does, with no edge where the pavement ends).
    ? `vec3 dayColour = diffuseColor.rgb / max(diffuse.g, 0.08);
       diffuseColor.rgb += beamAdd(max(dayColour, vec3(${PAVEMENT_ALBEDO})), vAt);`
    : 'diffuseColor.rgb = min(diffuseColor.rgb * (1.0 + beam(vAt) / max(diffuse.g, 0.08)), max(diffuseColor.rgb, vec3(0.85)));'}`);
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
      uniform float daylight, dull, aurora, lutOn, exposure, skyDull, skyGap, sunDisc, murkGlow, skyDetail, milkyOn, moonMapOn, starShow;
      uniform vec3 nightSky;
      uniform vec3 auroraAt;
      uniform vec2 twilightBand;
      uniform mat3 skyTurn;
      uniform sampler2D milkyWay, moonMap;
      uniform vec3 skyPole;
      uniform vec3 moonDir;
      uniform float moonLit, moonPhase;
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
      ${AURORA_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        float pixelAngle = length(fwidth(d));
        float up = clamp(d.y, 0.0, 1.0);
        float near = max(dot(d, sunDir), 0.0);
        vec3 colour;
        float clear;
        if (lutOn > 0.5) {
          // The physical sky. Where the sun is far below the horizon the table is dark, and a faint blue takes over.
          clear = 1.0 - skyDull;
          float lit = smoothstep(-0.30, -0.18, sunDir.y);
          // Night proper: a faint blue, a little brighter towards the horizon (airglow and the far lights of the land) than overhead.
          vec3 night = nightSky * mix(1.0, 0.5, pow(up, 0.5));
          colour = skyLookup(d, sunDir) * exposure * lit + night * (1.0 - lit);
          // Under cloud or inside it the sky is the grey of the murk.
          // (Under an overcast at dusk the clear gap at the horizon keeps its glow, and greys over the first few degrees: no ruler-straight edge to the orange band.)
          colour = mix(colour, mix(horizon, zenith, pow(up, 0.55)), skyDull * (1.0 - 0.85 * skyGap * (1.0 - smoothstep(0.0, 0.13, d.y))));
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
          // The glow is not steady: thinner and thicker cloud drifts across the sun, so that the bright smear swells, fades and wanders a little (a second or two to a swell).
          float surge = 0.72 + 0.56 * noise(vec2(time * 0.31, time * 0.17) + d.xz * 2.2 / (abs(d.y) + 0.5));
          colour += sunColor * skyDull * murkGlow * above * murkUp * (0.05 + 0.2 * pow(near, 2.5) + 0.5 * pow(near, 14.0)) * surge * min(daylight * 1.5, 1.0);
          // Inside a layer the murk is not one flat grey: broad brighter and darker masses drift past (thicker and thinner cloud), and the light takes
          // the sun's height, cool and pale with the sun high, amber and dim with it low. It fades out to nothing at the horizon, where the murk is the fog's own colour.
          float inside = smoothstep(0.02, 0.2, murkGlow) * skyDull;
          if (inside > 0.0) {
            float lowSun = 1.0 - smoothstep(0.05, 0.5, sunDir.y);
            vec2 q = d.xz / (abs(d.y) + 0.4);
            float mass = layers(q * 1.2 + vec2(time * 0.011, -time * 0.007)) - 0.5;
            float fine = noise(q * 3.1 + vec2(-time * 0.02, 1.7)) - 0.5;
            float k = inside * smoothstep(0.015, 0.3, d.y);
            colour *= 1.0 + k * (mass * 0.5 + fine * 0.12);
            float sunSide = pow(near, 2.0);
            colour *= mix(vec3(1.0), mix(vec3(1.09, 0.98, 0.84), vec3(1.14, 1.0, 0.82), sunSide), lowSun * k * 0.7);
            colour *= mix(vec3(1.0), vec3(0.96, 0.99, 1.04), (1.0 - lowSun) * k);
          }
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
          // At night the veil is grey-blue, lit by the stars and the moon (as the cloud sprites are, cloudLight.ts), not the tan of the far land's horizon colour.
          float nightVeil = 1.0 - smoothstep(-0.2, -0.08, sunDir.y);
          lit = mix(lit, vec3(0.02, 0.027, 0.05) + vec3(0.05, 0.06, 0.09) * moonLit * smoothstep(-0.03, 0.4, moonDir.y), nightVeil);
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
            // The sun as the moon's face sees it; a phase set by a link turns it to the angle that lights that share of the face (the side stays the sun's).
            vec3 moonSun = sunDir;
            if (moonPhase >= 0.0) {
              float ce = 1.0 - 2.0 * moonPhase;
              vec3 side = sunDir - moonDir * dot(sunDir, moonDir);
              side = length(side) > 1e-3 ? normalize(side) : normalize(cross(moonDir, vec3(0.0, 1.0, 0.0)));
              moonSun = ce * moonDir + sqrt(max(0.0, 1.0 - ce * ce)) * side;
            }
            float light = smoothstep(-0.08, 0.15, dot(face, moonSun));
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
        // The moon's glow, weaker and bluer than the sun's, wider on a full moon. Smooth falloffs only (no powers of a cosine: their steps, in 8 bits, read as rings round the moon).
        float moonX = 1.0 - max(to, 0.0);
        float moonGlow = 0.11 / (1.0 + moonX / 1.6e-4) + 0.012 / (1.0 + moonX / 3.0e-3) + 0.0028 / (1.0 + moonX / 5.0e-2);
        colour += vec3(0.55, 0.6, 0.72) * mix(0.11 / (1.0 + moonX / 1.6e-4), moonGlow, skyDetail) * moonLit * clear * (1.0 - daylight) * smoothstep(-0.03, 0.05, moonDir.y) * step(0.0, to);
        // The Milky Way: a smooth, soft picture of the band (tools/make_sky_data.py), turned with the stars. Its dark lanes are in the picture.
        if (milkyOn > 0.5 && skyDetail > 0.5 && d.y > 0.0) {
          vec3 eq = skyTurn * d;
          vec2 at = vec2(fract(atan(eq.y, eq.x) / 6.2831853), 0.5 + asin(clamp(eq.z, -1.0, 1.0)) / 3.14159265);
          float dim = starShow * clear * (1.0 - 0.85 * moonLit * smoothstep(0.0, 0.35, moonDir.y)) * smoothstep(0.0, 0.3, d.y);
          colour += texture2D(milkyWay, at).rgb * 0.30 * dim * (1.0 - 0.65 * min(aurora, 1.0));
        }
        // The northern lights (auroraShader.ts): curtains you fly under, drawn from where the ray from the eye meets them.
        // They are added to the sky, so that the stars and the Milky Way still show through.
        if (aurora > 0.0 && d.y > 0.012) colour += auroraLight(d, pixelAngle) * clear;
        // One code of dither (triangular noise, sized to the encoding's step at this brightness): the night sky is a slow dark gradient that 8 bits would show as bands and rings.
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) + fract(0.7548776662 * gl_FragCoord.x + 0.5698402910 * gl_FragCoord.y) - 1.0;
        colour += grain * (2.2 + 2.0 * skyDull) * pow(max(colour, vec3(0.0004)), vec3(0.545)) / 255.0;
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

/** Equatorial (J2000) to galactic axes, one row each for x (toward the centre, l = 0), y (l = 90) and z (the north galactic pole). */
const TO_GALACTIC = [
  -0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.4448296300, 0.7469822445,
  -0.8676661490, -0.1980763734, 0.4559837762,
];

/** A small seeded random generator (mulberry32), so that the faint stars are the same every time. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Where faint stars crowd, relative to the sky's average: thin over the poles, thick along the Milky Way and thickest toward the
 * galactic centre. `x`, `y`, `z` is a unit direction in J2000 equatorial axes.
 */
export function starCrowding(x: number, y: number, z: number): number {
  const M = TO_GALACTIC;
  const gx = M[0] * x + M[1] * y + M[2] * z, gy = M[3] * x + M[4] * y + M[5] * z, gz = M[6] * x + M[7] * y + M[8] * z;
  const b = Math.asin(Math.max(-1, Math.min(1, gz))) * 180 / Math.PI, l = Math.atan2(gy, gx) * 180 / Math.PI;
  return 0.25 + 3.5 * Math.exp(-(b * b) / (2 * 9 * 9)) + 2 * Math.exp(-(l * l) / (2 * 40 * 40) - (b * b) / (2 * 14 * 14));
}
/** The most `starCrowding` can be (for rejection sampling). */
const CROWDING_MAX = 5.8;

/**
 * Stars too faint for the catalogue in public/data/sky/stars.bin (which stops near magnitude 6.5), made up: `count` of them from
 * magnitude 6.5 to 9.3 (three times as many for each magnitude fainter, as in the real sky), thickest along the Milky Way. They are
 * not real stars' places, but at this brightness nobody can tell, and they give the band its grain. Same shape as `readStars`.
 */
export function faintStars(count: number, seed = 20260101): ReturnType<typeof readStars> {
  const random = seeded(seed), direction = new Float32Array(count * 3), magnitude = new Float32Array(count), colour = new Float32Array(count);
  const slope = 0.45, lo = Math.pow(10, slope * 6.5), hi = Math.pow(10, slope * 9.3);
  for (let i = 0; i < count; i++) {
    let x = 0, y = 0, z = 1;
    for (let tries = 0; tries < 200; tries++) {
      z = 2 * random() - 1;
      const phi = 2 * Math.PI * random(), ring = Math.sqrt(1 - z * z);
      x = ring * Math.cos(phi);
      y = ring * Math.sin(phi);
      if (random() * CROWDING_MAX < starCrowding(x, y, z)) break;
    }
    direction.set([x, y, z], i * 3);
    magnitude[i] = Math.log10(lo + random() * (hi - lo)) / slope;
    // Mostly orange and white dwarfs, as faint stars are.
    colour[i] = 0.2 + 1.0 * random() * random();
  }
  return { direction, magnitude, colour, count };
}

/**
 * How bright a star's core is, in linear light, from its magnitude: about 30 per cent less for each magnitude
 * (gentler than the true 2.5 times a magnitude, so that the faintest stars still show on a screen and the brightest do not clip all alike).
 */
export function starCore(magnitude: number): number {
  return Math.min(1, 1.1 * Math.pow(10, -0.16 * magnitude));
}

/**
 * The catalogued stars (and the made-up faint ones, if `faint` is given) as one batch of points, turned by `air.skyTurn`'s inverse:
 * add it to the dome, which follows the camera. Each is a point well under a pixel across (a small Gaussian), with the brightness
 * set by its magnitude; the brightest also get a soft bloom that grows with brightness, so that Sirius and Vega look brighter
 * than a 4th magnitude star and not merely bigger.
 */
export function createStars(air: Atmosphere, stars: ReturnType<typeof readStars>, faint?: ReturnType<typeof readStars>) {
  const total = stars.count + (faint?.count ?? 0);
  const geometry = new THREE.BufferGeometry();
  const position = new Float32Array(total * 3), mags = new Float32Array(total), rgb = new Float32Array(total * 3);
  position.set(stars.direction, 0);
  mags.set(stars.magnitude, 0);
  for (let i = 0; i < stars.count; i++) rgb.set(starColour(stars.colour[i]), i * 3);
  if (faint) {
    position.set(faint.direction, stars.count * 3);
    mags.set(faint.magnitude, stars.count);
    for (let i = 0; i < faint.count; i++) rgb.set(starColour(faint.colour[i]), (stars.count + i) * 3);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('tint', new THREE.BufferAttribute(rgb, 3));
  geometry.setAttribute('mag', new THREE.BufferAttribute(mags, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
  const material = new THREE.ShaderMaterial({
    uniforms: { turn: { value: new THREE.Matrix3() }, starShow: air.starShow, starScale: air.starScale, dull: air.dull, moonDir: air.moonDir, moonLit: air.moonLit },
    // Drawn on the far plane like the dome, so that land, cloud and the aircraft cover them.
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 tint;
      attribute float mag;
      uniform mat3 turn;
      uniform float starShow, starScale, dull, moonLit;
      uniform vec3 moonDir;
      varying vec3 vTint;
      varying vec3 vLevel;
      varying float vSize;
      void main() {
        vec3 d = turn * position;
        // Low stars are dimmed by the thick air along the way; the moon's glare takes some of the rest.
        float horizon = smoothstep(0.0, 0.2, d.y) * (0.35 + 0.65 * smoothstep(0.05, 0.4, d.y));
        float moon = 1.0 - 0.8 * moonLit * smoothstep(0.0, 0.35, moonDir.y) * (0.4 + 0.6 * smoothstep(0.9, 0.2, dot(d, moonDir)));
        float seen = starShow * (1.0 - dull) * horizon * moon;
        // x: the core, a point under a pixel across; y: the bloom round the bright ones; z: the bloom's radius in pixels.
        float core = min(1.0, 1.1 * pow(10.0, -0.16 * mag));
        float glare = max(pow(10.0, -0.4 * (mag - 1.0)), 0.0);
        float bloom = min(0.35, 0.05 * glare);
        float radius = min(16.0, 2.5 + 5.0 * sqrt(glare)) * starScale;
        vLevel = vec3(core, bloom, radius) * vec3(seen, seen, 1.0);
        vTint = tint;
        vSize = max(4.0 * starScale, bloom > 0.002 ? 2.0 * radius : 0.0);
        gl_PointSize = vSize;
        gl_Position = (projectionMatrix * modelViewMatrix * vec4(d * 900.0, 1.0)).xyww;
      }`,
    fragmentShader: `
      varying vec3 vTint;
      varying vec3 vLevel;
      varying float vSize;
      uniform float starScale;
      void main() {
        if (vLevel.x <= 0.0) discard;
        float r = length(gl_PointCoord - 0.5) * vSize;
        float sigma = 0.62 * starScale;
        float core = exp(-r * r / (2.0 * sigma * sigma)) * vLevel.x;
        float s = vLevel.z * 0.34;
        float bloom = vLevel.y > 0.0 ? exp(-r * r / (2.0 * s * s)) * vLevel.y : 0.0;
        gl_FragColor = vec4(vTint * (core + bloom), 1.0);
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
