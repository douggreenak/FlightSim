import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';

/**
 * Where the sun's rays, coming along `sun` (the direction towards the sun),
 * strike level ground at height `ground` after passing a point at (x, y, z).
 */
export function cast(sun: { x: number; y: number; z: number }, x: number, y: number, z: number, ground: number): [number, number] {
  const k = (Math.max(y, ground) - ground) / Math.max(sun.y, 0.15);
  return [x - sun.x * k, z - sun.z * k];
}

/** How strongly the shadow shows: fades under cloud, at dusk and with height. */
export function strength(sunUp: number, dull: number, aglFt: number): number {
  const sun = Math.max(0, Math.min(1, sunUp * 12));
  const height = Math.max(0, Math.min(1, 1 - (aglFt - 800) / 2200));
  // Full in thin cloud, gone under a thick overcast.
  return Math.max(0, Math.min(1, (0.85 - dull) / 0.3)) * sun * height;
}

/**
 * One copy of the aircraft's outline carried down the sun's rays. (It was three, each seen through a slightly different sun, to blur it: on
 * a tall aircraft the three landed a metre apart and showed as stacked, stair-stepped ghosts of the wing and tail. The real sun's penumbra
 * is a centimetre for every metre of height, so a single outline is the truer picture; the softness comes from the contact shadow below.)
 */
const BLUR: [number, number][] = [[0, 0]];
export const PER_COPY = 0.4;
/** How much stronger the sun's silhouette is drawn when seen from the cockpit than from outside. */
export const COCKPIT_GAIN = 1.25;
/**
 * Contact shadow: the skylight that the aircraft shuts out from the ground just under it. Each part is
 * carried straight down, darkest where it nearly touches (a nacelle, the belly, a gear door) and gone
 * by this height. It does not depend on the sun, so it stays under cloud.
 */
export const CONTACT_HEIGHT = 2.8;
/** How dark the contact shadow is, as a share of full, for a part this high (metres) over the ground; `reach` is the height it fades out at, more for a bigger aircraft. */
export const contactDark = (height: number, reach = CONTACT_HEIGHT) => Math.max(0, Math.min(1, 1 - Math.max(0, height) / reach)) ** 1.2;
const CONTACT: [number, number][] = [[0, 0]];
export const CONTACT_PER_COPY = 0.5;
/** The soft dark ellipse under the fuselage: how dark at most, and its width as a share of the aircraft's length (within limits, in metres). */
export const BLOB_DARK = 0.42, BLOB_WIDTH = 0.16, BLOB_MIN = 1.7, BLOB_MAX = 6.5;

/** The size of the contact blob for an aircraft this long, as its half-length and half-width in metres. */
export function blobSize(length: number): [number, number] {
  return [length * 0.5, Math.max(BLOB_MIN, Math.min(BLOB_MAX, length * BLOB_WIDTH)) * 0.5 + length * 0.04];
}
/** The drawn ground lies this far above the terrain's height, under the runway's surfacing. */
const LIFT = 0.6;

/** Whether a part sits inside something that casts no shadow (the pilot, the cabin). */
const isNoShadow = (node: THREE.Object3D, ancestor: THREE.Object3D) => {
  for (let n: THREE.Object3D | null = node; n; n = n.parent) {
    if (n.userData.noShadow) return true;
    if (n === ancestor) break;
  }
  return false;
};

const isInside = (node: THREE.Object3D, ancestor: THREE.Object3D) => {
  for (let n: THREE.Object3D | null = node; n; n = n.parent) if (n === ancestor) return true;
  return false;
};

/**
 * The aircraft's shadow on the ground: every vertex of the aircraft is carried
 * along the sun's rays down to the ground, so wing and fuselage land where they
 * should, with a dark patch under each tyre. The copies are drawn with a
 * stencil, so that overlapping parts darken the ground only once each.
 */
