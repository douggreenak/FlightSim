import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';

/** Street lamps by cell, as written by tools/import_roads.py. */
export interface StreetLights { cell: number; cells: Record<string, number[]> }

const SHOW_NM = 30, PER_FRAME = 4;

/** The towns after dark: a lamp at each point along their roads, seen from miles away. */
export function createCityLights(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  const cells: { centre: LatLon; data: number[]; south: number; west: number; points?: THREE.Points }[] = [];
  const uniforms = { night: { value: 0 }, pixels: { value: 1 }, reach: { value: 40000 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float night, pixels, reach;
      attribute float major;
      varying vec3 vColour;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        float far = length(seen.xyz);
        gl_Position = projectionMatrix * seen;
        // A lamp never shrinks to nothing; far off it only dims.
        gl_PointSize = clamp(2600.0 / far, 1.7, 8.0) * pixels;
        float shimmer = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
        vec3 colour = mix(vec3(1.0, 0.82, 0.55), vec3(1.0, 0.56, 0.16), major);
        // Far off, a thousand lamps fall on a few dots of the screen: each must give less.
        float thinned = mix(1.0, 0.3, smoothstep(1500.0, 18000.0, far));
        float haze = exp(-pow(far / reach, 2.0) * 3.0);
        vColour = colour * night * haze * thinned * (0.35 + 0.65 * shimmer) * mix(0.6, 0.85, major);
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
      const at = { lat: cell.south + cell.data[i] / 1e5, lon: cell.west + cell.data[i + 1] / 1e5 };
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
    load(data: StreetLights) {
      clear();
      cells.length = 0;
      for (const [key, list] of Object.entries(data.cells)) {
        const [i, j] = key.split(',').map(Number);
        const south = i * data.cell, west = j * data.cell * 2;
        cells.push({ south, west, data: list, centre: { lat: south + data.cell / 2, lon: west + data.cell } });
      }
    },
    /** For a new flight, whose positions are measured from a new origin. */
    clear,
    /** `dark` is 0 by day to 1 at night; `visibility` is in metres. */
    update(at: LatLon, dark: number, visibility: number, pixelRatio: number) {
      group.visible = dark > 0.02;
      if (!group.visible) return;
      uniforms.night.value = dark;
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
