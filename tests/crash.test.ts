import { describe, expect, it } from 'vitest';
import { crashLine, crashReason, createCrashWatch, safeStartAlt, spawnAlt, startGround, stuck } from '../src/sim/crash';

describe('the ground a start must clear', () => {
  it('is the higher of the coarse and the fine reading, so a slope under the coarse one is cleared', () => {
    expect(startGround(610, 690)).toBe(690);
    expect(startGround(700, 650)).toBe(700);
  });
  it('uses the one that is known, and is null when none is', () => {
    expect(startGround(null, 400)).toBe(400);
    expect(startGround(400, undefined)).toBe(400);
    expect(startGround(null, null, NaN)).toBeNull();
  });
  it('gives the same start height for the same link whichever reading came first (day and night alike)', () => {
    const height = (a: number | null, b: number | null) => safeStartAlt(439, (startGround(a, b) ?? 0) / 0.3048);
    expect(height(null, 133.8)).toBe(height(133.8, null));
  });
});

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

describe('where a start with a height is put', () => {
  it('sets the aircraft on the ground when the height asked for is at or under the ground', () => {
    expect(spawnAlt(439, 439)).toBeNull(); // the field's own height, as in alt=439 at Fairbanks
    expect(spawnAlt(440, 432)).toBeNull();
    expect(spawnAlt(2000, 3500)).toBeNull(); // inside the hillside
    expect(spawnAlt(-50, 400)).toBeNull();
  });
  it('lifts a start just over the ground, and leaves one with room', () => {
    expect(spawnAlt(700, 439)).toBe(1439);
    expect(spawnAlt(900, 439)).toBe(1439); // under 500 ft of room
    expect(spawnAlt(1000, 439)).toBe(1000);
    expect(spawnAlt(12500, 2000)).toBe(12500);
  });
  it('gives one answer for one request, whenever it is asked, and keeps the height when the ground is not known', () => {
    expect(spawnAlt(2000, 1300)).toBe(spawnAlt(2000, 1300));
    expect(spawnAlt(439, NaN)).toBe(439);
  });
});

describe('the verdict of one moment', () => {
  const parked = { aglFt: 4.5, vsFpm: 0, pitch: 0, roll: 0, gearPos: 1, groundHeightFt: 4.5 };
  const cessna = { wingReachFt: 18, wingClearFt: 6, hardFpm: 1800, gsKts: 80 }, jet = { wingReachFt: 59, wingClearFt: 14, hardFpm: 1500, gsKts: 140 };
  it('counts a touchdown far harder than a bad landing, by the aircraft', () => {
    expect(crashReason({ ...parked, ...cessna, vsFpm: -2300, onGround: true })).toMatch(/too hard/);
    expect(crashReason({ ...parked, ...jet, vsFpm: -1700, onGround: true })).toMatch(/too hard/);
    expect(crashReason({ ...parked, aglFt: 5.2, vsFpm: -3000, onGround: false })).toMatch(/too hard/);
    expect(crashReason({ ...parked, aglFt: 9, vsFpm: -3000, onGround: false })).toBeNull(); // still 4.5 ft up: not yet
  });
  it('forgives a firm, a hard and a bad landing', () => {
    for (const fpm of [300, 700, 1000, 1200, 1500, 1700]) expect(crashReason({ ...parked, ...cessna, vsFpm: -fpm, onGround: true }), `${fpm} fpm Cessna`).toBeNull();
    for (const fpm of [300, 700, 1000, 1200, 1400]) expect(crashReason({ ...parked, ...jet, vsFpm: -fpm, onGround: true }), `${fpm} fpm 737`).toBeNull();
  });
  it('uses the worst sink of the moment, not the one a strut has already slowed', () => {
    expect(crashReason({ ...parked, ...cessna, vsFpm: -300, sinkFpm: -2000, onGround: true })).toMatch(/too hard/);
    expect(crashReason({ ...parked, ...cessna, vsFpm: -300, sinkFpm: -1400, onGround: true })).toBeNull();
  });
  it('counts a cartwheel at speed, and not a wing that touches at a gentle bank or at walking pace', () => {
    expect(crashReason({ ...parked, ...cessna, roll: 70, aglFt: 4.5 })).toMatch(/wing/);
    expect(crashReason({ ...parked, ...cessna, roll: 45, aglFt: 4.5 })).toBeNull(); // the wing on the grass at a gentle bank
    expect(crashReason({ ...parked, ...cessna, roll: 70, aglFt: 4.5, gsKts: 10 })).toBeNull();
    expect(crashReason({ ...parked, ...cessna, roll: 70, aglFt: 13 })).toBeNull(); // too high for the wing to reach
    expect(crashReason({ ...parked, ...jet, roll: 60, aglFt: 3.6 + 2 })).toMatch(/wing/);
  });
  it('counts a nose-over or tail strike at speed, and not a scrape at walking pace or an ordinary attitude', () => {
    expect(crashReason({ ...parked, ...cessna, pitch: -45, aglFt: 4.6 })).toMatch(/nose/);
    expect(crashReason({ ...parked, ...cessna, pitch: -15, aglFt: 4.6 })).toBeNull();
    expect(crashReason({ ...parked, ...cessna, pitch: -45, aglFt: 4.6, gsKts: 8 })).toBeNull();
    expect(crashReason({ ...parked, ...cessna, pitch: 40 })).toMatch(/tail/);
    expect(crashReason({ ...parked, ...cessna, pitch: 27 })).toBeNull();
    expect(crashReason({ ...parked, ...cessna, pitch: -45, aglFt: 11, onGround: false })).toBeNull();
  });
  it('counts a belly landing at speed, and the body in the ground at speed', () => {
    expect(crashReason({ ...parked, ...jet, gearPos: 0 })).toMatch(/gear up/);
    expect(crashReason({ ...parked, ...jet, gearPos: 0, gsKts: 10 })).toBeNull();
    expect(crashReason({ ...parked, ...cessna, aglFt: -5, gsKts: 80 })).toMatch(/hit the ground/);
    expect(crashReason({ ...parked, ...cessna, aglFt: -5, gsKts: 0, vsFpm: -3000 })).toMatch(/hit the ground/); // straight down
  });
  it('does not count taxiing into soft things, a bank or a start a little low, but calls the aircraft stuck', () => {
    const slow = { ...parked, ...cessna, aglFt: -3, gsKts: 12 };
    expect(crashReason(slow)).toBeNull();
    expect(stuck(slow)).toBe(true);
    expect(stuck({ ...slow, aglFt: 2 })).toBe(false);
    expect(stuck({ ...slow, gsKts: 90 })).toBe(false); // that is a crash, not stuck
  });
  it('counts a landing on water at speed, and not a take-off run from it or one at walking pace', () => {
    const wet = { ...parked, ...cessna, onGround: true, water: true };
    expect(crashReason({ ...wet, onGroundS: 0.2 })).toMatch(/water/);
    expect(crashReason({ ...wet, onGroundS: 8 })).toBeNull();
    expect(crashReason({ ...wet, onGroundS: 0.2, gsKts: 15 })).toBeNull();
    expect(crashReason({ ...wet, onGroundS: 0.2, water: false })).toBeNull();
  });
  it('counts nothing far above the ground, whatever the attitude', () => {
    expect(crashReason({ ...parked, ...cessna, aglFt: 3000, roll: 120, pitch: -80, vsFpm: -5000 })).toBeNull();
  });
});

