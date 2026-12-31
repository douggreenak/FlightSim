import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/** The exposure the eye settles to: brighter in the dark, as pupils open, and a little less in full day. */
export function exposureFor(daylight: number): number {
  const dark = 1 - Math.max(0.07, Math.min(1, daylight));
  return 0.97 + 0.3 * dark / 0.93;
}

/**
 * Glare for the best graphics only: the sun, the lamps and the stars bloom, and the exposure follows the light
 * (about a stop between noon and the dark of night). The scene is drawn into a half-float picture at no more than
 * 1.5 times the screen's size, with 4 samples for the edges, then lightened, toned and put on the screen.
 * Everything else draws straight to the screen.
 */
export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  let composer: EffectComposer | null = null, bloom: UnrealBloomPass | null = null;
  let wanted = false, exposure = 1, ratio = 0;
  const limit = () => Math.min(renderer.getPixelRatio(), 1.5);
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
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }
  function drop() {
    composer?.dispose();
    bloom?.dispose();
    composer = bloom = null;
    renderer.toneMappingExposure = 1;
    exposure = 1;
  }
  return {
    get enabled() { return wanted; },
    set enabled(value: boolean) {
      wanted = value;
      if (!value) drop();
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
      composer!.render(dt);
    },
  };
}
