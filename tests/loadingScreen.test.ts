import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DRIFT_S, FADE_S, HOLD_S, MAX_SLIDES, MIN_SHOW_MS, READY_HOLD_MS, STAGES, TIPS, TIP_S, atFraction, createProgress, drift, fadeDelay, frugal, hiddenBy, nextSlide, parseManifest, slidesFor, tipAt,
} from '../src/ui/loadingPlan';

describe('the loading screen manifest', () => {
  it('keeps good slides in order and drops the rest', () => {
    const m = parseManifest({ slides: [
      { file: 'a.webp', caption: '  Denali,   10,000 ft ' }, { file: '../secret.webp', caption: 'x' }, { file: 'a.webp', caption: 'again' },
      { file: 'b.txt', caption: 'x' }, { caption: 'no file' }, null, 7, { file: 'c.jpg' }] });
    expect(m.slides).toEqual([{ file: 'a.webp', caption: 'Denali, 10,000 ft' }, { file: 'c.jpg', caption: '' }]);
    expect(m.video).toBe(true);
  });
  it('never fails on a broken file: the screen just has no pictures', () => {
    for (const bad of [null, undefined, 'x', 5, [], {}, { slides: 'no' }]) expect(parseManifest(bad).slides).toEqual([]);
  });
  it('allows at most MAX_SLIDES, and a manifest can switch the film off', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ file: `s${i}.webp`, caption: `n${i}` }));
    expect(parseManifest({ slides: many, video: false })).toMatchObject({ video: false });
    expect(parseManifest({ slides: many }).slides).toHaveLength(MAX_SLIDES);
  });
  it('cuts a very long caption', () => {
    expect(parseManifest({ slides: [{ file: 'a.webp', caption: 'x'.repeat(500) }] }).slides[0].caption).toHaveLength(80);
  });
});

describe('the pictures for the aircraft about to load', () => {
  const all = parseManifest({ slides: [
    { file: 'c1.webp', caption: 'Cessna one', aircraft: ['c172'] }, { file: 'j1.webp', caption: 'Jet one', aircraft: 'b738max' },
    { file: 'x.webp', caption: 'Both' }, { file: 'c2.webp', caption: 'Cessna two', aircraft: ['c172'] }, { file: 'j2.webp', caption: 'Jet two', aircraft: ['b738max'] },
    { file: 'bad.webp', caption: 'Bad ids', aircraft: [5, '../x'] }] }).slides;
  it('reads which aircraft a picture is for, and treats a broken entry as for every aircraft', () => {
    expect(all[0].aircraft).toEqual(['c172']);
    expect(all[1].aircraft).toEqual(['b738max']);
    expect(all[2].aircraft).toBeUndefined();
    expect(all[5].aircraft).toBeUndefined();
  });
  it('never shows the other aircraft\'s pictures', () => {
    expect(slidesFor(all, 'b738max').map(s => s.file).sort()).toEqual(['bad.webp', 'j1.webp', 'j2.webp', 'x.webp']);
    expect(slidesFor(all, 'c172').map(s => s.file).sort()).toEqual(['bad.webp', 'c1.webp', 'c2.webp', 'x.webp']);
  });
  it('opens on another picture on another visit, keeping the order round', () => {
    const a = slidesFor(all, 'c172', 0).map(s => s.file), b = slidesFor(all, 'c172', 1).map(s => s.file);
    expect(b[0]).toBe(a[1]);
    expect([...b.slice(-1), ...b.slice(0, -1)]).toEqual(a);
    expect(slidesFor(all, 'c172', -3)).toHaveLength(a.length);
    expect(slidesFor(all, 'c172', a.length).map(s => s.file)).toEqual(a);
  });
  it('shows everything when nothing was made for that aircraft, and handles empty and single lists', () => {
    const plain = all.filter(s => !s.aircraft);
    expect(slidesFor(plain, 'b738max')).toEqual(plain);
    expect(slidesFor(all.filter(s => s.aircraft?.[0] === 'c172'), 'b738max')).toHaveLength(2);
    expect(slidesFor([], 'c172', 4)).toEqual([]);
    expect(slidesFor(plain, null, 3)).toHaveLength(plain.length);
  });
});

