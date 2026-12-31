import * as THREE from 'three';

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
  };
}

export type Atmosphere = ReturnType<typeof createAtmosphere>;

/** Brightness the landing light adds at a point on the ground (GLSL). */
export const BEAM = `
  uniform vec3 lampPos, lampDir;
  uniform float lamp;
  float beam(vec3 at) {
    vec3 d = at - lampPos;
    float far = length(d);
    return lamp * smoothstep(0.86, 0.985, dot(d / far, lampDir)) * 1.8 / (1.0 + far * far / 45000.0);
  }
`;

/** Lets the landing light show on a material that otherwise ignores lamps. */
export function lampLit<M extends THREE.Material>(material: M, air: Atmosphere): M {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { lampPos: air.lampPos, lampDir: air.lampDir, lamp: air.lamp });
    shader.vertexShader = 'varying vec3 vAt;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = 'varying vec3 vAt;\n' + BEAM + shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n diffuseColor.rgb *= 1.0 + beam(vAt) / max(diffuse.g, 0.08);');
  };
  return material;
}

/** A dome that follows the camera: graded blue, the sun and its glow, and stars at night. */
export function createSkyDome(air: Atmosphere) {
  const material = new THREE.ShaderMaterial({
    uniforms: air,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 sunDir, sunColor, horizon, zenith;
      uniform float daylight, dull, aurora;
      uniform vec3 moonDir;
      uniform float moonLit;
      uniform float time, veilCover;
      uniform vec2 veilSeed;
      varying vec3 vDir;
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
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        vec3 colour = mix(horizon, zenith, pow(up, 0.55));
        float near = max(dot(d, sunDir), 0.0);
        float clear = 1.0 - dull;
        colour += sunColor * clear * (pow(near, 8.0) * 0.12 + pow(near, 200.0) * 0.5);
        // Thin high cloud, drawn out by the wind: broad patches with a clear sky between them, in two
        // sets of streaks that lie at different angles. The pattern changes with the date.
        if (d.y > 0.0) {
          vec2 p = d.xz / (d.y + 0.12) + veilSeed;
          float drift = time * 0.002;
          float patchy = layers(p * 0.32 + vec2(drift * 0.5, 3.0));
          float edge = 0.66 - 0.3 * veilCover;
          float where = smoothstep(edge, edge + 0.2, patchy);
          float long1 = layers(p * vec2(0.8, 2.6) + vec2(layers(p * 1.7) * 1.4, drift));
          vec2 r = mat2(0.62, 0.78, -0.78, 0.62) * p;
          float long2 = layers(r * vec2(1.5, 4.2) + vec2(layers(r * 2.3 + 9.0) * 1.1, drift * 1.4 + 5.0));
          float streak = mix(long1, long2, 0.4 * where);
          float veil = smoothstep(0.5, 0.85, streak) * mix(0.35, 1.0, where) * where * smoothstep(0.02, 0.22, d.y) * clear;
          vec3 lit = mix(horizon * 1.15, sunColor * 1.05, 0.55 * smoothstep(0.1, 0.5, daylight)) * max(daylight, 0.03) + sunColor * pow(near, 6.0) * 0.35 * daylight;
          colour = mix(colour, lit, veil * 0.6);
        }
        // A low sun warms the sky around it, most near the horizon.
        float low = (1.0 - smoothstep(0.0, 0.45, sunDir.y)) * smoothstep(-0.12, 0.0, sunDir.y);
        colour += sunColor * clear * pow(near, 3.0) * low * 0.32 * (1.0 - 0.55 * up);
        // Kept a warm yellow-orange when low, rather than blown out to white.
        colour = mix(colour, sunColor * 2.3, clear * smoothstep(0.99985, 0.99993, near) * step(-0.01, sunDir.y));
        // The moon: a ball lit by the sun, so that it shows the right phase. A touch larger than life.
        float to = dot(d, moonDir);
        if (to > 0.9999 - 0.00003 && moonDir.y > -0.02) {
          vec3 across = (d - moonDir * to) / 0.0105;
          float r = dot(across, across);
          if (r < 1.0) {
            vec3 face = across - moonDir * sqrt(1.0 - r);
            float light = smoothstep(-0.08, 0.15, dot(face, sunDir));
            float seas = 0.8 + 0.2 * smoothstep(0.35, 0.65, layers(across.xy * 2.3 + across.z * 1.7 + 4.0));
            colour = mix(colour, mix(vec3(0.93, 0.92, 0.86), colour + 0.3, daylight * 0.8) * seas, light * (1.0 - smoothstep(0.85, 1.0, r)) * clear * mix(1.0, 0.6, daylight));
          }
        }
        colour += vec3(0.55, 0.6, 0.72) * pow(max(to, 0.0), 1500.0) * 0.12 * moonLit * clear * (1.0 - daylight) * step(0.0, moonDir.y);
        // The northern lights: folded curtains across the northern sky, with rays climbing from a
        // sharp green lower edge into red and violet.
        if (aurora > 0.0 && d.y > 0.0) {
          float bearing = atan(d.x, -d.z), north = smoothstep(-0.25, 0.75, -d.z);
          vec3 lights = vec3(0.0);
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
          colour += lights * aurora * north * clear * smoothstep(0.0, 0.07, d.y) * 0.62;
        }
        vec3 cell = floor(d * 420.0);
        float star = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        // Round points, not the squares of the grid they are drawn from.
        float round = smoothstep(0.55, 0.15, length(fract(d * 420.0) - 0.5));
        colour += vec3(step(0.998, star) * round * up * clear * clamp(0.35 - daylight, 0.0, 0.35) * 5.0);
        gl_FragColor = vec4(colour, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), material);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  return dome;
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
