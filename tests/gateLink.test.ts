import { describe, expect, it } from 'vitest';
import { gateStart } from '../src/terrain/gatePose';
import { readLink } from '../src/ui/link';
import gates from '../public/data/gates.json';

describe('gate= link', () => {
  it('is read from the link', () => {
    expect(readLink('?gate=4').gate).toBe('4');
    expect(readLink('?lat=64.8').gate).toBeNull();
  });
  it('puts a Fairbanks gate near the terminal, facing the way the gate does', () => {
    const s = gateStart('4', gates)!;
    expect(s.lat).toBeGreaterThan(64.815);
    expect(s.lat).toBeLessThan(64.818);
    expect(s.lon).toBeGreaterThan(-147.871);
    expect(s.lon).toBeLessThan(-147.866);
    expect(s.headingTrue).toBeCloseTo(355.7, 1);
    expect(s.groundElevFt).toBe(439);
  });
  it('reaches an Anchorage gate by its field code, and ignores the case', () => {
    const ref = (gates.ANC.gates as { ref: string }[])[0].ref;
    const s = gateStart(`anc:${ref.toLowerCase()}`, gates)!;
    expect(s.lat).toBeGreaterThan(61);
    expect(s.lat).toBeLessThan(61.3);
    expect(s.groundElevFt).toBe(128);
  });
  it('gives nothing for a gate that is not there', () => {
    expect(gateStart('99', gates)).toBeNull();
    expect(gateStart(null, gates)).toBeNull();
    expect(gateStart('4', null)).toBeNull();
    expect(gateStart('ZZZ:1', gates)).toBeNull();
  });
});
