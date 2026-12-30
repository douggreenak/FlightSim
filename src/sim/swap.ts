import type { Aircraft } from './aircraft';
import type { Start } from './fdm';

/** The Cessna cannot get much higher than this. */
const CESSNA_CEILING_FT = 13000;

/** Where a different aircraft takes over from this one: the same spot, heading and, in the air, height. */
export function takeOver(s: { lat: number; lon: number; headingTrue: number; altFt: number; aglFt: number; onGround: boolean }, to: Aircraft): Start {
  const groundElevFt = s.altFt - s.aglFt;
  const at = { lat: s.lat, lon: s.lon, headingTrue: s.headingTrue };
  if (s.onGround) return { ...at, groundElevFt };
  // Never so low that there is no time to take hold of it.
  let altFt = Math.max(s.altFt, groundElevFt + 500);
  if (!to.jet) altFt = Math.max(groundElevFt + 500, Math.min(altFt, CESSNA_CEILING_FT));
  // Low down it comes set up to land: slow, with the gear and flaps out.
  return { ...at, groundElevFt, altFt, approach: altFt - groundElevFt < 2500 };
}
