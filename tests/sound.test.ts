import { describe, expect, it } from 'vitest';
import { rumble } from '../src/sound';

describe('wheel rumble', () => {
  it('grows with speed on the ground only', () => {
    expect(rumble(true, 0)).toBe(0);
    expect(rumble(true, 30)).toBeGreaterThan(rumble(true, 10));
    expect(rumble(true, 200)).toBe(1);
    expect(rumble(false, 60)).toBe(0);
  });
});
