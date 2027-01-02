import * as THREE from 'three';
import { noiseBytes } from './noiseField';
import { sharedPool } from '../work/shared';

export { noiseField } from './noiseField';

/**
 * A tiling grey texture whose red channel averages one half. The bytes are made by a worker where there is one (about 30 ms
 * saved from the page's start); until they arrive the texture is flat mid grey, which is what the noise averages to.
 */
export function noiseTexture(size = 256, coarsest = 8) {
  const pool = sharedPool(), offload = pool.offloads();
  const data = offload ? new Uint8Array(size * size * 4).fill(128) : noiseBytes(size, coarsest);
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  if (offload) void pool.run('noise', { size, coarsest }, [], -100).then(bytes => { t.image.data = bytes; t.needsUpdate = true; });
  return t;
}
