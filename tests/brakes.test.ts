import { describe, expect, it } from 'vitest';
import { AUTOBRAKE_FPS2, AUTOBRAKE_LABEL, BRAKES_737, DRY, G_FPS2, KT_TO_FPS, createBrakes, fade, nextAutobrake, surfaceFactor, surfaceName, type BrakeInput } from '../src/sim/brakes';

const base: BrakeInput = { dt: 1 / 120, onGround: true, mainsDown: true, groundFps: 140 * KT_TO_FPS, weightLbs: 148000, pedal: 0, parking: false, throttle: 0, autobrake: 0, surface: 1, ambientC: 15, jet: true };
const settle = (b: ReturnType<typeof createBrakes>, i: Partial<BrakeInput>, seconds: number) => {
  let out = b.update({ ...base, ...i });
  for (let t = 0; t < seconds; t += base.dt) out = b.update({ ...base, ...i });
  return out;
};

describe('surface friction', () => {
  it('is 1 dry and falls with water, snow and ice', () => {
    expect(surfaceFactor(DRY)).toBe(1);
    const wet = surfaceFactor({ ...DRY, film: 1 }), pooled = surfaceFactor({ ...DRY, film: 1, puddle: 0.9 });
    const snow = surfaceFactor({ ...DRY, snow: 1 }), ice = surfaceFactor({ ...DRY, film: 1, ice: 1 });
    expect(wet).toBeLessThan(0.6);
    expect(pooled).toBeLessThan(wet);
    expect(snow).toBeLessThan(0.45);
    expect(ice).toBeLessThan(0.15);
    expect(ice).toBeGreaterThan(0.05);
  });
  it('names the runway as a pilot would', () => {
    expect(surfaceName(DRY)).toBe('dry');
    expect(surfaceName({ ...DRY, film: 0.8 })).toBe('wet');
    expect(surfaceName({ ...DRY, snow: 1 })).toBe('snow');
    expect(surfaceName({ ...DRY, film: 1, ice: 1 })).toBe('ice');
  });
  it('is the worst of them, not their sum', () => {
    expect(surfaceFactor({ film: 0.3, puddle: 0, ice: 0, snow: 0.2 })).toBeGreaterThan(0.8);
  });
});

describe('brake heat', () => {
  it('fades the brakes only when they are very hot', () => {
    expect(fade(300)).toBe(1);
    expect(fade(500)).toBe(1);
    expect(fade(750)).toBeLessThan(0.95);
    expect(fade(1000)).toBeCloseTo(0.6, 2);
    expect(fade(1500)).toBeCloseTo(0.6, 2);
  });
  it('heats with braking and cools afterwards', () => {
    const b = createBrakes(BRAKES_737);
    settle(b, { pedal: 1 }, 5);
    const hot = b.tempC;
    expect(hot).toBeGreaterThan(100);
    settle(b, { pedal: 0, groundFps: 0 }, 1200);
    expect(b.tempC).toBeLessThan(hot * 0.75);
    expect(b.tempC).toBeGreaterThan(15);
  });
});

describe('pedals', () => {
  it('give at most the brakes\' own friction dry, and at most what a wet or icy surface allows', () => {
    const dry = settle(createBrakes(BRAKES_737), { pedal: 1 }, 2);
    expect(dry.mu).toBeCloseTo(BRAKES_737.maxMu, 2);
    const wet = settle(createBrakes(BRAKES_737), { pedal: 1, surface: surfaceFactor({ ...DRY, film: 1, puddle: 0.9 }) }, 2);
    expect(wet.mu).toBeLessThan(dry.mu * 0.85);
    const ice = settle(createBrakes(BRAKES_737), { pedal: 1, surface: 0.12 }, 2);
    expect(ice.mu).toBeLessThan(0.1);
    expect(ice.staticFactor).toBeCloseTo(0.12, 2);
  });
  it('build over a second or so, let go at once, and need the main wheels on the ground', () => {
    const b = createBrakes(BRAKES_737);
    const first = b.update({ ...base, pedal: 1 });
    expect(first.mu).toBeLessThan(0.05);
    expect(settle(b, { pedal: 1 }, 1).mu).toBeGreaterThan(0.35);
    expect(b.update({ ...base, pedal: 0 }).mu).toBe(0);
    expect(settle(b, { pedal: 1, mainsDown: false }, 0.5).mu).toBe(0);
  });
  it('set the flight model\'s brake position so that its friction equals the coefficient asked for', () => {
    const out = settle(createBrakes(BRAKES_737), { pedal: 1 }, 2);
    // JSBSim: rolling + (static * factor - rolling) * position.
    expect(0.02 + (0.8 * out.staticFactor - 0.02) * out.position).toBeCloseTo(out.mu, 2);
    const half = settle(createBrakes(BRAKES_737), { pedal: 0.5 }, 2);
    expect(half.mu).toBeCloseTo(0.21, 2);
  });
});

