import { describe, expect, it } from 'vitest';
import { soften } from '../src/ui/touch';

describe('touch stick', () => {
  it('is gentle in the middle and full at the edges', () => {
    expect(soften(0)).toBe(0);
    expect(soften(1)).toBeCloseTo(1);
    expect(soften(-1)).toBeCloseTo(-1);
    expect(soften(0.25)).toBeLessThan(0.25);
  });
});
