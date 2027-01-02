import { describe, expect, it } from 'vitest';
import { centred, facing, facingBoth, focusOn, glide, release, zoomed, type Look } from '../src/ui/look';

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

describe('looking closely at a display', () => {
  const home = () => ({ yaw: 0.1, pitch: -0.05, distance: 1, lens: 1 }) as Look;

  it('faces a point: right of the eye is a turn to the right, below it is a glance down', () => {
    const level = facing([0, 0, 0], [0, 0, -1], 0, 1);
    expect(level.yaw).toBeCloseTo(0);
    expect(level.pitch).toBeCloseTo(0);
    // Positive yaw turns the view to the left, so a point on the right is a negative one.
    expect(facing([0, 0, 0], [1, 0, -1], 0, 1).yaw).toBeCloseTo(-Math.PI / 4);
    expect(facing([0, 0, 0], [0, -1, -1], 0, 1).pitch).toBeCloseTo(-Math.PI / 4);
    // The eye already looks down by `down`, which is added back to the glance.
    expect(facing([0, 0, 0], [0, -1, -1], 0.2, 1).pitch).toBeCloseTo(-Math.PI / 4 + 0.2);
  });

  it('faces the middle of two displays side by side, and a second press goes back', () => {
    const pair = facingBoth([0, 0, 0], [-1, 0, -2], [1, 0, -2], 0, 0.5);
    expect(pair.yaw).toBeCloseTo(0);
    expect(pair.lens).toBe(0.5);
    const left = facing([0, 0, 0], [-1, 0, -2], 0, 1), right = facing([0, 0, 0], [1, 0, -2], 0, 1);
    expect(pair.yaw).toBeLessThan(left.yaw);
    expect(pair.yaw).toBeGreaterThan(right.yaw);
    const look = home();
    focusOn(look, 'Flight displays', pair);
    expect(look.focus).toBe('Flight displays');
    focusOn(look, 'Flight displays', pair);
    expect(look.glide).toMatchObject({ yaw: 0.1, pitch: -0.05, lens: 1 });
  });

  it('eases in on the display, and a second click goes back to the view it left', () => {
    const look = home(), pose = { yaw: -0.4, pitch: -0.3, lens: 0.4 };
    focusOn(look, 'nd', pose);
    for (let i = 0; i < 200; i++) glide(look, 1 / 60);
    expect(look).toMatchObject({ ...pose, glide: null, focus: 'nd' });
    focusOn(look, 'nd', pose);
    for (let i = 0; i < 200; i++) glide(look, 1 / 60);
    expect(look).toMatchObject({ yaw: 0.1, pitch: -0.05, lens: 1, focus: null });
  });

  it('moves from one display to another without losing the way back', () => {
    const look = home();
    focusOn(look, 'a', { yaw: -0.4, pitch: -0.3, lens: 0.4 });
    for (let i = 0; i < 200; i++) glide(look, 1 / 60);
    focusOn(look, 'b', { yaw: 0.2, pitch: -0.3, lens: 0.4 });
    for (let i = 0; i < 200; i++) glide(look, 1 / 60);
    expect(look.yaw).toBeCloseTo(0.2);
    focusOn(look, 'b', { yaw: 0.2, pitch: -0.3, lens: 0.4 });
    for (let i = 0; i < 200; i++) glide(look, 1 / 60);
    expect(look).toMatchObject({ yaw: 0.1, pitch: -0.05, lens: 1 });
  });

  it('takes the short way round, and stops when the pilot takes hold', () => {
    const look = { yaw: 3, pitch: 0, distance: 1, lens: 1 } as Look;
    focusOn(look, 'x', { yaw: -3, pitch: 0, lens: 1 });
    glide(look, 0.1);
    // 3 to -3 is only 0.28 radians the other way, through pi.
    expect(Math.abs(look.yaw)).toBeGreaterThan(3);
    release(look);
    const held = look.yaw;
    glide(look, 0.5);
    expect(look.yaw).toBe(held);
  });

  it('looking ahead cancels it all', () => {
    const look = home();
    focusOn(look, 'a', { yaw: -0.4, pitch: -0.3, lens: 0.4 });
    centred(look);
    expect(look).toMatchObject({ yaw: 0, pitch: 0, lens: 1, glide: null, back: null, focus: null });
  });
});
