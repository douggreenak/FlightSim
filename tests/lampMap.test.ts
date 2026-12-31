import { describe, expect, it } from 'vitest';
import { LAMP_LENSES } from '../src/ui/lampMap';
import { LENSES } from '../src/ui/lampSpots';
import { LAMPS, LAMP_COLOUR } from '../src/sim/systems737';

describe('the overhead annunciators in the 3D cockpit', () => {
  it('every annunciator the systems raise has a lens in the model, of the right colour', () => {
    for (const name of LAMPS) {
      const lens = LAMP_LENSES[name];
      expect(lens, name).toHaveLength(1);
      expect(!!LENSES[lens[0]][11], name).toBe(LAMP_COLOUR[name] === 'blue');
    }
  });
  it('no two annunciators share a lens', () => {
    const all = LAMPS.flatMap(n => LAMP_LENSES[n]);
    expect(new Set(all).size).toBe(all.length);
  });
  it('the lens table is whole: 13 numbers or fewer a row, normals facing down into the cockpit', () => {
    expect(LENSES.length).toBeGreaterThan(90);
    for (const l of LENSES) {
      expect(l).toHaveLength(12);
      expect(l[4]).toBeLessThan(0);
    }
  });
});
