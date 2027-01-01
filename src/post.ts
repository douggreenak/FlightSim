import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** The exposure the eye settles to: brighter in the dark, as pupils open, and a little less in full day. */
export function exposureFor(daylight: number): number {
  const dark = 1 - Math.max(0.07, Math.min(1, daylight));
  return 0.97 + 0.3 * dark / 0.93;
}

/**
 * How strong the lens glare is, 0 to 1, for a sun at a place on the screen (-1 to 1 across and up) or behind the camera:
 * full while it is inside the picture, fading out over the margin just beyond the edge, and a little stronger when low.
 */
export function glareStrength(x: number, y: number, behind: boolean, elevationDeg: number): number {
  if (behind || elevationDeg < -1) return 0;
  const edge = Math.max(Math.abs(x), Math.abs(y));
  const inside = 1 - Math.max(0, Math.min(1, (edge - 0.92) / 0.3));
  const low = 1 + 0.5 * (1 - Math.max(0, Math.min(1, elevationDeg / 20)));
  const rising = Math.max(0, Math.min(1, (elevationDeg + 1) / 3));
  return inside * inside * (3 - 2 * inside) * low * rising;
}

/**
 * The lens glare: a soft halo, faint spikes, a ring and a few ghosts along the line through the middle of the
 * picture, added to the light of the sun. How much of the sun's disc is in view is read from the picture itself,
 * in the vertex shader (nine taps, once, not per pixel), so that terrain, cloud and the cockpit's frame cover it properly.
 */
