import { describe, expect, it } from 'vitest';
import { createGroundFeed } from '../src/sim/groundFeed';

const dt = 1 / 60, fps = 150; // 90 knots
const run = (feed: ReturnType<typeof createGroundFeed>, readings: (number | null)[], airborne = true) => readings.map(r => feed.update(r, dt, fps, airborne));

describe('the ground height given to the flight model', () => {
  it('follows terrain as steep as the aircraft could fly into', () => {
    const f = createGroundFeed();
    f.snap(1000);
    // 60 degrees: 1.7 ft up for each foot flown, 2.5 ft a frame at 150 ft a second.
    const out = run(f, Array.from({ length: 60 }, (_, i) => 1000 + i * 2.5 * 1.7));
    expect(out.every((v, i) => v === 1000 + i * 2.5 * 1.7)).toBe(true);
    expect(f.unsure).toBe(false);
  });
  it('holds a jump apart, and takes it up once the readings stay steady', () => {
    const f = createGroundFeed();
    f.snap(1000);
    run(f, Array(10).fill(1000));
    const out = run(f, Array(120).fill(1160)); // 50 m higher, for good
    expect(out[0]).toBeNull(); // unchanged for the flight model
    expect(f.unsure).toBe(false);
    expect(out.slice(0, 50).every(v => v === null)).toBe(true);
    expect(out[119]).toBe(1160);
  });
  it('never passes a glitch that is gone within the steady time', () => {
    const f = createGroundFeed();
    f.snap(1000);
    const seen = run(f, [...Array(10).fill(1000), ...Array(30).fill(1400), ...Array(120).fill(1000)]).filter((v): v is number => v !== null);
    expect(Math.max(...seen)).toBe(1000);
    expect(f.unsure).toBe(false);
  });
  it('treats the first reading after a missing tile as a change of the data, however far the aircraft flew', () => {
    const f = createGroundFeed();
    f.snap(1000);
    run(f, Array(30).fill(null));
    expect(f.unsure).toBe(true);
    const out = run(f, Array(10).fill(1020));
    expect(out.every(v => v === null)).toBe(true);
    expect(run(f, Array(60).fill(1020)).at(-1)).toBe(1020);
  });
  it('takes a believed jump up gently on the wheels, so that they are not thrown', () => {
    const f = createGroundFeed();
    f.snap(1000);
    const out = Array.from({ length: 400 }, () => f.update(1006, dt, 0, false)); // parked: 6 ft is a jump
    const steps = out.filter((v): v is number => v !== null).map((v, i, a) => v - (i ? a[i - 1] : 1000));
    expect(Math.max(...steps)).toBeLessThan(0.05);
    expect(out.at(-1)).toBe(1006);
  });
  it('is not in doubt after a snap to a new place', () => {
    const f = createGroundFeed();
    f.snap(5000);
    expect(f.unsure).toBe(false);
    expect(run(f, [5001])[0]).toBe(5001);
  });
});
