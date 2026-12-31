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
 * Gives each pane of a glass mesh its own flat coordinates: `pane` in metres across the two longest
 * sides (the second runs up the glass), and `edge` from 0 to 1 over the pane, for frost to grow in from the rim.
 * A pane is a run of connected triangles that face much the same way, so a curved or bent windscreen is a few panes.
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
  // Triangles that share a corner (to the nearest centimetre) and face within about 25 degrees of each other are one pane.
  const corners = new Map<string, number[]>();
  for (let i = 0; i < at.count; i++) {
    const key = `${Math.round(at.getX(i) * 100)},${Math.round(at.getY(i) * 100)},${Math.round(at.getZ(i) * 100)}`;
    const list = corners.get(key) ?? [];
    list.push(Math.floor(i / 3));
    corners.set(key, list);
  }
  for (const list of corners.values()) {
    for (let i = 1; i < list.length; i++) {
      if (Math.abs(normals[list[0]].dot(normals[list[i]])) > 0.9) parent[find(list[i])] = find(list[0]);
    }
  }
  const box = new Map<number, THREE.Box3>();
  for (let i = 0; i < at.count; i++) {
    const root = find(Math.floor(i / 3));
    let bounds = box.get(root);
    if (!bounds) box.set(root, bounds = new THREE.Box3());
    bounds.expandByPoint(a.fromBufferAttribute(at, i));
  }
  const pane = new Float32Array(at.count * 2), edge = new Float32Array(at.count * 2);
  const axes = new Map<number, { a: number; b: number; min: number[]; size: number[] }>();
  for (const [root, bounds] of box) {
    const size = bounds.getSize(new THREE.Vector3()).toArray();
    const order = [0, 1, 2].sort((x, y) => size[y] - size[x]).slice(0, 2);
    // The horizontal one first; the other runs up the glass.
    const [p, q] = order.includes(0) ? [0, order.find(i => i !== 0)!] : order.sort((x, y) => x - y);
    axes.set(root, { a: p, b: q, min: bounds.min.toArray(), size });
  }
  for (let i = 0; i < at.count; i++) {
    const { a: u, b: v, min, size } = axes.get(find(Math.floor(i / 3)))!;
    const point = a.fromBufferAttribute(at, i).toArray();
    pane.set([point[u], point[v]], i * 2);
    edge.set([(point[u] - min[u]) / Math.max(size[u], 1e-4), (point[v] - min[v]) / Math.max(size[v], 1e-4)], i * 2);
  }
  geometry.setAttribute('pane', new THREE.BufferAttribute(pane, 2));
  geometry.setAttribute('edge', new THREE.BufferAttribute(edge, 2));
  return geometry;
}

// The renderer uses a logarithmic depth buffer, so both shaders must write log depth like every other material
// or the depth test rejects the layer wherever it overlaps terrain, clouds or cockpit parts.
const VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec2 pane;
attribute vec2 edge;
varying vec2 vPane;
varying vec2 vEdge;
varying vec3 vWorld;
void main() {
  vPane = pane;
  vEdge = edge;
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
varying vec3 vWorld;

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

  if (snow > 0.01) {
    // Wet snow in clumps, thickest low on the glass.
    float clumps = fbm(p * 70.0 + 11.0) * 0.7 + fbm(p * 230.0) * 0.3;
    float low = 1.0 - smoothstep(0.0, 0.8, vEdge.y);
    float edge = 0.72 - snow * 0.42 - low * 0.12;
    float s = smoothstep(edge, edge + 0.2, clumps);
    vec3 white = vec3(0.9, 0.93, 0.98) * (0.1 + 0.9 * light);
    colour += white * s * 0.8;
    alpha += s * 0.8;
  }

  if (ice > 0.01) {
    // Frost grows in from the rim of each pane, in feathery crystals.
    float rim = min(min(vEdge.x, 1.0 - vEdge.x), min(vEdge.y, 1.0 - vEdge.y));
    float crystals = fbm(p * 70.0) * 0.6 + fbm(p * 22.0 + vec2(3.0, 9.0)) * 0.4;
    float cover = ice * 2.3 - rim * 2.2 - 0.12 + (crystals - 0.5) * 0.9;
    float f = smoothstep(0.0, 0.3, cover);
    vec3 frost = mix(vec3(0.72, 0.8, 0.9), vec3(0.95, 0.97, 1.0), crystals) * (0.12 + 0.88 * light);
    colour += frost * f * 0.78;
    alpha += f * 0.78;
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
  vec3 sheen = vec3(0.5, 0.49, 0.46) * low * 0.07 + vec3(0.55, 0.68, 0.8) * frame * 0.04;
  colour += (vec3(0.006, 0.014, 0.02) + sheen) * (0.15 + 0.85 * light);
  alpha += 0.04 + low * 0.03;

  // The sun's light scatters from anything on the glass; a clean pane has only a faint bloom.
  vec3 ray = normalize(vWorld - cameraPosition);
  float c = max(dot(ray, sunDir), 0.0);
  float dirty = 0.25 + 1.6 * dirt + 1.2 * clamp(wet + snow + ice, 0.0, 1.0);
  float bloom = (0.035 * pow(c, 5.0) + 0.2 * pow(c, 48.0) + 0.6 * pow(c, 400.0)) * dirty * glare;
  colour += vec3(1.0, 0.93, 0.8) * bloom;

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
