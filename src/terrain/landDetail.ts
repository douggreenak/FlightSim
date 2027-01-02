import * as THREE from 'three';
import { LAND_SIZE, landDetailBytes } from './landDetailField';
import { sharedPool } from '../work/shared';

export * from './landDetailField';

/** The detail texture as the ground shader reads it: repeating, mipmapped and filtered trilinear, with this much anisotropic filtering. */
export function landDetailTexture(anisotropy = 8, size = LAND_SIZE) {
  // Made by a worker where there is one (it takes a third of a second on the page); until it arrives the ground is unmodulated (mid grey).
  const pool = sharedPool(), offload = pool.offloads();
  const t = new THREE.DataTexture(offload ? new Uint8Array(size * size * 4).fill(128) : landDetailBytes(size), size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  if (offload) void pool.run('landDetail', { size }, [], -100).then(bytes => { t.image.data = bytes; t.needsUpdate = true; });
  return t;
}
