import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';
import { noiseTexture } from './terrain/noise';
import type { CloudAmbient } from './cloudLight';

/** The light on cloud that is not the sun's beam, as uniforms (see cloudLight.ts): shared in form by the heaps and the sheets. */
function ambientUniforms() {
  return {
    cloudTop: { value: new THREE.Vector3(0.01, 0.015, 0.03) }, cloudWarm: { value: new THREE.Vector3() }, cloudUnder: { value: new THREE.Vector3(0.01, 0.012, 0.025) },
    cloudRim: { value: new THREE.Vector3() },
    /** A town's glare on the cloud above it: where (scene x and z, metres), how wide, and how strong (0 by day). */
    town: { value: new THREE.Vector4(0, 0, 10000, 0) },
  };
}
type AmbientUniforms = ReturnType<typeof ambientUniforms>;
const setAmbient = (u: AmbientUniforms, a: CloudAmbient) => {
  u.cloudTop.value.set(...a.top);
  u.cloudUnder.value.set(...a.under);
  u.cloudWarm.value.set(...a.warm);
  u.cloudRim.value.set(...a.rim);
};

/** How far below the top sheet the hollows of an overcast lie, in metres. */
const RELIEF = 200;
/** How many different puff pictures there are. */
export const VARIANTS = 12;
const CELL = 2600, REACH = 9, SPAN = (2 * REACH + 1) * CELL;
/** A puff's picture fades in as its plane lies from this many metres ahead of the eye to 3.5 times that, and is not drawn nearer. */
const NEAR_PLANE = 30;
/** No puff picture is drawn within this many metres of the aircraft, and all of it is drawn beyond this plus the feather (metres). */
export const CRAFT_CLEAR = 30, CRAFT_FEATHER = 90;

/** Pixels along one side of a puff picture. */
const SIDE = 256;

/**
 * Eight ragged puffs side by side, as bytes: the surface's lean in red (left to right) and green (down to up), how
 * thick the puff is in blue (0 at the rim, 255 in the core) and its shape in alpha. Made from the same
 * heap of rounded lobes as before, whose density is also read as a height, so that each puff is a dome.
 * Without `rich` (Low graphics, which light the puffs the plain way) there is only a shade, in red, and no blurring.
 */
export function puffPixels(rich = true): Uint8Array {
  const side = SIDE, wide = side * VARIANTS;
  const out = new Uint8Array(wide * side * 4);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // The same lattice points are asked for over and over, so each is worked out once.
  const lattice = new Float64Array(512 * 512).fill(-1);
  const hash = (x: number, y: number) => {
    const cached = x >= 0 && y >= 0 && x < 512 && y < 512, at = y * 512 + x;
    if (cached && lattice[at] >= 0) return lattice[at];
    const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453, h = v - Math.floor(v);
    if (cached) lattice[at] = h;
    return h;
  };
  const noise = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), u = (x - i) ** 2 * (3 - 2 * (x - i)), v = (y - j) ** 2 * (3 - 2 * (y - j));
    const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
    return top + (hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u - top) * v;
  };
  const alpha = new Float32Array(side * side), blur = new Float32Array(side * side), thick = new Float32Array(side * side), tmp = new Float32Array(side * side);
  /** A box blur, twice over, on a square picture (edges held): close enough to a soft one. Running sums, so the cost does not grow with the radius. */
  const soften = (field: Float32Array, radius: number) => {
    const width = 2 * radius + 1;
    for (let pass = 0; pass < 2; pass++) {
      for (const [from, to, across] of [[field, tmp, true], [tmp, field, false]] as const) {
        const step = across ? 1 : side, line = across ? side : 1;
        for (let n = 0; n < side; n++) {
          const start = n * line, at = (i: number) => from[start + Math.max(0, Math.min(side - 1, i)) * step];
          let total = 0;
          for (let k = -radius; k <= radius; k++) total += at(k);
          for (let i = 0; i < side; i++) {
            to[start + i * step] = total / width;
            total += at(i + radius + 1) - at(i - radius);
          }
        }
      }
    }
  };
  for (let k = 0; k < VARIANTS; k++) {
    // A heap of rounded lobes, whose edges noise then breaks up.
    // Three families of silhouette so that the pictures do not all read as the same ball: round heaps, wide flat spreads with a few small
    // tops, and narrow towers with a cauliflower head (the picture's top is negative y).
    const family = k % 3, count = 9 + Math.floor(random() * 6);
    const lobes = Array.from({ length: count }, (_, n) => {
      if (family === 1) return { x: (random() - 0.5) * 1.1, y: 0.12 + (random() - 0.5) * 0.36 - (n < 3 ? 0.2 : 0), r: 0.17 + random() * 0.2 };
      if (family === 2) return { x: (random() - 0.5) * 0.5, y: 0.45 - (n / count) * 1.0 + (random() - 0.5) * 0.2, r: 0.16 + random() * 0.17 + (n < 4 ? 0.08 : 0) };
      return { x: (random() - 0.5) * 0.95, y: (random() - 0.5) * 0.8, r: 0.22 + random() * 0.26 };
    }).map(l => ({ ...l, reach: 1 / (l.r * 1.25) ** 2 }));
    for (let py = 0; py < side; py++) {
      for (let px = 0; px < side; px++) {
        const x = (px / side) * 2 - 1, y = (py / side) * 2 - 1;
        const wx = x + (noise(px / 23 + k * 17, py / 23) - 0.5) * 0.24, wy = y + (noise(px / 23, py / 23 + k * 29) - 0.5) * 0.24;
        // The nearest lobe, in units of its own radius.
        let near = Infinity;
        for (const l of lobes) near = Math.min(near, ((wx - l.x) ** 2 + (wy - l.y) ** 2) * l.reach);
        const dense = Math.max(0, 1 - Math.sqrt(near));
        const wisp = noise(px / 9 + k * 5, py / 9) * 0.6 + noise(px / 4, py / 4 + k * 3) * 0.4;
        const edge = Math.max(0, 1 - Math.sqrt(x * x + y * y)) * 4;
        const a = Math.max(0, Math.min(1, (dense * 1.9 + (wisp - 0.55) * 0.55) * Math.min(1, edge)));
        const at = py * side + px;
        alpha[at] = a;
        // Lobe tops are high, and the wisps add a little roughness.
        blur[at] = thick[at] = Math.max(0, dense) * 0.8 + a * 0.25 + (wisp - 0.5) * 0.05 * a;
      }
    }
    if (!rich) {
      for (let py = 0; py < side; py++) {
        for (let px = 0; px < side; px++) {
          const at = py * side + px, y = (py / side) * 2 - 1, wisp = noise(px / 9 + k * 5, py / 9) * 0.6 + noise(px / 4, py / 4 + k * 3) * 0.4;
          // Each lobe is lit from above; the picture's top row is the top of the puff.
          const o = ((side - 1 - py) * wide + k * side + px) * 4;
          out[o] = out[o + 1] = out[o + 2] = Math.round(255 * Math.max(0.55, Math.min(1, 0.86 - y * 0.22 + (wisp - 0.5) * 0.2)));
          out[o + 3] = Math.round(255 * alpha[at]);
        }
      }
      continue;
    }
    soften(blur, 4);
    soften(thick, 9);
    for (let py = 0; py < side; py++) {
      for (let px = 0; px < side; px++) {
        const at = py * side + px, left = blur[py * side + Math.max(0, px - 1)], right = blur[py * side + Math.min(side - 1, px + 1)];
        const above = blur[Math.max(0, py - 1) * side + px], below = blur[Math.min(side - 1, py + 1) * side + px];
        // The surface leans away from where it is higher; a lean toward the top of the picture is up.
        let nx = (left - right) * 9, ny = (below - above) * 9;
        const length = Math.sqrt(nx * nx + ny * ny);
        if (length > 0.97) { nx *= 0.97 / length; ny *= 0.97 / length; }
        // The picture's top row is the top of the puff.
        const o = ((side - 1 - py) * wide + k * side + px) * 4;
        out[o] = Math.round(255 * (nx * 0.5 + 0.5));
        out[o + 1] = Math.round(255 * (ny * 0.5 + 0.5));
        out[o + 2] = Math.round(255 * Math.max(0, Math.min(1, thick[at] * 1.9 * Math.min(1, alpha[at] * 3))));
        out[o + 3] = Math.round(255 * alpha[at]);
      }
    }
  }
  return out;
}