export function createAircraftShadow(air: Atmosphere) {
  const ground = { value: 0 };
  const reach = { value: CONTACT_HEIGHT };
  const materials = BLUR.map(([bx, bz], i) => {
    const m = new THREE.MeshBasicMaterial({
      color: '#000', transparent: true, opacity: PER_COPY, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      stencilWrite: true, stencilRef: 2 + i, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
    });
    m.customProgramCacheKey = () => 'aircraft-shadow';
    m.onBeforeCompile = shader => {
      shader.uniforms.sunDir = air.sunDir;
      shader.uniforms.groundY = ground;
      shader.uniforms.blur = { value: new THREE.Vector2(bx, bz) };
      shader.vertexShader = 'uniform vec3 sunDir;\nuniform float groundY;\nuniform vec2 blur;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        vec4 world = modelMatrix * vec4(transformed, 1.0);
        float up = max(world.y - groundY, 0.0);
        world.xz -= (sunDir.xz / max(sunDir.y, 0.15) + blur) * up;
        world.y = groundY + ${LIFT.toFixed(2)};
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
      `);
    };
    return m;
  });

  const contact = CONTACT.map(([bx, bz], i) => {
    const m = new THREE.MeshBasicMaterial({
      color: '#000', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      stencilWrite: true, stencilRef: 6 + i, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
    });
    m.customProgramCacheKey = () => 'aircraft-contact';
    m.onBeforeCompile = shader => {
      shader.uniforms.groundY = ground;
      shader.uniforms.blur = { value: new THREE.Vector2(bx, bz) };
      shader.uniforms.reachUp = reach;
      shader.vertexShader = 'uniform float groundY;\nuniform vec2 blur;\nvarying float vUp;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        vec4 world = modelMatrix * vec4(transformed, 1.0);
        vUp = max(world.y - groundY, 0.0);
        world.xz += blur;
        world.y = groundY + ${(LIFT + 0.02).toFixed(2)};
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
      `);
      shader.fragmentShader = 'uniform float reachUp;\nvarying float vUp;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        diffuseColor.a *= pow(clamp(1.0 - vUp / reachUp, 0.0, 1.0), 1.2);
      `);
    };
    return m;
  });

  const root = new THREE.Group();
  root.visible = false;
  let pairs: [THREE.Object3D, THREE.Object3D][] = [];
  let copies: THREE.Object3D[] = [];

  // A soft dark spot under each tyre.
  const spot = spotTexture();
  const spotMaterial = new THREE.MeshBasicMaterial({ map: spot, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, opacity: 0 });
  // One soft ellipse under the fuselage and gear: the sky the airframe shuts out of the ground beneath it, whatever the sun does.
  const blobMap = blobTexture();
  const blobMaterial = new THREE.MeshBasicMaterial({ map: blobMap, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, opacity: 0 });
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), blobMaterial);
  blob.renderOrder = 1;
  blob.visible = false;
  root.add(blob);
  let blobFrom = { z: 0, half: [4, 1] as [number, number] };
  const spots: THREE.Mesh[] = [];
  const unit = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const scratch = new THREE.Vector3();

  return {
    root,
    /** Copies the aircraft's parts into shadow casters. */
    use(source: THREE.Object3D, wheels: [number, number, number][], contactReach = CONTACT_HEIGHT) {
      reach.value = contactReach;
      // The fuselage's length and where it lies: from the parts that cast shadows (not lamps, glass or glare).
      {
        source.updateWorldMatrix(true, true);
        const inverse = new THREE.Matrix4().copy(source.matrixWorld).invert(), box = new THREE.Box3(), corner = new THREE.Vector3();
        source.traverse(o => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || !m.geometry || isNoShadow(o, source) || m.material instanceof THREE.MeshBasicMaterial || (m.material as THREE.Material).transparent) return;
          m.geometry.computeBoundingBox();
          const b = m.geometry.boundingBox!, to = new THREE.Matrix4().multiplyMatrices(inverse, m.matrixWorld);
          for (let i = 0; i < 8; i++) box.expandByPoint(corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(to));
        });
        const length = box.isEmpty() ? 8 : box.max.z - box.min.z;
        blobFrom = { z: box.isEmpty() ? 0 : (box.max.z + box.min.z) / 2, half: blobSize(Math.min(length, 60)) };
      }
      for (const c of copies) root.remove(c);
      pairs = [];
      copies = [...materials, ...contact].map(material => {
        const flat = source.clone(true);
        const live: [THREE.Object3D, THREE.Object3D][] = [], leave: THREE.Object3D[] = [];
        const walk = (from: THREE.Object3D, to: THREE.Object3D) => {
          // The whole aircraft is placed by `update`, and shows even when only the cockpit does.
          if (from !== source) live.push([from, to]);
          // Things inside the aircraft's skin, such as the pilot, cast none.
          if (from.userData.noShadow) {
            leave.push(to);
            return;
          }
          if (to instanceof THREE.Mesh) {
            const solid = !(to.material as THREE.Material).transparent;
            // Lamps, glare and the faint spinning disc cast no shadow.
            const lamp = (to.material as THREE.Material) instanceof THREE.MeshBasicMaterial;
            to.material = material;
            to.frustumCulled = false;
            to.userData.casts = solid && !lamp;
          } else if (to instanceof THREE.Sprite || to instanceof THREE.Light) {
            to.userData.casts = false;
          }
          from.children.forEach((child, i) => walk(child, to.children[i]));
        };
        walk(source, flat);
        for (const gone of leave) gone.removeFromParent();
        pairs.push(...live.filter(([, to]) => !leave.some(l => l === to || isInside(to, l))));
        flat.position.set(0, 0, 0);
        flat.quaternion.identity();
        flat.visible = true;
        flat.userData.casts = true;
        root.add(flat);
        return flat;
      });
      for (const s of spots) root.remove(s);
      spots.length = 0;
      for (const [x, y, z] of wheels) {
        const mesh = new THREE.Mesh(unit, spotMaterial);
        mesh.userData.at = new THREE.Vector3(x, y, z);
        mesh.renderOrder = 2;
        spots.push(mesh);
        root.add(mesh);
      }
    },
    /**
     * Lays the shadow of the aircraft at `position` and `attitude` on ground of height `height`.
     * `ambient` (0 to 1) is how much of the sky-shade contact shadow shows, where it is drawn at all.
     */
    update(position: THREE.Vector3, attitude: THREE.Quaternion, height: number, power: number, soft = true, ambient = 0) {
      const shaded = ambient > 0.01 && soft;
      root.visible = (power > 0.01 || shaded) && copies.length > 0;
      blob.visible = false;
      if (!root.visible) return;
      ground.value = height;
      // Seen from the cockpit, one copy at a time is enough, and only a little darker than from outside: at 2.4 times it was nearly black, and the wing's
      // shadow seen past the window sill read as a black shard hanging in the air over a lake or a ditch (the silhouette lies on the flat ground under the aircraft).
      materials.forEach((m) => (m.opacity = PER_COPY * power * (soft ? 1 : COCKPIT_GAIN)));
      contact.forEach(m => (m.opacity = CONTACT_PER_COPY * ambient));
      copies.forEach((c, i) => (c.visible = i < materials.length ? power > 0.01 && (soft || i === 0) : shaded));
      for (const [from, to] of pairs) {
        to.position.copy(from.position);
        to.quaternion.copy(from.quaternion);
        to.scale.copy(from.scale);
        to.matrixAutoUpdate = from.matrixAutoUpdate;
        if (!from.matrixAutoUpdate) to.matrix.copy(from.matrix);
        to.visible = from.visible && to.userData.casts !== false;
      }
      for (const c of copies) {
        c.position.copy(position);
        c.quaternion.copy(attitude);
      }
      // The tyre spots are in world coordinates, so the root itself stays put.
      const yaw = new THREE.Euler().setFromQuaternion(attitude, 'YXZ').y;
      let near = 0;
      for (const s of spots) {
        scratch.copy(s.userData.at as THREE.Vector3).applyQuaternion(attitude).add(position);
        const clearance = Math.max(0, scratch.y - height);
        const fade = Math.max(0, 1 - clearance / 1.5);
        near = Math.max(near, fade);
        s.visible = fade > 0.02;
        s.position.set(scratch.x, height + LIFT, scratch.z);
        s.rotation.y = yaw;
        const width = 0.5 + 0.25 * fade;
        s.scale.set(width, 1, width * 1.9);
      }
      spotMaterial.opacity = 0.5 * Math.max(0.35, power) * near;
      // The blob lies under the fuselage while the aircraft is close to the ground, and fades out as it climbs.
      const lift = Math.max(0, position.y - height), close = Math.max(0, 1 - lift / (reach.value * 2.2));
      if (shaded && close > 0.02) {
        blob.visible = true;
        scratch.set(0, 0, blobFrom.z).applyQuaternion(attitude).add(position);
        blob.position.set(scratch.x, height + LIFT + 0.01, scratch.z);
        blob.rotation.y = yaw;
        blob.scale.set(blobFrom.half[1] * 2, 1, blobFrom.half[0] * 2);
        blobMaterial.opacity = BLOB_DARK * ambient * close;
      }
    },
  };
}

/** A soft dark spot, for under a tyre. */
export function spotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, soft = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  soft.addColorStop(0, 'rgba(0,0,0,1)');
  soft.addColorStop(0.45, 'rgba(0,0,0,0.55)');
  soft.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = soft;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** The soft ellipse under a fuselage: the sky the airframe shuts out of the ground beneath it, whatever the sun does. */
export function blobTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  const image = g.createImageData(64, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) {
    // A rounded box, softest at the rim, darkest along the middle (a long ridge under the fuselage).
    const u = Math.abs((x + 0.5) / 32 - 1), v = Math.abs((y + 0.5) / 64 - 1);
    const d = Math.max(0, 1 - (v ** 4 + u ** 2) ** 0.5);
    image.data.set([0, 0, 0, Math.round(255 * Math.min(1, d * 1.6) ** 1.5)], (y * 64 + x) * 4);
  }
  g.putImageData(image, 0, 0);
  return new THREE.CanvasTexture(c);
}
