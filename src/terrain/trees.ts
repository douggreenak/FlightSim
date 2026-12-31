import * as THREE from 'three';
import type { Shadows } from './shadows';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { choose, createPool, makeStand, type Planting, type Shown, type Stand, type TreeBudget } from './batches';

/** Colours a geometry from dark at the bottom to light at the top. */
function graded(geometry: THREE.BufferGeometry, height: number) {
  const y = geometry.getAttribute('position');
  const colour = new Float32Array(y.count * 3);
  for (let i = 0; i < y.count; i++) colour.fill(0.55 + 0.65 * Math.max(0, Math.min(1, y.getY(i) / height)), i * 3, i * 3 + 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  return geometry;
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

/** Spruce and birch, the two common trees round Fairbanks, a few triangles each. */
export function createTreeKinds(shadows: Shadows, reach: { value: number }, ringReach: { value: number }) {
  // Each tree shrinks away as it nears the edge of the planted ground, at its own distance,
  // so that the wood thins out instead of stopping along the side of a tile.
  const thinned = (material: THREE.MeshLambertMaterial, leafy = false, width = { value: 1 }, range = reach) => {
    material.onBeforeCompile = shader => {
      shader.uniforms.reach = range;
      shader.uniforms.width = width;
      shader.vertexShader = `uniform float reach, width;
        float scatter(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float blob(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(scatter(i), scatter(i + vec2(1.0, 0.0)), f.x), mix(scatter(i + vec2(0.0, 1.0)), scatter(i + vec2(1.0, 1.0)), f.x), f.y);
        }
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        transformed.xz *= width;
        vec3 foot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float ragged = scatter(floor(foot.xz));
        // How far the wood reaches varies in patches a few hundred metres across, so that its edge is a coast of
        // bays and headlands rather than a circle round the aircraft; never past where trees are planted.
        float stand = blob(foot.xz / 240.0) * 0.65 + blob(foot.xz / 85.0) * 0.35;
        float cut = 0.55 + 0.45 * smoothstep(0.2, 0.8, stand);
        transformed *= 1.0 - smoothstep(0.85, 1.0, distance(foot, cameraPosition) / (reach * cut) + 0.2 * ragged);
      `);
      // Lit the same from behind: light comes through leaves.
      if (leafy) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal *= faceDirection;');
    };
    material.customProgramCacheKey = () => `tree${leafy}`;
    return material;
  };
  // Narrow tiers of drooping boughs make a black spruce; foot at the origin.
  const bough = (radius: number, height: number, y: number, turn: number) => {
    const cone = new THREE.ConeGeometry(radius, height, 10, 1, true);
    const p = cone.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) continue; // The tip stays put.
      const reach = Math.round((Math.atan2(p.getX(i), p.getZ(i)) * 10) / (Math.PI * 2)) % 2 ? 0.7 : 1.15;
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
  // Beyond a few hundred metres a tree is only a few pixels: a handful of triangles will do.
  const spruceFar = graded(new THREE.ConeGeometry(2, 10, 5, 1, true).translate(0, 6, 0).toNonIndexed(), 11.5);
  const birchFar = graded(new THREE.OctahedronGeometry(2.5, 0).scale(1, 1.5, 1).translate(0, 6, 0), 9.5);
  const solid = (width?: { value: number }, range?: { value: number }) => thinned(new THREE.MeshLambertMaterial({ vertexColors: true }), false, width, range);
  /** A bare birch seen from far off is a thin grey thing, not a ball. */
  const bare = { value: 1 };
  const needles = boughs(), leaves = spray(false), twigs = spray(true);
  const cut = (map: THREE.Texture) => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, map, alphaTest: 0.4, side: THREE.DoubleSide });
    return thinned(material, true);
  };
  // Lifted a little to make up for the shade painted into the pictures and the gaps between them.
  const kinds = [
    { geometry: spruce, far: spruceFar, material: cut(needles), distant: solid(), ring: solid(undefined, ringReach), summer: new THREE.Color('#41603a'), winter: new THREE.Color('#5d6f66'), lift: 1.45 },
    { geometry: birch, far: birchFar, material: cut(leaves), distant: solid(bare), ring: solid(bare, ringReach), summer: new THREE.Color('#58733a'), winter: new THREE.Color('#86827f'), lift: 1.4 },
  ];
  const gold = new THREE.Color('#b8922c');
  const colour = (amount: number, autumn: number) => kinds.forEach((k, kind) => {
    // Only the birch turns; spruce stays dark.
    k.distant.color.copy(k.summer).lerp(gold, kind === 1 ? autumn : 0).lerp(k.winter, amount);
    k.ring.color.copy(k.distant.color);
    k.material.color.copy(k.distant.color).multiplyScalar(k.lift);
  });
  let snow = 0, autumn = 0;
  const season = () => {
    colour(snow, autumn);
    kinds[1].material.map = snow > 0.75 ? twigs : leaves;
    bare.value = snow > 0.75 ? 0.4 : 1;
  };
  season();

  // One pool per kind and layer: single trees, their shadows, cones for further off, and the wide tiles' stands.
  const group = new THREE.Group();
  const pools = (['near', 'shadow', 'far', 'ring'] as const).flatMap(layer => kinds.map(k => {
    const geometry = layer === 'near' || layer === 'shadow' ? k.geometry : k.far;
    const material = layer === 'near' ? k.material : layer === 'shadow' ? shadows.material(k.material) : layer === 'far' ? k.distant : k.ring;
    const pool = createPool(geometry, material, layer !== 'shadow');
    group.add(pool.object);
    return { layer, pool };
  }));
  const frustum = new THREE.Frustum(), view = new THREE.Matrix4(), ball = new THREE.Sphere();

  return {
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
     * Stands of cheap trees on the wider tiles, past where single trees are planted. Each is bigger than a
     * close one, since the places are further apart, and all shrink away at the edge of `ringReach`.
     */
    plantRing(places: THREE.Vector3[], scale: number, origin: THREE.Vector3): Stand | null {
      const chosen: THREE.Vector3[][] = [[], []];
      places.forEach((at, i) => chosen[Math.sin(at.x / 300) * Math.cos(at.z / 230) + ((i * 31) % 10) / 14 > 0.75 ? 1 : 0].push(at));
      const matrix = new THREE.Matrix4(), size = new THREE.Vector3(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
      return makeStand(origin, chosen.map((list): Planting => {
        const matrices = new Float32Array(list.length * 16), colours = new Float32Array(list.length * 3);
        list.forEach((at, i) => {
          const k = (0.6 + ((i * 7919) % 100) / 100) * scale, wide = 0.8 + ((i * 101) % 50) / 100;
          matrix.compose(at, turn.setFromAxisAngle(up, i * 2.4), size.set(k * wide, k, k * wide)).toArray(matrices, i * 16);
          const shade = 0.75 + ((i * 3571) % 100) / 200;
          tint.setRGB(shade * (0.92 + ((i * 17) % 10) / 60), shade, shade * 0.95).toArray(colours, i * 3);
        });
        return { count: list.length, matrices, colours };
      }), true);
    },
    /** The trees of a close tile, with their tints. */
    plant(places: THREE.Vector3[], origin: THREE.Vector3): Stand | null {
      const chosen: { at: THREE.Vector3; small?: boolean }[][] = [[], []];
      // Birches grow in stands, so pick them by neighbourhood with a little mixing.
      places.forEach((at, i) => chosen[Math.sin(at.x / 70) * Math.cos(at.z / 55) + ((i * 31) % 10) / 14 > 0.75 ? 1 : 0].push({ at }));
      // Willow and alder shrubs, and young spruce, crowd in beside the trees, so the ground between them is not bare.
      places.forEach((at, i) => {
        if (i % 3) return;
        const turn = i * 2.1, away = 2.5 + ((i * 53) % 40) / 10;
        chosen[i % 9 ? 1 : 0].push({ at: new THREE.Vector3(at.x + Math.cos(turn) * away, at.y - 0.15, at.z + Math.sin(turn) * away), small: true });
      });
      const matrix = new THREE.Matrix4(), size = new THREE.Vector3(), turn = new THREE.Quaternion(), tilt = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), lean = new THREE.Euler(), tint = new THREE.Color();
      return makeStand(origin, chosen.map((list, kind): Planting => {
        const matrices = new Float32Array(list.length * 16), colours = new Float32Array(list.length * 3);
        list.forEach(({ at, small }, i) => {
          const k = small ? 0.2 + ((i * 7919) % 100) / 330 : 0.55 + ((i * 7919) % 100) / 110, wide = (0.8 + ((i * 101) % 50) / 100) * (small && kind === 1 ? 1.5 : 1);
          // A slight lean, more on the shrubs.
          turn.setFromAxisAngle(up, i * 2.4).premultiply(tilt.setFromEuler(lean.set((((i * 37) % 11) - 5) * (small ? 0.02 : 0.008), 0, (((i * 59) % 11) - 5) * (small ? 0.02 : 0.008))));
          matrix.compose(at, turn, size.set(k * wide, k, k * wide)).toArray(matrices, i * 16);
          const shade = 0.75 + ((i * 3571) % 100) / 200;
          tint.setRGB(shade * (0.92 + ((i * 17) % 10) / 60), shade, shade * 0.95).toArray(colours, i * 3);
        });
        return { count: list.length, matrices, colours };
      }), false);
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
      pools.forEach((p, i) => p.pool.set(set[p.layer], i % kinds.length));
      return set;
    },
    /** What is drawn now: instances per layer, and the graphics memory held for them. */
    stats() {
      const sum = (layer: string) => pools.filter(p => p.layer === layer).reduce((n, p) => n + p.pool.count, 0);
      return { near: sum('near'), shadow: sum('shadow'), far: sum('far'), ring: sum('ring'), slots: pools.reduce((n, p) => n + p.pool.capacity, 0) };
    },
  };
}