describe('the crash watch', () => {
  const air = { aglFt: 300, vsFpm: 0, pitch: 0, roll: 0, gearPos: 1, groundHeightFt: 4.5, onGround: false };
  const extra: { groundFt: number; mapFt: number | null; altFt: number; unsure: boolean; gs: number; water?: boolean } = { groundFt: 439, mapFt: 439, altFt: 739, unsure: false, gs: 80 };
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
    const r = w.step({ ...air, aglFt: 4.5, vsFpm: -2500, onGround: true }, dt, extra);
    expect(r?.reason).toMatch(/too hard/);
    expect(r?.numbers).toMatchObject({ aglFt: 4.5, vsFpm: -2500, sinkFpm: -2500, groundFt: 439, onGround: true });
    expect(crashLine(r!.numbers)).toMatch(/agl 4\.5 ft, ground 439 ft \(map 439\).*vs -2500/);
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
  it('says a crash is a crash, and says nothing more for a few seconds after the aircraft is put back', () => {
    const w = createCrashWatch();
    feed(w, {}, 2);
    expect(feed(w, { aglFt: -30 }, 0.5)?.kind).toBe('crash');
    w.hold(4);
    expect(feed(w, { aglFt: -30 }, 3)).toBeNull();
    expect(feed(w, { aglFt: -30 }, 2)?.kind).toBe('crash');
  });
  it('lifts an aircraft that sits in the ground at walking pace, and does not call that a crash', () => {
    const w = createCrashWatch();
    feed(w, {}, 2);
    expect(feed(w, { aglFt: -3 }, 0.3, { ...extra, gs: 10 })).toBeNull();
    const r = feed(w, { aglFt: -3 }, 0.5, { ...extra, gs: 10 });
    expect(r?.kind).toBe('stuck');
  });
  it('counts a touchdown on water only when told the ground is water', () => {
    const w = createCrashWatch();
    feed(w, {}, 2);
    const wet = { aglFt: 4.5, onGround: true };
    expect(feed(w, wet, 0.5, extra)).toBeNull();
    const v = createCrashWatch();
    feed(v, {}, 2);
    expect(feed(v, wet, 0.5, { ...extra, water: true })?.reason).toMatch(/water/);
  });
});