describe('the shipped pictures', () => {
  const dir = join(__dirname, '..', 'public', 'loading');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const { slides } = parseManifest(manifest);
  it('are a small, complete set that every entry of the manifest points to', () => {
    expect(slides.length).toBeGreaterThanOrEqual(6);
    expect(slides).toHaveLength(manifest.slides.length);
    let total = 0;
    for (const s of slides) {
      expect(existsSync(join(dir, s.file)), s.file).toBe(true);
      expect(s.caption.length, `${s.file} has a caption`).toBeGreaterThan(3);
      const size = statSync(join(dir, s.file)).size;
      expect(size, `${s.file} size`).toBeLessThan(260 * 1024);
      total += size;
    }
    expect(total).toBeLessThan(2 * 1024 * 1024);
  });
  it('give each aircraft its own short set, and the 737 never gets the Cessna seat', () => {
    for (const id of ['c172', 'b738max']) {
      const set = slidesFor(slides, id);
      expect(set.length, id).toBeGreaterThanOrEqual(4);
      expect(set.length, id).toBeLessThanOrEqual(6);
      expect(set.reduce((n, s) => n + statSync(join(dir, s.file)).size, 0), `${id} download`).toBeLessThan(1.5 * 1024 * 1024);
    }
    expect(slidesFor(slides, 'b738max').map(s => s.file)).not.toContain('fairbanks-runway-cessna-summer.webp');
    expect(slidesFor(slides, 'b738max').filter(s => s.aircraft).length).toBeGreaterThanOrEqual(3);
  });
});

describe('the slideshow', () => {
  it('moves to the next picture that has arrived, and never waits for one that has not', () => {
    expect(nextSlide(0, [true, true, true])).toBe(1);
    expect(nextSlide(0, [true, false, true])).toBe(2);
    expect(nextSlide(2, [true, false, true])).toBe(0);
    expect(nextSlide(0, [true, false, false])).toBeNull();
    expect(nextSlide(0, [true])).toBeNull();
    expect(nextSlide(0, [])).toBeNull();
  });
  it('fades for less time than a picture is shown, and drifts for as long as it is visible', () => {
    expect(FADE_S).toBeLessThan(HOLD_S / 2);
    expect(DRIFT_S).toBeCloseTo(HOLD_S + FADE_S);
  });
  it('pans and zooms gently and never shows an edge', () => {
    for (let i = -2; i < 12; i++) {
      const { from, to } = drift(i);
      for (const k of [from, to]) {
        expect(k.s).toBeGreaterThanOrEqual(1.03);
        expect(k.s).toBeLessThanOrEqual(1.2);
        expect(Math.abs(k.x)).toBeLessThan(hiddenBy(k.s));
        expect(Math.abs(k.y)).toBeLessThan(hiddenBy(k.s));
      }
      expect(Math.abs(to.s - from.s)).toBeLessThan(0.15);
    }
    expect(drift(0)).not.toEqual(drift(1));
    expect(drift(0)).toEqual(drift(4));
  });
});

