import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';
import { noiseTexture } from './terrain/noise';

/** How far below the top sheet the hollows of an overcast lie, in metres. */
const RELIEF = 200;
/** How many different puff pictures there are. */
const VARIANTS = 8;
const CELL = 2600, REACH = 9, SPAN = (2 * REACH + 1) * CELL;

/** Eight ragged puffs side by side: the shade in red, the shape in alpha. */
function puffs() {
  const side = 256, c = document.createElement('canvas');
  c.width = side * VARIANTS;
  c.height = side;
  const g = c.getContext('2d')!, image = g.createImageData(side * VARIANTS, side);
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hash = (x: number, y: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const noise = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), u = (x - i) ** 2 * (3 - 2 * (x - i)), v = (y - j) ** 2 * (3 - 2 * (y - j));
    const top = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
    return top + (hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u - top) * v;
  };
  for (let k = 0; k < VARIANTS; k++) {
    // A heap of rounded lobes, whose edges noise then breaks up.
    const lobes = Array.from({ length: 11 }, () => ({ x: (random() - 0.5) * 0.95, y: (random() - 0.5) * 0.8, r: 0.22 + random() * 0.26 }));
    for (let py = 0; py < side; py++) {
      for (let px = 0; px < side; px++) {
        const x = (px / side) * 2 - 1, y = (py / side) * 2 - 1;
        const wx = x + (noise(px / 23 + k * 17, py / 23) - 0.5) * 0.24, wy = y + (noise(px / 23, py / 23 + k * 29) - 0.5) * 0.24;
        let dense = 0;
        for (const l of lobes) dense = Math.max(dense, 1 - Math.hypot(wx - l.x, wy - l.y) / (l.r * 1.25));
        const wisp = noise(px / 9 + k * 5, py / 9) * 0.6 + noise(px / 4, py / 4 + k * 3) * 0.4;
        const edge = Math.max(0, 1 - Math.hypot(x, y)) * 4;
        const alpha = Math.max(0, Math.min(1, (dense * 1.9 + (wisp - 0.55) * 0.55) * Math.min(1, edge)));
        // Each lobe is lit from above.
        const at = (py * side * VARIANTS + k * side + px) * 4;
        image.data[at] = image.data[at + 1] = image.data[at + 2] = Math.round(255 * Math.max(0.55, Math.min(1, 0.86 - y * 0.22 + (wisp - 0.5) * 0.2)));
        image.data[at + 3] = Math.round(255 * alpha);
      }
    }
  }
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

interface Puff { x: number; y: number; z: number; size: number; kind: number; lift: number; dx: number; dz: number; /** Width relative to height, negative when turned round. */ stretch: number }
export interface Heap { x: number; z: number; wide: number; puffs: Puff[] }

/** The cloud of a grid cell, if it has one at this cover. The same cloud is always in the same place. */
export function heap(i: number, j: number, cover: number, second = false): Heap | null {
  let seed = Math.abs((i * 73856093) ^ (j * 19349663) ^ (second ? 83492791 : 0)) % 2147483646 + 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 3; k++) random();
  if (random() > cover) return null;
  // Mostly small ones, with the occasional tower.
  const grown = random() ** 2, wide = 420 + grown * 1100, tall = wide * (0.28 + grown * 0.42);
  const x = (i + random() * 0.6) * CELL, z = (j + random() * 0.6) * CELL;
  const list: Puff[] = [], count = 22 + Math.round(grown * 26);
  for (let k = 0; k < count; k++) {
    const out = Math.sqrt(random()), turn = random() * Math.PI * 2;
    // Higher puffs keep toward the middle, so that the top is domed.
    const lift = random() ** 1.4 * (1 - out * 0.75);
    const size = wide * (0.52 - out * 0.2 - lift * 0.1) * (0.75 + random() * 0.5);
    const dx = Math.cos(turn) * out * wide * 0.66, dz = Math.sin(turn) * out * wide * 0.66;
    list.push({ x: x + dx, y: size * 0.24 + lift * tall, z: z + dz, size, kind: Math.floor(random() * VARIANTS), stretch: (0.85 + random() * 0.4) * (random() < 0.5 ? -1 : 1), lift: (size * 0.24 + lift * tall) / tall, dx: dx / wide, dz: dz / wide });
  }
  return { x, z, wide, puffs: list };
}

