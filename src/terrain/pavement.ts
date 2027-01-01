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
  sheet: 0.082,
  worn: 0.094,
  paint: 0.11,
  text: 0.12,
  /** The foot of the ploughed snow along a runway's edge. */
  berm: 0.05,
};

/** What the drawn aprons were lowered by (from 0.28 m): the things standing on them come down with them. */
export const APRON_DROP_M = 0.28 - PAVE.apron;
