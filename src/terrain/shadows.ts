import * as THREE from 'three';
import type { Atmosphere } from '../atmosphere';

/**
 * Cheap sun shadows for scenery: each tree or building is drawn a second time,
 * slid along the ground away from the sun. Good for flat ground, which is
 * where nearly all of them stand.
 */
export function createShadows(air: Atmosphere) {
  const material = new THREE.MeshBasicMaterial({
    color: '#000', transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // Overlapping shadows darken the ground only once.
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.sunDir = air.sunDir;
    shader.vertexShader = 'uniform vec3 sunDir;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 world = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
      float base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;
      world.xz -= sunDir.xz / max(sunDir.y, 0.3) * max(world.y - base, 0.0);
      world.y = base + 0.8;
      vec4 mvPosition = viewMatrix * world;
      gl_Position = projectionMatrix * mvPosition;
    `);
  };
  let wanted = true;
  return {
    /** Slower computers go without. */
    set enabled(value: boolean) { wanted = value; },
    /** Fades out under cloud and after sunset. */
    update() {
      material.opacity = 0.36 * (1 - air.dull.value) * Math.max(0, Math.min(1, air.sunDir.value.y * 12));
      material.visible = wanted && material.opacity > 0.02;
    },
    /** The shadows of every copy in an instanced mesh. */
    of(mesh: THREE.InstancedMesh) {
      const shadow = new THREE.InstancedMesh(mesh.geometry, material, mesh.count);
      shadow.instanceMatrix = mesh.instanceMatrix;
      shadow.boundingSphere = mesh.boundingSphere;
      return shadow;
    },
  };
}

export type Shadows = ReturnType<typeof createShadows>;
