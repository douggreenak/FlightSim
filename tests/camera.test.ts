import { describe, expect, it } from 'vitest';
import { aboveGround, CLEARANCE_M, clampFov, horizontalFov, MAX_HORIZONTAL_DEG, MAX_VERTICAL_DEG, MIN_HORIZONTAL_DEG, readFov, REFERENCE_ASPECT, scaledHorizontal, SOFT_M, verticalFov, verticalOf } from '../src/camera';

describe('field of view from the screen shape', () => {
  it('gives back the width asked for on a 16:9 screen', () => {
    for (const h of [60, 70, 90]) expect(horizontalFov(verticalFov(h, REFERENCE_ASPECT), REFERENCE_ASPECT)).toBeCloseTo(h, 5);
  });
  it('keeps the height and shows more to the sides on a wider screen, without stretching the edges', () => {
    const wide = verticalFov(70, 21 / 9);
    expect(wide).toBeCloseTo(verticalFov(70, REFERENCE_ASPECT), 5);
    expect(horizontalFov(wide, 21 / 9)).toBeGreaterThan(70);
    expect(horizontalFov(wide, 21 / 9)).toBeLessThan(MAX_HORIZONTAL_DEG);
  });
  it('stops widening past a super ultrawide monitor', () => {
    expect(horizontalFov(verticalFov(90, 32 / 9), 32 / 9)).toBeCloseTo(MAX_HORIZONTAL_DEG, 5);
    expect(horizontalFov(verticalFov(70, 32 / 9), 32 / 9)).toBeLessThanOrEqual(MAX_HORIZONTAL_DEG + 1e-9);
  });
  it('keeps some width on a squarer or upright screen, within the vertical limit', () => {
    expect(horizontalFov(verticalFov(70, 4 / 3), 4 / 3)).toBeCloseTo(MIN_HORIZONTAL_DEG, 5);
    expect(verticalFov(70, 0.45)).toBe(MAX_VERTICAL_DEG);
    // A player who asked for a narrow view gets it.
    expect(horizontalFov(verticalFov(52, 4 / 3), 4 / 3)).toBeGreaterThanOrEqual(52 - 1e-9);
  });
  it('is a natural lens, about 60 to 75 degrees across, for the default cockpit views on 16:9', () => {
    expect(verticalFov(70, REFERENCE_ASPECT)).toBeGreaterThan(40);
    expect(verticalFov(70, REFERENCE_ASPECT)).toBeLessThan(45);
    expect(verticalOf(70, REFERENCE_ASPECT)).toBeCloseTo(43.0, 0);
  });
  it('scales the other views with the setting, and leaves them alone with none', () => {
    expect(scaledHorizontal(66, null, 70)).toBe(66);
    expect(scaledHorizontal(66, 70, 70)).toBeCloseTo(66, 9);
    expect(scaledHorizontal(66, 90, 70)).toBeGreaterThan(66);
    expect(scaledHorizontal(66, 55, 70)).toBeLessThan(66);
  });
  it('reads a saved setting, and rejects rubbish', () => {
    expect(readFov(null)).toBeNull();
    expect(readFov('')).toBeNull();
    expect(readFov('abc')).toBeNull();
    expect(readFov('85')).toBe(85);
    expect(readFov('500')).toBe(110);
    expect(clampFov(10)).toBe(50);
  });
});

describe('the camera floor', () => {
  const { outside: C } = CLEARANCE_M, { outside: S } = SOFT_M;
  it('leaves a camera well above the ground alone', () => {
    expect(aboveGround(120, 100, C, S)).toBe(120);
    expect(aboveGround(100 + C + S, 100, C, S)).toBe(100 + C + S);
  });
  it('lifts a camera under the ground to at least the clearance above it, however deep', () => {
    for (const y of [99.9, 90, 0, -500, -1e6]) expect(aboveGround(y, 100, C, S)).toBeGreaterThanOrEqual(100 + C);
    expect(aboveGround(-1e6, 100, C, S)).toBeCloseTo(100 + C, 9);
  });
  it('never puts the camera below its own height minus nothing above the soft range, and never below the floor', () => {
    for (let y = 95; y < 110; y += 0.05) expect(aboveGround(y, 100, C, S)).toBeGreaterThanOrEqual(100 + C - 1e-9);
  });
  it('is smooth: no jump as the camera dips, and it never falls as the camera rises', () => {
    let last = aboveGround(90, 100, C, S);
    for (let y = 90; y < 110; y += 0.01) {
      const now = aboveGround(y, 100, C, S);
      expect(now - last).toBeGreaterThanOrEqual(-1e-9);
      expect(now - last).toBeLessThan(0.0101);
      last = now;
    }
  });
  it('does nothing where the ground is not known', () => {
    expect(aboveGround(5, null, C, S)).toBe(5);
    expect(aboveGround(5, NaN, C, S)).toBe(5);
  });
  it('lets an eye in the cockpit stay within a few centimetres of where it is on the ground', () => {
    const { inside: c } = CLEARANCE_M, { inside: s } = SOFT_M;
    // A Cessna pilot's eye a little over 1.5 m up: it does not move.
    expect(aboveGround(101.6, 100, c, s)).toBe(101.6);
    expect(aboveGround(101.2, 100, c, s)).toBeCloseTo(101.2, 1);
  });
});
