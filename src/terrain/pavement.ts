import type * as THREE from 'three';

/**
 * How high each layer of drawn pavement lies above the levelled ground, in metres. The aircraft stands on that ground
 * (`heightAt`, the same surface as the terrain mesh where a runway has been levelled), so these are how far the wheels
 * sink into what is drawn: small enough to be unseen, big enough that the layers do not flicker through each other and
 * the mesh (the depth buffer is logarithmic, so polygon offsets cannot be used).
 *
 * They were 0.28 to 0.47 m once, which put the wheels of a Cessna half way into the runway.
 */
export const PAVE = {
  /** Aprons, ramps and the paved shoulders of runways. */
  apron: 0.04,
  shoulder: 0.05,
  /** A taxiway away from a runway, and where it meets one (it rises to the runway's own level). */
  taxiway: 0.05,
  taxiwayAtRunway: 0.07,
  /** The centre line, painted on a taxiway. */
  taxiLine: 0.02,
  /** Yellow hold-short lines across a taxiway. */
  hold: 0.09,
  /** Things that rest on an apron: the parked military aircraft. */
  rest: 0.06,
  /** The runway, then its layers, each above the last: the snow sheet, worn rubber, paint, and the numbers. */
  runway: 0.07,
  /** Wear along a runway's edge: over the runway and its shoulder, under the snow. */
  edge: 0.076,
  sheet: 0.082,
  worn: 0.094,
  paint: 0.11,
  text: 0.12,
  /** The foot of the ploughed snow along a runway's edge. */
  berm: 0.05,
};

/** What the drawn aprons were lowered by (from 0.28 m): the things standing on them come down with them. */
export const APRON_DROP_M = 0.28 - PAVE.apron;

/**
 * Pavement rises with the distance from the eye. The drawn terrain mesh and the pavement both follow the elevation data, but the
 * mesh by its own triangles (65 m wide on Low, 15 m at best) and the pavement by its own (down to 15 m), so that a few
 * centimetres to a decimetre apart the mesh stands through the asphalt as ragged patches of bare ground; the lift above the ground
 * cannot be more than a few centimetres (the aircraft's wheels stand on that ground), and the depth buffer is logarithmic, so no polygon offset.
 * The eye cannot tell a hand's breadth at 150 m, so beyond `from` metres every pavement layer is raised `per` metres for each metre
 * of distance, at most `most` metres: the layers keep their order (all rise alike), and near the ground they lie as low as ever.
 * The most is half a metre because what does not rise stays on the ground: the runways (their lamps stand on them, low), the aircraft,
 * vehicles and tie-downs. At that height a step of the pavement against a runway's edge is under two pixels from 300 m and more, and an
 * aircraft's wheels sunk by it are as small; the lamps on the taxiways and aprons rise with them (`lampMaterial`'s `rise`).
 */
export const RISE = { from: 50, per: 0.002, most: 0.5 };

/** The rise in GLSL, given the vertex in world space: how many metres up. */
export const RISE_GLSL = `clamp((distance(cameraPosition, rw) - ${RISE.from.toFixed(1)}) * ${RISE.per.toFixed(5)}, 0.0, ${RISE.most.toFixed(2)})`;

/** The same rise in plain code, for a test. */
export const riseAt = (distanceM: number) => Math.max(0, Math.min(RISE.most, (distanceM - RISE.from) * RISE.per));

/** Gives a material of pavement, or of paint on it, the rise: apply it to every layer that lies on the ground of an airfield. */
export function pavementRise<M extends THREE.Material>(material: M): M {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      { vec3 rw = (modelMatrix * vec4(transformed, 1.0)).xyz; transformed.y += ${RISE_GLSL}; }`);
  };
  material.customProgramCacheKey = () => `${key}-rise`;
  return material;
}

/** How far the drawn ground is sunk under the outlines of aprons (and stand pads): the pavement lies on the aircraft's ground, the mesh by its own triangles, and this is the most the two may differ before the mesh stands through. */
export const PAVED_SINK_M = 0.7;
