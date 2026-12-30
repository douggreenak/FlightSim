import { describe, expect, it } from 'vitest';
import { touchedDown, trails } from '../src/effects';

describe('tyre smoke and contrails', () => {
  it('smokes only on a touchdown at speed', () => {
    expect(touchedDown({ onGround: false }, { onGround: true, groundKts: 60 })).toBe(true);
    expect(touchedDown({ onGround: true }, { onGround: true, groundKts: 60 })).toBe(false);
    expect(touchedDown({ onGround: false }, { onGround: true, groundKts: 5 })).toBe(false);
    expect(touchedDown(null, { onGround: true, groundKts: 60 })).toBe(false);
  });
  it('leaves trails behind the jet up high, lower in winter', () => {
    expect(trails(true, 31000, false)).toBe(true);
    expect(trails(true, 24000, false)).toBe(false);
    expect(trails(true, 24000, true)).toBe(true);
    expect(trails(false, 31000, true)).toBe(false);
  });
});
