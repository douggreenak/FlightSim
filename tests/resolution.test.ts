import { describe, expect, it } from 'vitest';
import { LEAST, nextScale } from '../src/resolution';

describe('resolution', () => {
  it('drops while slow, not below the floor, and recovers when quick', () => {
    let scale = 1;
    for (let i = 0; i < 20; i++) scale = nextScale(scale, 10);
    expect(scale).toBe(LEAST);
    for (let i = 0; i < 20; i++) scale = nextScale(scale, 60);
    expect(scale).toBe(1);
    expect(nextScale(0.8, 35)).toBe(0.8);
  });
});