const GLARE = {
  name: 'GlarePass',
  uniforms: { tDiffuse: { value: null as THREE.Texture | null }, sunAt: { value: new THREE.Vector2(0.5, 0.5) }, aspect: { value: 1.6 }, strength: { value: 0 }, tint: { value: new THREE.Color(1, 1, 1) } },
  vertexShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 sunAt;
    uniform float aspect;
    varying vec2 vUv;
    varying float vSeen;
    void main() {
      vUv = uv;
      float seen = 0.0;
      for (int i = 0; i < 9; i++) {
        vec2 o = i == 0 ? vec2(0.0) : 0.0075 * vec2(cos(float(i) * 0.7854), sin(float(i) * 0.7854)) * vec2(1.0 / aspect, 1.0);
        vec2 t = sunAt + o;
        // The sun disc is drawn at four times its colour: only that, not bright cloud or snow, counts.
        vec3 c = textureLod(tDiffuse, clamp(t, 0.0, 1.0), 0.0).rgb;
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        seen += smoothstep(1.4, 2.0, lum) * (t.x >= 0.0 && t.x <= 1.0 && t.y >= 0.0 && t.y <= 1.0 ? 1.0 : 0.0);
      }
      vSeen = seen / 9.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 sunAt;
    uniform float aspect, strength;
    uniform vec3 tint;
    varying vec2 vUv;
    varying float vSeen;
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      float k = strength * vSeen;
      if (k <= 0.001) { gl_FragColor = base; return; }
      vec2 d = (vUv - sunAt) * vec2(aspect, 1.0);
      float r = length(d), a = atan(d.y, d.x);
      // Halo, then faint six-pointed spikes.
      float glow = exp(-r * 7.0) * 0.26 + 0.05 / (1.0 + r * r * 220.0);
      float spikes = pow(abs(cos(a * 3.0 + 0.4)), 80.0) * exp(-r * 6.0) * 0.10;
      vec3 add = tint * (glow + spikes);
      // Ghosts and a ring, on the line from the sun through the middle of the picture.
      vec2 sunC = (sunAt - vec2(0.5)) * vec2(aspect, 1.0);
      vec2 here = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
      float ring = exp(-pow((r - 0.28) / 0.025, 2.0)) * 0.02;
      add += vec3(0.9, 0.95, 1.0) * ring * tint;
      for (int i = 0; i < 3; i++) {
        float f = i == 0 ? 0.55 : i == 1 ? 1.25 : 1.9, size = i == 0 ? 0.07 : i == 1 ? 0.045 : 0.11;
        vec2 centre = sunC * (1.0 - f);
        float g = length(here - centre);
        vec3 hue = i == 0 ? vec3(0.5, 0.8, 1.0) : i == 1 ? vec3(1.0, 0.7, 0.4) : vec3(0.6, 1.0, 0.7);
        add += hue * smoothstep(size, size * 0.55, g) * (0.012 + 0.02 * smoothstep(size * 0.6, size, g)) * tint;
      }
      gl_FragColor = vec4(base.rgb + add * k, base.a);
    }`,
};

/**
 * Glare for the best graphics only: the sun, the lamps and the stars bloom, and the exposure follows the light
 * (about a stop between noon and the dark of night). The scene is drawn into a half-float picture at no more than
 * twice the screen's size, with 4 samples for the edges, then lightened, toned and put on the screen.
 * Everything else draws straight to the screen.
 */
export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  let composer: EffectComposer | null = null, bloom: UnrealBloomPass | null = null, glare: ShaderPass | null = null;
  let wanted = false, exposure = 1, ratio = 0, lean = false;
  let sunUse = { x: 0.5, y: 0.5, strength: 0, tint: new THREE.Color(1, 1, 1), aspect: 1.6 };
  const limit = () => Math.min(renderer.getPixelRatio(), 2);
  function build() {
    const size = renderer.getSize(new THREE.Vector2());
    ratio = limit();
    const target = new THREE.WebGLRenderTarget(size.x * ratio, size.y * ratio, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true, stencilBuffer: true });
    composer = new EffectComposer(renderer, target);
    composer.setPixelRatio(ratio);
    composer.setSize(size.x, size.y);
    composer.addPass(new RenderPass(scene, camera));
    // Only what is far brighter than sunlit white paint (which reaches about 1.3 here) glows: the sun's disc, lamps, stars.
    bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.4, 0.55, 2.0);
    bloom.enabled = !lean;
    composer.addPass(bloom);
    glare = new ShaderPass(GLARE);
    glare.enabled = false;
    composer.addPass(glare);
    composer.addPass(new OutputPass());
  }
  function drop() {
    composer?.dispose();
    bloom?.dispose();
    composer = bloom = glare = null;
    renderer.toneMappingExposure = 1;
    exposure = 1;
  }
  return {
    get enabled() { return wanted; },
    /** The frame-rate watch is shedding: the glow pass is skipped (the picture is toned and encoded as before). */
    set lean(value: boolean) { lean = value; if (bloom) bloom.enabled = !value; },
    set enabled(value: boolean) {
      wanted = value;
      if (!value) drop();
    },
    /**
     * Where the sun is in the picture (0 to 1 across and up), the colour of its light and how strong the glare is (0 for none: the pass is then skipped).
     * Call before `render`.
     */
    setSun(x: number, y: number, strength: number, tint: THREE.Color, aspect: number) {
      sunUse = { x, y, strength, tint, aspect };
    },
    /** The screen changed size. */
    setSize(w: number, h: number) {
      if (composer) {
        composer.setPixelRatio(limit());
        composer.setSize(w, h);
      }
    },
    /** Draws a frame; `daylight` is the ground's brightness, 0.07 at night to 1. */
    render(dt: number, daylight: number) {
      if (!composer) build();
      else if (limit() !== ratio) {
        ratio = limit();
        const size = renderer.getSize(new THREE.Vector2());
        composer.setPixelRatio(ratio);
        composer.setSize(size.x, size.y);
      }
      // Eyes take a couple of seconds to adjust.
      exposure += (exposureFor(daylight) - exposure) * Math.min(1, dt * 1.5);
      renderer.toneMappingExposure = exposure;
      if (glare) {
        glare.enabled = sunUse.strength > 0.002;
        const u = glare.uniforms;
        u.sunAt.value.set(sunUse.x, sunUse.y);
        u.strength.value = sunUse.strength;
        u.aspect.value = sunUse.aspect;
        u.tint.value.copy(sunUse.tint);
      }
      composer!.render(dt);
    },
  };
}
