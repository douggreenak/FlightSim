import * as THREE from 'three';
import type { Windscreen } from './windscreenWeather';

/** What the glass layer is told every frame. */
export interface WindscreenView extends Windscreen {
  /** Where the sun is, as a direction in the world, and how much of it reaches the glass (0 in cloud or at night). */
  sun: THREE.Vector3;
  glare: number;
  /** 0 at night to 1 in daylight: ice and snow are lit by what there is. */
  light: number;
  /** Knots: drops are drawn out into streaks and driven up the glass by it. */
  kts: number;
}

/**
 * Gives each piece of glass its own flat coordinates: `pane` in metres across (`x` or `z`, whichever the glass is longer in) and up
 * the glass (`y`), and `edge` from 0 to 1 over the whole piece, for frost and snow to grow in from the rim.
 * A piece is every triangle joined to the others at a corner (to the nearest centimetre) while neighbours bend less than about
 * 70 degrees, so a windscreen bent into two or three flat panes is ONE piece with one continuous set of coordinates: a
 * coverage or noise pattern drawn from them has no seam where the flat panes meet. Glass that lies nearly flat is measured on its two longest sides.
 */
export function panes(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source.clone();
  const at = geometry.getAttribute('position');
  const triangles = at.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const normals = Array.from({ length: triangles }, (_, t) => {
    a.fromBufferAttribute(at, t * 3);
    b.fromBufferAttribute(at, t * 3 + 1).sub(a);
    c.fromBufferAttribute(at, t * 3 + 2).sub(a);
    return b.clone().cross(c).normalize();
  });
  const parent = Array.from({ length: triangles }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const corners = new Map<string, number[]>();
  for (let i = 0; i < at.count; i++) {
    const key = `${Math.round(at.getX(i) * 100)},${Math.round(at.getY(i) * 100)},${Math.round(at.getZ(i) * 100)}`;
    const list = corners.get(key) ?? [];
    list.push(Math.floor(i / 3));
    corners.set(key, list);
  }
  for (const list of corners.values()) {
    for (let i = 1; i < list.length; i++) {
      if (Math.abs(normals[list[0]].dot(normals[list[i]])) > 0.34) parent[find(list[i])] = find(list[0]);
    }
  }
  const box = new Map<number, THREE.Box3>();
  for (let i = 0; i < at.count; i++) {
    const root = find(Math.floor(i / 3));
    let bounds = box.get(root);
    if (!bounds) box.set(root, bounds = new THREE.Box3());
    bounds.expandByPoint(a.fromBufferAttribute(at, i));
  }
  const pane = new Float32Array(at.count * 2), edge = new Float32Array(at.count * 2), span = new Float32Array(at.count * 2);
  const axes = new Map<number, { a: number; b: number; min: number[]; size: number[] }>();
  for (const [root, bounds] of box) {
    const size = bounds.getSize(new THREE.Vector3()).toArray();
    // Across: x or z, whichever is longer; up: y, unless the glass lies flat (then its two longest sides).
    const across = size[0] >= size[2] ? 0 : 2;
    const upright = size[1] >= 0.12 * Math.max(size[0], size[2]);
    const order = [0, 1, 2].sort((x, y) => size[y] - size[x]).slice(0, 2);
    const [p, q] = upright ? [across, 1] : order.includes(0) ? [0, order.find(i => i !== 0)!] : order.sort((x, y) => x - y);
    axes.set(root, { a: p, b: q, min: bounds.min.toArray(), size });
  }
  for (let i = 0; i < at.count; i++) {
    const { a: u, b: v, min, size } = axes.get(find(Math.floor(i / 3)))!;
    const point = a.fromBufferAttribute(at, i).toArray();
    pane.set([point[u], point[v]], i * 2);
    edge.set([(point[u] - min[u]) / Math.max(size[u], 1e-4), (point[v] - min[v]) / Math.max(size[v], 1e-4)], i * 2);
    span.set([size[u], size[v]], i * 2);
  }
  geometry.setAttribute('pane', new THREE.BufferAttribute(pane, 2));
  geometry.setAttribute('edge', new THREE.BufferAttribute(edge, 2));
  geometry.setAttribute('span', new THREE.BufferAttribute(span, 2));
  return geometry;
}

// The renderer uses a logarithmic depth buffer, so both shaders must write log depth like every other material
// or the depth test rejects the layer wherever it overlaps terrain, clouds or cockpit parts.
const VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 pane;
attribute vec2 edge;
attribute vec2 span;
varying vec2 vPane;
varying vec2 vEdge;
varying vec2 vSpan;
varying vec3 vWorld;
varying vec3 vLocal;
varying float vSide;
void main() {
  vPane = pane;
  vEdge = edge;
  vSpan = span;
  vLocal = position;
  // How upright and side-on the glass stands: 1 for a door window, little for the raked windscreen.
  vSide = abs(normalize(mat3(modelMatrix) * normal).x);
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  #include <logdepthbuf_vertex>
}`;

// Drops, snow, frost and dirt drawn on the glass in its own flat coordinates, so that they stay put as the head moves.
const FRAGMENT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float rain;
uniform float snow;
uniform float ice;
uniform float dirt;
uniform float kts;
uniform float glare;
uniform float light;
uniform float time;
uniform vec3 sunDir;
varying vec2 vPane;
varying vec2 vEdge;
varying vec2 vSpan;
varying vec3 vWorld;
varying vec3 vLocal;

float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
// Noise in the cockpit's own 3D coordinates: continuous across the panes, which each have a flat system of their own.
float noise3(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
varying float vSide;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p) { float h = hash(p); return vec2(h, hash(p + h * 17.0)); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return 0.5 * noise(p) + 0.25 * noise(p * 2.03 + 7.1) + 0.125 * noise(p * 4.1 + 3.7) + 0.0625 * noise(p * 8.3 + 1.3); }

// One layer of drops: rgb is the light they throw, a how much they hide. 'size' is the cell in metres.
vec4 drops(vec2 p, float size, float amount, float streak, float seed) {
  vec2 cell = floor(p / size), f = fract(p / size);
  vec2 h = hash2(cell + seed), g = hash2(cell + seed + 31.7);
  if (h.x > amount) return vec4(0.0);
  vec2 centre = 0.3 + 0.4 * g;
  float r = (0.16 + 0.2 * h.y) * (0.45 + 0.55 * amount);
  vec2 d = f - centre;
  // Blown drops are stretched along the glass, and leave a thin trail below them.
  d.y /= 1.0 + streak * (0.5 + h.y);
  float inside = smoothstep(r, r * 0.8, length(d));
  vec2 n = d / r;
  float lens = sqrt(max(0.0, 1.0 - dot(n, n)));
  vec3 nrm = normalize(vec3(n, lens + 0.25));
  float shine = pow(max(dot(nrm, normalize(vec3(-0.3, 0.6, 0.75))), 0.0), 18.0);
  float rim = smoothstep(0.55, 1.0, length(n));
  // A drop is a little lens: it turns the world upside down, so it is bright low down (the sky it gathers) and dark high up
  // and at its rim, with a small hard highlight. Without that dark edge a drop vanishes against the sky.
  vec3 refr = mix(vec3(0.05, 0.065, 0.08), vec3(0.78, 0.86, 0.95) * (0.3 + 0.7 * light), smoothstep(-0.5, 0.7, -n.y));
  vec3 colour = mix(refr, vec3(0.03, 0.035, 0.04), rim * 0.55) + vec3(shine) * 1.4;
  float a = inside * (0.42 + 0.4 * rim + 0.3 * shine);
  float trail = streak > 0.05 ? smoothstep(0.03, 0.0, abs(f.x - centre.x)) * step(f.y, centre.y) * smoothstep(0.0, 0.25, centre.y - f.y) * (1.0 - smoothstep(0.1, 0.6, (centre.y - f.y) / (0.1 + streak * 0.2))) * 0.07 : 0.0;
  return vec4(colour * a + vec3(trail) * 0.5, a + trail);
}

// One layer of wet flakes: snow that has landed on the glass and is half melted. Each is a soft, slightly irregular blob, pale in the middle
// (still ice), with a dark wet rim that lets the cabin's dim light through; rgb is the light they throw, a how much they hide.
vec4 flakes(vec2 p, float size, float amount, float seed) {
  vec2 cell = floor(p / size), f = fract(p / size);
  vec2 h = hash2(cell + seed), g = hash2(cell + seed + 31.7);
  if (h.x > amount) return vec4(0.0);
  vec2 d = f - (0.3 + 0.4 * g);
  float r = (0.2 + 0.24 * h.y) * (0.6 + 0.4 * amount);
  // The outline wobbles with the direction, so that no flake is a disc.
  r *= 0.78 + 0.44 * noise(normalize(d + vec2(1e-4)) * 1.7 + h * 9.0);
  float len = length(d);
  float inside = smoothstep(r, r * 0.72, len);
  float core = smoothstep(r * 0.8, 0.0, len);
  vec3 wetRim = vec3(0.42, 0.47, 0.55), ice = vec3(0.95, 0.97, 1.0);
  vec3 colour = mix(wetRim, ice, core) * (0.3 + 0.7 * light);
  float a = inside * (0.45 + 0.5 * core);
  return vec4(colour * a, a);
}

void main() {
  #include <logdepthbuf_fragment>
  vec2 p = vPane;
  vec3 colour = vec3(0.0);
  float alpha = 0.0;
  float wet = max(rain, 0.0);
  float streak = clamp(kts / 160.0, 0.0, 0.55);

  if (wet > 0.01) {
    // Drops creep up the glass in flight and slide down it when parked.
    vec2 q = p + vec2(0.0, -time * (0.004 + 0.02 * streak));
    vec4 a = drops(q, 0.016, wet * 0.7, streak, 1.0);
    vec4 b = drops(q + 0.009, 0.009, wet * 0.8, streak * 0.5, 5.0);
    colour += a.rgb + b.rgb * (1.0 - a.a);
    alpha += a.a + b.a * (1.0 - a.a);
    // A film of water over everything: the sky looks a little less clear.
    alpha += wet * 0.035;
    colour += vec3(0.5, 0.56, 0.62) * wet * 0.035 * light;
  }

  // How far a pane reaches, in metres, from the rate its flat coordinates and its 0 to 1 edge coordinates change over the screen.
  vec2 span = vec2(length(vec2(dFdx(vPane.x), dFdy(vPane.x))) / max(length(vec2(dFdx(vEdge.x), dFdy(vEdge.x))), 1e-5),
                   length(vec2(dFdx(vPane.y), dFdy(vPane.y))) / max(length(vec2(dFdx(vEdge.y), dFdy(vEdge.y))), 1e-5));
  span = clamp(span, 0.05, 3.0);
  // Metres from each of the four edges.
  vec4 toEdge = vec4(vEdge.x * span.x, (1.0 - vEdge.x) * span.x, vEdge.y * span.y, (1.0 - vEdge.y) * span.y);
  float rimX = min(toEdge.x, toEdge.y), rimY = min(toEdge.z, toEdge.w);
  float rimM = min(rimX, rimY);

  if (snow > 0.01) {
    // Snow lies on the glass from the bottom edge and the lower corners up: a soft, even drift with a fine grain, never separate lumps.
    float lowM = toEdge.z;
    float side = min(toEdge.x, toEdge.y);
    // A thin fringe that a side window keeps, not a bank: at most about 9 cm deep, so that a door window is not filled with a white wedge.
    float drift = snow * (0.025 + 0.11 * min(span.y, 0.6));
    float slow = noise3(vLocal * 7.0 + 3.0) * 0.6 + noise3(vLocal * 15.0) * 0.4;
    // The lower corners hold the most.
    float corner = max(0.0, 0.6 * drift - length(vec2(side, lowM))) * 0.8;
    float depth = drift * (0.55 + 0.9 * slow) - lowM + corner;
    // The edge is soft over at least two pixels and a centimetre, not a hard cut that shows the noise as spikes.
    float soft = max(0.02, 2.5 * fwidth(depth));
    float lie = smoothstep(-soft, soft * 2.5, depth);
    // The grain is finer than a pixel near the eye: each octave fades into its average as it gets smaller than two pixels (it was aliased to hard white dots).
    float pxM = length(fwidth(vLocal));
    float grain = mix(0.5, noise3(vLocal * 420.0), 1.0 - smoothstep(0.25, 0.8, pxM * 420.0)) * 0.5
      + mix(0.5, noise3(vLocal * 150.0 + 5.0), 1.0 - smoothstep(0.25, 0.8, pxM * 150.0)) * 0.5;
    float s = lie * clamp(0.45 + 0.55 * smoothstep(0.0, 0.5, depth / max(drift, 0.01)) + (grain - 0.5) * 0.35, 0.0, 0.92);
    vec3 white = mix(vec3(0.74, 0.78, 0.84), vec3(0.95, 0.96, 0.99), grain) * (0.34 + 0.66 * light);
    // The lower part is slush: wetter and greyer than the drift above its edge, with a wavy top, a few tens of millimetres more than the drift.
    // (In metres as well, or a tall pane would fill with it; see the white wedge of #349.)
    float slushTop = drift * (1.5 + 0.9 * slow) + 0.012;
    float slush = (1.0 - smoothstep(slushTop * 0.55, slushTop, lowM + (slow - 0.5) * 0.02)) * clamp(snow * 1.4, 0.0, 1.0);
    vec3 slushColour = mix(vec3(0.46, 0.5, 0.56), vec3(0.72, 0.76, 0.82), grain) * (0.3 + 0.7 * light);
    colour += slushColour * slush * 0.55 * (1.0 - s);
    alpha += slush * 0.55 * (1.0 - s);
    // And above it the view is a little blurred and milky, the way a thin wet film of melting snow scatters what is behind it. (A flat veil:
    // this layer cannot read the picture behind it, so the blur is imitated by a faint haze that fades with height.)
    float veil = (1.0 - smoothstep(slushTop, slushTop * 3.0 + 0.05, lowM)) * clamp(snow * 1.2, 0.0, 1.0);
    colour += vec3(0.62, 0.67, 0.74) * veil * 0.085 * (0.3 + 0.7 * light);
    alpha += veil * 0.085;
    colour += white * s;
    alpha += s;
    // Wet flakes across the whole pane, thicker toward the bottom, in two sizes. They stick, so the pattern does not move.
    float fall = 0.2 + 0.8 * (1.0 - smoothstep(0.0, 0.85, vEdge.y));
    float amount = clamp(snow, 0.0, 1.0) * fall;
    vec2 fq = p;
    vec4 fa = flakes(fq, 0.05, amount * 0.6, 3.0);
    vec4 fb = flakes(fq + 0.021, 0.026, amount * 0.75, 8.0);
    colour += fa.rgb + fb.rgb * (1.0 - fa.a);
    alpha += fa.a + fb.a * (1.0 - fa.a);
  }

  if (ice > 0.01) {
    // Frost grows in from the rim of each pane as fine needles running away from the edge, branching like feathers; a thin
    // whitening lies at the rim, and only a few specks reach further in. The glass stays clear inside.
    bool fromSide = rimX < rimY;
    float g = rimM;
    float along = fromSide ? vPane.y : vPane.x;
    // (Capped in metres as well: the light frost of a parked aircraft is a rim of a few centimetres, seen at a steep angle from the seat it filled the side of the windscreen with a white wedge; heavy icing in cloud still grows in.)
    float reach = min((0.012 + ice * 0.5) * min(span.x, span.y), 0.02 + 0.6 * ice * ice * ice);
    float wander = 0.7 + 0.6 * (noise3(vLocal * 9.0 + 7.0) * 0.6 + noise3(vLocal * 21.0) * 0.4);
    float d = clamp(1.0 - g / (reach * wander), 0.0, 1.0);
    float n1 = noise(vec2(along * 260.0, g * 70.0));
    float n2 = noise(vec2((along + g * 0.9) * 320.0 + 13.0, g * 95.0));
    float n3 = noise(vec2((along - g * 0.9) * 320.0 + 29.0, g * 95.0));
    float needles = 0.35 * n1 + 0.65 * max(n2, n3);
    // Everything finer than a pixel fades to its average (the flecks and grain were hard one and two pixel white dots).
    float pxF = length(fwidth(vLocal));
    float grainy = mix(0.5, noise3(vLocal * 900.0), 1.0 - smoothstep(0.25, 0.8, pxF * 900.0));
    float t = d * 1.35 - (1.0 - needles) * 0.8;
    float soft = max(0.15, 1.5 * fwidth(t));
    float rime = smoothstep(0.0, soft, t);
    float haze = smoothstep(0.35, 1.0, d) * 0.14;
    // Frost is feathery and lets the world through: light frost is no more than two thirds opaque, and the needles, not a sheet, carry most of it.
    float f = clamp(rime * (0.2 + 0.5 * needles + 0.2 * grainy) + haze, 0.0, mix(0.66, 0.88, smoothstep(0.4, 0.9, ice)));
    // Crystal faces catch the light: a few bright flecks.
    vec3 fq = vLocal * 650.0;
    float fleck = step(0.96, hash3(floor(fq))) * (1.0 - smoothstep(0.0, 0.5, length(fract(fq) - 0.5))) * (1.0 - smoothstep(0.3, 0.8, pxF * 650.0)) * rime * 0.5;
    vec3 frost = mix(vec3(0.7, 0.78, 0.88), vec3(0.96, 0.98, 1.0), needles) * (0.24 + 0.76 * light);
    colour += frost * f + vec3(fleck) * (0.4 + 0.6 * light);
    alpha += f + fleck * 0.4;
  }

  if (dirt > 0.01) {
    // Smears and the odd insect.
    float smear = fbm(p * 9.0 + 4.0);
    float bugs = step(0.997 - 0.004 * dirt, hash(floor(p * 70.0))) * smoothstep(0.3, 0.0, length(fract(p * 70.0) - 0.5));
    float d = dirt * (0.1 * smoothstep(0.35, 0.8, smear) + 0.75 * bugs);
    colour += vec3(0.2, 0.18, 0.14) * d * (0.3 + 0.7 * light);
    alpha += d;
  }

  // Clean glass is not invisible: a faint cool tint, the dash and glareshield mirrored low in each pane, and the sky brighter toward the frame.
  float low = 1.0 - smoothstep(0.0, 0.45, vEdge.y);
  float frame = 1.0 - smoothstep(0.0, 0.1, min(min(vEdge.x, 1.0 - vEdge.x), 1.0 - vEdge.y));
  // The dash mirrored in the glass: a soft band low in each pane with a brighter edge where the glareshield's top ends, broken up by a faint, wide pattern (the instrument faces).
  float dashEdge = exp(-pow((vEdge.y - 0.2) / 0.05, 2.0));
  float dashBand = low * (0.55 + 0.45 * noise3(vec3(vEdge.x * 7.0, vEdge.y * 3.0, 1.7)));
  vec3 sheen = vec3(0.5, 0.49, 0.46) * (dashBand * 0.085 + dashEdge * 0.05) + vec3(0.55, 0.68, 0.8) * frame * 0.05;
  colour += (vec3(0.006, 0.014, 0.02) + sheen) * (0.15 + 0.85 * light);
  // Side windows are tinted a little darker and greener than the windscreen.
  colour += vec3(0.0, 0.003, 0.004) * vSide * (0.15 + 0.85 * light);
  alpha += 0.04 + low * 0.03 + 0.11 * vSide;

  // The sun's light scatters from anything on the glass; a clean pane has only a faint bloom.
  vec3 ray = normalize(vWorld - cameraPosition);
  float c = max(dot(ray, sunDir), 0.0);
  float dirty = 0.45 + 1.6 * dirt + 1.2 * clamp(wet + snow + ice, 0.0, 1.0);
  float bloom = (0.045 * pow(c, 5.0) + 0.1 * pow(c, 16.0) + 0.22 * pow(c, 48.0) + 0.7 * pow(c, 400.0)) * dirty * glare;
  colour += vec3(1.0, 0.93, 0.8) * bloom;
  // A glare streak: the sun's light drawn out along the glass's wipe and scratch marks, a thin diagonal band through the sun's place that shows only with the sun ahead.
  vec3 away = ray - sunDir, right = normalize(cross(ray, vec3(0.0, 1.0, 0.0)) + vec3(1e-5, 0.0, 0.0));
  float dx = dot(away, right), dy = dot(away, cross(right, ray));
  float along = dx * 0.82 + dy * 0.57, across = -dx * 0.57 + dy * 0.82;
  float streakLight = exp(-across * across / 0.0007) * exp(-along * along / 0.12) * 0.075 * glare * (0.5 + 0.5 * min(dirty, 1.6));
  colour += vec3(1.0, 0.94, 0.82) * streakLight;
  bloom += streakLight;

  gl_FragColor = vec4(colour, min(alpha, 1.0));
  if (gl_FragColor.a < 0.002 && bloom < 0.002) discard;
}`;

/**
 * The layer of weather over a cockpit's windows: one material shared by every pane, drawn after the
 * glass. Off on the Low graphics setting, where it costs a full window of extra fill.
 */
export function createWindscreen() {
  const uniforms = {
    rain: { value: 0 }, snow: { value: 0 }, ice: { value: 0 }, dirt: { value: 0 }, kts: { value: 0 }, glare: { value: 0 }, light: { value: 1 },
    time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    // Colour already weighted by its alpha, and extra light on top: the bloom adds without hiding.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const group = new THREE.Group();
  group.visible = false;
  let enabled = true, quiet = true;
  return {
    group, material,
    /** Adds a pane's glass (a mesh geometry in the cockpit's own coordinates) to the layer. */
    add(geometry: THREE.BufferGeometry) {
      const mesh = new THREE.Mesh(panes(geometry), material);
      mesh.renderOrder = 6;
      mesh.frustumCulled = false;
      group.add(mesh);
    },
    /** False on Low graphics. */
    enable(on: boolean) { enabled = on; group.visible = on && !quiet; },
    update(s: WindscreenView) {
      const u = uniforms;
      u.rain.value = s.rain; u.snow.value = s.snow; u.ice.value = s.ice; u.dirt.value = s.dirt;
      u.kts.value = s.kts; u.glare.value = s.glare; u.light.value = s.light;
      u.time.value = (performance.now() / 1000) % 1000;
      u.sunDir.value.copy(s.sun);
      // The glass has a tint and a sheen of its own, so it is drawn whenever the layer is on (never on Low).
      quiet = false;
      group.visible = enabled;
    },
  };
}
