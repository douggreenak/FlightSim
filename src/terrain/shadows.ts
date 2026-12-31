import * as THREE from 'three';
import type { Atmosphere } from '../atmosphere';

/**
 * Cheap sun shadows for scenery: each tree or building is drawn a second time,
 * slid along the ground away from the sun. Good for flat ground, which is
 * where nearly all of them stand.
 */
export function createShadows(air: Atmosphere) {
  /** A shadow material for things whose origin is this many metres above the ground. */
  const cast = (foot = 0) => {
    const material = new THREE.MeshBasicMaterial({
      color: '#000', transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      // Overlapping shadows darken the ground only once.
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
    });
    material.onBeforeCompile = shader => {
      shader.uniforms.sunDir = air.sunDir;
      shader.uniforms.foot = { value: foot };
      shader.vertexShader = 'uniform vec3 sunDir;\nuniform float foot;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        vec4 world = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        float base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y - foot;
        world.xz -= sunDir.xz / max(sunDir.y, 0.5) * max(world.y - base, 0.0);
        world.y = base + 0.8;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
      `);
    };
    return material;
  };
  const solid = cast();
  const raised = new Map<number, THREE.MeshBasicMaterial>();
  // Leaves and needles cut out of pictures throw shadows of the same shapes.
  const cut = new Map<THREE.MeshLambertMaterial, THREE.MeshBasicMaterial>();
  let wanted = true, lit = 1;
  const shade = new THREE.Color(0, 0, 0);
  return {
    /** How much of the sun reaches the aircraft past the mountains, 0 to 1: the fake shadows fade in the shade of a range. */
    set sunlit(value: number) { lit = value; },
    /** Slower computers go without. */
    set enabled(value: boolean) { wanted = value; },
    /** Fades out under cloud and after sunset. */
    update() {
      // Low winter sun on snow throws fainter, shorter shadows than the long dark smears of a high one.
      const low = Math.max(0, Math.min(1, (air.sunDir.value.y - 0.05) / 0.3));
      // On snow they are shorter (the slide is capped) and bluer, with the contrast kept so that a stand of trees still shows
      // its shade from altitude, but they are not the long grey streaks a high summer sun's would be.
      const snow = air.snow.value;
      const opacity = 0.36 * (1 - 0.2 * snow) * (0.72 + 0.28 * low) * (1 - air.dull.value) * Math.max(0, Math.min(1, air.sunDir.value.y * 9)) * lit;
      shade.setRGB(0.02 * snow, 0.05 * snow, 0.15 * snow);
      for (const material of [solid, ...raised.values(), ...cut.values()]) {
        material.color.copy(shade);
        material.opacity = opacity;
        material.visible = wanted && opacity > 0.02;
      }
      // Birches lose their leaves.
      for (const [leaf, material] of cut) material.map = leaf.map;
    },
    /** The shadow material for things drawn with this material, whose origin is this many metres above the ground. */
    material(leaf: THREE.Material, foot = 0) {
      let material = solid;
      if (foot) {
        material = raised.get(foot) ?? cast(foot);
        raised.set(foot, material);
      } else if ((leaf as THREE.MeshLambertMaterial).alphaTest > 0) {
        const cutout = leaf as THREE.MeshLambertMaterial;
        material = cut.get(cutout) ?? cast();
        material.map = cutout.map;
        material.alphaTest = 0.1; // Below the faintness of the shadow itself.
        cut.set(cutout, material);
      }
      return material;
    },
    /** The shadows of every copy in an instanced mesh. */
    of(mesh: THREE.InstancedMesh, foot = 0) {
      const shadow = new THREE.InstancedMesh(mesh.geometry, this.material(mesh.material as THREE.Material, foot), mesh.count);
      shadow.instanceMatrix = mesh.instanceMatrix;
      shadow.boundingSphere = mesh.boundingSphere;
      return shadow;
    },
  };
}

export type Shadows = ReturnType<typeof createShadows>;
