import type { LampName } from '../sim/systems737';
import { LENSES } from './lampSpots';

/**
 * Where each annunciator is on the overhead: the middle of its lens (x, z, in cockpit metres) and whether
 * it is a blue one. The lenses were found in the model by tools/make_lamp_spots.py; their labels (the
 * amber and blue pictures of the model's overhead) say which is which.
 */
const PLACES: Record<LampName, [number, number, boolean]> = {
  'fuel-laft': [-0.3246, -0.3444, false], 'fuel-lfwd': [-0.2961, -0.3444, false], 'fuel-rfwd': [-0.2556, -0.3444, false], 'fuel-raft': [-0.2271, -0.3444, false],
  'fuel-ctr-l': [-0.2901, -0.2982, false], 'fuel-ctr-r': [-0.2616, -0.2982, false],
  'bat-disch': [-0.1619, 0.0256, false], 'standby-off': [-0.1159, -0.0846, false],
  'transfer-1': [-0.1682, -0.2649, false], 'transfer-2': [-0.0635, -0.2649, false],
  'hyd-eng-1': [0.0649, -0.1179, false], 'hyd-elec-2': [0.0966, -0.1179, false], 'hyd-elec-1': [0.1381, -0.1179, false], 'hyd-eng-2': [0.1683, -0.1179, false],
  'pack-1': [0.2427, -0.1576, false], 'pack-2': [0.3079, -0.1576, false], 'cab-alt': [0.26, -0.238, false],
  'gen-off-1': [-0.1682, -0.2872, true], 'gen-off-2': [-0.0635, -0.2872, true], 'apu-gen-off': [-0.1161, -0.2872, true],
  'eng-valve-1': [-0.3202, -0.202, true], 'eng-valve-2': [-0.2306, -0.202, true], 'spar-valve-1': [-0.3202, -0.2136, true], 'spar-valve-2': [-0.2306, -0.2136, true],
  'xfeed-open': [-0.2759, -0.2528, true], 'grd-pwr': [-0.1147, -0.2043, true],
};

/** The lens (index into LENSES) of each annunciator: the nearest of the right colour. */
export const LAMP_LENSES: Record<LampName, number[]> = (() => {
  const out = {} as Record<LampName, number[]>;
  for (const [name, [x, z, blue]] of Object.entries(PLACES) as [LampName, [number, number, boolean]][]) {
    let best = -1, near = Infinity;
    LENSES.forEach((l, i) => {
      if (!!l[11] !== blue) return;
      const d = Math.hypot(l[0] - x, l[2] - z);
      if (d < near) [best, near] = [i, d];
    });
    out[name] = near < 0.012 ? [best] : [];
  }
  return out;
})();
