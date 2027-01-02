import * as THREE from 'three';
import type { Shadows } from './shadows';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fitCrown, SPECIES, SPECIES_COUNT } from './forest';
import { choose, createPool, makeStand, type Planting, type Shown, type Stand, type TreeBudget } from './batches';

/** Colours a geometry from dark at the bottom to light at the top. */
function graded(geometry: THREE.BufferGeometry, height: number) {
  const y = geometry.getAttribute('position');
  const colour = new Float32Array(y.count * 3);
  for (let i = 0; i < y.count; i++) colour.fill(0.55 + 0.65 * Math.max(0, Math.min(1, y.getY(i) / height)), i * 3, i * 3 + 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  return geometry;
}

/**
 * One tree's own tint (a multiplier on its kind's colour): its brightness varies little, its tone is more yellow-green the
 * higher `tone` is, and its own spread of green runs against red, so that in autumn a stand is a mix of lemon, gold and
 * rust and not one flat orange (and in summer of greens).
 */
export function treeTint(i: number, tone: number, into = new THREE.Color()) {
  const shade = 0.86 + ((i * 3571) % 100) / 400;
  const own = ((i * 7919) % 101) / 100;
  return into.setRGB(shade * (0.88 + 0.22 * tone) * (1.06 - 0.12 * own), shade * (0.97 + 0.08 * tone) * (0.88 + 0.24 * own), shade * (0.97 - 0.2 * tone));
}

/** A repeatable stream of numbers from 0 to 1, so every visit grows the same trees. */
function numbers(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** A picture to cut leaves and needles out of: pale, so that the material's colour tints it. */
function painting(paint: (g: CanvasRenderingContext2D, random: () => number, size: number) => void) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  paint(c.getContext('2d')!, numbers(20231), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const pale = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;

/** A skirt of spruce boughs, wrapped round a cone: solid above, ragged needles below. */
function boughs() {
  return painting((g, random, size) => {
    g.fillStyle = pale(165);
    g.fillRect(0, 0, size, size * 0.55);
    g.lineCap = 'round';
    for (let i = 0; i < 1500; i++) {
      // Sprigs hang downward, longest along a dozen boughs.
      const x = random() * size, bough = 0.5 + 0.5 * Math.cos((x / size) * Math.PI * 24);
      const y = random() * size * (0.5 + 0.3 * bough), length = 10 + random() * 24;
      g.strokeStyle = pale(120 + random() * 135);
      g.lineWidth = 3 + random() * 3;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (random() - 0.5) * 16, y + length);
      g.stroke();
    }
  });
}

/** A spray of birch leaves, or in winter of bare twigs. */
function spray(bare: boolean) {
  return painting((g, random, size) => {
    const half = size / 2;
    g.lineCap = 'round';
    for (let i = 0; i < (bare ? 75 : 420); i++) {
      const out = Math.sqrt(random()) * half * 0.9, turn = random() * Math.PI * 2;
      const x = half + Math.cos(turn) * out, y = half + Math.sin(turn) * out;
      if (bare) {
        g.strokeStyle = pale(110 + random() * 110);
        // A crooked twig with a fork, growing mostly upward.
        const lean = (random() - 0.5) * 2.4, length = 18 + random() * 30;
        const mx = x + Math.sin(lean) * length * 0.5, my = y - Math.cos(lean) * length * 0.5;
        g.lineWidth = 2 + random() * 2.5;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(mx, my);
        g.lineTo(mx + Math.sin(lean + 0.5) * length * 0.5, my - Math.cos(lean + 0.5) * length * 0.5);
        g.moveTo(mx, my);
        g.lineTo(mx + Math.sin(lean - 0.7) * length * 0.4, my - Math.cos(lean - 0.7) * length * 0.4);
        g.stroke();
      } else {
        g.fillStyle = pale(140 + random() * 115);
        g.beginPath();
        g.ellipse(x, y, 7 + random() * 6, 4 + random() * 4, random() * 3, 0, Math.PI * 2);
        g.fill();
      }
    }
    // A solid speck in the corner for the trunk to take its colour from.
    g.fillStyle = pale(150);
    g.fillRect(0, 0, 14, 14);
  });
}

/**
 * A shrub seen from a distance: the upper half of a rough ball, its points pushed in and out so that its outline and its
 * facets differ from side to side, not a regular pyramid. Twelve triangles, foot buried a little in the ground.
 */
export function lumpyDome(radius: number, squash: number, lift: number) {
  const ball = new THREE.IcosahedronGeometry(radius, 0);
  const at = ball.getAttribute('position');
  const random = numbers(4421);
  // Each corner of the ball gets one push, shared by the faces that meet there.
  const pushes = new Map<string, number>();
  const push = (x: number, y: number, z: number) => {
    const key = [x, y, z].map(v => v.toFixed(3)).join();
    if (!pushes.has(key)) pushes.set(key, 0.72 + 0.56 * random());
    return pushes.get(key)!;
  };
  const kept: number[] = [];
  for (let i = 0; i < at.count; i += 3) {
    // Faces whose middle is in the lower part are under the ground.
    const mid = (at.getY(i) + at.getY(i + 1) + at.getY(i + 2)) / 3;
    if (mid < -radius * 0.08) continue;
    for (let k = i; k < i + 3; k++) {
      const x = at.getX(k), y = at.getY(k), z = at.getZ(k), f = push(x, y, z);
      kept.push(x * f, Math.max(y * f * squash, -radius * 0.3) + lift - radius * 0.3, z * f);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * The colour (linear, before the tone curve) a tree has in the dark: about 0.7 of the ground's own ambient there. The ground shader's forest is a dark mass of about
 * 0.3 of full albedo (the pale open land and snow are 0.5 to 0.7: see its night look), dimmed to `ground` (0.07 at night) and given the night's `cast`. (Measured on
 * a night screenshot: the tone curve takes most of a colour this dark, so the value that looks right is about twice the albedo times the ground).
 */
export function nightTreeColour(ground: number, cast: { x: number; y: number; z: number }, snow = 0, into = new THREE.Color()) {
  // Over snow the ground is brighter (the ground shader lifts it), and a tree is about 0.7 of that, not of the forest floor.
  const k = 0.7 * 0.6 * ground * (1 + 0.7 * snow);
  return into.setRGB(k * cast.x, k * cast.y, k * cast.z);
}

/** A tree to plant: where it stands (relative to the tile centre), which model, and its height in metres. */
export interface Placed {
  at: THREE.Vector3; species: number; height: number; tone: number;
  /** Ring crowns only: the ground at the crown's rim, for fitting the mound to a slope (see `fitCrown`). */
  rim?: { fall: number; spread: number };
}

/** How far across (radius in metres) a ring crown is meant to be, before it is fitted to the ground: the grid square's share, less for low trees. */
export const crownReach = (height: number, cellM: number) => Math.min(cellM * 0.55, 1.6 * height + 3);
/** A ring crown is never flatter than this (height over radius): a one-metre shrub spread twenty metres wide reads as a flat green shard. */
const MIN_CROWN_ASPECT = 0.35;

/** The height each model is built to, in metres: a tree of the data's height is the model scaled by the ratio. */
const DESIGN = [11.5, 9.5, 7.5, 2.6, 6.5, 11.5, 10.5, 8];
/** The height of each kind's canopy mound model (see `mound` below), in metres. */
const MOUND_H = [10, 7, 7, 1.8, 6, 9, 8, 8];
/** The radius of each kind's cheap model (see `createTreeKinds`), in metres: a canopy mass is this model stretched to its own width. */
const FAR_RADIUS = [2, 2.5, 1.05, 1.35, 1.25, 1.6, 3.2, 1.2];
/** The ring's crowns are this much darker than the same tree's cone (a multiplier on the colour). */
const RING_SHADE = 0.42;
/** A single tree or cone is this much darker (a multiplier on its colour) at the edge of the planted ground than close in, where the painted canopy takes over. */
const EDGE_DIM = 0.66;

/** White spruce, birch and aspen, black spruce and willow or alder shrub, a few triangles each. */
export function createTreeKinds(shadows: Shadows, reach: { value: number }, ringReach: { value: number }) {
  /** 0 by day to 1 at night, and the colour a tree has then (linear): the ground's ambient colour times about 0.7 (`setNight`). */
  const night = { value: 0 }, nightColour = { value: new THREE.Color(0, 0, 0) };
  // Each tree shrinks away as it nears the edge of the planted ground, at its own distance,
  // so that the wood thins out instead of stopping along the side of a tile.
  const thinned = (material: THREE.MeshLambertMaterial, leafy = false, width = { value: 1 }, range = reach, stays = 0.62) => {
    const dim = range === reach ? EDGE_DIM : 1;
    material.onBeforeCompile = shader => {
      shader.uniforms.reach = range;
      shader.uniforms.width = width;
      shader.uniforms.nightTree = night;
      shader.uniforms.nightColour = nightColour;
      shader.vertexShader = `uniform float reach, width, nightTree;
        float scatter(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float blob(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(scatter(i), scatter(i + vec2(1.0, 0.0)), f.x), mix(scatter(i + vec2(0.0, 1.0)), scatter(i + vec2(1.0, 1.0)), f.x), f.y);
        }
      ` + shader.vertexShader.replace('#include <color_vertex>', `
        #include <color_vertex>
        #ifdef USE_COLOR
          // Darker toward the edge of the planted ground: the painted canopy that takes over beyond it is a deep, even green with
          // dark gaps, and bright crowns thinning out against it read as an edge. The ring's crowns are dark already (RING_SHADE).
          vec3 footC = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vColor.rgb *= mix(1.0, ${dim.toFixed(2)}, smoothstep(0.3, 1.0, distance(footC, cameraPosition) / reach));
        #endif
      `).replace('#include <begin_vertex>', `
        #include <begin_vertex>
        transformed.xz *= width;
        vec3 foot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float ragged = scatter(floor(foot.xz));
        // How far the wood reaches varies in patches a few hundred metres across, so that its edge is a coast of
        // bays and headlands rather than a circle round the aircraft; never past where trees are planted.
        float stand = blob(foot.xz / 240.0) * 0.65 + blob(foot.xz / 85.0) * 0.35;
        float cut = ${stays > 0.7 ? '0.9 + 0.1' : '0.78 + 0.22'} * smoothstep(0.2, 0.8, stand);
        // A long fade: the trees shrink over the last part of their reach, each at its own distance, while the painted
        // canopy of the ground takes over.
        transformed *= 1.0 - smoothstep(${stays.toFixed(2)}, 1.0, distance(foot, cameraPosition) / (reach * cut) + ${stays > 0.7 ? '0.08' : '0.16'} * ragged);
        // By night a tree is only a darker patch of the ground (nothing lights it), and a hard black crown a few pixels across on a dim ground is a speck of dirt:
        // beyond a couple of kilometres it is left to the painted canopy, thinning out tree by tree, not all at a line.
        transformed *= 1.0 - nightTree * smoothstep(1800.0, 3600.0, distance(foot, cameraPosition) * (0.8 + 0.4 * ragged));
      `);
      // The light a tree has at night is the ground's own ambient: its colour is the ground's (times about 0.7), a little lighter on the tops than at the feet, where the
      // lamps and the moon leave it almost black.
      shader.fragmentShader = `uniform float nightTree;
        uniform vec3 nightColour;
      ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
        #ifdef USE_COLOR
        outgoingLight = mix(outgoingLight, nightColour * clamp(0.7 + 0.5 * (dot(vColor.rgb, vec3(0.3333)) - 0.8), 0.55, 1.1), nightTree);
        #endif
        #include <opaque_fragment>
      `);
      // Lit the same from behind: light comes through leaves.
      if (leafy) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal *= faceDirection;');
    };
    material.customProgramCacheKey = () => `tree${leafy}${stays}${dim}`;
    return material;
  };
  // Narrow tiers of drooping boughs make a black spruce; foot at the origin.
  const bough = (radius: number, height: number, y: number, turn: number) => {
    const cone = new THREE.ConeGeometry(radius, height, 8, 1, true);
    const p = cone.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) continue; // The tip stays put.
      const reach = Math.round((Math.atan2(p.getX(i), p.getZ(i)) * 8) / (Math.PI * 2)) % 2 ? 0.7 : 1.15;
      p.setXYZ(i, p.getX(i) * reach, p.getY(i) + (reach > 1 ? -0.3 : 0.3), p.getZ(i) * reach);
    }
    cone.computeVertexNormals();
    return cone.rotateY(turn).translate(0, y, 0);
  };
  // All one colour from the picture: a spot that is solid in it.
  const speck = (g: THREE.BufferGeometry, u: number, v: number) => {
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
    return g;
  };
  const trunk = (radius: number, height: number, u: number, v: number) =>
    speck(new THREE.CylinderGeometry(radius * 0.6, radius, height, 5, 1, true).translate(0, height / 2, 0), u, v);
  const spruce = graded(mergeGeometries([
    trunk(0.26, 5, 0.5, 0.9), bough(2.3, 3.4, 3.4, 0), bough(1.95, 3.2, 4.8, 1.9), bough(1.65, 3, 6.2, 0.55), bough(1.35, 2.8, 7.6, 2.6),
    bough(1, 2.6, 9, 1.1), bough(0.65, 2.4, 10.3, 0.2),
  ]), 11.5);
  // A birch crown is a loose ball of leaf sprays, each at its own angle.
  const random = numbers(77);
  const sprays = Array.from({ length: 34 }, () => {
    const up = random() * 2 - 1, turn = random() * Math.PI * 2, out = 0.35 + 0.65 * random();
    const flat = Math.sqrt(1 - up * up) * out;
    const x = Math.cos(turn) * flat * 2.3, y = 5.7 + up * out * 2.7, z = Math.sin(turn) * flat * 2.3;
    const leaf = new THREE.PlaneGeometry(2.3, 2.3).rotateX((random() - 0.5) * 2.4).rotateY(random() * Math.PI * 2).translate(x, y, z);
    // Lit as part of the round crown, not as a flat card.
    const normal = leaf.getAttribute('normal'), n = new THREE.Vector3(x, (y - 5.5) * 0.8, z).normalize();
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, n.x, n.y, n.z);
    return leaf;
  });
  const birch = graded(mergeGeometries([trunk(0.22, 6, 0.02, 0.98), ...sprays]), 9.5);
  // Black spruce of the bogs: a thin trunk with a narrow tuft of short boughs in its upper half, and a spike on top.
  const blackSpruce = graded(mergeGeometries([
    trunk(0.14, 6.4, 0.5, 0.9), bough(1.05, 1.9, 2.7, 0.3), bough(0.95, 1.9, 3.7, 2.2), bough(0.8, 1.8, 4.6, 1.0), bough(0.6, 1.7, 5.5, 2.8), bough(0.35, 1.7, 6.4, 0.7),
  ]), 7.6);
  // Willow and alder: a low, rounded clump of leafy sprays from the ground.
  const bushRandom = numbers(1311);
  const bush = graded(mergeGeometries(Array.from({ length: 9 }, () => {
    const up = bushRandom(), turn = bushRandom() * Math.PI * 2, out = 0.3 + 0.7 * bushRandom();
    const x = Math.cos(turn) * out * 0.9, y = 0.9 + up * 1.2, z = Math.sin(turn) * out * 0.9;
    const leaf = new THREE.PlaneGeometry(1.6, 1.6).rotateX((bushRandom() - 0.5) * 2.4).rotateY(bushRandom() * Math.PI * 2).translate(x, y, z);
    const normal = leaf.getAttribute('normal'), n = new THREE.Vector3(x, y - 0.6, z).normalize();
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, n.x, n.y, n.z);
    return leaf;
  })), 2.6);
  // The four variants. A young spruce: slim and short, with few boughs.
  const youngSpruce = graded(mergeGeometries([trunk(0.12, 2.6, 0.5, 0.9), bough(1.35, 2.5, 2.1, 0.4), bough(1.05, 2.3, 3.3, 2.0), bough(0.72, 2.1, 4.4, 0.9), bough(0.4, 2, 5.5, 2.5)]), 6.5);
  // An aspen: a tall, narrow oval of leaf sprays on a long pale trunk.
  const aspenRandom = numbers(5531);
  const aspen = graded(mergeGeometries([trunk(0.2, 7.5, 0.02, 0.98), ...Array.from({ length: 26 }, () => {
    const up = aspenRandom() * 2 - 1, turn = aspenRandom() * Math.PI * 2, out = 0.35 + 0.65 * aspenRandom();
    const flat = Math.sqrt(1 - up * up) * out;
    const x = Math.cos(turn) * flat * 1.6, y = 8 + up * out * 3.6, z = Math.sin(turn) * flat * 1.6;
    const leaf = new THREE.PlaneGeometry(2, 2).rotateX((aspenRandom() - 0.5) * 2.4).rotateY(aspenRandom() * Math.PI * 2).translate(x, y, z);
    const normal = leaf.getAttribute('normal'), n = new THREE.Vector3(x, (y - 8) * 0.6, z).normalize();
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, n.x, n.y, n.z);
    return leaf;
  })]), 11.5);
  // A cottonwood or balsam poplar of the floodplain: a broad, heavy, rounded crown.
  const cottonRandom = numbers(8821);
  const cottonwood = graded(mergeGeometries([trunk(0.3, 5, 0.02, 0.98), ...Array.from({ length: 36 }, () => {
    const up = cottonRandom() * 2 - 1, turn = cottonRandom() * Math.PI * 2, out = 0.4 + 0.6 * cottonRandom();
    const flat = Math.sqrt(1 - up * up) * out;
    const x = Math.cos(turn) * flat * 3.6, y = 6.6 + up * out * 3, z = Math.sin(turn) * flat * 3.6;
    const leaf = new THREE.PlaneGeometry(2.6, 2.6).rotateX((cottonRandom() - 0.5) * 2.4).rotateY(cottonRandom() * Math.PI * 2).translate(x, y, z);
    const normal = leaf.getAttribute('normal'), n = new THREE.Vector3(x, (y - 6.4) * 0.8, z).normalize();
    for (let i = 0; i < normal.count; i++) normal.setXYZ(i, n.x, n.y, n.z);
    return leaf;
  })]), 10.5);
  // A tamarack: a loose, pale cone of short feathery boughs with bare gaps between them.
  const tamarack = graded(mergeGeometries([trunk(0.16, 5.5, 0.5, 0.9), bough(1.3, 2.2, 2.9, 0.6), bough(1.1, 2, 4.1, 2.4), bough(0.85, 1.9, 5.2, 1.3), bough(0.55, 1.8, 6.3, 0.2), bough(0.3, 1.7, 7.3, 2.9)]), 8);
  // Beyond a few hundred metres a tree is only a few pixels: a handful of triangles will do.
  const spruceFar = graded(new THREE.ConeGeometry(2, 10, 5, 1, true).translate(0, 6, 0).toNonIndexed(), 11.5);
  const birchFar = graded(new THREE.OctahedronGeometry(2.5, 0).scale(1, 1.5, 1).translate(0, 6, 0), 9.5);
  const blackFar = graded(new THREE.ConeGeometry(1.05, 7, 4, 1, true).translate(0, 4, 0).toNonIndexed(), 7.6);
  const bushFar = graded(lumpyDome(1.35, 0.9, 1.5), 2.6);
  const youngFar = graded(new THREE.ConeGeometry(1.25, 5.5, 4, 1, true).translate(0, 3.3, 0).toNonIndexed(), 6.5);
  const aspenFar = graded(new THREE.OctahedronGeometry(1.6, 0).scale(1, 2.4, 1).translate(0, 7, 0), 11.5);
  const cottonFar = graded(new THREE.OctahedronGeometry(3.2, 0).scale(1, 1.1, 1).translate(0, 6.6, 0), 10.5);
  const tamarackFar = graded(new THREE.ConeGeometry(1.25, 8, 4, 1, true).translate(0, 4.5, 0).toNonIndexed(), 8);
  // The canopy ring stretches each of these to a crown tens of metres wide, and there are tens of thousands: seven triangles each (five made hexagonal-looking flat facets from above, #338).
  const mound = (radius: number, height: number, lift: number, top: number, sides = 5) =>
    graded(new THREE.ConeGeometry(radius, height, sides, 1, true).translate(0, lift + height / 2, 0).toNonIndexed(), top);
  const spruceMound = mound(FAR_RADIUS[0], 10, 0, 11.5, 7), birchMound = mound(FAR_RADIUS[1], 7, 0, 9.5, 7), blackMound = mound(FAR_RADIUS[2], 7, 0, 7.6, 6), bushMound = mound(FAR_RADIUS[3], 1.8, 0, 2.6, 7);
  const youngMound = mound(FAR_RADIUS[4], 6, 0, 6.5, 7), aspenMound = mound(FAR_RADIUS[5], 9, 0, 11.5, 7), cottonMound = mound(FAR_RADIUS[6], 8, 0, 10.5, 7), tamarackMound = mound(FAR_RADIUS[7], 8, 0, 8, 6);
  // The canopy ring stays whole until most of the way out (its ground has no single trees to hand over to), then thins in patches.
  const solid = (width?: { value: number }, range?: { value: number }) => thinned(new THREE.MeshLambertMaterial({ vertexColors: true }), false, width, range, range ? 0.84 : 0.62);
  /** A bare birch seen from far off is a thin grey thing, not a ball; a willow is half buried. */
  const bare = { value: 1 }, buried = { value: 1 };
  const needles = boughs(), leaves = spray(false), twigs = spray(true);
  const cut = (map: THREE.Texture) => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, map, alphaTest: 0.4, side: THREE.DoubleSide });
    return thinned(material, true);
  };
  // Lifted a little to make up for the shade painted into the pictures and the gaps between them.
  // `turns` is how much of the autumn colour the species takes (spruce none), `shed` whether it loses its leaves.
  const kinds = [
    { geometry: spruce, far: spruceFar, mound: spruceMound, material: cut(needles), distant: solid(), ring: solid(undefined, ringReach), summer: new THREE.Color('#41603a'), winter: new THREE.Color('#76877f'), autumnColour: new THREE.Color('#b8922c'), turns: 0, shed: false, lift: 1.45 },
    { geometry: birch, far: birchFar, mound: birchMound, material: cut(leaves), distant: solid(bare), ring: solid(bare, ringReach), summer: new THREE.Color('#58733a'), winter: new THREE.Color('#8c8683'), autumnColour: new THREE.Color('#b69a38'), turns: 1, shed: true, lift: 1.4 },
    // Black spruce is darker, browner and greyer than white spruce, and keeps its colour in the cold.
    { geometry: blackSpruce, far: blackFar, mound: blackMound, material: cut(needles), distant: solid(), ring: solid(undefined, ringReach), summer: new THREE.Color('#3a4f30'), winter: new THREE.Color('#5c6b62'), autumnColour: new THREE.Color('#b8922c'), turns: 0, shed: false, lift: 1.4 },
    // Tundra and bog shrubs turn rust-red and orange, a week before the birches go yellow.
    { geometry: bush, far: bushFar, mound: bushMound, material: cut(leaves), distant: solid(buried), ring: solid(buried, ringReach), summer: new THREE.Color('#4e6a35'), winter: new THREE.Color('#8f8985'), autumnColour: new THREE.Color('#b8862e'), turns: 1, shed: true, lift: 1.15 },
    // The variants: a young spruce is fresher green; aspen and cottonwood are lighter and yellower than birch (aspen goes gold first); a tamarack
    // is pale lime, turns a clear yellow in autumn, and is bare grey in winter.
    { geometry: youngSpruce, far: youngFar, mound: youngMound, material: cut(needles), distant: solid(), ring: solid(undefined, ringReach), summer: new THREE.Color('#4a7040'), winter: new THREE.Color('#7b8a82'), autumnColour: new THREE.Color('#b8922c'), turns: 0, shed: false, lift: 1.45 },
    { geometry: aspen, far: aspenFar, mound: aspenMound, material: cut(leaves), distant: solid(bare), ring: solid(bare, ringReach), summer: new THREE.Color('#68853c'), winter: new THREE.Color('#918b88'), autumnColour: new THREE.Color('#c8a832'), turns: 1, shed: true, lift: 1.4 },
    { geometry: cottonwood, far: cottonFar, mound: cottonMound, material: cut(leaves), distant: solid(bare), ring: solid(bare, ringReach), summer: new THREE.Color('#4d6a36'), winter: new THREE.Color('#8a8482'), autumnColour: new THREE.Color('#a88a30'), turns: 0.9, shed: true, lift: 1.4 },
    { geometry: tamarack, far: tamarackFar, mound: tamarackMound, material: cut(needles), distant: solid(), ring: solid(undefined, ringReach), summer: new THREE.Color('#6f9040'), winter: new THREE.Color('#7a726a'), autumnColour: new THREE.Color('#d0a830'), turns: 1, shed: false, lift: 1.4 },
  ];
  console.assert(kinds.length === SPECIES_COUNT && SPECIES.shrub === 3);
  const colour = (amount: number, autumn: number) => kinds.forEach(k => {
    k.distant.color.copy(k.summer).lerp(k.autumnColour, k.turns * autumn).lerp(k.winter, amount);
    // Each crown of the ring is lit like a big smooth mound, in full sun and with no gaps, so it is taken well down from the
    // colour of a small crown to match the painted canopy it stands on.
    // (Autumn is taken only part of the way: a layer of mounds each a single flat orange, laid over the painted canopy's mix of green and gold, read
    // as orange hexagons from above at dusk, #338; the tint per crown still varies. Under snow the mounds are dusted with it, or they were black dots on white.)
    k.ring.color.copy(k.summer).lerp(k.autumnColour, k.turns * autumn * 0.55).lerp(k.winter, amount).multiplyScalar(RING_SHADE + 0.4 * amount);
    k.material.color.copy(k.distant.color).multiplyScalar(k.lift);
  });
  let snow = 0, autumn = 0;
  const season = () => {
    colour(snow, autumn);
    for (const k of kinds) if (k.shed) k.material.map = snow > 0.75 ? twigs : leaves;
    bare.value = snow > 0.75 ? 0.4 : 1;
    // Willow and alder are buried in snow, with a few twigs showing through: not drawn at all.
    buried.value = 1 - 0.5 * snow;
    const shrub = kinds[SPECIES.shrub];
    shrub.material.visible = shrub.distant.visible = shrub.ring.visible = snow < 0.6;
  };
  season();

  // One pool per kind and layer: single trees, their shadows, cones for further off, and the wide tiles' stands.
  // Shrubs throw no shadow of their own.
  const group = new THREE.Group();
  const pools = (['near', 'shadow', 'far', 'ring'] as const).flatMap(layer => kinds.flatMap((k, kind) => {
    if (layer === 'shadow' && kind === SPECIES.shrub) return [];
    const geometry = layer === 'near' || layer === 'shadow' ? k.geometry : layer === 'ring' ? k.mound : k.far;
    const material = layer === 'near' ? k.material : layer === 'shadow' ? shadows.material(k.material) : layer === 'far' ? k.distant : k.ring;
    const pool = createPool(geometry, material, layer !== 'shadow');
    group.add(pool.object);
    return [{ layer, kind, pool }];
  }));
  const frustum = new THREE.Frustum(), view = new THREE.Matrix4(), ball = new THREE.Sphere();

  /**
   * Matrices and tints of the trees of one species, in a random order (so that any first part of them is an even thinning of the
   * whole, which is what a stand that only partly fits the budget draws). `grow` is the extra width of each tree and `tall` the
   * extra height; `across(height, i)` gives a tree's own radius in metres where the stand's are canopy masses and not single trees.
   */
  const matrix = new THREE.Matrix4(), size = new THREE.Vector3(), turn = new THREE.Quaternion(), tilt = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), lean = new THREE.Euler(), tint = new THREE.Color(), foot = new THREE.Vector3();
  const planting = (list: Placed[], kind: number, grow: number, tall: number, leaning: number, across?: (height: number, i: number) => number, cellM = 0): Planting => {
    const matrices = new Float32Array(list.length * 16), colours = new Float32Array(list.length * 3);
    const order = list.map((_, i) => i), roll = numbers(9176 + kind);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(roll() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.forEach((own, slot) => {
      const { height, tone, rim } = list[own], i = own;
      const at = list[own].at;
      let sunk = 0, radius = 0;
      // A willow clump is never much bigger than a house, however tall the canopy data says it is.
      const k = Math.min(height / DESIGN[kind], kind === SPECIES.shrub ? 1 : Infinity) * tall;
      // Spruce is slim when tall; the others are as wide as they are by nature, with some variation.
      if (across) {
        radius = across(height, i);
        if (rim) {
          // On a slope the crown is narrower and its foot sunk, so that its rim meets the ground and no edge hangs in the air.
          const reach = crownReach(height, cellM), fit = fitCrown(reach, rim.fall, rim.spread);
          radius *= fit.radius / reach;
          sunk = fit.drop;
        }
      }
      const wide = across
        ? radius / FAR_RADIUS[kind] / k
        : (0.9 + ((i * 101) % 50) / 160) * grow * ((kind === SPECIES.spruce || kind === SPECIES.youngSpruce) ? 0.8 + 0.2 * Math.min(1, 8 / Math.max(height, 4)) : kind === SPECIES.shrub ? 1.0 : 1);
      turn.setFromAxisAngle(up, i * 2.4);
      if (leaning) turn.premultiply(tilt.setFromEuler(lean.set((((i * 37) % 11) - 5) * leaning, 0, (((i * 59) % 11) - 5) * leaning)));
      // A ring crown keeps its height over its radius (no flat pancakes), and a sunk one stands as tall above the ground as it would on the flat.
      const tallness = across ? Math.max(k, (MIN_CROWN_ASPECT * radius) / MOUND_H[kind]) + sunk / MOUND_H[kind] : k;
      matrix.compose(sunk ? foot.copy(at).setY(at.y - sunk) : at, turn, size.set(k * wide, tallness, k * wide)).toArray(matrices, slot * 16);
      treeTint(i, tone, tint).toArray(colours, slot * 3);
    });
    return { count: list.length, matrices, colours };
  };
  const bySpecies = (places: Placed[]) => {
    const lists: Placed[][] = Array.from({ length: SPECIES_COUNT }, () => []);
    for (const p of places) lists[p.species].push(p);
    return lists;
  };

  return {
    /**
     * How dark it is, 0 to 1, and the ground's brightness (`ground`, 0.07 at night, a little more in moonlight; `dark` is 1 up to about 0.17 and gone by 0.3, so dusk keeps its lit trees): at night a tree takes the
     * ground's ambient colour (`nightTreeColour`) instead of the black that no light leaves, and stands only within a few kilometres.
     */
    setNight(dark: number, ground: number, cast: THREE.Vector3) {
      night.value = dark;
      nightColour.value.copy(nightTreeColour(ground, cast, snow));
    },
    /** Turns birches bare and frosts the spruce. */
    setSnow(amount: number) {
      snow = amount;
      season();
    },
    setAutumn(amount: number) {
      autumn = amount;
      season();
    },
    /** One mesh per kind and layer for the whole scene, in place of six per tile. */
    group,
    /**
     * The canopy ring: on the wider tiles, past where single trees are planted, a cheap model for each grid square of forest,
     * stretched so that its crown is about `cellM` metres across (less for low trees): neighbours overlap, so that from a
     * distance the stands are a canopy of lumps with gaps in it and not scattered trees, as thick as the ground's painted crowns
     * that take over beyond. They keep their species and heights from the data, so that they match the trees closer in.
     */
    plantRing(places: Placed[], cellM: number, origin: THREE.Vector3): Stand | null {
      const across = (height: number, i: number) => crownReach(height, cellM) * (0.82 + ((i * 131) % 37) / 100);
      return makeStand(origin, bySpecies(places).map((list, kind) => planting(list, kind, 1, 0.72, 0, across, cellM)), true);
    },
    /** The trees of a close tile, with their tints; the shrubs of the undergrowth are in `places` already. */
    plant(places: Placed[], origin: THREE.Vector3, scale = 1): Stand | null {
      return makeStand(origin, bySpecies(places).map((list, kind) => planting(list, kind, scale, scale, 0.008)), false);
    },
    /**
     * Fills the shared meshes with the trees of the tiles on show this frame: detailed trees with shadows close to,
     * cones further off, and the wide tiles' stands. Rewrites a buffer only when its set of tiles changes.
     */
    update(shown: Shown[], camera: THREE.Camera | null, budget: TreeBudget) {
      let inView = (_: Stand, _pad: number) => true;
      if (camera) {
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        inView = (s, pad) => {
          ball.set(s.sphere.center, s.sphere.radius + pad);
          return frustum.intersectsSphere(ball);
        };
      }
      const set = choose(shown, budget, inView);
      for (const p of pools) p.pool.set(set[p.layer], p.kind, p.layer === 'far' || p.layer === 'ring' ? set.share : undefined);
      return set;
    },
    /** What is drawn now: instances per layer, and the graphics memory held for them. */
    stats() {
      const sum = (layer: string) => pools.filter(p => p.layer === layer).reduce((n, p) => n + p.pool.count, 0);
      return { near: sum('near'), shadow: sum('shadow'), far: sum('far'), ring: sum('ring'), slots: pools.reduce((n, p) => n + p.pool.capacity, 0) };
    },
  };
}
