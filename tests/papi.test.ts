import { describe, expect, it } from 'vitest';
import { papiReds } from '../src/terrain/airport';

describe('PAPI', () => {
  it('shows two red and two white on the three degree path', () => expect(papiReds(3)).toBe(2));
  it('shows more red when low and more white when high', () => {
    expect([2.2, 2.7, 3.3, 3.8].map(papiReds)).toEqual([4, 3, 1, 0]);
  });
});
