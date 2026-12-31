import * as THREE from 'three';
import { alpenglow, shadowSun } from '../sky';

/** The layer the terrain tiles are on, besides the main one: the sun's camera sees only these (no trees, buildings or sky). */
export const TERRAIN_LAYER = 3;
const EARTH_RADIUS_M = 6371000;

/**
 * How high the ground must stand to still be in the sun when the sun is below the horizon at sea level
 * (the Earth's shadow reaches up the mountains as the sun sinks), counting the bending of light by the air. Metres.
 */
export function earthShadowHeight(elevation: number): number {
  const below = -(elevation + 0.55);
  if (below <= 0) return 0;
  return EARTH_RADIUS_M * (1 / Math.cos((below * Math.PI) / 180) - 1);
}

/**
 * How much of the sun reaches a point past the ridges around it, 0 to 1: a ray toward the sun, measured against the
 * ground along the way. `heightAt` gives the ground height at east and south metres, null where it is not known.
 */
export function sunReaches(heightAt: (x: number, z: number) => number | null, x: number, y: number, z: number, toward: [number, number], tanElevation: number,
  reachM = 40000): number {
  let worst = Infinity;
  // Steps grow with distance: close ridges matter more, and far ones are only seen as shapes.
  for (let d = 60; d < reachM; d *= 1.08) {
    const ground = heightAt(x + toward[0] * d, z + toward[1] * d);
    if (ground === null) continue;
    worst = Math.min(worst, y + d * tanElevation - ground);
  }
  // In the sun while no ground stands within 10 m of the ray; shaded once a ridge stands 60 m over it.
  return worst === Infinity ? 1 : Math.max(0, Math.min(1, (worst + 60) / 50));
}

/**
 * Sun shadows for the terrain alone: mountains shade the valleys, and after sunset the summits still catch the light.
 * The terrain tiles are drawn, depth only, from the sun into two squares of one picture: a near one with fine
 * detail around the aircraft and a far one reaching out to the horizon. Tiles read it, the scenery does not.
 */
export function createSunShadow() {
  const NEAR = 4500, FAR = 48000, REACH = 90000;
  let size = 1024;
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, colorWrite: false,
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
  });
  let target: THREE.WebGLRenderTarget | null = null;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2 * REACH);
  camera.layers.set(TERRAIN_LAYER);
  const uniforms = {
    sunShadowMap: { value: null as THREE.Texture | null },
    sunShadowNear: { value: new THREE.Matrix4() },
    sunShadowFar: { value: new THREE.Matrix4() },
    /** Metres a texel covers in the near and far squares, the depth range in metres, and the size of one square in texels. */
    sunShadowInfo: { value: new THREE.Vector4(1, 1, 2 * REACH, 1024) },
    /** 0 when the pass is off, up to 1; fades out as the sun climbs and the shadows matter less. */
    sunShadowOn: { value: 0 },
    shadowDir: { value: new THREE.Vector3(0, 1, 0) },
    /** Height above which the ground still sees the sun, after it has set below the horizon; and how much glow there is. */
    earthShadow: { value: 0 },
    alpenglow: { value: 0 },
  };
  let wanted = true;
  const last = { dir: new THREE.Vector3(), at: new THREE.Vector3(Infinity, 0, 0), revision: -1, drawn: 0 };

  function allocate() {
    target?.dispose();
    const depth = new THREE.DepthTexture(size * 2, size);
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    target = new THREE.WebGLRenderTarget(size * 2, size, { depthTexture: depth, format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: true, generateMipmaps: false });
    uniforms.sunShadowMap.value = depth;
    uniforms.sunShadowInfo.value.w = size;
    last.revision = -1;
    last.at.set(Infinity, 0, 0);
  }

  /** Points the camera down the sun's rays over a square of terrain around a place, its centre held to the texel grid. */
  function frame(centre: THREE.Vector3, dir: THREE.Vector3, half: number, out: THREE.Matrix4) {
    const forward = dir.clone().negate();
    const side = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const up = new THREE.Vector3().crossVectors(side, forward).normalize();
    const texel = (2 * half) / size, c = centre.clone();
    for (const axis of [side, up]) {
      const d = c.dot(axis);
      c.addScaledVector(axis, Math.round(d / texel) * texel - d);
    }
    camera.left = -half;
    camera.right = half;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
    camera.up.set(0, 1, 0);
    camera.position.copy(c).addScaledVector(dir, REACH);
    camera.lookAt(c);
    camera.updateMatrixWorld(true);
    out.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    return texel;
  }

  return {
    uniforms,
    /** Slower computers go without. */
    set enabled(value: boolean) { wanted = value; },
    /** Bigger squares of picture, for the best graphics. */
    set resolution(value: number) {
      if (value !== size) {
        size = value;
        if (target) allocate();
      }
    },
    get size() { return size; },
    /**
     * Call each frame, after the terrain is updated. `at` is the ground under the aircraft, `revision` changes when the tiles
     * shown do, `dull` is 1 under overcast, `elevation` the sun's real height in degrees and `sunDir` its direction.
     */
    update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, at: THREE.Vector3, revision: number, dull: number, elevation: number, sunDir: THREE.Vector3) {
      const lifted = shadowSun(elevation);
      // Past about 30 degrees a mountain's shadow is short and the pass is not worth its cost; under cloud there is no sun to shade.
      const fade = 1 - Math.max(0, Math.min(1, (elevation - 22) / 10));
      uniforms.sunShadowOn.value = 0;
      uniforms.alpenglow.value = alpenglow(elevation);
      uniforms.earthShadow.value = earthShadowHeight(elevation);
      if (!wanted || lifted === null || fade <= 0 || dull > 0.9) return;
      const horizontal = Math.hypot(sunDir.x, sunDir.z) || 1, lift = (lifted * Math.PI) / 180;
      const dir = new THREE.Vector3((sunDir.x / horizontal) * Math.cos(lift), Math.sin(lift), (sunDir.z / horizontal) * Math.cos(lift));
      uniforms.shadowDir.value.copy(dir);
      if (!target) allocate();
      // Redone when the sun has moved, the aircraft has gone a fair way, or other tiles are on show; at most every few frames.
      const moved = Math.hypot(at.x - last.at.x, at.z - last.at.z);
      last.drawn++;
      const due = last.dir.dot(dir) < 0.99999 || moved > NEAR * 0.25 || (revision !== last.revision && last.drawn > 12);
      if (due) {
        last.dir.copy(dir);
        last.at.copy(at);
        last.revision = revision;
        last.drawn = 0;
        const previous = { target: renderer.getRenderTarget(), auto: renderer.shadowMap.autoUpdate, background: scene.background, fog: scene.fog, override: scene.overrideMaterial };
        renderer.shadowMap.autoUpdate = false;
        scene.background = null;
        scene.fog = null;
        scene.overrideMaterial = material;
        const draw = (x: number) => {
          target!.viewport.set(x, 0, size, size);
          target!.scissor.set(x, 0, size, size);
          target!.scissorTest = true;
          renderer.setRenderTarget(target);
          renderer.render(scene, camera);
        };
        const nearTexel = frame(at, dir, NEAR, uniforms.sunShadowNear.value);
        draw(0);
        const farTexel = frame(at, dir, FAR, uniforms.sunShadowFar.value);
        draw(size);
        target!.scissorTest = false;
        renderer.setRenderTarget(previous.target);
        renderer.shadowMap.autoUpdate = previous.auto;
        scene.background = previous.background;
        scene.fog = previous.fog;
        scene.overrideMaterial = previous.override;
        uniforms.sunShadowInfo.value.x = nearTexel;
        uniforms.sunShadowInfo.value.y = farTexel;
      }
      uniforms.sunShadowOn.value = fade;
    },
  };
}

