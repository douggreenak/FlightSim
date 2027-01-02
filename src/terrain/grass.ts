import * as THREE from 'three';
import type { LatLon } from '../nav/geo';

const M_PER_DEG = 111320;

/** How far tufts reach and how close they stand for a graphics tier: fewer and nearer on Low, a little more on High. */
export const GRASS_TIERS = {
  low: { radius: 30, spacing: 0.95 },
  medium: { radius: 42, spacing: 0.7 },
  normal: { radius: 45, spacing: 0.6 },
  high: { radius: 52, spacing: 0.5 },
} as const;
export type GrassTier = keyof typeof GRASS_TIERS;
/** The tufts are rebuilt when the camera has moved this far. */
const MOVE_M = 8;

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
 * How far into its thinning a tuft this far from the camera is, 0 (full grass) to 1 (none): the reach varies from 75 to 100
 * percent of the radius from place to place, and the thinning starts at 30 percent of it. (The blades also fade by themselves
 * in the shader, so this only saves drawing what can no longer be seen.)
 */
export function grassFade(dist: number, x: number, z: number, radius: number = GRASS_TIERS.normal.radius): number {
  const reach = (radius - MOVE_M) * (0.75 + 0.25 * wander(x, z, 23));
  return smoothstep(0.3 * reach, reach, dist);
}

