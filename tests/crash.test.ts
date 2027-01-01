import { describe, expect, it } from 'vitest';
import { crashLine, crashReason, createCrashWatch, safeStartAlt } from '../src/sim/crash';

describe('starting in the air', () => {
  it('lifts a start inside the terrain well clear of it (healy-2000 over high ground)', () => {
    expect(safeStartAlt(2000, 3500)).toBe(4500);
    expect(safeStartAlt(2000, 2000)).toBe(3000);
    expect(safeStartAlt(-50, 400)).toBe(1400);
  });
  it('lifts a start that is only just above the coarse ground', () => {
    expect(safeStartAlt(2300, 2000)).toBe(3000);
  });
  it('leaves a start with room alone', () => {
    expect(safeStartAlt(2000, 1300)).toBe(2000);
    expect(safeStartAlt(2500, 2000)).toBe(2500);
    expect(safeStartAlt(12500, 2000)).toBe(12500);
  });
  it('leaves it alone when the ground is unknown', () => {
    expect(safeStartAlt(2000, NaN)).toBe(2000);
  });
  it('the aircraft that would have started inside terrain no longer counts as a crash', () => {
    const at = (altFt: number, groundFt: number) => ({ aglFt: safeStartAlt(altFt, groundFt) - groundFt, vsFpm: 0, pitch: 0, roll: 0, gearPos: 1, groundHeightFt: 0 });
    expect(crashReason(at(2000, 3500))).toBeNull();
  });
});

describe('the verdict of one moment', () => {
  const parked = { aglFt: 4.5, vsFpm: 0, pitch: 0, roll: 0, gearPos: 1, groundHeightFt: 4.5 };
  const cessna = { wingReachFt: 18, wingClearFt: 6 }, jet = { wingReachFt: 59, wingClearFt: 14 };
  it('counts a hard touchdown and a dive', () => {
    expect(crashReason({ ...parked, vsFpm: -1200 })).toMatch(/too hard/);
    expect(crashReason({ ...parked, aglFt: 9, vsFpm: -2500, onGround: false })).toBeNull(); // still 4.5 ft up: not yet
    expect(crashReason({ ...parked, aglFt: 5.2, vsFpm: -2500, onGround: false })).toMatch(/too hard/);
    expect(crashReason({ ...parked, aglFt: -30, vsFpm: -2500 })).toMatch(/too hard/);
  });
  it('uses the worst sink of the moment, not the one a strut has already slowed', () => {
    expect(crashReason({ ...parked, vsFpm: -300, sinkFpm: -1400, onGround: true })).toMatch(/too hard/);
  });
  it('counts a wing that reaches the ground, and not one still high above it', () => {
    expect(crashReason({ ...parked, ...cessna, roll: 45, aglFt: 4.5 })).toMatch(/wing/);
    expect(crashReason({ ...parked, ...cessna, roll: 45, aglFt: 12 })).toBeNull();
    expect(crashReason({ ...parked, ...cessna, roll: 35, aglFt: 11.5 })).toBeNull();
    expect(crashReason({ ...parked, aglFt: 11.5, roll: 35 })).toMatch(/wing/); // no geometry given: as before
    expect(crashReason({ aglFt: 3.6 + 8, vsFpm: 0, pitch: 0, roll: 40, gearPos: 1, groundHeightFt: 3.6, ...jet })).toMatch(/wing/);
  });
  it('counts the nose only at the ground, and not a nose down while braking on the wheels', () => {
    expect(crashReason({ ...parked, pitch: -15, aglFt: 4.6 })).toMatch(/nose/);
    expect(crashReason({ ...parked, pitch: -15, aglFt: 11, onGround: false })).toBeNull();
    expect(crashReason({ ...parked, pitch: -15, onGround: true, onGroundS: 5 })).toBeNull();
    expect(crashReason({ ...parked, pitch: -15, onGround: true, onGroundS: 0.5 })).toMatch(/nose/);
    expect(crashReason({ ...parked, pitch: -30, onGround: true, onGroundS: 5 })).toMatch(/nose/);
  });
  it('counts the tail, gear up, and the ground above the aircraft', () => {
    expect(crashReason({ ...parked, pitch: 27 })).toMatch(/tail/);
    expect(crashReason({ ...parked, pitch: 27, aglFt: 11, onGround: false })).toBeNull();
    expect(crashReason({ ...parked, gearPos: 0 })).toMatch(/gear up/);
    expect(crashReason({ ...parked, aglFt: -5 })).toMatch(/hit the ground/);
  });
});

describe('the crash watch', () => {
  const air = { aglFt: 300, vsFpm: 0, pitch: 0, roll: 0, gearPos: 1, groundHeightFt: 4.5, onGround: false };
  const extra = { groundFt: 439, mapFt: 439, altFt: 739, unsure: false, gs: 80 };
  const dt = 1 / 120;
  /** Feeds a state for seconds and returns the first report. */
  const feed = (watch: ReturnType<typeof createCrashWatch>, s: object, seconds: number, e = extra) => {
    for (let t = 0; t < seconds; t += dt) { const r = watch.step({ ...air, ...s }, dt, e); if (r) return r; }
    return null;
  };
  it('says nothing in the first second of a flight, whatever the numbers', () => {
    const w = createCrashWatch();
    expect(feed(w, { aglFt: -40 }, 0.9)).toBeNull();
    expect(feed(w, { aglFt: -40 }, 0.5)).not.toBeNull();
  });
  it('waits a tenth of a second for a contact that is not a hard touchdown', () => {
    const w = createCrashWatch();
    feed(w, {}, 2);
    expect(feed(w, { aglFt: -1 }, 0.05)).toBeNull();
    expect(feed(w, {}, 0.5)).toBeNull();
    expect(feed(w, { aglFt: -1 }, 0.3)?.reason).toMatch(/hit the ground/);
  });
  it('reports a hard touchdown at once, with the numbers', () => {
    const w = createCrashWatch();
    feed(w, {}, 2);
    const r = w.step({ ...air, aglFt: 4.5, vsFpm: -1500, onGround: true }, dt, extra);
    expect(r?.reason).toMatch(/too hard/);
    expect(r?.numbers).toMatchObject({ aglFt: 4.5, vsFpm: -1500, sinkFpm: -1500, groundFt: 439, onGround: true });
    expect(crashLine(r!.numbers)).toMatch(/agl 4\.5 ft, ground 439 ft \(map 439\).*vs -1500/);
  });
  it('does not count being in the ground while the ground is in doubt, unless a wheel is on it', () => {
    const w = createCrashWatch();
    feed(w, {}, 2);
    expect(feed(w, { aglFt: -20 }, 0.5, { ...extra, unsure: true })).toBeNull();
    expect(feed(w, { aglFt: -20, onGround: true }, 0.5, { ...extra, unsure: true })).not.toBeNull();
  });
  it('calls a flight model that gave up near the ground a crash at the ground', () => {
    const w = createCrashWatch();
    feed(w, { aglFt: 20 }, 2);
    expect(w.step({ ...air, aglFt: NaN }, dt, extra)?.reason).toBe('You hit the ground.');
  });
});