/** The GLSL that reads the shadows (see createSunShadow): `terrainSun(point, normal)` is 1 in the sun and 0 in shadow. */
export const SUN_SHADOW_GLSL = `
  uniform sampler2D sunShadowMap;
  uniform mat4 sunShadowNear, sunShadowFar;
  uniform vec4 sunShadowInfo;
  uniform float sunShadowOn, earthShadow, alpenglow;
  uniform vec3 shadowDir;
  // The share of the sun reaching a point as one square of the picture says (x), and how far inside the square it lies (y); -1 outside it.
  vec2 cascadeSun(mat4 m, float left, float texel, vec3 p, vec3 n, float slope) {
    float size = sunShadowInfo.w;
    vec3 c = (m * vec4(p + n * texel, 1.0)).xyz;
    vec2 uv = c.xy * 0.5 + 0.5;
    float inside = min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y));
    if (inside < 2.5 / size) return vec2(1.0, -1.0);
    float z = c.z * 0.5 + 0.5;
    // Tilted faces need more room for the rounding of the picture.
    float bias = (texel * (1.0 + slope) + 2.0) / sunShadowInfo.z;
    vec2 st = uv * size - 0.5, f = fract(st);
    vec2 base = (floor(st) + 0.5) / size;
    float lit = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(float(i - (i / 2) * 2), float(i / 2));
      float seen = texture2D(sunShadowMap, vec2(left + (base.x + o.x / size) * 0.5, base.y + o.y / size)).r;
      float w = (o.x > 0.5 ? f.x : 1.0 - f.x) * (o.y > 0.5 ? f.y : 1.0 - f.y);
      lit += w * step(z - bias, seen);
    }
    return vec2(lit, inside);
  }
  float terrainSun(vec3 p, vec3 n) {
    float k = max(dot(n, shadowDir), 0.05);
    float slope = min(sqrt(1.0 - k * k) / k, 8.0);
    vec2 near = cascadeSun(sunShadowNear, 0.0, sunShadowInfo.x, p, n, slope);
    if (near.y > 0.06) return near.x;
    vec2 far = cascadeSun(sunShadowFar, 0.5, sunShadowInfo.y, p, n, slope);
    // Between the squares, blend over the near one's edge.
    return near.y < 0.0 ? far.x : mix(far.x, near.x, near.y / 0.06);
  }
`;
