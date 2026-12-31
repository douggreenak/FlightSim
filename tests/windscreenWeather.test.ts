import { describe, expect, it } from 'vitest';
import { createWindscreenWeather, type Outside } from '../src/windscreenWeather';

const clear: Outside = { falling: false, snow: false, tempC: 12, cloud: 0, kts: 100, onGround: false, dirt: 0.3 };
const run = (w: ReturnType<typeof createWindscreenWeather>, o: Outside, seconds: number) => {
  for (let i = 0; i < seconds * 10; i++) w.update(0.1, o);
  return w.state;
};

describe('windscreen weather', () => {
  it('stays clean in clear air, with only the season\'s dirt', () => {
    const s = run(createWindscreenWeather(), clear, 60);
    expect(s).toMatchObject({ rain: 0, snow: 0, ice: 0, dirt: 0.3 });
  });
  it('wets in rain and dries off in flight afterwards', () => {
    const w = createWindscreenWeather();
    expect(run(w, { ...clear, falling: true }, 20).rain).toBeGreaterThan(0.9);
    const later = run(w, clear, 10).rain;
    expect(later).toBeLessThan(0.9);
    expect(run(w, clear, 120).rain).toBe(0);
  });
  it('dries slower when parked than at speed', () => {
    const fast = createWindscreenWeather(), slow = createWindscreenWeather();
    run(fast, { ...clear, falling: true }, 20);
    run(slow, { ...clear, falling: true }, 20);
    expect(run(slow, { ...clear, kts: 0, onGround: true }, 20).rain).toBeGreaterThan(run(fast, clear, 20).rain);
  });
  it('catches snow below freezing, but melts it to drops when warm', () => {
    const cold = run(createWindscreenWeather(), { ...clear, falling: true, snow: true, tempC: -8, kts: 0, onGround: true }, 30);
    expect(cold.snow).toBeGreaterThan(0.8);
    expect(cold.rain).toBe(0);
    const warm = run(createWindscreenWeather(), { ...clear, falling: true, snow: true, tempC: 3 }, 30);
    expect(warm.snow).toBe(0);
    expect(warm.rain).toBeGreaterThan(0.5);
  });
  it('ices up in freezing cloud, and clears when it warms', () => {
    const w = createWindscreenWeather();
    const iced = run(w, { ...clear, tempC: -6, cloud: 1 }, 120).ice;
    expect(iced).toBeGreaterThan(0.5);
    expect(run(w, { ...clear, tempC: 5 }, 60).ice).toBeLessThan(iced / 2);
  });
  it('does not ice in dry air, nor on the ground in cloud', () => {
    expect(run(createWindscreenWeather(), { ...clear, tempC: -10 }, 120).ice).toBe(0);
    expect(run(createWindscreenWeather(), { ...clear, tempC: -3, cloud: 1, onGround: true }, 120).ice).toBe(0);
  });
  it('starts with a rim of frost on a cold morning, and no more than a rim', () => {
    const s = createWindscreenWeather().update(0.1, { ...clear, tempC: -30, onGround: true, kts: 0 });
    expect(s.ice).toBeGreaterThan(0.2);
    expect(s.ice).toBeLessThanOrEqual(0.3);
    expect(createWindscreenWeather().update(0.1, { ...clear, tempC: 10, onGround: true }).ice).toBe(0);
  });
  it('treats a long pause as a few seconds', () => {
    const w = createWindscreenWeather();
    expect(w.update(3600, { ...clear, falling: true }).rain).toBeLessThanOrEqual(1);
  });
});
