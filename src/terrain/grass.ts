import * as THREE from 'three';
import type { LatLon } from '../nav/geo';

/** Tufts stand this far apart, out to this far from the camera. */
const SPACING_M = 0.7, RADIUS_M = 62, MOVE_M = 8;
const M_PER_DEG = 111320;

export interface Ground {
  /** The aerial picture's colour there (0–255), or null on water, roads, buildings and pavement. */
  coverAt(p: LatLon): [number, number, number] | null;
  heightAt(p: LatLon): number | null;
}

/** How well grass grows on ground of this colour, 0 to 1: greenish, neither black forest nor pale gravel. */
export function grassiness(r: number, g: number, b: number): number {
  const light = 0.299 * r + 0.587 * g + 0.114 * b;
  // Shade in these pictures is nearly teal; pale ground has to be clearly greener, or it is gravel.
  if (light < 15 || light > 165 || g < b * (light > 100 ? 1.1 : 0.94) || g < r * 0.95) return 0;
  return Math.min(1, (light - 15) / 12, (165 - light) / 40);
}

/** The map outlines of a tile as pixels: red marks water. */
export interface Outlines { data: ArrayLike<number>; width: number; height: number }

/** How far from mapped water the ground is drawn as water too, in texels of a 256-pixel mask (see the terrain shader). */
export const SHORE_TEXELS = 3;

/**
 * Whether there is mapped water at a place on a tile (u east, v south, each 0 to 1) or within a few
 * texels of it, in the four directions. The ground shader paints that margin as water where the
 * picture is dark, so no grass may stand in it.
 */
