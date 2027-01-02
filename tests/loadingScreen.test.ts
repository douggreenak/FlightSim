import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DRIFT_S, FADE_S, HOLD_S, MAX_SLIDES, MIN_SHOW_MS, READY_HOLD_MS, STAGES, TIPS, TIP_S, atFraction, createProgress, drift, fadeDelay, frugal, hiddenBy, isStalled, nextSlide, parseManifest, percentText, slidesFor, STALL_MS, tipAt,
  COVERED_FRAME_MS, FRAME_WINDOW, RECOVER_WINDOW, SETTLE_MS, SLOW_FRAME_MS, SMOOTH_FRAME_MS, createFrameWatch,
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

describe('the indicator', () => {
  it('writes a whole percent, and only says 100 when everything is in', () => {
    expect(percentText(0, false)).toBe('0%');
    expect(percentText(0.304, false)).toBe('30%');
    expect(percentText(0.6, false)).toBe('60%');
    expect(percentText(0.996, false)).toBe('99%');
    expect(percentText(1, false)).toBe('99%');
    expect(percentText(1, true)).toBe('100%');
    expect(percentText(-3, false)).toBe('0%');
    expect(percentText(Number.NaN, false)).toBe('0%');
  });
  it('shows the stage names of the page, the one being worked on, and the ones before it as done', () => {
    const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
    for (const s of STAGES) expect(html).toContain(`data-stage="${s.id}"`);
    for (const p of [0, 0.3, 0.6, 0.9, 1]) {
      const v = atFraction(p);
      const status = v.stages.map(s => s.status);
      expect(status.filter(x => x === 'active').length).toBeLessThanOrEqual(1);
      expect(status.indexOf('done')).toBeLessThanOrEqual(status.lastIndexOf('done'));
      // no stage is done after one that is not
      expect(status.join()).not.toMatch(/(wait|active),done/);
    }
    expect(atFraction(0.3).stages.map(s => s.status)).toEqual(['done', 'active', 'wait', 'wait']);
    expect(atFraction(0.6).stages.map(s => s.status)).toEqual(['done', 'done', 'active', 'wait']);
    expect(atFraction(0.9).stages.map(s => s.status)).toEqual(['done', 'done', 'done', 'active']);
  });
  it('starts to breathe when the bar has stood still for a few seconds, never once ready or failed', () => {
    const base = { now: 10_000, lastMove: 10_000, done: false };
    expect(isStalled(base)).toBe(false);
    expect(isStalled({ ...base, now: 10_000 + STALL_MS - 1 })).toBe(false);
    expect(isStalled({ ...base, now: 10_000 + STALL_MS })).toBe(true);
    expect(isStalled({ ...base, now: 99_000, done: true })).toBe(false);
    expect(isStalled({ ...base, now: 99_000, failed: true })).toBe(false);
    expect(STALL_MS).toBeGreaterThanOrEqual(3000);
    expect(STALL_MS).toBeLessThanOrEqual(6000);
  });
  it('has no spinner or wheel, and no title', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'style.css'), 'utf8').split('\n').filter(l => l.includes('#loading')).join('\n');
    expect(css).not.toMatch(/rotate\(|spin/i);
    expect(readFileSync(join(__dirname, '..', 'index.html'), 'utf8')).not.toMatch(/<h1|Interior Alaska/);
  });
});

describe('the slideshow safety net', () => {
  const feed = (w: ReturnType<typeof createFrameWatch>, ms: number, n: number, t0: number) => {
    let t = t0, last: 'simple' | 'full' | null = null;
    for (let i = 0; i < n; i++) { t += ms; const r = w.push(ms, t); if (r) last = r; }
    return { t, last };
  };
  it('keeps the full show on a smooth machine', () => {
    const w = createFrameWatch();
    expect(feed(w, 16.7, 600, 0).last).toBeNull();
    expect(w.simple).toBe(false);
  });
  it('drops to crossfade only when the median interval over a window is bad, not for a few hitches', () => {
    const hitchy = createFrameWatch();
    let t = 0, changed = false;
    for (let i = 0; i < 600; i++) { const ms = i % 10 === 0 ? 120 : 16.7; t += ms; changed ||= hitchy.push(ms, t) !== null; }
    expect(changed).toBe(false);
    const slow = createFrameWatch();
    const r = feed(slow, SLOW_FRAME_MS + 10, FRAME_WINDOW + 1, 0);
    expect(r.last).toBe('simple');
    expect(slow.simple).toBe(true);
  });
  it('needs a full window before it judges, and ignores stalls over a second (a hidden tab)', () => {
    const w = createFrameWatch();
    expect(feed(w, 60, FRAME_WINDOW - 1, 0).last).toBeNull();
    const h = createFrameWatch();
    for (let i = 0; i < 200; i++) expect(h.push(5000, i * 5000)).toBeNull();
  });
  it('comes back once it is smooth for a while, and not at once', () => {
    const w = createFrameWatch();
    let r = feed(w, 40, FRAME_WINDOW + 1, 0);
    expect(w.simple).toBe(true);
    // smooth right away: still waiting out the settle time
    r = feed(w, 10, Math.floor(SETTLE_MS / 10) - 20, r.t);
    expect(w.simple).toBe(true);
    r = feed(w, SMOOTH_FRAME_MS - 5, RECOVER_WINDOW + 20, r.t);
    expect(r.last).toBe('full');
    expect(w.simple).toBe(false);
  });
  it('stays simple for good after a second drop (no flip-flopping on a borderline machine)', () => {
    const w = createFrameWatch();
    let r = feed(w, 40, FRAME_WINDOW + 1, 0);
    r = feed(w, 10, 1000, r.t);
    expect(w.simple).toBe(false);
    r = feed(w, 40, 1000, r.t);
    expect(w.simple).toBe(true);
    r = feed(w, 10, 2000, r.t);
    expect(w.simple).toBe(true);
  });
  it('has thresholds that leave room between slow and smooth', () => {
    expect(SMOOTH_FRAME_MS).toBeLessThan(SLOW_FRAME_MS);
    expect(SLOW_FRAME_MS).toBeGreaterThan(16.7);
  });
  it('draws the simulator behind the screen only about twelve times a second', () => {
    expect(COVERED_FRAME_MS).toBeGreaterThanOrEqual(60);
    expect(COVERED_FRAME_MS).toBeLessThanOrEqual(120);
  });
  it('keeps the slideshow and the indicator on the compositor: no filter or blend mode, no size or paint property animated', () => {
    const css = readFileSync(join(__dirname, '..', 'src', 'style.css'), 'utf8');
    const rules = css.split('\n').filter(l => l.includes('#loading')).join('\n');
    expect(rules).not.toMatch(/mix-blend-mode/);
    expect(rules).not.toMatch(/(^|[;{\s])filter:/m);
    expect(rules).not.toMatch(/background-position:\s*-?\d+%[^;}]*;\s*}\s*@keyframes|animation:[^;]*drift/);
    for (const m of css.matchAll(/@keyframes (sweep|breathe)\s*{([^]*?}\s*)}/g)) expect(m[2]).not.toMatch(/width|height|left|right|top|box-shadow|background/);
  });
});