describe('autobrake', () => {
  it('cycles OFF, 1, 2, 3, MAX, RTO and round', () => {
    let a = nextAutobrake(0);
    const seen: string[] = [AUTOBRAKE_LABEL[0]];
    for (let i = 0; i < 6; i++) { seen.push(AUTOBRAKE_LABEL[a]); a = nextAutobrake(a); }
    expect(seen.join(' ')).toBe('OFF 1 2 3 MAX RTO OFF');
    expect(a).toBe(1);
    expect(AUTOBRAKE_FPS2.map(x => +(x / G_FPS2).toFixed(3))).toEqual([0, 0.124, 0.155, 0.224]);
  });
  it('waits for the levers to be at idle, and does not brake with them forward', () => {
    const b = createBrakes(BRAKES_737);
    expect(settle(b, { autobrake: 2, throttle: 0.5 }, 3).mu).toBe(0);
    expect(b.active).toBe(false);
  });
  it('holds its deceleration: adds pressure while the aircraft slows too little and gives it up when it slows enough', () => {
    const b = createBrakes(BRAKES_737);
    // Decelerating at 0.05 g, which is less than 2 asks for (0.155 g), so the pressure builds.
    let v = 140 * KT_TO_FPS;
    let mu = 0;
    for (let t = 0; t < 8; t += base.dt) { v -= 0.05 * G_FPS2 * base.dt; mu = b.update({ ...base, autobrake: 2, groundFps: v }).mu; }
    expect(b.active).toBe(true);
    expect(mu).toBeGreaterThan(0.05);
    const building = mu;
    // Decelerating at 0.3 g (much more than asked for): it backs off.
    for (let t = 0; t < 6; t += base.dt) { v -= 0.3 * G_FPS2 * base.dt; mu = b.update({ ...base, autobrake: 2, groundFps: v }).mu; }
    expect(mu).toBeLessThan(building);
  });
  it('MAX and RTO ask for everything the brakes have, RTO only above 88 knots', () => {
    const max = settle(createBrakes(BRAKES_737), { autobrake: 4 }, 3);
    expect(max.mu).toBeCloseTo(BRAKES_737.maxMu, 2);
    const slow = createBrakes(BRAKES_737);
    expect(settle(slow, { autobrake: 5, groundFps: 60 * KT_TO_FPS }, 3).mu).toBe(0);
    const fast = createBrakes(BRAKES_737);
    expect(settle(fast, { autobrake: 5, groundFps: 120 * KT_TO_FPS }, 3).mu).toBeGreaterThan(0.35);
  });
  it('disarms when the thrust levers go forward or the pedals go down, and arms again when the selector is turned', () => {
    const b = createBrakes(BRAKES_737);
    settle(b, { autobrake: 3 }, 3);
    expect(b.autobrake).toBe(3);
    settle(b, { autobrake: 3, throttle: 0.6 }, 0.1);
    expect(b.disarmed).toBe(true);
    expect(b.autobrake).toBe(0);
    expect(settle(b, { autobrake: 3, throttle: 0 }, 2).mu).toBe(0);
    settle(b, { autobrake: 2 }, 3);
    expect(b.disarmed).toBe(false);
    expect(b.active).toBe(true);
    settle(b, { autobrake: 2, pedal: 1 }, 0.1);
    expect(b.disarmed).toBe(true);
  });
  it('the parking brake is not a pedal: it does not disarm it', () => {
    const b = createBrakes(BRAKES_737);
    settle(b, { autobrake: 3 }, 3);
    settle(b, { autobrake: 3, pedal: 1, parking: true }, 0.1);
    expect(b.disarmed).toBe(false);
  });
  it('is only the jet\'s', () => {
    expect(settle(createBrakes(BRAKES_737), { autobrake: 4, jet: false }, 3).mu).toBe(0);
  });
});
