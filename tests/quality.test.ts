import { describe, expect, it } from 'vitest';
import { afterWarmup, FLOOR_SECONDS, fresh, median, recall, seedTier, slowAdvice, startTier, TIERS, watch, WARN_SECONDS, type Hints, type Watch } from '../src/quality';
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
  it('steps down one tier at about 30 frames a second or less, two at 15', () => {
    expect(afterWarmup('normal', 33)).toBe('medium');
    expect(afterWarmup('normal', 80)).toBe('low');
    expect(afterWarmup('high', 40)).toBe('normal');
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
    expect(w).toEqual(fresh('normal'));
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
    expect(recall(JSON.stringify({ tier: 'medium', at: now - 3 * day }), now)).toBe('medium');
  });
  it('forgets it after two weeks, so a lucky or unlucky day does not stick', () => {
    expect(recall(JSON.stringify({ tier: 'low', at: now - 15 * day }), now)).toBeNull();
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
    expect(DETAIL.normal).toMatchObject({ reach: 1, pixelRatio: 1, scenery: true, sharp: true, shadowSize: 2048 });
  });
});
