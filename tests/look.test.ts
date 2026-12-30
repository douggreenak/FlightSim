import { describe, expect, it } from 'vitest';
import { zoomed } from '../src/ui/look';

describe('zoom', () => {
  it('moves the chase camera outside and narrows the eye inside, within limits', () => {
    const look = { distance: 1, lens: 1 };
    zoomed(look, 2, true);
    expect(look).toEqual({ distance: 2, lens: 1 });
    zoomed(look, 100, true);
    expect(look.distance).toBe(8);
    zoomed(look, 0.01, false);
    expect(look.lens).toBe(0.3);
  });
});