/** The puff pictures, made once for every cumulus layer, and only when a cloud is first drawn: the plain ones on Low, the rich ones filled in when a better tier asks. */
let shared: { texture: THREE.DataTexture; rich: boolean } | null = null;
function puffs(rich: boolean) {
  if (shared && (shared.rich || !rich)) return shared.texture;
  const data = puffPixels(rich);
  if (shared) {
    shared.texture.image.data = data;
    shared.texture.needsUpdate = true;
    shared.rich = true;
    return shared.texture;
  }
  const t = new THREE.DataTexture(data, SIDE * VARIANTS, SIDE, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  shared = { texture: t, rich };
  return t;
}

interface Puff {
  x: number; y: number; z: number; size: number; kind: number; lift: number; dx: number; dz: number;
  /** Width relative to height, negative when turned round. */ stretch: number;
  /** Turned in its own plane by this many radians (so the eight pictures do not show the same lobes at the same angle), and how bright, about 1. */
  turn: number; tone: number;
}
export interface Heap { x: number; z: number; wide: number; puffs: Puff[] }

/** Smooth noise over the cloud grid (0 to 1), so that clouds gather in groups with clear sky between, not one to a cell. */
function clumping(x: number, y: number, seed: number) {
  const corner = (i: number, j: number) => {
    const v = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = corner(i, j), b = corner(i + 1, j), c = corner(i, j + 1), d = corner(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** The cloud of a grid cell, if it has one at this cover. The same cloud is always in the same place. */
export function heap(i: number, j: number, cover: number, second = false): Heap | null {
  let seed = Math.abs((i * 73856093) ^ (j * 19349663) ^ (second ? 83492791 : 0)) % 2147483646 + 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 3; k++) random();
  // Clouds gather: a broad patchy noise makes some places thick with them and others nearly clear, at the same average cover.
  const local = cover >= 0.99 ? 1 : Math.min(1, cover * (0.15 + 1.7 * clumping(i / 3.2, j / 3.2, second ? 1 : 0)));
  if (random() > local) return null;
  // Mostly small ones, with the occasional tower. Flat fair-weather heaps spread wide and low; towers are narrow and tall.
  const grown = random() ** 2, shape = random(), flat = shape < 0.32, tower = shape > 0.86 && grown > 0.12;
  const wide = (420 + grown * 1100) * (flat ? 1.3 : tower ? 0.8 : 1), tall = wide * (0.28 + grown * 0.42) * (flat ? 0.5 : tower ? 2.2 : 1);
  const x = (i + random() * 0.6) * CELL, z = (j + random() * 0.6) * CELL;
  const list: Puff[] = [], count = 22 + Math.round(grown * 26) + (tower ? 12 : 0);
  for (let k = 0; k < count; k++) {
    // A few small ragged puffs round the edge; the rest make the heap.
    const scud = random() < 0.12;
    const out = scud ? 0.9 + random() * 0.45 : Math.sqrt(random()), turn = random() * Math.PI * 2;
    // Higher puffs keep toward the middle, so that the top is domed (a tower more steeply).
    const lift = scud ? random() * 0.15 : random() ** (tower ? 1.0 : 1.4) * (1 - out * (tower ? 0.9 : 0.75));
    const size = wide * (scud ? 0.16 + random() * 0.14 : (0.52 - out * 0.2 - lift * 0.1) * (0.7 + random() * 0.6) * (tower ? 0.8 : 1));
    const spread = tower ? 0.5 : 0.66;
    const dx = Math.cos(turn) * out * wide * spread, dz = Math.sin(turn) * out * wide * spread;
    list.push({
      x: x + dx, y: size * 0.24 + lift * tall, z: z + dz, size, kind: Math.floor(random() * VARIANTS),
      stretch: (0.85 + random() * 0.4) * (random() < 0.5 ? -1 : 1), lift: (size * 0.24 + lift * tall) / tall, dx: dx / wide, dz: dz / wide,
      turn: (random() - 0.5) * 0.8, tone: 0.9 + random() * 0.2,
    });
  }
  return { x, z, wide, puffs: list };
}

/**
 * How sunlight and sky light a cloud (GLSL), shared by the heaps and the sheets: a puff scatters light toward the
 * sun (the silver edge, brightest looking at the sun), is darkest in a thick core turned away from it, and takes the
 * colour of the sky for its shade. Given the surface's lean, how thick it is, the way it is seen and where it is.
 */
const LIGHTING = `
  uniform vec3 cloudSun, cloudTop, cloudUnder, cloudWarm, cloudRim;
  uniform vec4 town;
  float hg(float c, float g) { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
  // The glare of a town's lamps on the cloud above it (0 by day): sodium orange, widest straight over the town.
  vec3 townGlare(vec3 at) {
    vec2 d = (at.xz - town.xy) / town.z;
    return vec3(1.0, 0.82, 0.68) * town.w * exp(-dot(d, d));
  }
  // sky: horizon and zenith colours; high: 0 at the base of the cloud to 1 at its top; seen: toward the sun is 1.
  vec3 lightCloud(vec3 n, float thick, float high, float seen, vec3 horizon, vec3 zenith, float daylight, vec3 sunDir, vec3 at) {
    float toSun = dot(n, sunDir);
    float facing = clamp(toSun * 0.5 + 0.5, 0.0, 1.0);
    // Forward scattering (g 0.6) lights a cloud seen against the sun; back scattering (g -0.3) fills the rest, so shade is never black.
    float phase = clamp(mix(hg(seen, -0.3), hg(seen, 0.6), 0.3), 0.4, 2.6);
    // The deeper into the cloud, the more of the sun is lost on the way in; the rim lets it through.
    float beer = exp(-2.2 * thick * (1.0 - facing));
    float powder = 1.0 - exp(-3.0 * thick);
    // A sharp turn from light to shade (not a soft ramp): a lit top and a properly shaded flank.
    float sharp = smoothstep(0.34, 0.86, toSun * 0.5 + 0.5);
    float direct = mix(facing * facing, sharp, 0.65) * beer * mix(0.7, 1.0, powder) * mix(0.65, 1.0, high);
    // Thin edges scatter the sun forward: a rim in the sun's own colour (gold, orange or pink when it is low), strongest on the sun's side and
    // looking toward the sun, and a silver lining on the edges within 30 degrees of it.
    float edge = 1.0 - clamp(thick * 1.25, 0.0, 1.0);
    float lining = smoothstep(0.866, 1.0, seen);
    vec3 pale = mix(vec3(dot(cloudRim, vec3(0.333))), cloudRim, 0.45);
    float backlit = smoothstep(0.5, 0.97, seen);
    vec3 rim = cloudRim * edge * edge * (0.3 * facing + 1.5 * pow(max(seen, 0.0), 3.0)) + pale * lining * pow(edge, 1.2) * 1.7
      + mix(pale, cloudRim, 0.3) * backlit * pow(edge, 1.6) * 1.3;
    // Shade is the light of the sky the surface faces: blue-grey by day, blue-violet in twilight, moonlight at night; the undersides take the
    // warm glow of the bright horizon under the sun, most on the sunward side, and the glare of a town below.
    float up = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 sky = mix(horizon * 0.68, mix(horizon, zenith, 0.6) * 0.86, smoothstep(0.1, 0.9, up)) * mix(1.0, 0.82, thick);
    float sunSide = clamp(dot(normalize(n.xz + 1e-4), normalize(sunDir.xz + 1e-4)) * 0.5 + 0.5, 0.0, 1.0);
    vec3 ambient = mix(cloudUnder + cloudWarm * (0.4 + 1.5 * sunSide), cloudTop, smoothstep(0.05, 0.95, up)) * mix(1.0, 0.72, thick);
    vec3 city = townGlare(at) * (0.008 + 0.045 * (1.0 - up));
    // Light scattered many times inside the cloud reaches every side of it, so that even the side turned from the sun is a pale grey and not charcoal.
    float inner = 0.21 * mix(1.0, 0.65, thick);
    vec3 innerSun = mix(vec3(dot(cloudSun, vec3(0.333))), cloudSun, 0.55);
    // The tops catch the sun whichever way the puff leans: bright domes, whatever the sun's height.
    vec3 tops = cloudSun * (0.26 * smoothstep(0.35, 1.0, n.y) * mix(0.35, 1.0, high) * (1.0 - 0.6 * thick * (1.0 - facing)));
    // Seen against the sun the body of a heap is lit from behind: thin parts glow (light comes through them), thick cores stay grey.
    vec3 through = innerSun * 0.85 * smoothstep(0.1, 0.95, seen) * exp(-1.6 * thick);
    return sky * max(daylight, 0.07) + ambient + city + cloudSun * (direct * phase * 0.95) + tops + innerSun * inner + through + rim;
  }
`;

/**
 * How much of these heaps a point is in, 0 in clear air to 1 deep inside one: a soft sum over the puffs that hold it (each puff is a
 * ball of about 0.42 of its size, thick in the core). The heaps are cut off flat at their base, so nothing below `baseM` (metres) counts.
 */
export function heapDensity(heaps: Heap[], at: { x: number; y: number; z: number }, baseM: number): number {
  let keep = 1;
  for (const h of heaps) {
    const dx = at.x - h.x, dz = at.z - h.z, reach = h.wide * 1.3;
    if (dx * dx + dz * dz > reach * reach) continue;
    for (const p of h.puffs) {
      const r = p.size * 0.42, ex = at.x - p.x, ey = at.y - (p.y + baseM), ez = at.z - p.z, d2 = ex * ex + ey * ey + ez * ez;
      if (d2 >= r * r) continue;
      const t = Math.min(1, Math.max(0, (Math.sqrt(d2) / r - 0.3) / 0.7));
      keep *= 1 - 0.55 * (1 - t * t * (3 - 2 * t));
    }
  }
  return (1 - keep) * Math.min(1, Math.max(0, (at.y - baseM + 5) / 40));
}

/** Fair-weather cumulus on a grid that travels with the aircraft, casting shadows on the ground when asked. */
export function createCumulus(air: Atmosphere, castsShadow = true, squat = 1) {
  const uniforms = {
    map: { value: null as THREE.Texture | null }, base: { value: 0 }, eye: { value: new THREE.Vector3() },
    sunDir: air.sunDir, sunColor: air.sunColor, horizon: air.horizon, zenith: air.zenith, daylight: air.daylight,
    cloudSun: { value: new THREE.Color(1, 1, 1) }, rich: { value: 1 }, bounce: { value: 0 }, ...ambientUniforms(),
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform float base;
      uniform vec3 eye, sunDir;
      attribute vec3 centre;
      attribute vec4 puff; // size, picture, height within the cloud, width and which way round
      attribute vec2 side;
      attribute vec2 extra; // turn in its plane, tone
      varying vec2 vUv;
      varying vec2 vLocal;
      varying vec3 vTurn;
      varying vec3 vWorld;
      varying vec2 vPart;
      varying vec3 vBulk;
      varying float vFade, vFlip;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 middle = centre + vec3(0.0, base, 0.0);
        // The picture is turned a little in its own plane.
        float cs = cos(extra.x), sn = sin(extra.x);
        vec2 turned = vec2(cs * position.x - sn * position.y, sn * position.x + cs * position.y);
        vWorld = middle + (right * turned.x * abs(puff.w) + up * turned.y * 0.82) * puff.x;
        vLocal = vec2(mix(1.0 - uv.x, uv.x, step(0.0, puff.w)), uv.y);
        vTurn = vec3(cs, sn, extra.y);
        vUv = vec2((vLocal.x + puff.y) * ${(1 / VARIANTS).toFixed(6)}, vLocal.y);
        vFlip = step(0.0, puff.w) * 2.0 - 1.0;
        // The heap as a whole is a dome: its flanks face outward, its top faces up.
        vBulk = normalize(vec3(side.x, (puff.z - 0.35) * 1.6, side.y) + 0.001);
        float toward = dot(vBulk, sunDir);
        vPart = vec2(puff.z + position.y * 0.3, toward);
        float away = distance(eye, middle);
        // Fade where the grid ends, and before flying through a puff's flat picture.
        // A puff's flat picture is never drawn close to the eye (it would be a wall in front of the windscreen, or slice the cabin from outside): it
        // thins out by its distance and by how far ahead its plane lies, and is gone well before the aircraft is in it.
        float ahead = -(viewMatrix * vec4(middle, 1.0)).z;
        vFade = (1.0 - smoothstep(${(SPAN * 0.32).toFixed(1)}, ${(SPAN * 0.47).toFixed(1)}, away)) * smoothstep(puff.x * 0.18, puff.x * 0.6, away) * smoothstep(${NEAR_PLANE.toFixed(1)}, ${(NEAR_PLANE * 3.5).toFixed(1)}, ahead);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D map;
      uniform float base, daylight, rich, bounce;
      uniform vec3 eye, sunColor, horizon, zenith, sunDir;
      varying vec2 vUv;
      varying vec2 vLocal;
      varying vec3 vTurn;
      varying vec3 vWorld;
      varying vec2 vPart;
      varying vec3 vBulk;
      varying float vFade, vFlip;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${LIGHTING}
      void main() {
        #include <logdepthbuf_fragment>
        vec4 tex = texture2D(map, vUv);
        float shape = tex.a;
        if (rich > 0.5) {
          // Roughen the rim: another picture, turned and a different size, eats into it where it is thin.
          float k = floor(vUv.x * ${VARIANTS.toFixed(1)}), other = mod(k + 3.0, ${VARIANTS.toFixed(1)});
          vec2 q = vec2(vLocal.y, 1.0 - vLocal.x) * 0.86 + 0.07;
          float bite = texture2D(map, vec2((other + q.x) * ${(1 / VARIANTS).toFixed(6)}, q.y)).a;
          shape = smoothstep(0.0, 1.0, tex.a + (bite - 0.5) * 0.45 * (1.0 - tex.a * tex.a));
        }
        // Cumulus have flat bottoms, where the rising air starts to condense: the heaps are cut off cleanly at the base.
        // No part of a puff's flat picture lies within reach of the aircraft (its cabin and cockpit), wherever the eye is: a hole
        // with a soft edge round the aircraft, so that no chunk of cloud is seen inside it.
        float clearOfCraft = smoothstep(${CRAFT_CLEAR.toFixed(1)}, ${(CRAFT_CLEAR + CRAFT_FEATHER).toFixed(1)}, distance(vWorld, eye));
        // Close up the core of a puff is solid: the sun does not shine through the middle of a heap, only the rim is thin.
        float nearness = 1.0 - smoothstep(1500.0, 7000.0, distance(vWorld, eye));
        shape = min(1.0, shape * (1.0 + 0.6 * nearness * smoothstep(0.35, 0.8, tex.b * step(0.5, rich) + tex.a * step(rich, 0.5))));
        float alpha = shape * vFade * clearOfCraft * smoothstep(base - 4.0, base + 40.0, vWorld.y);
        if (alpha < 0.01) discard;
        float high = clamp(vPart.x, 0.0, 1.0);
        vec3 colour;
        vec3 view = normalize(vWorld - cameraPosition);
        if (rich > 0.5) {
          // The surface of the puff in the picture, turned to face the camera, leaned toward the shape of the whole heap.
          vec2 lean = (tex.rg * 2.0 - 1.0) * vec2(vFlip, 1.0);
          // The picture was turned, so its surface leans the same way round.
          lean = vec2(vTurn.x * lean.x - vTurn.y * lean.y, vTurn.y * lean.x + vTurn.x * lean.y);
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 back = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
          // Seen from above (over a deck, or from a climb past the heap) the tops face the sky as well: lit like tops.
          float fromAbove = smoothstep(-0.02, 0.3, -view.y);
          vec3 n = normalize(right * lean.x + up * lean.y + back * sqrt(max(0.05, 1.0 - dot(lean, lean))) + vBulk * 0.8 + vec3(0.0, 0.55 * fromAbove, 0.0));
          // Cumulus bases are shaded: the heap's underside takes no direct light.
          float underside = smoothstep(0.35, 0.0, high);
          vec3 lit = lightCloud(n, tex.b, high, dot(view, sunDir), horizon, zenith, daylight, sunDir, vWorld);
          // A head standing on a sunlit deck is lit from below too: the deck's light bounces up into its flanks and base.
          lit += bounce * (cloudSun * 0.34 + vec3(0.05)) * (1.0 - 0.55 * smoothstep(0.0, 0.8, n.y)) * (1.0 - 0.5 * high);
          // The base is flat and dark: a hair above it the cloud is still in its own shade (and at dusk it takes the warm glow of the horizon, see lightCloud).
          float baseShade = smoothstep(base + 150.0, base, vWorld.y);
          colour = lit * (1.0 - 0.2 * underside) * (1.0 - 0.1 * baseShade) * vTurn.z;
        } else {
          float lit = clamp(0.25 + 0.55 * high + 0.4 * vPart.y, 0.0, 1.0);
          vec3 shadowed = mix(vec3(0.30, 0.35, 0.44), horizon, 0.25);
          vec3 bright = mix(vec3(1.0), sunColor, 0.6) * 0.98;
          // The cheap sheet: the same dusk and night light, with the sun's own colour only on the rim (never a uniform red).
          colour = (mix(shadowed, bright, lit) * max(daylight, 0.07) + cloudTop * (1.0 - 0.4 * lit) + cloudRim * 0.45 * lit * lit * (1.0 - tex.a * 0.5) + townGlare(vWorld) * 0.1)
            * mix(0.82, 1.0, clamp((tex.r - 0.55) / 0.45, 0.0, 1.0)) * vTurn.z;
        }
        // A soft shoulder instead of a clip: the sunlit tops keep their lobes' shading up to white.
        vec3 over = max(colour - 0.78, 0.0);
        colour = min(colour, vec3(0.78)) + 0.22 * (1.0 - exp(-over * 4.5));
        float away = distance(eye, vWorld);
        // Aerial perspective: far heaps lose contrast and take the horizon's colour (shade first, then the lit side), as the land does.
        float haze = smoothstep(2500.0, ${(SPAN * 0.47).toFixed(1)}, away);
        float dim = dot(colour, vec3(0.333));
        colour = mix(colour, horizon * mix(0.85, 1.05, smoothstep(0.35, 0.95, dim)), haze * 0.82);
        gl_FragColor = vec4(colour, alpha * mix(0.93, 1.0, nearness));
        #include <colorspace_fragment>
      }`,
  });
  const quad = new THREE.PlaneGeometry(1, 1);
  let mesh: THREE.Mesh | null = null;
  const group = new THREE.Group();

  // Where cloud stands between the ground and the sun, painted from above.
  const shadows = document.createElement('canvas');
  shadows.width = shadows.height = castsShadow ? 1024 : 1;
  const shadowMap = new THREE.CanvasTexture(shadows);
  shadowMap.flipY = false;
  if (castsShadow) air.cloudMap.value = shadowMap;

  let cover = 0, cell = '', list: (Puff & { sun?: number })[] = [], heaps: Heap[] = [];
  const sorted = new THREE.Vector3(Infinity, 0, 0);

  function clear() {
    cell = '';
    sorted.x = Infinity;
    if (castsShadow) air.cloudShade.value = 0;
  }

  /** Gathers the clouds around a cell and paints their shadows. */
  function gather(ci: number, cj: number) {
    heaps = [];
    for (let i = ci - REACH; i <= ci + REACH; i++) {
      for (let j = cj - REACH; j <= cj + REACH; j++) {
        // Up to two heaps to a cell: more than one cell's worth of sky is then cloud at the same cover.
        for (const second of [false, true]) {
          const h = heap(i, j, cover * 0.6, second);
          if (h) heaps.push(h);
        }
      }
    }
    // Heads that stand up through a deck are shorter (and keep their width), so that none reaches far above it.
    if (squat < 1) for (const h of heaps) for (const p of h.puffs) p.y *= squat;
    list = heaps.flatMap(h => h.puffs);
    mesh?.geometry.dispose();
    group.clear();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    for (const [name, size] of [['centre', 3], ['puff', 4], ['side', 2], ['extra', 2]] as const) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(list.length * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    geometry.instanceCount = list.length;
    mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    group.add(mesh);

    const x0 = (ci - REACH) * CELL, z0 = (cj - REACH) * CELL, scale = shadows.width / SPAN;
    if (castsShadow) {
      const g = shadows.getContext('2d')!;
      g.fillStyle = '#000';
      g.fillRect(0, 0, shadows.width, shadows.height);
      for (const h of heaps) {
        for (const p of h.puffs) {
          const x = (p.x - x0) * scale, y = (p.z - z0) * scale, r = p.size * 0.5 * scale;
          const soft = g.createRadialGradient(x, y, 0, x, y, r);
          soft.addColorStop(0, 'rgba(255,255,255,0.75)');
          soft.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = soft;
          g.fillRect(x - r, y - r, r * 2, r * 2);
        }
      }
      air.cloudArea.value.set(x0, z0, SPAN);
      shadowMap.needsUpdate = true;
    }
    sorted.x = Infinity;
  }

  /** Far puffs are drawn first, so that near ones lie over them. */
  function sort(at: THREE.Vector3, baseM: number) {
    if (!mesh) return;
    sorted.copy(at);
    const far = (p: Puff) => (p.x - at.x) ** 2 + (p.y + baseM - at.y) ** 2 + (p.z - at.z) ** 2;
    const order = list.map((p, i) => [far(p), i] as const).sort((a, b) => b[0] - a[0]);
    const geometry = mesh.geometry as THREE.InstancedBufferGeometry;
    const centre = geometry.getAttribute('centre'), puff = geometry.getAttribute('puff'), side = geometry.getAttribute('side'), extra = geometry.getAttribute('extra');
    order.forEach(([, i], k) => {
      const p = list[i];
      centre.setXYZ(k, p.x, p.y, p.z);
      puff.setXYZW(k, p.size, p.kind, p.lift, p.stretch);
      side.setXY(k, p.dx, p.dz);
      extra.setXY(k, p.turn, p.tone);
    });
    centre.needsUpdate = puff.needsUpdate = side.needsUpdate = extra.needsUpdate = true;
  }

  return {
    group,
    set(value: number) {
      if (value !== cover) clear();
      cover = value;
    },
    clear,
    /**
     * How much of this cloud the point is in, 0 in clear air to 1 deep inside a heap: a soft sum over the puffs that hold it.
     * Flying into a heap the view is filled with its murk (see scene.ts) as the pictures of the puffs thin out round the aircraft, so that the two agree.
     */
    density(at: THREE.Vector3, baseM: number): number { return cover <= 0 ? 0 : heapDensity(heaps, at, baseM); },
    /** A town's glare on the cloud above it at night: where (scene metres), how wide, how strong (0 by day). */
    setTown(x: number, z: number, reach: number, glare: number) { uniforms.town.value.set(x, z, reach, glare); },
    /** How much a sunlit deck lights these heaps from below (0 for ordinary heaps, 1 for heads standing up through a deck). */
    setBounce(value: number) { uniforms.bounce.value = value; },
    /** The sun's light on this cloud, its colour times its strength; and whether to light the puffs fully (not on Low). */
    setLight(colour: THREE.Color, full = true, ambient?: CloudAmbient) {
      uniforms.cloudSun.value.copy(colour);
      if (ambient) setAmbient(uniforms, ambient);
      uniforms.rich.value = full ? 1 : 0;
      // Already drawing: take the rich pictures if this tier wants them.
      if (uniforms.map.value) uniforms.map.value = puffs(full);
    },
    update(at: THREE.Vector3, baseM: number) {
      group.visible = cover > 0;
      if (!group.visible) {
        if (castsShadow) air.cloudShade.value = 0;
        return;
      }
      uniforms.map.value ??= puffs(uniforms.rich.value > 0.5);
      const ci = Math.floor(at.x / CELL), cj = Math.floor(at.z / CELL);
      if (`${ci},${cj}` !== cell) {
        cell = `${ci},${cj}`;
        gather(ci, cj);
      }
      uniforms.base.value = baseM;
      uniforms.eye.value.copy(at);
      if (castsShadow) {
        air.cloudBase.value = baseM;
        air.cloudShade.value = 1;
      }
      if (at.distanceTo(sorted) > 150) sort(at, baseM);
    },
  };
}

/** An overcast, seen as a sea of billows from above and a grey ceiling from below. */
export function createOvercast(air: Atmosphere) {
  const uniforms = {
    noise: { value: noiseTexture() }, sunDir: air.sunDir, sunColor: air.sunColor, horizon: air.horizon,
    daylight: air.daylight, cover: { value: 1 }, cloudSun: { value: new THREE.Color(1, 1, 1) },
    /** How much of the sheet shows, 0 to 1: it melts away as the aircraft comes to it, and turns to the colour of the murk as that thickens. */
    shown: { value: 1 }, murk: { value: 0 },
    /** 1 for the lit, lumpy deck with towers, holes, ragged underside and far edge (Medium and High); 0 for the cheap sheet (Low). */
    rich: { value: 1 },
    ...ambientUniforms(),
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    side: THREE.DoubleSide, forceSinglePass: true,
    depthWrite: false,
    vertexShader: `
      varying vec3 vWorld;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D noise;
      uniform vec3 sunDir, sunColor, horizon, cloudSun, cloudTop, cloudUnder, cloudWarm, cloudRim;
      uniform vec4 town;
      uniform float daylight, cover, shown, murk, rich;
      varying vec3 vWorld;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      float nz(vec2 p) { return texture2D(noise, p).r; }
      // Small rounded lumps and rolls a few hundred metres across, a little stretched (the way the wind runs), as a sheet of cumulus tops has them (0 to 1).
      float lumpAt(vec2 p) { return nz(p * vec2(1.0, 1.7) / 640.0 + 0.19) * 0.65 + nz(p.yx / 230.0 + 0.53) * 0.35; }
      // Cloud-top towers, a few standing above the deck (0 to 1): rare, a kilometre or two across, with steep sides.
      float tower(vec2 p) { return smoothstep(0.55, 0.88, nz(p / 5400.0 + 0.13)) * smoothstep(0.34, 0.74, nz(p.yx / 1900.0 + 0.61)); }
      // How high the cloud top billows at a place, 0 to 1; fine (0 to 1) brings in the small cauliflower lumps, which are only worth drawing near.
      float billow(vec2 p, float fine) {
        // A fourth, very broad pattern (the three smaller ones repeat every 21 km and less) so that the deck does not visibly tile toward the horizon.
        float h = nz(p / 21000.0) * 0.43 + nz(p.yx / 6100.0 + 0.37) * 0.26 + nz(p / 1700.0 + 0.71) * 0.13 + nz(vec2(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6) / 67000.0 + 0.23) * 0.18;
        return h + (lumpAt(p) - 0.5) * 0.2 * fine;
      }
      // The same, without the fine detail, to march rays over.
      float swell(vec2 p) {
        return (nz(p / 21000.0) * 0.55 + nz(p.yx / 6100.0 + 0.37) * 0.3) / 0.85;
      }
      // Far off the repeats of the small pictures would show as a lattice: a broad pattern that is bent by another, so that it repeats nowhere in view.
      float farPattern(vec2 p) {
        vec2 bent = p + (vec2(nz(p / 31000.0 + 0.3), nz(p.yx / 27000.0 + 0.8)) - 0.5) * 16000.0;
        return nz(bent / 9300.0 + 0.5) * 0.55 + nz(vec2(bent.x * 0.35 + bent.y, bent.y * 0.35 - bent.x) / 13500.0) * 0.45;
      }
      // Long rolls of cloud lying across the wind, wavering and broken (0 to 1): the large-scale corrugation of an altocumulus sheet.
      float rolls(vec2 p) {
        float s = dot(p, vec2(0.62, -0.78)) / 2100.0 + (nz(p / 7600.0 + 0.3) - 0.5) * 7.0 + (nz(p.yx / 2600.0 + 0.6) - 0.5) * 1.8;
        return 0.5 + 0.5 * sin(s * 6.2831853);
      }
      // A soft shoulder instead of a clip: values past 0.74 ease toward 1 and keep their differences.
      vec3 shoulder(vec3 c) { vec3 over = max(c - 0.74, 0.0); return min(c, vec3(0.74)) + 0.26 * (1.0 - exp(-over * 3.6)); }
      const float RELIEF = ${RELIEF.toFixed(1)};
      // The heights of the lumps and towers above the deck's own surface, in metres.
      float standing(vec2 p) { return (lumpAt(p) - 0.5) * 95.0 + tower(p) * 330.0; }
      void main() {
        #include <logdepthbuf_fragment>
        vec2 p = vWorld.xz;
        float away = distance(cameraPosition, vWorld);
        float ground = length(vWorld.xz - cameraPosition.xz);
        vec3 colour, glow = vec3(0.0);
        float detail = 1.0 - smoothstep(5000.0, 26000.0, away);
        float farP = rich > 0.5 ? farPattern(p) : 0.5;
        float h = billow(p, detail);
        if (rich > 0.5) h += (farP - 0.5) * 0.2 * smoothstep(6000.0, 26000.0, away) + tower(p) * 0.2 * (1.0 - smoothstep(16000.0, 50000.0, away));
        float holeAt = 0.0;
        float lit = 1.0, lumpShade = 1.0;
        // How low the sun is: 1 when it is near the horizon. Shadows lengthen and the lit side turns warm.
        float lowSun = 1.0 - smoothstep(0.1, 0.62, sunDir.y);
        vec3 warmTint = vec3(1.0);
        if (cameraPosition.y > vWorld.y) {
          // From above the sheet is the roof of a slab: the tops lie up to RELIEF below it, so that
          // a billow hides what is behind it. Slide each point along the view ray to where it meets the tops.
          float near = 1.0 - smoothstep(9000.0, 38000.0, away);
          vec3 ray = (vWorld - cameraPosition) / away;
          vec2 slide = ray.xz / max(-ray.y, 0.25) * RELIEF * near;
          vec2 q = p;
          for (int i = 0; i < 4; i++) q = p + slide * (1.0 - swell(q));
          p = q;
          h = billow(p, detail);
          if (rich > 0.5) h += (farP - 0.5) * 0.2 * smoothstep(6000.0, 26000.0, away) + tower(p) * 0.2 * (1.0 - smoothstep(16000.0, 50000.0, away));
          float step = mix(220.0, 90.0, detail);
          float hx = billow(p + vec2(step, 0.0), detail), hz = billow(p + vec2(0.0, step), detail);
          if (rich > 0.5) { hx += tower(p + vec2(step, 0.0)) * 0.2; hz += tower(p + vec2(0.0, step)) * 0.2; }
          vec3 n = normalize(vec3((h - hx) * 2300.0, step, (h - hz) * 2300.0));
          n = normalize(mix(vec3(0.0, 1.0, 0.0), n, mix(0.35, 1.0, near)));
          // Cloud between a point and the sun puts it in shadow: check a few steps toward the sun.
          float hollow = RELIEF * (swell(p) - 1.0);
          float reach = mix(350.0, 900.0, lowSun);
          for (int i = 1; i <= 4; i++) {
            float d = float(i) * reach;
            float ahead = RELIEF * (swell(p + sunDir.xz * d) - 1.0);
            float ray3 = hollow + sunDir.y * d;
            lit = min(lit, 1.0 - smoothstep(-40.0, 75.0, ahead - ray3));
          }
          lit = mix(1.0, lit, near);
          if (rich > 0.5) {
            // The lumps and towers stand up and throw their own shadows: a few short steps toward the sun over their own heights.
            float nearer = 1.0 - smoothstep(4000.0, 22000.0, away);
            float h0 = standing(p), sy = max(sunDir.y, 0.06), own = 1.0;
            // Six steps out to a kilometre: with the sun low a lump's shadow is long, and it is soft at its edge, not a cut-out.
            for (int i = 1; i <= 6; i++) {
              float d = 22.0 * pow(2.15, float(i - 1));
              // Each step takes a part of the light, so that the shadow's edge is a gradient.
              own *= 1.0 - 0.6 * smoothstep(-20.0, 90.0, standing(p + sunDir.xz / max(length(sunDir.xz), 0.2) * d) - (h0 + sy / max(length(sunDir.xz), 0.2) * d));
            }
            lit *= mix(1.0, mix(0.22, 1.0, smoothstep(0.0, 0.9, own)), nearer);
            // Each lump's own slope: bright on the side turned to the sun, dark on the other, so that the tops read as heaps standing up.
            float sA = standing(p), sX = standing(p + vec2(30.0, 0.0)), sZ = standing(p + vec2(0.0, 30.0));
            vec3 ln = normalize(vec3((sA - sX) / 30.0 * 2.4, 1.0, (sA - sZ) / 30.0 * 2.4));
            lumpShade = mix(1.0, 0.66 + 0.6 * smoothstep(-0.15, 0.85, dot(ln, sunDir) * 1.2 + 0.1), nearer);
            // Gaps in the deck: deep cavities where it is low.
            holeAt = 1.0 - smoothstep(0.2, 0.42, h);
          }
          // Wrapped light: a slope turned a little from the sun is dimmer, not black, so that light runs into shade in a gradient and not in two flat tones.
          float wrap = clamp(dot(n, sunDir) * 0.55 + 0.45, 0.0, 1.0);
          float sunlit = wrap * wrap * lit;
          // From above: blue-grey hollows and bright sunward slopes.
          // The sun's own colour: gold, pink or red when it is low, and still on the tops after the ground has lost it.
          // The hollows are the cloud's own shade, a grey with a little blue (not sky showing through), deeper where the surface is lower; the lumps are lit.
          colour = mix(vec3(0.26, 0.31, 0.39), vec3(0.40, 0.45, 0.53), smoothstep(0.2, 0.55, h)) + vec3(0.14) * smoothstep(0.3, 0.75, h);
          if (rich > 0.5) {
            colour = mix(colour, vec3(0.2, 0.25, 0.34), holeAt * 0.55);
            // Broad patches of brighter and greyer deck, drawn out along the wind, so that the far deck is not one even texture.
            colour *= 0.88 + 0.26 * (farP - 0.5) * 2.0 * smoothstep(4000.0, 20000.0, away);
          }
          // Slopes turned from the sun are shaded and those toward it lit, so that the lumps read as billows and not as a printed pattern.
          colour *= (0.78 + 0.34 * wrap * lit) * lumpShade;
          glow = cloudSun * sunlit * 0.6;
          // With the sun low the lit sides take its warmth, most toward the sun, and the shade goes cool and blue (a long warm-and-cool cue, not a white blur).
          float agree = pow(max(dot(normalize(ray.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0), 2.0);
          warmTint = mix(vec3(1.0), vec3(1.26, 0.93, 0.58), lowSun * clamp(sunlit * 1.4, 0.0, 1.0) * (0.45 + 0.55 * agree));
          warmTint *= mix(vec3(1.0), vec3(0.9, 0.96, 1.08), lowSun * (1.0 - clamp(sunlit * 2.0, 0.0, 1.0)));
          // Looking toward the sun the thin tops glow (forward scattering), and the hollows keep a blue-white light from within.
          float toward = max(dot(ray, sunDir), 0.0);
          glow += cloudSun * pow(toward, 6.0) * 0.32 * (0.35 + 0.65 * smoothstep(0.35, 0.7, h)) * lit;
          glow += vec3(0.05, 0.07, 0.10) * (1.0 - smoothstep(0.3, 0.6, h));
          if (rich > 0.5) {
            // Shade is lit by the sky the surface faces: blue-violet at dusk, moonlight at night. The rim of each lump toward the sun takes its colour.
            glow += cloudTop * (0.7 + 0.5 * (1.0 - lit)) + cloudRim * lit * 0.22 * smoothstep(0.35, 0.75, h) * (0.3 + 0.7 * max(dot(n, sunDir), 0.0));
            glow += vec3(1.0, 0.8, 0.62) * town.w * exp(-dot((vWorld.xz - town.xy) / town.z, (vWorld.xz - town.xy) / town.z)) * 0.01;
          } else glow += cloudTop * 0.8;
        } else {
          // From below: a grey ceiling, darkest where the cloud is thickest.
          // A high sheet is corrugated into long rolls across the wind; they fade into the distance, where the perspective would crowd them.
          // A high sheet is smooth at small scale (its lumps are too far off to read as specks) and broad at large scale: less fine detail, more roll.
          float sheer = rich > 0.5 ? smoothstep(1500.0, 2600.0, vWorld.y) : 0.0;
          if (rich > 0.5) {
            h = billow(p, detail * (1.0 - 0.85 * sheer));
            h += (rolls(p) - 0.5) * mix(0.17, 0.34, sheer) * (1.0 - 0.7 * smoothstep(12000.0, 45000.0, away)) * smoothstep(900.0, 2200.0, vWorld.y);
          }
          colour = vec3(0.60, 0.64, 0.70) - vec3(0.36) * smoothstep(0.28 - 0.12 * sheer, 0.72 + 0.16 * sheer, h);
          // A low ceiling is a dark, heavy base (a high sheet keeps its light).
          if (rich > 0.5) colour *= mix(0.82, 1.0, sheer);
          // With the sun low, the thin places of the ceiling carry its colour.
          glow = cloudSun * 0.16 * (1.0 - smoothstep(0.1, 0.45, sunDir.y)) * (1.0 - smoothstep(0.32, 0.6, h));
          vec3 rayv = (vWorld - cameraPosition) / away;
          if (rich > 0.5) {
            // A ceiling is not one grey: broad brighter and darker areas (thick and thin cloud above), lumpy domes, and ragged scud hanging under it.
            float broad = nz(p / 15000.0 + 0.2) * 0.6 + nz(p.yx / 5200.0 + 0.7) * 0.4;
            colour *= 0.74 + 0.6 * broad;
            float near = (1.0 - smoothstep(7000.0, 24000.0, away)) * (1.0 - 0.8 * sheer);
            float domes = nz(p / 900.0 + 0.31) * 0.55 + nz(p.yx / 330.0 + 0.9) * 0.45;
            colour *= 1.0 + (domes - 0.5) * 0.5 * near;
            // Scud: torn dark wisps in streaks, with brighter gaps of thin cloud between.
            float tear = nz(vec2(p.x * 1.0, p.y * 1.7) / 460.0 + 0.63) * 0.55 + nz(p / 1450.0 + 0.11) * 0.45;
            float scud = smoothstep(0.48, 0.72, tear);
            colour = mix(colour, colour * vec3(0.62, 0.64, 0.7) - 0.02, scud * 0.6 * near);
            colour += vec3(0.07, 0.075, 0.085) * (1.0 - smoothstep(0.3, 0.5, tear)) * near;
            // Brighter on the sun's side: a broad glow toward the sun, and where the sun is low the ceiling on its side takes its warmth.
            float toward = max(dot(rayv, sunDir), 0.0);
            colour *= 1.0 + 0.3 * pow(toward, 2.0);
            glow += cloudSun * pow(toward, 4.0) * 0.26 * (1.0 - smoothstep(0.35, 0.7, h));
            float agree = pow(max(dot(normalize(rayv.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0), 2.0);
            glow += (cloudUnder + cloudWarm * (0.35 + 1.5 * agree)) * (0.6 + 0.4 * (1.0 - smoothstep(0.35, 0.7, h)));
            // A high sheet at sunset: the thin places and the rims of the rolls on the sun's side glow in the sun's own colour, fading to a cool, darker grey-violet away from it.
            float lowB = 1.0 - smoothstep(0.02, 0.3, sunDir.y);
            float rimB = smoothstep(0.55, 0.3, h) * (1.0 - smoothstep(0.2, 0.42, h) * 0.4);
            glow += cloudRim * lowB * (0.25 + 0.75 * agree) * (0.35 + 0.65 * rimB) * 0.4 * smoothstep(900.0, 2200.0, vWorld.y);
            colour *= mix(vec3(1.0), vec3(0.86, 0.9, 1.04), lowB * (1.0 - agree) * 0.8);
            glow += cloudTop * 0.35 + vec3(1.0, 0.8, 0.62) * town.w * exp(-dot((vWorld.xz - town.xy) / town.z, (vWorld.xz - town.xy) / town.z)) * 0.04 * (0.6 + 0.4 * (1.0 - smoothstep(0.35, 0.7, h)));
          } else glow += cloudTop * 0.8;
        }
        colour = colour * max(daylight, 0.1) + glow;
        // From above the sunlit tops are brighter than the screen's white: a soft shoulder keeps the shading of the lumps in them instead of clipping them to a flat white.
        if (rich > 0.5 && cameraPosition.y > vWorld.y) {
          // Tone mapped by brightness (keeping the hue, so a warm top stays warm), then a shoulder on what is left: no posterised flat white.
          colour *= warmTint;
          float L = dot(colour, vec3(0.2126, 0.7152, 0.0722));
          colour = shoulder(colour * ((1.0 - exp(-L * 1.7)) / max(L, 1e-3)));
        } else if (rich > 0.5) {
          // The same from below: by brightness, so that a sheet lit by the low sun stays gold and pink in its brightest parts, not white.
          float L = dot(colour, vec3(0.2126, 0.7152, 0.0722));
          colour = shoulder(colour * ((1.0 - exp(-L * 1.35)) / max(L, 1e-3)));
        }
        else colour = min(colour, vec3(1.0));
        // Far off the deck brightens toward the haze at the horizon, and more the shallower it is seen: the edge of the flat sheet melts into the sky and does not show as a line.
        float seen = abs((vWorld.y - cameraPosition.y) / away);
        float haze = max(smoothstep(9000.0, 55000.0, away), (1.0 - smoothstep(0.0, 0.16, seen)) * 0.8);
        colour = mix(colour, horizon, haze);
        // Coming into the cloud the sheet takes on the colour of the murk that is gathering round the aircraft, so that the two are one.
        colour = mix(colour, horizon, murk);
        float thin = smoothstep(0.34, 0.48, h);
        // A full overcast has no holes: what lies below it never shows through.
        float solid = smoothstep(0.96, 1.0, cover);
        float alpha = min(1.0, mix(mix(0.9, 1.0, thin), 1.0, solid) * smoothstep(0.0, 1.0, cover)) * shown;
        if (rich > 0.5 && cameraPosition.y < vWorld.y) {
          // A high sheet (altocumulus) has soft edges: where it is thin the sky shows through, and the rims of the rolls fade out instead of ending in a hard blotch.
          float sheerA = smoothstep(1500.0, 2600.0, vWorld.y);
          alpha *= mix(1.0, 0.42 + 0.58 * smoothstep(0.26, 0.58, h), sheerA * 0.85);
        }
        if (rich > 0.5) {
          // The edge of the world: the deck does not end in a straight line. It runs out in a ragged, undulating shore at 35 to 58 km, and breaks into gaps
          // before that, so that the horizon under it is not a ruler-straight edge (the band of clear sky under a high overcast at sunset).
          float shore = ground + (nz(vWorld.xz / 16000.0 + 0.4) - 0.5) * 52000.0 + (nz(vWorld.xz / 4300.0 + 0.2) - 0.5) * 16000.0;
          float gaps = smoothstep(0.58, 0.7, nz(vWorld.xz / 7300.0 + 0.55) * 0.6 + nz(vWorld.xz / 2500.0) * 0.4) * smoothstep(16000.0, 36000.0, ground);
          alpha *= (1.0 - smoothstep(30000.0, 50000.0, shore)) * (1.0 - 0.92 * gaps);
          // Where the deck is low the far cavities show as darker, blue shadowed floors.
          colour *= 1.0 - 0.15 * holeAt * detail;
        }
        // A little triangular noise, so that the slow gradients do not band (and the tone curve's steps do not show as posterised blotches).
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) + fract(0.7548776662 * gl_FragCoord.x + 0.5698402910 * gl_FragCoord.y) - 1.0;
        colour += grain * 1.4 / 255.0;
        gl_FragColor = vec4(colour, alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000).rotateX(-Math.PI / 2), material);
  mesh.visible = false;
  mesh.renderOrder = 1;
  return Object.assign(mesh, {
    setLight: (colour: THREE.Color, full = true, ambient?: CloudAmbient) => {
      uniforms.cloudSun.value.copy(colour);
      uniforms.rich.value = full ? 1 : 0;
      if (ambient) setAmbient(uniforms, ambient);
    },
    setTown: (x: number, z: number, reach: number, glare: number) => uniforms.town.value.set(x, z, reach, glare),
    setCover: (value: number) => { uniforms.cover.value = value; },
    /** How much of the sheet shows (0 to 1), and how far the murk has taken its colour (0 to 1). */
    setShown: (shown: number, murk: number) => { uniforms.shown.value = shown; uniforms.murk.value = murk; },
  });
}