describe('the stages', () => {
  it('weigh one whole bar, in the order of the real start, and match the page', () => {
    expect(STAGES.map(s => s.label)).toEqual(['Flight model', 'Terrain', 'Aircraft', 'Scenery']);
    expect(STAGES.reduce((n, s) => n + s.weight, 0)).toBeCloseTo(1);
    const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
    for (const s of STAGES) expect(html).toContain(`data-stage="${s.id}"`);
    for (const s of STAGES) expect(html).toContain(`>${s.label}</li>`);
    // The error path and the browser tests still find these.
    expect(html).toContain('id="loading"');
    expect(html).toContain('id="loadingNote"');
    expect(html).toContain('class="bar"');
  });
  it('start at nothing, with the flight model active', () => {
    const v = createProgress().view();
    expect(v.total).toBe(0);
    expect(v.stages.map(s => s.status)).toEqual(['active', 'wait', 'wait', 'wait']);
    expect(v.note).toBe('Loading the flight model…');
    expect(v.done).toBe(false);
  });
  it('follow what the simulator reports', () => {
    const p = createProgress();
    let v = p.report({ model: true });
    expect(v.stages[0].status).toBe('done');
    expect(v.total).toBeCloseTo(0.2);
    expect(v.note).toBe('Laying out the terrain…');
    v = p.report({ terrain: 10, scenery: 4, aircraft: false });
    expect(v.stages[1].fraction).toBe(0);
    v = p.report({ terrain: 4, scenery: 4 });
    expect(v.stages[1].fraction).toBeCloseTo(0.6);
    expect(v.total).toBeCloseTo(0.2 + 0.3 * 0.6);
    v = p.report({ terrain: 0, aircraft: true, scenery: 2 });
    expect(v.stages.map(s => s.status)).toEqual(['done', 'done', 'done', 'active']);
    v = p.report({ scenery: 0 });
    expect(v.done).toBe(true);
    expect(v.total).toBeCloseTo(1);
    expect(v.note).toBe('Ready');
  });
  it('never go backwards when more turns up to load', () => {
    const p = createProgress();
    p.report({ model: true, terrain: 8, scenery: 2 });
    const mid = p.report({ terrain: 2 });
    const later = p.report({ terrain: 6 });
    expect(later.total).toBeGreaterThanOrEqual(mid.total);
    const done = p.report({ terrain: 0 });
    expect(p.report({ terrain: 30 }).stages[1].status).toBe('done');
    expect(p.view().total).toBeGreaterThanOrEqual(done.total);
  });
  it('can be completed at once, and shown part way for a screenshot', () => {
    expect(createProgress().complete().done).toBe(true);
    expect(atFraction(0).stages.map(s => s.status)).toEqual(['active', 'wait', 'wait', 'wait']);
    const half = atFraction(0.4);
    expect(half.stages.map(s => s.status)).toEqual(['done', 'active', 'wait', 'wait']);
    expect(half.note).toBe('Laying out the terrain…');
    expect(atFraction(1).done).toBe(true);
    expect(atFraction(7).total).toBe(1);
  });
});

describe('leaving the screen', () => {
  const base = { now: 0, shownAt: 0, readyAt: 0, fast: false, skipped: false };
  it('waits for a picture to have been seen and for "Ready" to be read', () => {
    // Ready very early: the minimum time on screen rules.
    expect(fadeDelay({ ...base, now: 1000, readyAt: 1000 })).toBe(MIN_SHOW_MS - 1000);
    // Ready late: the short hold after Ready rules.
    expect(fadeDelay({ ...base, now: 30000, shownAt: 0, readyAt: 30000 })).toBe(READY_HOLD_MS);
    expect(fadeDelay({ ...base, now: 31000, readyAt: 30000 })).toBe(READY_HOLD_MS - 1000);
    expect(fadeDelay({ ...base, now: 40000, readyAt: 30000 })).toBe(0);
  });
  it('does not wait in tests and screenshots, or after a key', () => {
    expect(fadeDelay({ ...base, fast: true })).toBe(0);
    expect(fadeDelay({ ...base, skipped: true })).toBe(0);
  });
  it('keeps a slow line or a saver of data to the first picture', () => {
    expect(frugal(undefined)).toBe(false);
    expect(frugal({ effectiveType: '4g' })).toBe(false);
    expect(frugal({ effectiveType: '2g' })).toBe(true);
    expect(frugal({ saveData: true })).toBe(true);
  });
});

describe('the tips', () => {
  it('are short and friendly, and come round', () => {
    for (const t of TIPS) {
      expect(t.length).toBeLessThan(80);
      expect(t).not.toMatch(/\b(must|should|never|always|wrong)\b/i);
    }
    expect(tipAt(0)).toBe(TIPS[0]);
    expect(tipAt(TIP_S + 0.1)).toBe(TIPS[1]);
    expect(tipAt(TIP_S * TIPS.length)).toBe(TIPS[0]);
    expect(tipAt(-5)).toBe(TIPS[0]);
  });
});
