import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import { LAMP_CELL, lampsAlong, type Road } from './roads';

const SHOW_NM = 30, PER_FRAME = 4;
/** Soft pools of light on the road under each lamp: within this many nautical miles, at most this many, a radius in metres. */
const POOL_NM = 0.9, POOL_MOST = 2600, POOL_RADIUS = 7, POOL_RENEW_NM = 0.25;

/** The towns after dark: a lamp at each point along their roads, seen from miles away. */
export function createCityLights(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  const cells: { centre: LatLon; data: number[]; points?: THREE.Points }[] = [];
  const uniforms = { night: { value: 0 }, pixels: { value: 1 }, reach: { value: 40000 }, time: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float night, pixels, reach, time;
      attribute float major;
      varying vec3 vColour;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        float far = length(seen.xyz);
        gl_Position = projectionMatrix * seen;
        // A lamp never shrinks to nothing; far off it only dims. Close by it shrinks with the distance too: a street lamp is a small bright point, not a disc.
        float shimmer = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float other = fract(shimmer * 91.7 + 0.37);
        // Every lamp of every road is the same ochre sodium (a little lighter or deeper by lamp, so that a far street is not a row of identical dots).
        gl_PointSize = clamp(1300.0 / far, 1.6, 3.6) * (0.85 + 0.3 * other) * pixels;
        // One warm colour for every lamp (the sodium amber of a street), a few per cent lighter or deeper by lamp.
        vec3 colour = vec3(1.0, 0.64, 0.25) * (0.95 + 0.1 * other);
        // Far off the air makes each light waver, a little and out of step with its neighbours.
        float distant = smoothstep(4000.0, 14000.0, far);
        float waver = 1.0 - distant * 0.3 * (0.5 + 0.5 * sin(time * (1.5 + 5.0 * other) + shimmer * 60.0));
        // Far off, a thousand lamps fall on a few dots of the screen: each must give less.
        float thinned = mix(1.0, 0.3, smoothstep(1500.0, 18000.0, far));
        float haze = exp(-pow(far / reach, 2.0) * 3.0);
        vColour = colour * night * haze * thinned * (0.35 + 0.65 * shimmer) * 0.85 * waver;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColour;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        // A small round point: a bright middle and a short soft edge, no bloom disc.
        float glow = pow(smoothstep(1.0, 0.0, r), 2.0);
        // The core is the lamp itself and stays amber (a lamp seen through haze is never white); only the very middle is lighter.
        vec3 lamp = vColour * glow * (0.3 + glow);
        lamp += vColour * vec3(0.0, 0.12, 0.16) * pow(glow, 5.0);
        gl_FragColor = vec4(lamp, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });

  // The pools are one flat quad a lamp, in one mesh, rebuilt when the aircraft has moved a little: a radial gradient in the lamp's colour, added to the dark road.
  const poolUniforms = { night: uniforms.night, reach: uniforms.reach };
  const poolMaterial = new THREE.ShaderMaterial({
    uniforms: poolUniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float reach;
      attribute vec2 spot;
      varying vec2 vSpot;
      varying float vFade;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        float far = length(seen.xyz);
        gl_Position = projectionMatrix * seen;
        vSpot = spot;
        // Close lamps have a pool; beyond a kilometre the points alone stand for the street.
        vFade = (1.0 - smoothstep(500.0, 1500.0, far)) * exp(-pow(far / reach, 2.0) * 3.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      uniform float night;
      varying vec2 vSpot;
      varying float vFade;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(vSpot);
        float pool = smoothstep(1.0, 0.0, r);
        pool *= pool * pool;
        // Ochre at the lamp, the light thinning and reddening a little toward the edge.
        vec3 colour = mix(vec3(1.0, 0.5, 0.14), vec3(1.0, 0.66, 0.26), pool);
        gl_FragColor = vec4(colour * pool * 0.13 * night * vFade, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const pools = new THREE.Mesh(new THREE.BufferGeometry(), poolMaterial);
  pools.frustumCulled = false;
  pools.renderOrder = 2;
  let poolsAt: LatLon | null = null, poolsOn = true;

  /** Quads for the lamps near `at`, on the ground (which may still be loading: then it is tried again). */
  function lay(at: LatLon): boolean {
    const near: { lat: number; lon: number }[] = [];
    for (const cell of cells) {
      if (distanceNm(at, cell.centre) > POOL_NM + 2.3) continue;
      for (let i = 0; i < cell.data.length; i += 3) {
        const lat = cell.data[i], lon = cell.data[i + 1];
        if (Math.abs(lat - at.lat) < POOL_NM / 60 && distanceNm(at, { lat, lon }) < POOL_NM) near.push({ lat, lon });
      }
    }
    near.sort((a, b) => distanceNm(at, a) - distanceNm(at, b));
    near.length = Math.min(near.length, POOL_MOST);
    const position = new Float32Array(near.length * 12), spot = new Float32Array(near.length * 8), index = new Uint32Array(near.length * 6);
    for (let n = 0; n < near.length; n++) {
      const ground = heightAt(near[n]);
      if (ground === null) return false;
      const p = local(near[n]);
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      corners.forEach(([x, z], k) => {
        position.set([p.x + x * POOL_RADIUS, p.y + ground + 0.3, p.z + z * POOL_RADIUS], n * 12 + k * 3);
        spot.set([x, z], n * 8 + k * 2);
      });
      index.set([0, 1, 2, 0, 2, 3].map(k => n * 4 + k), n * 6);
    }
    pools.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('spot', new THREE.BufferAttribute(spot, 2));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    pools.geometry = geometry;
    return true;
  }

  function clear() {
    poolsAt = null;
    pools.geometry.dispose();
    pools.geometry = new THREE.BufferGeometry();
    for (const cell of cells) cell.points?.geometry.dispose();
    for (const cell of cells) cell.points = undefined;
    group.clear();
    group.add(pools);
  }

  group.add(pools);

  function build(cell: (typeof cells)[number]): boolean {
    const positions: number[] = [], main: number[] = [];
    for (let i = 0; i < cell.data.length; i += 3) {
      const at = { lat: cell.data[i], lon: cell.data[i + 1] };
      const ground = heightAt(at);
      if (ground === null) return false;
      const p = local(at);
      positions.push(p.x, p.y + ground + 8, p.z);
      main.push(cell.data[i + 2]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('major', new THREE.Float32BufferAttribute(main, 1));
    cell.points = new THREE.Points(geometry, material);
    group.add(cell.points);
    return true;
  }

  return {
    group,
    load(roads: Road[]) {
      clear();
      cells.length = 0;
      poolsAt = null;
      for (const [key, data] of lampsAlong(roads)) {
        const [i, j] = key.split(',').map(Number);
        cells.push({ data, centre: { lat: (i + 0.5) * LAMP_CELL, lon: (j + 0.5) * LAMP_CELL * 2 } });
      }
    },
    /** The pools of light on the road are not drawn on Low graphics, which keeps the lamp points only. */
    setPools(on: boolean) {
      poolsOn = on;
      pools.visible = on;
      if (!on) poolsAt = null;
    },
    /** For a new flight, whose positions are measured from a new origin. */
    clear,
    /** `dark` is 0 by day to 1 at night; `visibility` is in metres. */
    update(at: LatLon, dark: number, visibility: number, pixelRatio: number) {
      group.visible = dark > 0.02;
      if (!group.visible) return;
      pools.visible = poolsOn;
      if (poolsOn && (!poolsAt || distanceNm(poolsAt, at) > POOL_RENEW_NM) && lay(at)) poolsAt = { lat: at.lat, lon: at.lon };
      uniforms.night.value = dark;
      uniforms.time.value = (performance.now() / 1000) % 1000;
      uniforms.pixels.value = pixelRatio;
      uniforms.reach.value = Math.min(visibility, 60000);
      let built = 0;
      for (const cell of cells) {
        if (distanceNm(at, cell.centre) > SHOW_NM) {
          if (cell.points) {
            group.remove(cell.points);
            cell.points.geometry.dispose();
            cell.points = undefined;
          }
        } else if (!cell.points && built < PER_FRAME && build(cell)) built++;
      }
    },
  };
}
