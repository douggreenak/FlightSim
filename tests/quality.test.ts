import { describe, expect, it } from 'vitest';
import { afterWarmup, ceilingFor, CLIMB_SECONDS, describeResolution, FAIL_SECONDS, FLOOR_SECONDS, fresh, HITCH_MS, interrupted, median, ratioFor, recall, RISE_SECONDS, seedTier, slowAdvice, startTier, TIERS, watch, WARMUP_FRAMES, WARMUP_SKIP, warmupStep, WARN_SECONDS, type Hints, type Watch } from '../src/quality';
import { DETAIL } from '../src/terrain/tiles';
import { LEAST } from '../src/resolution';

const desktop: Hints = { touch: false, shortSide: 1080, cores: 8, memoryGb: 8, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)' };

describe('the tier to start on', () => {
  it('puts a normal desktop on Normal, never High', () => {
    expect(seedTier(desktop)).toBe('normal');
    expect(seedTier({ touch: false, shortSide: 2160, cores: 32, memoryGb: 8, gpu: null })).toBe('normal');
  });
  it('trusts a desktop that will not say what it has', () => {
    expect(seedTier({ touch: false, shortSide: 1080, cores: null, memoryGb: null, gpu: null })).toBe('normal');
  });
  it('puts phones on Low', () => {
    expect(seedTier({ touch: true, shortSide: 390, cores: 8, memoryGb: 8, gpu: null })).toBe('low');
  });
  it('puts a big touch screen on Medium at most', () => {
    expect(seedTier({ touch: true, shortSide: 820, cores: 8, memoryGb: 8, gpu: 'Apple GPU' })).toBe('medium');
  });
  it('puts software rendering on Low, whatever else it says', () => {
    expect(seedTier({ ...desktop, gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' })).toBe('low');
    expect(seedTier({ ...desktop, gpu: 'llvmpipe (LLVM 15.0.7, 256 bits)' })).toBe('low');
  });
  it('holds school laptops (few cores, little memory, integrated graphics) to Medium or lower', () => {
    expect(seedTier({ ...desktop, cores: 4 })).toBe('medium');
    expect(seedTier({ ...desktop, memoryGb: 4 })).toBe('medium');
    expect(seedTier({ ...desktop, gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' })).toBe('medium');
    expect(seedTier({ ...desktop, cores: 2 })).toBe('low');
    expect(seedTier({ ...desktop, memoryGb: 2 })).toBe('low');
  });
  it('does not mistake a strong card for integrated graphics', () => {
    expect(seedTier({ ...desktop, gpu: 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11)' })).toBe('normal');
    expect(seedTier({ ...desktop, gpu: 'Apple M2' })).toBe('normal');
  });
  it('always gives one of the tiers', () => {
    for (const cores of [null, 1, 4, 16]) for (const touch of [false, true]) for (const gpu of [null, 'Mali-G78', 'Intel Iris Xe']) {
      expect(TIERS).toContain(seedTier({ touch, shortSide: 700, cores, memoryGb: null, gpu }));
    }
  });
});

describe('the warm-up measurement', () => {
  it('leaves a smooth machine where it is', () => {
    expect(afterWarmup('normal', 16.7)).toBe('normal');
    expect(afterWarmup('medium', 22)).toBe('medium');
  });
  it('does not step down a machine that gives 30 frames a second', () => {
    expect(afterWarmup('normal', 33)).toBe('normal');
  });
  it('steps down one tier at about 25 frames a second or less, two at 12', () => {
    expect(afterWarmup('normal', 45)).toBe('medium');
    expect(afterWarmup('normal', 90)).toBe('low');
    expect(afterWarmup('high', 50)).toBe('normal');
  });
  it('stops at Low', () => {
    expect(afterWarmup('low', 200)).toBe('low');
    expect(afterWarmup('medium', 200)).toBe('low');
  });
  it('ignores a measurement that makes no sense', () => {
    expect(afterWarmup('normal', 0)).toBe('normal');
    expect(afterWarmup('normal', NaN)).toBe('normal');
    expect(afterWarmup('normal', Infinity)).toBe('normal');
  });
  it('takes the median, which one hitch cannot move', () => {
    expect(median([16, 17, 16, 400, 16])).toBe(16);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

/** Runs the watch for a number of steady seconds at one frame rate. */
function run(from: Watch, fps: number, seconds: number, auto = true) {
  let w = from;
  const changes: string[] = [];
  for (let i = 0; i < seconds; i++) {
    const r = watch(w, fps, auto);
    w = r.next;
    if (r.change) changes.push(r.change);
  }
  return { w, changes };
}

describe('stepping down while flying', () => {
  it('does nothing on a smooth machine', () => {
    const { w, changes } = run(fresh('normal'), 60, 120);
    expect(changes).toEqual([]);
    expect(w.tier).toBe('normal');
    expect(w.scale).toBe(1);
  });
  it('sheds resolution first, and tier only after sitting at the floor', () => {
    const { w, changes } = run(fresh('normal'), 12, 22);
    expect(changes[0]).toBe('scale');
    expect(changes).toContain('tier');
    expect(w.tier).toBe('medium');
    // It starts again at full resolution on the new tier.
    expect(changes.indexOf('tier')).toBeGreaterThan(2);
  });
  it('waits the full time at the floor before dropping a tier', () => {
    let w: Watch = { ...fresh('normal'), scale: LEAST };
    for (let i = 0; i < FLOOR_SECONDS - 1; i++) {
      const r = watch(w, 12, true);
      expect(r.change).toBeNull();
      w = r.next;
    }
    const r = watch(w, 12, true);
    expect(r.change).toBe('tier');
    expect(r.next).toMatchObject({ tier: 'medium', scale: 1, floorSeconds: 0 });
  });
  it('a recovery resets the count at the floor', () => {
    let w: Watch = { ...fresh('normal'), scale: LEAST };
    w = run(w, 12, FLOOR_SECONDS - 1).w;
    w = watch(w, 35, true).next; // fine for a second (and not enough to climb back)
    expect(w.floorSeconds).toBe(0);
  });
  it('walks down to Low and no further', () => {
    const { w } = run(fresh('high'), 8, 600);
    expect(w.tier).toBe('low');
    expect(w.scale).toBe(LEAST);
  });
  it('never changes the tier when the player chose one', () => {
    const { w, changes } = run(fresh('normal'), 8, 600, false);
    expect(w.tier).toBe('normal');
    expect(changes).not.toContain('tier');
    expect(w.scale).toBe(LEAST);
  });
  it('lets resolution climb back when the frame rate recovers', () => {
    const slow = run(fresh('normal'), 15, 8).w;
    expect(slow.scale).toBeLessThan(1);
    expect(run(slow, 60, 30).w.scale).toBe(1);
  });
});

describe('the slow-frame-rate warning (issue 189)', () => {
  const stuck = (tier: Watch['tier'], seconds: number, scale = LEAST): Watch => ({ ...fresh(tier), scale, slowSeconds: seconds });
  it('stays quiet on a normal desktop, even for one bad second', () => {
    expect(slowAdvice(fresh('normal'), 'normal')).toBe('');
    expect(slowAdvice(watch(fresh('normal'), 17, false).next, 'normal')).toBe('');
  });
  it('stays quiet while the resolution still has room to drop', () => {
    expect(slowAdvice(stuck('normal', 30, 0.8), 'normal')).toBe('');
  });
  it('speaks only after sustained slowness at the lowest resolution', () => {
    expect(slowAdvice(stuck('normal', WARN_SECONDS - 1), 'normal')).toBe('');
    expect(slowAdvice(stuck('normal', WARN_SECONDS), 'normal')).toMatch(/slow\?/);
  });
  it('says nothing where the player has nothing left to try', () => {
    expect(slowAdvice(stuck('low', 60), 'low')).toBe('');
    expect(slowAdvice(stuck('medium', 60), 'auto')).toBe('');
  });
});

describe('remembering a step-down', () => {
  const day = 86400000, now = Date.UTC(2026, 11, 30);
  it('recalls a recent tier', () => {
    expect(recall(JSON.stringify({ tier: 'medium', at: now - 2 * day }), now)).toBe('medium');
  });
  it('forgets it after three days, so a lucky or unlucky evening does not stick', () => {
    expect(recall(JSON.stringify({ tier: 'low', at: now - 4 * day }), now)).toBeNull();
    expect(recall(JSON.stringify({ tier: 'low', at: now - 2 * day }), now)).toBe('low');
  });
  it('ignores rubbish', () => {
    for (const raw of [null, '', 'low', '{', JSON.stringify({ tier: 'ultra', at: now }), JSON.stringify({ tier: 'low' }), JSON.stringify({ tier: 'low', at: now + day })]) {
      expect(recall(raw, now)).toBeNull();
    }
  });
  it('starts on the lighter of the hints and the memory, never above the hints', () => {
    expect(startTier(desktop, 'medium')).toBe('medium');
    expect(startTier({ ...desktop, cores: 2 }, 'normal')).toBe('low');
    expect(startTier(desktop, null)).toBe('normal');
  });
});

describe('the tiers themselves', () => {
  it('get richer from Low to High', () => {
    const ratios = TIERS.map(t => DETAIL[t].pixelRatio);
    expect([...ratios].sort((a, b) => a - b)).toEqual(ratios);
    const list = TIERS.map(t => DETAIL[t]);
    for (let i = 1; i < list.length; i++) {
      expect(list[i].maxZoom).toBeGreaterThanOrEqual(list[i - 1].maxZoom);
      expect(list[i].reach).toBeGreaterThanOrEqual(list[i - 1].reach);
      expect(list[i].pixelRatio).toBeGreaterThanOrEqual(list[i - 1].pixelRatio);
      expect(list[i].shadowSize).toBeGreaterThanOrEqual(list[i - 1].shadowSize);
    }
  });
  it('use the lite terrain shader on Low and Medium only, and keep multisampling off there', () => {
    expect([DETAIL.low.lite, DETAIL.medium.lite, DETAIL.normal.lite, DETAIL.high.lite]).toEqual([true, true, false, false]);
    expect(DETAIL.low.msaa || DETAIL.medium.msaa).toBe(false);
    expect(DETAIL.normal.msaa && DETAIL.high.msaa).toBe(true);
  });
  it('leave Normal as the sim was built around', () => {
    expect(DETAIL.normal).toMatchObject({ reach: 1, pixelRatio: 1.5, scenery: true, sharp: true, shadowSize: 2048 });
  });
});

describe('the picture follows the screen', () => {
  it('draws a desktop at its own pixels on every tier, up to the tier limit', () => {
    for (const dpr of [1, 1.25, 1.5, 2, 3]) {
      expect(ratioFor('low', dpr)).toBe(Math.min(1, dpr));
      expect(ratioFor('medium', dpr)).toBe(Math.min(1.25, dpr));
      expect(ratioFor('normal', dpr)).toBe(Math.min(1.5, dpr));
      expect(ratioFor('high', dpr)).toBe(Math.min(2, dpr));
    }
  });
  it('never upscales a screen of ordinary sharpness: nothing below 1 where the screen has 1', () => {
    for (const tier of TIERS) expect(ratioFor(tier, 1)).toBe(1);
    expect(ratioFor('normal', 1.25)).toBe(1.25);
  });
  it('follows a zoomed-out browser, which has fewer device pixels than CSS pixels', () => {
    expect(ratioFor('normal', 0.8)).toBe(0.8);
  });
  it('keeps the old smaller ratios for phones and software drawing', () => {
    expect(ratioFor('low', 3, true)).toBe(0.75);
    expect(ratioFor('medium', 3, true)).toBe(0.85);
    expect(ratioFor('normal', 3, true)).toBe(1);
  });
  it('copes with a browser that reports nonsense', () => {
    expect(ratioFor('normal', NaN)).toBe(1);
    expect(ratioFor('normal', 0)).toBe(1);
  });
  it('says what it draws', () => {
    expect(describeResolution(1920, 1080, 1)).toBe('1920x1080 at 1.00x');
    expect(describeResolution(2400.4, 1350, 1.5, 0.8)).toBe('2400x1350 at 1.50x (80% of full)');
  });
});

describe('the warm-up ignores what is not the sim', () => {
  const feed = (gaps: number[], calm = (_: number) => true) => {
    let samples: number[] = [], medianMs: number | null = null;
    gaps.forEach((g, i) => {
      const r = warmupStep(samples, g, calm(i));
      samples = r.samples;
      if (r.medianMs !== null) medianMs = r.medianMs;
    });
    return { samples, medianMs };
  };
  it('gives the median once there are enough frames, skipping the first few', () => {
    const gaps = [...Array(WARMUP_SKIP).fill(20), ...Array(WARMUP_FRAMES).fill(16.7)];
    expect(feed(gaps).medianMs).toBeCloseTo(16.7);
    expect(feed(gaps.slice(0, -1)).medianMs).toBeNull();
  });
  it('leaves hitches out, so a load or a stall does not make the machine look slow', () => {
    const gaps = [...Array(WARMUP_SKIP).fill(16.7)];
    for (let i = 0; i < WARMUP_FRAMES + 20; i++) gaps.push(i % 10 === 0 ? HITCH_MS + 1000 : 16.7);
    const r = feed(gaps);
    expect(r.medianMs).toBeCloseTo(16.7);
  });
  it('starts over whenever the tab was hidden, loading or paused', () => {
    const gaps = Array(WARMUP_SKIP + WARMUP_FRAMES + 10).fill(16.7);
    // Not calm at frame 100: nothing before it counts, and 150 more frames are needed.
    expect(feed(gaps, i => i !== 100).medianMs).toBeNull();
    expect(feed([...gaps, ...Array(WARMUP_FRAMES).fill(16.7)], i => i !== 100).medianMs).toBeCloseTo(16.7);
  });
  it('a tab that was in the background gives no verdict at all', () => {
    expect(feed(Array(1000).fill(1000)).medianMs).toBeNull();
  });
  it('a slow median still steps down', () => {
    expect(afterWarmup('normal', feed(Array(WARMUP_SKIP + WARMUP_FRAMES).fill(100)).medianMs!)).toBe('low');
  });
});

describe('climbing back (issue 238)', () => {
  const run2 = (from: Watch, fps: number, seconds: number, auto = true) => {
    let w = from;
    const changes: string[] = [];
    for (let i = 0; i < seconds; i++) {
      const r = watch(w, fps, auto);
      w = r.next;
      if (r.change) changes.push(r.change);
    }
    return { w, changes };
  };
  it('takes resolution back only after a few comfortable seconds', () => {
    let w: Watch = { ...fresh('normal'), scale: 0.7 };
    for (let i = 0; i < RISE_SECONDS - 1; i++) {
      const r = watch(w, 60, true);
      expect(r.change).toBeNull();
      w = r.next;
    }
    expect(watch(w, 60, true).change).toBe('scale');
  });
  it('one fast second between slow ones does not bring it back', () => {
    let w: Watch = { ...fresh('normal'), scale: 0.7 };
    w = watch(w, 60, true).next;
    w = watch(w, 30, true).next;
    expect(w.fastSeconds).toBe(0);
    expect(watch(w, 60, true).change).toBeNull();
  });
  it('does not flutter: a drop right after a climb makes the next climb wait twice as long', () => {
    let w: Watch = { ...fresh('normal'), scale: 0.7 };
    w = run2(w, 60, RISE_SECONDS).w;
    expect(w.scale).toBeGreaterThan(0.7);
    const climbed = w.scale;
    w = watch(w, 15, true).next;
    expect(w.scale).toBeLessThan(climbed);
    expect(w.holdUp).toBe(2 * RISE_SECONDS);
  });
  it('a long slow stretch does not make the wait grow without end', () => {
    const w = run2(fresh('normal'), 15, 30, false).w;
    expect(w.holdUp).toBe(RISE_SECONDS);
  });
  it('Auto climbs a tier after minutes of comfortable play at full resolution, up to its ceiling', () => {
    const start = fresh('medium', 'normal');
    const early = run2(start, 60, CLIMB_SECONDS - 1);
    expect(early.changes).toEqual([]);
    const { w, changes } = run2(start, 60, CLIMB_SECONDS);
    expect(changes).toEqual(['up']);
    expect(w).toMatchObject({ tier: 'normal', scale: 1, calmSeconds: 0, sinceUp: 0 });
    // And no further than the ceiling.
    expect(run2(w, 60, 3 * CLIMB_SECONDS).changes).toEqual([]);
  });
  it('Auto does not climb on a fixed choice, or while resolution is still being shed, or on a middling frame rate', () => {
    expect(run2(fresh('medium', 'normal'), 60, 2 * CLIMB_SECONDS, false).changes).toEqual([]);
    expect(run2({ ...fresh('medium', 'normal'), scale: 0.8 }, 40, 2 * CLIMB_SECONDS).changes).toEqual([]);
    expect(run2(fresh('medium', 'normal'), 48, 2 * CLIMB_SECONDS).changes).toEqual([]);
  });
  it('one dip does not undo minutes of calm', () => {
    let w = run2(fresh('low', 'normal'), 60, CLIMB_SECONDS - 5).w;
    w = watch(w, 52, true).next;
    expect(w.calmSeconds).toBe(CLIMB_SECONDS - 5);
    expect(run2(w, 60, 5).changes).toEqual(['up']);
  });
  it('a climb that cannot be kept is not tried again', () => {
    let { w } = run2(fresh('medium', 'normal'), 60, CLIMB_SECONDS);
    expect(w.tier).toBe('normal');
    // Too slow at once: down again, and the ceiling falls with it.
    const down = run2(w, 8, 20);
    expect(down.changes).toContain('tier');
    w = down.w;
    expect(w.tier).toBe('medium');
    expect(w.ceiling).toBe('medium');
    expect(run2({ ...w, scale: 1 }, 60, 3 * CLIMB_SECONDS).changes).toEqual([]);
  });
  it('a slow-down long after a climb is only a slow-down, and the tier may be tried again later', () => {
    let { w } = run2(fresh('medium', 'normal'), 60, CLIMB_SECONDS);
    w = run2(w, 60, FAIL_SECONDS + 1).w;
    const down = run2(w, 8, 20).w;
    expect(down.tier).toBe('medium');
    expect(down.ceiling).toBe('normal');
  });
  it('an interruption starts the runs of seconds again but keeps what was learned', () => {
    const w = interrupted({ ...fresh('medium', 'normal'), calmSeconds: 100, fastSeconds: 3, slowSeconds: 5, floorSeconds: 2, holdUp: 16 });
    expect(w).toMatchObject({ calmSeconds: 0, fastSeconds: 0, slowSeconds: 0, floorSeconds: 0, holdUp: 16, ceiling: 'normal' });
  });
  it('the ceiling never passes the hints, nor what the canvas can multisample', () => {
    expect(ceilingFor(desktop, 'normal')).toBe('normal');
    expect(ceilingFor(desktop, 'medium')).toBe('medium');
    expect(ceilingFor(desktop, 'low')).toBe('medium');
    expect(ceilingFor({ ...desktop, cores: 4 }, 'medium')).toBe('medium');
    expect(ceilingFor({ ...desktop, cores: 2 }, 'low')).toBe('low');
  });
  it('a first-run desktop starts at full sharpness and climbs back from a wrongly low start', () => {
    // Hints say Normal; a bad measurement left Medium; calm play climbs back to the ceiling the canvas allows.
    expect(startTier(desktop, 'medium')).toBe('medium');
    expect(fresh('medium', ceilingFor(desktop, 'normal')).ceiling).toBe('normal');
  });
});