export function nearWater(mapped: Outlines, u: number, v: number, texels = SHORE_TEXELS): boolean {
  const reach = (texels * mapped.width) / 256;
  const x = Math.floor(u * mapped.width), y = Math.floor(v * mapped.height);
  const red = (px: number, py: number) =>
    mapped.data[(Math.max(0, Math.min(mapped.height - 1, Math.round(py))) * mapped.width + Math.max(0, Math.min(mapped.width - 1, Math.round(px)))) * 4] > 60;
  return red(x, y) || red(x + reach, y) || red(x - reach, y) || red(x, y + reach) || red(x, y - reach);
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Soft noise from 0 to 1 over the ground, a few tens of metres across. */
function wander(x: number, z: number, size: number) {
  const gx = x / size, gz = z / size, i = Math.floor(gx), j = Math.floor(gz);
  const u = smoothstep(0, 1, gx - i), v = smoothstep(0, 1, gz - j);
  const top = hash(i, j, 11) * (1 - u) + hash(i + 1, j, 11) * u, bottom = hash(i, j + 1, 11) * (1 - u) + hash(i + 1, j + 1, 11) * u;
  return top * (1 - v) + bottom * v;
}

/**
 * How far into its fade a tuft this far from the camera is, 0 (full grass) to 1 (none): the reach varies from 70 to
 * 100 percent of the radius from place to place, and the fade starts at a third of it.
 */
export function grassFade(dist: number, x: number, z: number): number {
  const reach = (RADIUS_M - MOVE_M) * (0.7 + 0.3 * wander(x, z, 23));
  return smoothstep(0.3 * reach, reach, dist);
}

/** A number from 0 to 1 that stays the same for the same square of ground. */
function hash(i: number, j: number, k: number) {
  const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Blades in a tuft. */
const BLADES = 6;

/**
 * A small clump of blades, one unit tall with its foot at the origin. Each blade is a strip that narrows toward a point
 * and bends outward as it rises (a lower and an upper section, so that it curves instead of leaning like a flat spike),
 * darker at the root and straw-coloured at the tip. Blades fan out from the centre at their own angles, heights and
 * stances, so that a tuft is a loose clump from every side.
 */
export function tuft() {
  const position: number[] = [], colour: number[] = [];
  const quad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) => position.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  for (let k = 0; k < BLADES; k++) {
    const a = k * 2.4 + hash(k, 3, 0) * 0.6, out = 0.15 + 0.55 * hash(k, 1, 0), tall = 0.5 + 0.5 * hash(k, 2, 0);
    // Where it leaves the ground, and the way it leans: its height splits at 0.55 where it starts to curve over.
    const dx = Math.cos(a), dz = Math.sin(a), lean = 0.25 + 0.35 * hash(k, 4, 0);
    const wx = -dz, wz = dx;
    const bx = dx * out * 0.5, bz = dz * out * 0.5;
    const mx = bx + dx * lean * 0.18 * tall, mz = bz + dz * lean * 0.18 * tall, my = tall * 0.55;
    const tx = bx + dx * lean * 0.75 * tall, tz = bz + dz * lean * 0.75 * tall;
    const w0 = 0.12, w1 = 0.085;
    // Lower section: a quad of two triangles; upper section: one triangle to the tip.
    quad(bx - wx * w0, 0, bz - wz * w0, bx + wx * w0, 0, bz + wz * w0, mx + wx * w1, my, mz + wz * w1);
    quad(bx - wx * w0, 0, bz - wz * w0, mx + wx * w1, my, mz + wz * w1, mx - wx * w1, my, mz - wz * w1);
    quad(mx - wx * w1, my, mz - wz * w1, mx + wx * w1, my, mz + wz * w1, tx, tall, tz);
    colour.push(0.7, 0.72, 0.7, 0.7, 0.72, 0.7, 1.05, 1.08, 0.98, 0.7, 0.72, 0.7, 1.05, 1.08, 0.98, 1.05, 1.08, 0.98, 1.05, 1.08, 0.98, 1.05, 1.08, 0.98, 1.8, 1.8, 1.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
  return g;
}

/** Grass standing up round the camera when it is near the ground. */
export function createGrass(local: (p: LatLon) => THREE.Vector3, ground: Ground) {
  const max = Math.ceil((Math.PI * RADIUS_M ** 2) / SPACING_M ** 2);
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.uniforms.reach = { value: RADIUS_M - MOVE_M };
    shader.vertexShader = 'uniform float reach;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      // Sinks away toward the edge, so that there is no line where it stops.
      vec3 foot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      transformed.y *= 1.0 - smoothstep(0.45, 1.0, length(foot.xz - cameraPosition.xz) / reach);
    `);
  };
  const mesh = new THREE.InstancedMesh(tuft(), material, max);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  // Made now, so that the material is compiled with a colour for each tuft.
  mesh.setColorAt(0, new THREE.Color());
  const built = new THREE.Vector3(Infinity, 0, 0);
  let when = 0;

  /** p is where the aircraft is, and `at` the same place in the world. */
  function build(p: LatLon, at: THREE.Vector3, eye: THREE.Vector3) {
    const east = M_PER_DEG * Math.cos((p.lat * Math.PI) / 180);
    const place = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const size = new THREE.Vector3(), spot = new THREE.Vector3(), colour = new THREE.Color();
    const cells = Math.floor(RADIUS_M / SPACING_M);
    const ci = Math.round(eye.x / SPACING_M), cj = Math.round(eye.z / SPACING_M);
    let n = 0;
    for (let j = cj - cells; j <= cj + cells; j++) {
      for (let i = ci - cells; i <= ci + cells; i++) {
        const x = (i + hash(i, j, 1)) * SPACING_M, z = (j + hash(i, j, 2)) * SPACING_M;
        const dist = Math.sqrt((x - eye.x) ** 2 + (z - eye.z) ** 2);
        if (dist > RADIUS_M || n >= max) continue;
        const where = { lat: p.lat - (z - at.z) / M_PER_DEG, lon: p.lon + (x - at.x) / east };
        // How far the grass reaches wanders with the place, so that its edge is no circle round the camera, and it
        // thins out gradually before then; the ground picture's own blades and tussocks carry on beyond.
        const fade = grassFade(dist, x, z);
        if (hash(i, j, 7) < fade) continue;
        const rgb = ground.coverAt(where);
        if (!rgb || hash(i, j, 3) > grassiness(...rgb)) continue;
        const height = ground.heightAt(where);
        if (height === null) continue;
        const tall = 0.2 + 0.3 * hash(i, j, 4) ** 2;
        place.compose(spot.set(x, height - 0.02, z), turn.setFromAxisAngle(up, hash(i, j, 5) * 6.283), size.set(0.5, tall, 0.5));
        mesh.setMatrixAt(n, place);
        // As the ground under it is painted, a little greener or more like straw from tuft to tuft.
        const straw = hash(i, j, 6) ** 3;
        colour.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
        // and toward the edge more like the picture itself.
        colour.r *= 1 + (0.35 + 0.7 * straw) * (1 - fade);
        colour.g *= 1 + (0.3 + 0.3 * straw) * (1 - fade);
        colour.b *= 1 - 0.18 * (1 - fade);
        mesh.setColorAt(n++, colour);
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
    built.copy(eye);
  }

  return {
    object: mesh,
    clear() {
      mesh.count = 0;
      built.x = Infinity;
    },
    update(p: LatLon, eye: THREE.Vector3, show: boolean, tint: number) {
      const floor = show ? ground.heightAt(p) : null;
      mesh.visible = floor !== null && eye.y - floor < 25;
      if (!mesh.visible) return;
      material.color.setScalar(tint);
      // Again after moving on, and now and then as sharper pictures and elevation arrive.
      const now = performance.now();
      if (Math.hypot(eye.x - built.x, eye.z - built.z) > MOVE_M || now - when > (mesh.count ? 6000 : 1000)) {
        when = now;
        build(p, local(p), eye);
      }
    },
  };
}
