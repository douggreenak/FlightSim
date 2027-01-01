import * as THREE from 'three';

/** Half the side of the box of mist carried round the camera, in metres. */
const REACH = 260;
const WISPS = 560;
/** Droplets and flecks of cloud streaming past the glass: a small box of its own round the camera (half its side in metres), so that some are always within a few metres. */
const NEAR = 32;
const SPECKS = 300;

/**
 * Soft grey wisps that stream past the aircraft inside cloud. They give the eye something to judge
 * speed and turning by, where plain fog is a single flat colour. Where each one is follows from the
 * camera's place alone, so nothing is stored or moved per frame.
 */
export function createMist() {
  let seed = 23;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.setAttribute('uv', quad.getAttribute('uv'));
  // Home place in the box, then size and how dark the wisp is.
  const total = WISPS + SPECKS;
  const home = new Float32Array(total * 3), look = new Float32Array(total * 4);
  for (let i = 0; i < total; i++) {
    const speck = i >= WISPS, box = speck ? NEAR * 2 : REACH * 2;
    for (let k = 0; k < 3; k++) home[i * 3 + k] = random() * box;
    // A wisp is 60 to 260 m across; a speck is 3 to 25 cm (a droplet, or a fleck torn off the cloud).
    look[i * 4] = speck ? 0.03 + random() ** 2 * 0.22 : 60 + random() ** 2 * 200;
    look[i * 4 + 1] = random();
    look[i * 4 + 2] = random() * Math.PI * 2;
    look[i * 4 + 3] = box;
  }
  geometry.setAttribute('home', new THREE.InstancedBufferAttribute(home, 3));
  geometry.setAttribute('look', new THREE.InstancedBufferAttribute(look, 4));
  geometry.instanceCount = total;

  const uniforms = { camera: { value: new THREE.Vector3() }, tint: { value: new THREE.Color('#c9ced4') }, amount: { value: 0 }, clock: { value: 0 }, sight: { value: 300 }, speed: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform vec3 camera;
      uniform float clock, sight, speed;
      attribute vec3 home;
      attribute vec4 look;
      varying vec2 vUv;
      varying float vFade, vShade, vSpeck;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        float side = look.w, mid = side * 0.5, speck = step(side, ${(NEAR * 2 + 1).toFixed(1)});
        // The air drifts a little, so that wisps move even when the aircraft is still.
        vec3 at = mod(home - camera + vec3(2.5, 0.4, 1.5) * clock, side) - mid;
        float away = length(at);
        vec4 view = viewMatrix * vec4(camera + at, 1.0);
        // Flying fast, the wisps stretch into streaks along the line out from the middle of the view, as the cloud rushes past.
        float rush = clamp(speed / 70.0, 0.0, 1.0);
        vec2 radial = view.xy + vec2(1e-3, 0.0);
        float turn = mix(look.z, atan(radial.y, radial.x), rush);
        vec2 corner = position.xy * look.x;
        view.xy += mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * corner * vec2(1.0 + 3.2 * rush, 0.6 - 0.2 * rush);
        vUv = uv;
        vShade = look.y;
        vSpeck = speck;
        float wisp = smoothstep(7.0, 60.0, away) * (1.0 - smoothstep(${(REACH * 0.55).toFixed(1)}, ${REACH.toFixed(1)}, away)) * (1.0 - smoothstep(sight * 0.3, sight * 0.95, away));
        float fleck = smoothstep(1.6, 4.5, away) * (1.0 - smoothstep(${(NEAR * 0.45).toFixed(1)}, ${NEAR.toFixed(1)}, away));
        vFade = mix(wisp, fleck, speck);
        gl_Position = projectionMatrix * view;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float amount;
      varying vec2 vUv;
      varying float vFade, vShade, vSpeck;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vUv * 2.0 - 1.0);
        float soft = pow(max(1.0 - r, 0.0), 1.6);
        // A speck is a small bright dot with a sharper core.
        soft = mix(soft, pow(max(1.0 - r, 0.0), 0.7), vSpeck);
        float alpha = soft * vFade * amount * mix(0.95, 0.42, vSpeck);
        if (alpha < 0.004) discard;
        // Some are darker grey, some brighter than the fog behind them; droplets catch the light and are brighter than the murk.
        vec3 colour = mix(tint * mix(0.42, 1.04, vShade), tint * 1.3 + 0.06, vSpeck * (0.4 + 0.6 * vShade));
        gl_FragColor = vec4(colour, alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.visible = false;
  let last = 0, clock = 0, lastClock = 0;
  const before = new THREE.Vector3();
  let known = false;
  return {
    object: mesh,
    /** Call every frame: thick is 0 in clear air to 1 deep in cloud; fog is the colour of the murk and sight how far, in metres, one can see in it. */
    update(at: THREE.Vector3, thick: number, fog: THREE.Color, sight: number) {
      const now = performance.now();
      clock += Math.min(0.1, (now - last) / 1000);
      last = now;
      // How fast the camera moves, smoothed: a jump (a new place) is not a speed.
      const moved = known ? at.distanceTo(before) : 0;
      before.copy(at);
      known = true;
      const rate = moved > 400 ? 0 : moved / Math.max(0.016, Math.min(0.1, clock - lastClock));
      lastClock = clock;
      uniforms.speed.value += (rate - uniforms.speed.value) * 0.15;
      mesh.visible = thick > 0.006;
      if (!mesh.visible) return;
      uniforms.camera.value.copy(at);
      uniforms.tint.value.copy(fog);
      uniforms.amount.value = Math.min(1, thick * 1.5);
      uniforms.clock.value = clock;
      uniforms.sight.value = Math.max(40, sight);
    },
  };
}
