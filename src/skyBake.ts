/**
 * The high thin cloud and the northern lights, drawn into a small picture of the whole sky now and then,
 * not for every pixel of every frame. The dome (atmosphere.ts) reads one texel from it.
 *
 * The picture is the sky seen from straight above: the distance from the middle is the angle from the zenith
 * (the edge is the horizon), the direction from the middle is the compass direction. Red, green and blue
 * hold the aurora (as 0.7 of its light); alpha holds how much high cloud there is.
 * The clouds drift so slowly that it is redrawn every few seconds; the aurora, which ripples, about 12 times a second
 * and only while it is showing.
 */
import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';

const SIZE = 512;

/** Where the dome finds a direction in the picture (GLSL). */
export const BAKE_LOOKUP = /* glsl */ `
  uniform sampler2D skyBake;
  vec4 bakedSky(vec3 d) {
    float hl = length(d.xz);
    vec2 q = hl > 1e-4 ? d.xz / hl : vec2(0.0);
    return texture2D(skyBake, 0.5 + 0.5 * q * (acos(clamp(d.y, 0.0, 1.0)) * 0.63661977));
  }
`;

export function createSkyBake(renderer: THREE.WebGLRenderer, air: Atmosphere) {
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, {
    type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
  });
  const material = new THREE.ShaderMaterial({
    uniforms: air,
    depthTest: false,
    depthWrite: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform float aurora, time, veilCover;
      uniform vec2 veilSeed;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      float layers(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.52; }
        return v;
      }
      void main() {
        vec2 q = (gl_FragCoord.xy / ${SIZE}.0) * 2.0 - 1.0;
        float rr = length(q);
        if (rr >= 1.0) { gl_FragColor = vec4(0.0); return; }
        float theta = rr * 1.5707963, s = sin(theta);
        vec3 d = rr > 1e-4 ? vec3(s * q.x / rr, cos(theta), s * q.y / rr) : vec3(0.0, 1.0, 0.0);
        // Thin high cloud, drawn out by the wind: broad patches with a clear sky between them, in two
        // sets of streaks that lie at different angles. The pattern changes with the date.
        vec2 p = d.xz / (d.y + 0.12) + veilSeed;
        float drift = time * 0.002;
        float patchy = layers(p * 0.32 + vec2(drift * 0.5, 3.0));
        float edge = 0.66 - 0.3 * veilCover;
        float where = smoothstep(edge, edge + 0.2, patchy);
        float veil = 0.0;
        if (where > 0.0) {
          float long1 = layers(p * vec2(0.8, 2.6) + vec2(layers(p * 1.7) * 1.4, drift));
          vec2 r = mat2(0.62, 0.78, -0.78, 0.62) * p;
          float long2 = layers(r * vec2(1.5, 4.2) + vec2(layers(r * 2.3 + 9.0) * 1.1, drift * 1.4 + 5.0));
          float streak = mix(long1, long2, 0.4 * where);
          veil = smoothstep(0.5, 0.85, streak) * mix(0.35, 1.0, where) * where * smoothstep(0.02, 0.22, d.y);
        }
        // The northern lights: folded curtains across the sky, with rays climbing from a sharp green
        // lower edge into red and violet. (The dome fades them to the north and by their strength.)
        vec3 lights = vec3(0.0);
        if (aurora > 0.0 && d.y > 0.0) {
          float bearing = atan(d.x, -d.z);
          for (int i = 0; i < 2; i++) {
            float k = float(i);
            float fold = layers(vec2(bearing * 2.2 + k * 7.0, time * 0.012 + k)) - 0.5;
            float base = 0.14 + k * 0.17 + fold * 0.34 + 0.04 * sin(bearing * 5.0 + time * 0.05);
            float above = d.y - base;
            float curtain = above < 0.0 ? exp(-above * above / 0.0004) : exp(-above / (0.1 - k * 0.03));
            float rays = 0.35 + 0.9 * pow(noise(vec2(bearing * 60.0 + fold * 25.0, time * 0.22 + k * 3.0)), 2.0);
            float clump = smoothstep(0.25, 0.7, layers(vec2(bearing * 1.3 - time * 0.008, k * 3.0)));
            lights += mix(vec3(0.08, 0.85, 0.36), vec3(0.45, 0.12, 0.5), smoothstep(0.02, 0.26, above)) * curtain * rays * clump * (1.0 - 0.45 * k);
          }
        }
        gl_FragColor = vec4(clamp(lights * 0.7, 0.0, 1.0), veil);
      }`,
  });
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  air.skyBake.value = target.texture;
  let last = -1e9, lastSeed = '', lastAurora = 0;
  return {
    texture: target.texture,
    /** Draws the picture again if it has gone stale; `now` in seconds. */
    update(now: number) {
      const seed = `${air.veilSeed.value.x},${air.veilSeed.value.y},${air.veilCover.value}`;
      // The sky dome draws the northern lights itself (src/atmosphere.ts), so only the slow high cloud is kept fresh here.
      const showing = false;
      const every = showing ? 1 / 12 : 4;
      if (seed === lastSeed && now - last < every && (showing || lastAurora === 0)) return;
      lastSeed = seed;
      lastAurora = showing ? 1 : 0;
      last = now;
      const was = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(was);
    },
    /** Forces a redraw at the next update. */
    refresh() { last = -1e9; },
  };
}