/** A number from 0 to 1 that stays the same for the same square of ground. */
function hash(i: number, j: number, k: number) {
  const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * A number from 0 to 1 for a square of ground and a purpose, from an integer hash that has no lines in it. (The sine hash above, used for the
 * picture of a tuft and for the reach, lets the jittered tufts fall into faint rows where the sines of neighbouring squares nearly agree.)
 */
export function scatter(i: number, j: number, k: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(k | 0, 0x9e3779b1);
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * How big and how thick the tufts stand for the camera's height above the ground (metres) and the ground's roughness (0 smooth to 1 steep
 * or lumpy; see `roughness`). At eye level on the ground (a couple of metres) a tuft must be no bigger than a wheel, or the grass beside the
 * aircraft reads as bushes; from higher up they grow to keep showing; steep and lumpy ground (scree, hilltops, tussock) carries less and shorter grass.
 */
export function grassScale(above: number, rough: number): { height: number; width: number; density: number } {
  const r = Math.max(0, Math.min(1, rough));
  const rise = smoothstep(2.5, 25, above);
  const height = (0.45 + 0.7 * rise) * (1 - 0.4 * r);
  return { height, width: (0.6 + 0.55 * rise) * (1 - 0.25 * r), density: 1 - 0.5 * r };
}

/** How rough the ground is round a place, 0 to 1, from the heights (metres) at its centre and 5 m east, west, north and south of it. */
export function roughness(c: number, e: number, w: number, n: number, s: number): number {
  const slope = Math.hypot(e - w, n - s) / 10;
  const lump = (Math.abs(e + w - 2 * c) + Math.abs(n + s - 2 * c)) / 25;
  return smoothstep(0.12, 0.7, slope + 2 * lump);
}

/** Side in pixels of the picture of a tuft. */
export const TUFT_SIZE = 128;

/**
 * The picture of a clump of blades, seen from the side, as RGBA bytes (row 0 is the foot). Each blade is a thin curved strip that
 * narrows to a point, darker at the root and straw-coloured at the tip, fanning out from the foot at its own angle and height;
 * the rest is clear. Where it is clear the colour is the clump's average, so that mip levels and filtering show no dark fringe.
 */
export function tuftBytes(size = TUFT_SIZE, blades = 34): Uint8Array {
  const rgba = new Float32Array(size * size * 4);
  const mean = [0.72, 0.76, 0.6];
  for (let i = 0; i < size * size; i++) rgba.set([...mean, 0], i * 4);
  for (let b = 0; b < blades; b++) {
    const spread = (hash(b, 1, 40) - 0.5) * 2;
    // The foot: near the middle, a little apart; the lean takes the tip out sideways; the height is the blade's own.
    const x0 = 0.5 + spread * 0.16, lean = spread * (0.14 + 0.32 * hash(b, 2, 40)) + (hash(b, 3, 40) - 0.5) * 0.16;
    const tall = 0.35 + 0.65 * hash(b, 4, 40) ** 0.8, curl = (hash(b, 5, 40) - 0.5) * 0.4 + lean * 0.7, wide = (0.013 + 0.009 * hash(b, 6, 40)) * size;
    const tone = 0.8 + 0.3 * hash(b, 7, 40);
    const steps = Math.ceil(size * tall * 2.2);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      // Rises straight at first, then bends over toward the tip.
      const cx = (x0 + lean * t + curl * t * t) * size, cy = t * tall * (size - 2) + 0.5;
      const half = Math.max(0.4, wide * (1 - t) ** 0.7);
      const colour = [tone * (0.5 + 0.55 * t), tone * (0.58 + 0.45 * t), tone * (0.4 + 0.35 * t)];
      for (let px = Math.floor(cx - half - 1); px <= Math.ceil(cx + half + 1); px++) {
        if (px < 0 || px >= size) continue;
        const cover = Math.max(0, Math.min(1, half + 0.5 - Math.abs(px + 0.5 - cx)));
        const py = Math.max(0, Math.min(size - 1, Math.round(cy)));
        for (const row of [py, Math.min(size - 1, py + 1)]) {
          const k = (row * size + px) * 4;
          if (cover > rgba[k + 3] || cover > 0.6) {
            rgba[k] = colour[0]; rgba[k + 1] = colour[1]; rgba[k + 2] = colour[2];
            rgba[k + 3] = Math.max(rgba[k + 3], cover);
          }
        }
      }
    }
  }
  return Uint8Array.from(rgba, v => Math.round(Math.max(0, Math.min(1, v)) * 255));
}

let tuftTile: THREE.DataTexture | null = null;

function tuftTexture(anisotropy = 4) {
  if (!tuftTile) {
    tuftTile = new THREE.DataTexture(tuftBytes(), TUFT_SIZE, TUFT_SIZE);
    tuftTile.colorSpace = THREE.SRGBColorSpace;
    tuftTile.wrapS = tuftTile.wrapT = THREE.ClampToEdgeWrapping;
    tuftTile.magFilter = THREE.LinearFilter;
    tuftTile.minFilter = THREE.LinearMipmapLinearFilter;
    tuftTile.generateMipmaps = true;
    tuftTile.anisotropy = anisotropy;
    tuftTile.needsUpdate = true;
  }
  return tuftTile;
}

/** The three cards of a tuft: turn (radians), width, height and whether its picture is mirrored. Uneven on purpose, so that no star of rays shows. */
const CARDS = [
  { turn: 0, wide: 1, tall: 1, mirror: false },
  { turn: 0.93, wide: 0.82, tall: 0.83, mirror: true },
  { turn: 2.2, wide: 0.68, tall: 0.93, mirror: false },
] as const;

/**
 * A tuft: three cards standing on the origin at uneven angles (about 53, 73 and 54 degrees apart), of different widths and heights, one with its
 * picture mirrored, each carrying the picture of a clump of blades, so that it reads as a loose, irregular clump from every side and not as
 * a star of crossed cards. The tallest card is one unit tall and one unit wide. Six triangles make a full clump.
 */
export function tuft() {
  const position: number[] = [], uv: number[] = [];
  for (const card of CARDS) {
    const dx = Math.cos(card.turn) * 0.5 * card.wide, dz = Math.sin(card.turn) * 0.5 * card.wide, h = card.tall;
    const [u0, u1] = card.mirror ? [1, 0] : [0, 1];
    position.push(-dx, 0, -dz, dx, 0, dz, dx, h, dz, -dx, 0, -dz, dx, h, dz, -dx, h, -dz);
    uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Grass standing up round the camera when it is near the ground. */
export function createGrass(local: (p: LatLon) => THREE.Vector3, ground: Ground) {
  let tier: GrassTier = 'normal';
  const biggest = GRASS_TIERS.high;
  const max = Math.ceil((Math.PI * biggest.radius ** 2) / biggest.spacing ** 2);
  const material = new THREE.MeshBasicMaterial({ map: tuftTexture(), side: THREE.DoubleSide });
  const uniforms = { reach: { value: GRASS_TIERS.normal.radius - MOVE_M }, high: { value: 1 } };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'uniform float reach;\nvarying float vGrassFade;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      // Each tuft fades out by itself over the last half of its reach (no line where the grass stops), by its foot's distance.
      vec3 foot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vGrassFade = 1.0 - smoothstep(0.5 * reach, 0.85 * reach, length(foot.xz - cameraPosition.xz));
    `);
    shader.fragmentShader = 'uniform float high;\nvarying float vGrassFade;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      // Blade edges and the fade are cut out against a fine screen pattern: no sorting, and no hard line of tufts ending.
      float cut = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      diffuseColor.a *= vGrassFade * high;
      if (diffuseColor.a < 0.06 + 0.88 * cut) discard;
      diffuseColor.rgb *= 1.35;
    `);
  };
  const mesh = new THREE.InstancedMesh(tuft(), material, max);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  // Made now, so that the material is compiled with a colour for each tuft.
  mesh.setColorAt(0, new THREE.Color());
  const built = new THREE.Vector3(Infinity, 0, 0);
  /** The height scale the tufts were last built with: they are rebuilt when the camera's height changes it enough. */
  let builtScale = 1;
  let when = 0;

  /** p is where the aircraft is, and `at` the same place in the world. */
  function build(p: LatLon, at: THREE.Vector3, eye: THREE.Vector3, above: number) {
    const { radius, spacing } = GRASS_TIERS[tier];
    const east = M_PER_DEG * Math.cos((p.lat * Math.PI) / 180);
    const place = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const size = new THREE.Vector3(), spot = new THREE.Vector3(), colour = new THREE.Color(), lean = new THREE.Quaternion(), axis = new THREE.Vector3();
    // The ground's roughness round the camera (its slope and lumps over a few metres) sets how tall and thick the grass stands.
    const at5 = (dx: number, dz: number) => ground.heightAt({ lat: p.lat - (eye.z + dz - at.z) / M_PER_DEG, lon: p.lon + (eye.x + dx - at.x) / east });
    const [hc, he, hw, hn, hs] = [at5(0, 0), at5(5, 0), at5(-5, 0), at5(0, -5), at5(0, 5)];
    const rough = hc === null || he === null || hw === null || hn === null || hs === null ? 0 : roughness(hc, he, hw, hn, hs);
    const scale = grassScale(above, rough);
    builtScale = grassScale(above, 0).height;
    const cells = Math.floor(radius / spacing);
    const ci = Math.round(eye.x / spacing), cj = Math.round(eye.z / spacing);
    let n = 0;
    for (let j = cj - cells; j <= cj + cells; j++) {
      for (let i = ci - cells; i <= ci + cells; i++) {
        const x = (i + scatter(i, j, 1)) * spacing, z = (j + scatter(i, j, 2)) * spacing;
        const dist = Math.sqrt((x - eye.x) ** 2 + (z - eye.z) ** 2);
        if (dist > radius || n >= max) continue;
        const where = { lat: p.lat - (z - at.z) / M_PER_DEG, lon: p.lon + (x - at.x) / east };
        // How far the grass reaches wanders with the place, so that its edge is no circle round the camera, and it
        // thins out gradually before then; the ground picture's own blades and the shader's ground detail carry on beyond.
        const fade = grassFade(dist, x, z, radius);
        if (scatter(i, j, 7) < fade || scatter(i, j, 9) > scale.density) continue;
        const rgb = ground.coverAt(where);
        if (!rgb || scatter(i, j, 3) > grassiness(...rgb)) continue;
        const height = ground.heightAt(where);
        if (height === null) continue;
        // Wider than tall, in a loose clump: a card is a unit wide and the blades fan across it. Each has its own size, a lean of up to
        // about ten degrees in its own direction, and its own turn.
        const grown = 0.6 + 0.8 * scatter(i, j, 10);
        const tall = (0.2 + 0.3 * scatter(i, j, 4) ** 2) * scale.height * grown, wide = (0.5 + 0.35 * scatter(i, j, 8)) * scale.width * (0.75 + 0.35 * grown);
        turn.setFromAxisAngle(up, scatter(i, j, 5) * 6.283);
        const tilt = (scatter(i, j, 11) - 0.5) * 0.36, heading = scatter(i, j, 12) * 6.283;
        turn.multiply(lean.setFromAxisAngle(axis.set(Math.cos(heading), 0, Math.sin(heading)), tilt));
        place.compose(spot.set(x, height - 0.02, z), turn, size.set(wide, tall * 1.1, wide));
        mesh.setMatrixAt(n, place);
        // As the ground under it is painted, a little greener or more like straw from tuft to tuft, with a hue and a brightness of its own.
        const straw = scatter(i, j, 6) ** 3, value = 0.82 + 0.34 * scatter(i, j, 13);
        colour.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
        colour.r *= (1 + 0.55 * straw) * value * (0.9 + 0.2 * scatter(i, j, 14));
        colour.g *= (1 + 0.4 * straw) * value * (0.94 + 0.12 * scatter(i, j, 15));
        colour.b *= (1 - 0.15 * straw) * value * (0.88 + 0.24 * scatter(i, j, 16));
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
    /** Fewer, nearer tufts on the lighter tiers. */
    setTier(name: GrassTier) {
      if (name === tier) return;
      tier = name;
      uniforms.reach.value = GRASS_TIERS[name].radius - MOVE_M;
      built.x = Infinity;
    },
    clear() {
      mesh.count = 0;
      built.x = Infinity;
    },
    update(p: LatLon, eye: THREE.Vector3, show: boolean, tint: number) {
      const floor = show ? ground.heightAt(p) : null;
      const above = floor === null ? Infinity : eye.y - floor;
      mesh.visible = above < 25;
      if (!mesh.visible) return;
      // Seen from high up, the tufts thin out by themselves (the ground's own texture is enough from there).
      uniforms.high.value = 1 - smoothstep(12, 25, above);
      material.color.setScalar(tint);
      // Again after moving on, and now and then as sharper pictures and elevation arrive.
      const now = performance.now();
      const rescaled = Math.abs(grassScale(above, 0).height - builtScale) > 0.12;
      if (Math.hypot(eye.x - built.x, eye.z - built.z) > MOVE_M || rescaled || now - when > (mesh.count ? 6000 : 1000)) {
        when = now;
        build(p, local(p), eye, above);
      }
    },
  };
}
