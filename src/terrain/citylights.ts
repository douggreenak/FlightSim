import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import { LAMP_CELL, lampsAlong, type Road } from './roads';

const SHOW_NM = 30, PER_FRAME = 4;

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
        // A lamp never shrinks to nothing; far off it only dims.
        float shimmer = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float other = fract(shimmer * 91.7 + 0.37);
        // Lamps differ in size and in colour (sodium, mercury, LED), so that a far street is not a row of identical dots.
        gl_PointSize = clamp(4800.0 / far, 1.7, 13.0) * (0.75 + 0.5 * other) * pixels;
        vec3 colour = mix(vec3(1.0, 0.82, 0.55), vec3(1.0, 0.56, 0.16), major);
        colour = mix(colour, vec3(0.86, 0.93, 1.0), 0.35 * step(0.82, other) * (1.0 - major));
        // Far off the air makes each light waver, a little and out of step with its neighbours.
        float distant = smoothstep(4000.0, 14000.0, far);
        float waver = 1.0 - distant * 0.3 * (0.5 + 0.5 * sin(time * (1.5 + 5.0 * other) + shimmer * 60.0));
        // Far off, a thousand lamps fall on a few dots of the screen: each must give less.
        float thinned = mix(1.0, 0.3, smoothstep(1500.0, 18000.0, far));
        float haze = exp(-pow(far / reach, 2.0) * 3.0);
        vColour = colour * night * haze * thinned * (0.35 + 0.65 * shimmer) * mix(0.6, 0.85, major) * waver;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      varying vec3 vColour;
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float glow = smoothstep(1.0, 0.0, r);
        gl_FragColor = vec4(vColour * glow * (0.3 + glow), 1.0);
        #include <colorspace_fragment>
      }
    `,
  });

  function clear() {
    for (const cell of cells) cell.points?.geometry.dispose();
    for (const cell of cells) cell.points = undefined;
    group.clear();
  }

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
      for (const [key, data] of lampsAlong(roads)) {
        const [i, j] = key.split(',').map(Number);
        cells.push({ data, centre: { lat: (i + 0.5) * LAMP_CELL, lon: (j + 0.5) * LAMP_CELL * 2 } });
      }
    },
    /** For a new flight, whose positions are measured from a new origin. */
    clear,
    /** `dark` is 0 by day to 1 at night; `visibility` is in metres. */
    update(at: LatLon, dark: number, visibility: number, pixelRatio: number) {
      group.visible = dark > 0.02;
      if (!group.visible) return;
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