/** Fair-weather cumulus on a grid that travels with the aircraft, casting shadows on the ground. */
export function createCumulus(air: Atmosphere) {
  const uniforms = {
    map: { value: puffs() }, base: { value: 0 }, eye: { value: new THREE.Vector3() },
    sunDir: air.sunDir, sunColor: air.sunColor, horizon: air.horizon, daylight: air.daylight,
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
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec2 vPart;
      varying float vFade;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 middle = centre + vec3(0.0, base, 0.0);
        vWorld = middle + (right * position.x * abs(puff.w) + up * position.y * 0.82) * puff.x;
        vUv = vec2((mix(1.0 - uv.x, uv.x, step(0.0, puff.w)) + puff.y) * ${(1 / VARIANTS).toFixed(4)}, uv.y);
        float toward = dot(normalize(vec3(side.x, puff.z - 0.4, side.y) + 0.001), sunDir);
        vPart = vec2(puff.z + position.y * 0.3, toward);
        float away = distance(eye, middle);
        // Fade where the grid ends, and before flying through a puff's flat picture.
        vFade = (1.0 - smoothstep(${(SPAN * 0.32).toFixed(1)}, ${(SPAN * 0.47).toFixed(1)}, away)) * smoothstep(puff.x * 0.12, puff.x * 0.55, away);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D map;
      uniform float base, daylight;
      uniform vec3 eye, sunColor, horizon;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec2 vPart;
      varying float vFade;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec4 tex = texture2D(map, vUv);
        // Cumulus have flat bottoms, where the rising air starts to condense.
        float alpha = tex.a * vFade * smoothstep(base - 25.0, base + 70.0, vWorld.y);
        if (alpha < 0.01) discard;
        float high = clamp(vPart.x, 0.0, 1.0);
        float lit = clamp(0.25 + 0.55 * high + 0.4 * vPart.y, 0.0, 1.0);
        vec3 shadowed = mix(vec3(0.30, 0.35, 0.44), horizon, 0.25);
        vec3 bright = mix(vec3(1.0), sunColor, 0.6) * 0.98;
        vec3 colour = mix(shadowed, bright, lit) * mix(0.82, 1.0, (tex.r - 0.55) / 0.45) * max(daylight, 0.07);
        float away = distance(eye, vWorld);
        colour = mix(colour, horizon, smoothstep(5000.0, ${(SPAN * 0.47).toFixed(1)}, away) * 0.75);
        gl_FragColor = vec4(colour, alpha * 0.93);
        #include <colorspace_fragment>
      }`,
  });
  const quad = new THREE.PlaneGeometry(1, 1);
  let mesh: THREE.Mesh | null = null;
  const group = new THREE.Group();

  // Where cloud stands between the ground and the sun, painted from above.
  const shadows = document.createElement('canvas');
  shadows.width = shadows.height = 1024;
  const shadowMap = new THREE.CanvasTexture(shadows);
  shadowMap.flipY = false;
  air.cloudMap.value = shadowMap;

  let cover = 0, cell = '', list: (Puff & { sun?: number })[] = [];
  const sorted = new THREE.Vector3(Infinity, 0, 0);

  function clear() {
    cell = '';
    sorted.x = Infinity;
    air.cloudShade.value = 0;
  }

  /** Gathers the clouds around a cell and paints their shadows. */
  function gather(ci: number, cj: number) {
    const heaps: Heap[] = [];
    for (let i = ci - REACH; i <= ci + REACH; i++) {
      for (let j = cj - REACH; j <= cj + REACH; j++) {
        // Up to two heaps to a cell: more than one cell's worth of sky is then cloud at the same cover.
        for (const second of [false, true]) {
          const h = heap(i, j, cover * 0.6, second);
          if (h) heaps.push(h);
        }
      }
    }
    list = heaps.flatMap(h => h.puffs);
    mesh?.geometry.dispose();
    group.clear();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    for (const [name, size] of [['centre', 3], ['puff', 4], ['side', 2]] as const) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(list.length * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    geometry.instanceCount = list.length;
    mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    group.add(mesh);

    const x0 = (ci - REACH) * CELL, z0 = (cj - REACH) * CELL, scale = shadows.width / SPAN;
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
    sorted.x = Infinity;
  }

  /** Far puffs are drawn first, so that near ones lie over them. */
  function sort(at: THREE.Vector3, baseM: number) {
    if (!mesh) return;
    sorted.copy(at);
    const far = (p: Puff) => (p.x - at.x) ** 2 + (p.y + baseM - at.y) ** 2 + (p.z - at.z) ** 2;
    const order = list.map((p, i) => [far(p), i] as const).sort((a, b) => b[0] - a[0]);
    const geometry = mesh.geometry as THREE.InstancedBufferGeometry;
    const centre = geometry.getAttribute('centre'), puff = geometry.getAttribute('puff'), side = geometry.getAttribute('side');
    order.forEach(([, i], k) => {
      const p = list[i];
      centre.setXYZ(k, p.x, p.y, p.z);
      puff.setXYZW(k, p.size, p.kind, p.lift, p.stretch);
      side.setXY(k, p.dx, p.dz);
    });
    centre.needsUpdate = puff.needsUpdate = side.needsUpdate = true;
  }

  return {
    group,
    set(value: number) {
      if (value !== cover) clear();
      cover = value;
    },
    clear,
    update(at: THREE.Vector3, baseM: number) {
      group.visible = cover > 0;
      if (!group.visible) {
        air.cloudShade.value = 0;
        return;
      }
      const ci = Math.floor(at.x / CELL), cj = Math.floor(at.z / CELL);
      if (`${ci},${cj}` !== cell) {
        cell = `${ci},${cj}`;
        gather(ci, cj);
      }
      uniforms.base.value = baseM;
      uniforms.eye.value.copy(at);
      air.cloudBase.value = baseM;
      air.cloudShade.value = 1;
      if (at.distanceTo(sorted) > 150) sort(at, baseM);
    },
  };
}

/** An overcast, seen as a sea of billows from above and a grey ceiling from below. */
export function createOvercast(air: Atmosphere) {
  const uniforms = {
    noise: { value: noiseTexture() }, sunDir: air.sunDir, sunColor: air.sunColor, horizon: air.horizon,
    daylight: air.daylight, cover: { value: 1 },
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
      uniform vec3 sunDir, sunColor, horizon;
      uniform float daylight, cover;
      varying vec3 vWorld;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      // How high the cloud top billows at a place, 0 to 1.
      float billow(vec2 p) {
        return texture2D(noise, p / 21000.0).r * 0.55 + texture2D(noise, p.yx / 6100.0 + 0.37).r * 0.3
          + texture2D(noise, p / 1700.0 + 0.71).r * 0.15;
      }
      // The same, without the fine detail, to march rays over.
      float swell(vec2 p) {
        return (texture2D(noise, p / 21000.0).r * 0.55 + texture2D(noise, p.yx / 6100.0 + 0.37).r * 0.3) / 0.85;
      }
      const float RELIEF = ${RELIEF.toFixed(1)};
      void main() {
        #include <logdepthbuf_fragment>
        vec2 p = vWorld.xz;
        float away = distance(cameraPosition, vWorld);
        vec3 colour;
        float h = billow(p);
        if (cameraPosition.y > vWorld.y) {
          // From above the sheet is the roof of a slab: the tops lie up to RELIEF below it, so that
          // a billow hides what is behind it. Slide each point along the view ray to where it meets the tops.
          float near = 1.0 - smoothstep(9000.0, 38000.0, away);
          vec3 ray = (vWorld - cameraPosition) / away;
          vec2 slide = ray.xz / max(-ray.y, 0.25) * RELIEF * near;
          vec2 q = p;
          for (int i = 0; i < 4; i++) q = p + slide * (1.0 - swell(q));
          p = q;
          h = billow(p);
          float step = 220.0;
          vec3 n = normalize(vec3((h - billow(p + vec2(step, 0.0))) * 4200.0, step, (h - billow(p + vec2(0.0, step))) * 4200.0));
          n = normalize(mix(vec3(0.0, 1.0, 0.0), n, mix(0.35, 1.0, near)));
          // Cloud between a point and the sun puts it in shadow: check a few steps toward the sun.
          float lit = 1.0;
          float hollow = RELIEF * (swell(p) - 1.0);
          for (int i = 1; i <= 4; i++) {
            float d = float(i) * 350.0;
            float ahead = RELIEF * (swell(p + sunDir.xz * d) - 1.0);
            float ray3 = hollow + sunDir.y * d;
            lit = min(lit, 1.0 - smoothstep(-8.0, 30.0, ahead - ray3));
          }
          lit = mix(1.0, lit, near);
          float sunlit = max(dot(n, sunDir), 0.0) * lit;
          // From above: blue-grey hollows and bright sunward slopes.
          colour = vec3(0.30, 0.37, 0.50) + vec3(0.14) * smoothstep(0.3, 0.75, h) + mix(vec3(1.0), sunColor, 0.6) * sunlit * 0.6;
        } else {
          // From below: a grey ceiling, darkest where the cloud is thickest.
          colour = vec3(0.62, 0.66, 0.72) - vec3(0.34) * smoothstep(0.32, 0.72, h);
        }
        colour *= max(daylight, 0.1);
        // Far off the deck brightens toward the haze at the horizon.
        colour = mix(colour, horizon, smoothstep(9000.0, 55000.0, away));
        float thin = smoothstep(0.34, 0.48, h);
        gl_FragColor = vec4(colour, min(1.0, mix(0.9, 1.0, thin) * smoothstep(0.0, 1.0, cover)));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000).rotateX(-Math.PI / 2), material);
  mesh.visible = false;
  mesh.renderOrder = 1;
  return mesh;
}
