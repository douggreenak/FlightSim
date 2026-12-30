import * as THREE from 'three';
import type { LatLon } from '../nav/geo';
import { createElevation, imagery } from './source';
import { children, demTile, DETAIL, type Detail, rootTiles, tileDistanceM, tileKey, tilePoint, tileWidthM, wantsSplit, type Tile } from './tiles';

const SEGMENTS = 32;

interface Node { mesh?: THREE.Mesh; loading?: boolean; failed?: number; used: number }

/** Streams textured terrain around the aircraft, finer when closer. */
export function createTerrain(local: (p: LatLon) => THREE.Vector3, flatten: (p: LatLon, m: number) => number, anisotropy: number) {
  const group = new THREE.Group();
  const elevation = createElevation();
  let nodes = new Map<string, Node>();
  let frame = 0, pending = 0;
  let detail: Detail = DETAIL.normal;
  /** How much the imagery is whitened for winter. */
  const snow = { value: 0 };
  const snowy = (shader: { uniforms: Record<string, unknown>; fragmentShader: string }) => {
    shader.uniforms.snow = snow;
    // Open ground turns white; dark forest stays darker.
    shader.fragmentShader = 'uniform float snow;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      vec4 ground = texture2D(map, vMapUv);
      float light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      vec3 white = min(vec3(0.16 + light * 4.0), vec3(0.82)) * vec3(0.95, 0.98, 1.04);
      diffuseColor *= vec4(mix(ground.rgb, white, snow * 0.88), ground.a);
    `);
  };
  /** Darkens the imagery at dusk and night. */
  const tint = new THREE.Color(1, 1, 1);

  async function build(t: Tile, node: Node) {
    const owner = nodes;
    node.loading = true;
    pending++;
    try {
      const [dem, image] = await Promise.all([elevation.load(demTile(t)), imagery(t)]);
      if (owner !== nodes) return; // The world moved while loading.
      const side = SEGMENTS + 3; // One extra ring all round hangs down to hide seams.
      const centre = local(tilePoint(t, 0.5, 0.5));
      const position = new Float32Array(side * side * 3), uv = new Float32Array(side * side * 2);
      const drop = tileWidthM(t) * 0.04;
      for (let j = 0; j < side; j++) {
        for (let i = 0; i < side; i++) {
          const skirt = i === 0 || j === 0 || i === side - 1 || j === side - 1;
          const u = Math.max(0, Math.min(1, (i - 1) / SEGMENTS)), v = Math.max(0, Math.min(1, (j - 1) / SEGMENTS));
          const p = tilePoint(t, u, v), at = local(p), k = j * side + i;
          position.set([at.x - centre.x, flatten(p, elevation.sample(dem, p)) - (skirt ? drop : 0), at.z - centre.z], k * 3);
          uv.set([u, 1 - v], k * 2);
        }
      }
      const index: number[] = [];
      for (let j = 0; j < side - 1; j++) {
        for (let i = 0; i < side - 1; i++) {
          const a = j * side + i;
          index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geometry.setIndex(index);
      const texture = new THREE.Texture(image);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = anisotropy;
      texture.flipY = false; // Already flipped when decoded.
      texture.needsUpdate = true;
      node.mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, color: tint }));
      (node.mesh.material as THREE.Material).onBeforeCompile = snowy;
      node.mesh.position.set(centre.x, 0, centre.z);
      node.mesh.visible = false;
      group.add(node.mesh);
    } catch (e) {
      console.warn('Terrain tile failed', e);
      node.failed = performance.now();
    } finally {
      node.loading = false;
      pending--;
    }
  }

  function dispose(node: Node) {
    if (!node.mesh) return;
    group.remove(node.mesh);
    const material = node.mesh.material as THREE.MeshBasicMaterial;
    (material.map!.image as ImageBitmap).close();
    material.map!.dispose();
    material.dispose();
    node.mesh.geometry.dispose();
  }

  function node(t: Tile) {
    let n = nodes.get(tileKey(t));
    if (!n) nodes.set(tileKey(t), (n = { used: frame }));
    n.used = frame;
    return n;
  }

  const request = (t: Tile, n: Node) => {
    if (!n.mesh && !n.loading && pending < 16 && !(n.failed && performance.now() - n.failed < 10000)) void build(t, n);
  };

  function show(t: Tile, at: LatLon, heightM: number) {
    const n = node(t);
    if (wantsSplit(t, at, heightM, detail)) {
      const parts = children(t).map(c => [c, node(c)] as const);
      parts.sort((a, b) => tileDistanceM(a[0], at, heightM) - tileDistanceM(b[0], at, heightM));
      parts.forEach(([c, part]) => request(c, part));
      // Keep showing this tile until all four children are ready.
      if (parts.every(([, part]) => part.mesh)) {
        parts.forEach(([c]) => show(c, at, heightM));
        return;
      }
    }
    request(t, n);
    if (n.mesh) n.mesh.visible = true;
  }

  return {
    group,
    heightAt(p: LatLon): number | null {
      const h = elevation.heightAt(p);
      return h === null ? null : flatten(p, h);
    },
    setDetail(value: Detail) {
      detail = value;
    },
    setSnow(value: number) {
      snow.value = value;
    },
    setBrightness(value: number) {
      tint.setScalar(value);
      for (const n of nodes.values()) (n.mesh?.material as THREE.MeshBasicMaterial | undefined)?.color.copy(tint);
    },
    /** Coarser heights (about 260 m a pixel) for long radio paths, to limit downloads. */
    farHeightAt: (p: LatLon) => elevation.heightAt(p, 8),
    /** Call every frame; heightM is the height above the ground. */
    update(at: LatLon, heightM: number) {
      frame++;
      for (const n of nodes.values()) if (n.mesh) n.mesh.visible = false;
      for (const root of rootTiles(at)) show(root, at, Math.max(0, heightM));
      if (frame % 300 === 0) {
        for (const [key, n] of nodes) {
          if (frame - n.used > 600 && !n.loading) {
            dispose(n);
            nodes.delete(key);
          }
        }
      }
    },
    /** Drop everything built around the old origin. */
    clear() {
      nodes.forEach(dispose);
      nodes = new Map();
    },
  };
}
