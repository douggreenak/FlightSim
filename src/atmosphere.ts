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
    time: { value: 0 },
  };
}

export type Atmosphere = ReturnType<typeof createAtmosphere>;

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
      uniform float daylight, dull;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        vec3 colour = mix(horizon, zenith, pow(up, 0.55));
        float near = max(dot(d, sunDir), 0.0);
        float clear = 1.0 - dull;
        colour += sunColor * clear * (pow(near, 8.0) * 0.12 + pow(near, 200.0) * 0.5);
        colour = mix(colour, sunColor * 4.0, clear * smoothstep(0.99985, 0.99993, near) * step(-0.01, sunDir.y));
        vec3 cell = floor(d * 420.0);
        float star = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        colour += vec3(step(0.9985, star) * up * clear * clamp(0.35 - daylight, 0.0, 0.35) * 2.5);
        gl_FragColor = vec4(colour, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), material);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  return dome;
}
