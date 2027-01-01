import { describe, expect, it } from 'vitest';
import { maxShed, describeChange, autoLabel, explainAuto, rateHardware, wantsMsaa, highWorks, recallCap, remembering, TRIAL_SECONDS, TRIAL_SLOW, afterWarmup, ceilingFor, CLIMB_SECONDS, describeResolution, FAIL_SECONDS, FLOOR_SECONDS, fresh, HITCH_MS, interrupted, median, ratioFor, recall, RISE_SECONDS, seedTier, slowAdvice, startTier, TIERS, watch, WARMUP_FRAMES, WARMUP_SKIP, warmupStep, WARN_SECONDS, type Hints, type Tier, type Watch } from '../src/quality';
import { cleanGpuName, rateGpu } from '../src/hardware';
import { DETAIL } from '../src/terrain/tiles';
import { floorFor, LEAST, LEAST_SHARP, SHED_SECONDS } from '../src/resolution';

const desktop: Hints = { touch: false, shortSide: 1080, cores: 8, memoryGb: 8, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)' };

describe('the tier to start on', () => {
  it('puts a strong desktop on High, and an unknown one on Normal', () => {
    expect(seedTier(desktop)).toBe('high');
    expect(seedTier({ touch: false, shortSide: 1080, cores: 8, memoryGb: 8, gpu: null })).toBe('normal');
    expect(seedTier({ touch: false, shortSide: 1080, cores: 32, memoryGb: 8, gpu: null })).toBe('normal');
  });
  it('trusts a desktop that will not say what it has, but no further than Normal', () => {
    expect(seedTier({ touch: false, shortSide: 1080, cores: null, memoryGb: null, gpu: null })).toBe('normal');
    expect(rateHardware({ touch: false, shortSide: 1080, cores: null, memoryGb: null, gpu: null }).ceiling).toBe('normal');
  });
  it('puts phones on Low', () => {
    expect(seedTier({ touch: true, shortSide: 390, cores: 8, memoryGb: 8, gpu: null })).toBe('low');
    expect(rateHardware({ touch: true, shortSide: 390, cores: 8, memoryGb: 8, gpu: 'Apple GPU' }).ceiling).toBe('low');
  });
  it('puts a big touch screen on Medium at most to start, Normal at most to climb', () => {
    const r = rateHardware({ touch: true, shortSide: 820, cores: 8, memoryGb: 8, gpu: 'Apple GPU' });
    expect(r.seed).toBe('medium');
    expect(r.ceiling).toBe('normal');
  });
  it('puts software rendering on Low, whatever else it says', () => {
    expect(seedTier({ ...desktop, gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' })).toBe('low');
    expect(seedTier({ ...desktop, gpu: 'llvmpipe (LLVM 15.0.7, 256 bits)' })).toBe('low');
    expect(rateHardware({ ...desktop, gpu: 'llvmpipe (LLVM 15.0.7, 256 bits)' }).ceiling).toBe('low');
  });
  it('holds weak machines down: few cores, little memory, integrated graphics', () => {
    expect(seedTier({ ...desktop, cores: 4 })).toBe('normal');
    expect(rateHardware({ ...desktop, cores: 4 }).ceiling).toBe('normal');
    expect(seedTier({ ...desktop, memoryGb: 4 })).toBe('medium');
    expect(rateHardware({ ...desktop, memoryGb: 4 }).ceiling).toBe('normal');
    expect(seedTier({ ...desktop, gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)', width: 1366, height: 768 })).toBe('medium');
    expect(seedTier({ ...desktop, cores: 2 })).toBe('low');
    expect(rateHardware({ ...desktop, cores: 2 }).ceiling).toBe('medium');
    expect(seedTier({ ...desktop, memoryGb: 2 })).toBe('low');
  });
  it('does not let a flat battery, a small texture limit or a missing float target reach High', () => {
    expect(rateHardware({ ...desktop, lowBattery: true }).ceiling).toBe('normal');
    expect(rateHardware({ ...desktop, floatTargets: false }).ceiling).toBe('normal');
    expect(rateHardware({ ...desktop, maxSamples: 0 }).ceiling).toBe('normal');
    expect(rateHardware({ ...desktop, maxTexture: 2048 }).ceiling).toBe('medium');
    expect(rateHardware({ ...desktop, floatTargets: true, maxSamples: 8, maxTexture: 16384 }).seed).toBe('high');
  });
  it('lets a card that is ordinary for the screen climb to High when measured, but not start there', () => {
    // An RTX 3060 on a 1440p screen: Normal at first, High once the frame rate shows room.
    const r = rateHardware({ ...desktop, width: 2560, height: 1440 });
    expect(r.seed).toBe('normal');
    expect(r.ceiling).toBe('high');
  });
  it('counts pixels: the same chip on a 4K screen at 2x is asked for less', () => {
    const card = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
    const hd = rateHardware({ ...desktop, gpu: card, width: 1920, height: 1080, dpr: 1 });
    const uhd = rateHardware({ ...desktop, gpu: card, width: 1920, height: 1080, dpr: 2 });
    expect(TIERS.indexOf(uhd.seed)).toBeLessThan(TIERS.indexOf(hd.seed));
  });
  it('does not mistake a strong card for integrated graphics', () => {
    expect(TIERS.indexOf(seedTier({ ...desktop, gpu: 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11)' }))).toBeGreaterThanOrEqual(TIERS.indexOf('normal'));
    expect(seedTier({ ...desktop, gpu: 'Apple M2' })).toBe('high');
  });
  it('always gives one of the tiers, and a seed never above its ceiling', () => {
    for (const cores of [null, 1, 4, 16]) for (const touch of [false, true]) for (const gpu of [null, 'Mali-G78', 'Intel Iris Xe', 'RTX 4090', 'wat']) {
      const r = rateHardware({ touch, shortSide: 700, cores, memoryGb: null, gpu });
      expect(TIERS).toContain(r.seed);
      expect(TIERS.indexOf(r.seed)).toBeLessThanOrEqual(TIERS.indexOf(r.ceiling));
    }
  });
});

describe('the scoring table (1920x1080, 1x, 8 cores, 8 GB)', () => {
  const at = (gpu: string | null) => rateHardware({ ...desktop, gpu });
  const cases: [string, string, string, string][] = [
    // [chip string as a browser reports it, seed, ceiling, name]
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'high', 'high', 'NVIDIA GeForce RTX 4090'],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'normal', 'normal', 'NVIDIA GeForce GTX 1650'],
    ['ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 'high', 'high', 'AMD Radeon RX 6700 XT'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'high', 'high', 'ANGLE Metal Renderer: Apple M2'],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'medium', 'medium', 'Intel(R) UHD Graphics 620'],
    ['ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'medium', 'normal', 'Intel(R) Iris(R) Xe Graphics'],
    ['ANGLE (Intel, Intel(R) Arc(TM) A380 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'normal', 'normal', 'Intel(R) Arc(TM) A380 Graphics'],
    ['ANGLE (Intel, Mesa Intel(R) HD Graphics 530 (SKL GT2), OpenGL 4.6)', 'low', 'medium', 'Intel(R) HD Graphics 530 (SKL GT2)'],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', 'low', 'low', 'llvmpipe (LLVM 15.0.7, 256 bits)'],
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'low', 'low', 'Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver'],
  ];
  for (const [raw, seed, ceiling] of cases) {
    it(`${cleanGpuName(raw)}: starts ${seed}, may climb to ${ceiling}`, () => {
      expect(at(raw)).toMatchObject({ seed, ceiling });
    });
  }
  it('cleans the browser\'s wrapper off the name', () => {
    expect(cleanGpuName(cases[0][0])).toBe('NVIDIA GeForce RTX 4090');
    expect(cleanGpuName(cases[1][0])).toBe('NVIDIA GeForce GTX 1650');
    expect(cleanGpuName(cases[7][0])).toBe('Intel(R) HD Graphics 530 (SKL GT2)');
    expect(cleanGpuName(null)).toBe('');
  });
  it('gives a chip it does not know, or none, a middling power: Normal, never High', () => {
    for (const raw of ['Some New Vendor GPU 9000', null, '']) {
      expect(at(raw)).toMatchObject({ seed: 'normal', ceiling: 'normal' });
      expect(rateGpu(raw).known).toBe(false);
    }
  });
  it('orders the families sensibly', () => {
    const p = (s: string) => rateGpu(s).power;
    expect(p('NVIDIA GeForce RTX 4090')).toBeGreaterThan(p('NVIDIA GeForce RTX 3060'));
    expect(p('NVIDIA GeForce RTX 3060')).toBeGreaterThan(p('NVIDIA GeForce GTX 1650'));
    expect(p('NVIDIA GeForce GTX 1650')).toBeGreaterThan(p('Intel(R) Iris(R) Xe Graphics'));
    expect(p('Intel(R) Iris(R) Xe Graphics')).toBeGreaterThan(p('Intel(R) UHD Graphics 620'));
    expect(p('Intel(R) UHD Graphics 620')).toBeGreaterThan(p('Intel(R) HD Graphics 530'));
    expect(p('Apple M2 Max')).toBeGreaterThan(p('Apple M2 Pro'));
    expect(p('Apple M2 Pro')).toBeGreaterThan(p('Apple M2'));
    expect(p('Apple M3')).toBeGreaterThan(p('Apple M1'));
    expect(p('NVIDIA GeForce RTX 3060 Laptop GPU')).toBeLessThan(p('NVIDIA GeForce RTX 3060'));
    expect(p('NVIDIA GeForce RTX 3070 Ti')).toBeGreaterThan(p('NVIDIA GeForce RTX 3070'));
    expect(p('NVIDIA GeForce RTX 3065')).toBe(p('NVIDIA GeForce RTX 3060'));
    expect(p('AMD Radeon RX 7900 XTX')).toBeGreaterThan(p('AMD Radeon RX 6700 XT'));
    expect(p('Mali-G78')).toBeLessThan(p('Intel(R) Iris(R) Xe Graphics'));
    expect(rateGpu('Microsoft Basic Render Driver')).toMatchObject({ kind: 'software', power: 0 });
  });
  it('explains itself: the label and the reasons', () => {
    expect(autoLabel('high', cases[0][0], 1440, 144)).toBe('Auto: High (NVIDIA GeForce RTX 4090, 1440p, 144 fps)');
    expect(autoLabel('medium', null, 1080, 0)).toBe('Auto: Medium (graphics chip not reported, 1080p)');
    const h = { ...desktop, cores: 2 };
    const text = explainAuto(h, rateHardware(h), 'low', 'normal');
    expect(text).toMatch(/Auto chose Low/);
    expect(text).toMatch(/2 processor cores/);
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

/** A watch that has shed everything cheap and is at its resolution floor. */
const worn = (tier: Tier, sharp = true): Watch => ({ ...fresh(tier, tier, sharp), shed: maxShed(tier), scale: floorFor(tier, sharp) });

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
  it('sheds the cheap things first, then resolution, and the tier only after sitting at the floor', () => {
    const { w, changes } = run(fresh('normal'), 12, 30);
    expect(changes[0]).toBe('shed');
    expect(changes.slice(0, 4)).toEqual(['shed', 'shed', 'shed', 'scale']);
    expect(changes).toContain('tier');
    expect(w.tier).toBe('medium');
    // It starts again at full resolution on the new tier, with nothing shed.
    expect(w.scale).toBe(1);
    expect(changes.indexOf('tier')).toBeGreaterThan(maxShed('normal') + 2);
  });
  it('waits the full time at the floor before dropping a tier', () => {
    let w = worn('normal');
    for (let i = 0; i < FLOOR_SECONDS - 1; i++) {
      const r = watch(w, 12, true);
      expect(r.change).toBeNull();
      w = r.next;
    }
    const r = watch(w, 12, true);
    expect(r.change).toBe('tier');
    expect(r.next).toMatchObject({ tier: 'medium', scale: 1, shed: 0, floorSeconds: 0 });
  });
  it('a recovery resets the count at the floor', () => {
    let w = worn('normal');
    w = run(w, 12, FLOOR_SECONDS - 1).w;
    w = watch(w, 35, true).next; // fine for a second (and not enough to climb back)
    expect(w.floorSeconds).toBe(0);
  });
  it('walks down to Low and no further', () => {
    const { w } = run(fresh('high'), 8, 900);
    expect(w.tier).toBe('low');
    expect(w.scale).toBe(LEAST);
  });
  it('never changes the tier when the player chose one, and never goes below the sharp floor', () => {
    const { w, changes } = run(fresh('normal'), 8, 600, false);
    expect(w.tier).toBe('normal');
    expect(changes).not.toContain('tier');
    expect(w.scale).toBe(LEAST_SHARP);
    expect(w.shed).toBe(maxShed('normal'));
  });
  it('goes lower when the player prefers frame rate to sharpness', () => {
    const { w } = run(fresh('normal', 'normal', false), 8, 600, false);
    expect(w.scale).toBe(floorFor('normal', false));
    expect(w.scale).toBeLessThan(LEAST_SHARP);
  });
  it('lets resolution climb back when the frame rate recovers', () => {
    const slow = run(fresh('normal'), 15, 60, false).w;
    expect(slow.scale).toBeLessThan(1);
    const back = run(slow, 60, 60).w;
    expect(back).toMatchObject({ scale: 1, shed: 0 });
  });
});

describe('sharpness follows the screen (resize, zoom, display scaling, another monitor)', () => {
  it('reads the pixel ratio each time it is asked, so a change of display is followed', () => {
    // The ratio is a pure function of the tier and the current devicePixelRatio: nothing is cached between calls.
    const seen = [1, 1.25, 1.5, 1.75, 2, 3].map(d => ratioFor('high', d));
    expect(seen).toEqual([1, 1.25, 1.5, 1.75, 2, 2]);
    expect(ratioFor('normal', 2)).toBe(1.5);
    expect(ratioFor('normal', 1)).toBe(1);
    expect(ratioFor('medium', 1.5)).toBe(1.25);
  });
  it('never draws fewer pixels than the screen has where the tier allows it (no browser upscaling on 125/150/175 percent)', () => {
    for (const d of [1, 1.25, 1.5, 1.75]) expect(ratioFor('normal', d)).toBe(Math.min(1.5, d));
  });
  it('survives a nonsense ratio', () => {
    for (const d of [0, -1, NaN, Infinity * 0]) expect(ratioFor('normal', d)).toBe(1);
  });
});

describe('sustained slowness, not hitches (#238 blur hunt)', () => {
  /** A per-second frame-rate trace: [fps, seconds] runs. */
  const trace = (from: Watch, runs: [number, number][], auto = true) => {
    let w = from;
    const changes: string[] = [];
    for (const [fps, n] of runs) for (let i = 0; i < n; i++) {
      const r = watch(w, fps, auto);
      w = r.next;
      if (r.change) changes.push(r.change);
    }
    return { w, changes };
  };
  it('a hitch of one or two seconds never sheds anything', () => {
    for (const hitch of [1, SHED_SECONDS - 1]) {
      const { w, changes } = trace(fresh('normal'), [[60, 20], [5, hitch], [60, 20], [18, hitch], [60, 20]]);
      expect(changes).toEqual([]);
      expect(w).toMatchObject({ scale: 1, shed: 0, tier: 'normal' });
    }
  });
  it('many separated hitches never add up', () => {
    const runs: [number, number][] = [];
    for (let i = 0; i < 40; i++) runs.push([60, 5], [10, 2]);
    expect(trace(fresh('normal'), runs).changes).toEqual([]);
  });
  it('a steady 30 to 50 frames a second (a heavy scene) is left at full resolution', () => {
    for (const fps of [30, 40, 50]) expect(trace(fresh('normal'), [[fps, 300]]).changes).toEqual([]);
  });
  it('sustained slowness sheds cheap things first, one step per slow run, then resolution, never below the floor', () => {
    const { w, changes } = trace(fresh('normal'), [[10, 40]], false);
    expect(changes.slice(0, 3)).toEqual(['shed', 'shed', 'shed']);
    expect(changes.slice(3).every(c => c === 'scale')).toBe(true);
    expect(w.scale).toBe(LEAST_SHARP);
    expect(w.shed).toBe(3);
  });
  it('one step takes at least the slow-run length', () => {
    const { changes } = trace(fresh('normal'), [[10, SHED_SECONDS - 1]]);
    expect(changes).toEqual([]);
  });
  it('recovers in the reverse order (resolution, then the cheap things) and ends with everything back', () => {
    let w = trace(fresh('normal'), [[10, 40]], false).w;
    const order: string[] = [];
    for (let i = 0; i < 200; i++) {
      const before = w;
      const r = watch(w, 60, false);
      w = r.next;
      if (r.change) order.push(r.change === 'scale' ? 'scale' : `shed${before.shed}>${w.shed}`);
    }
    expect(order.filter(o => o === 'scale').length).toBeGreaterThan(0);
    expect(order.indexOf('shed3>2')).toBeGreaterThan(order.lastIndexOf('scale'));
    expect(w).toMatchObject({ scale: 1, shed: 0 });
  });
  it('cannot get stuck soft: a machine that sheds at 10 fps and then gives 30 to 50 comes all the way back', () => {
    for (const fps of [30, 35, 40, 50]) {
      let w = trace(fresh('normal'), [[10, 40]], false).w;
      w = trace(w, [[fps, 400]], false).w;
      expect(w.scale, `at ${fps} fps`).toBeGreaterThan(0.85);
    }
  });
  it('60 Hz screens climb back at 55 and up', () => {
    const w = trace(worn('normal'), [[56, 200]], false).w;
    expect(w).toMatchObject({ scale: 1, shed: 0 });
  });
  it('does not flutter: shed, recover, shed stays a slow cycle on a machine that sits between', () => {
    // 22 fps at a step down, 27 fps one step up: after a drop the next climb waits longer.
    let w = worn('normal');
    w = trace(w, [[60, 30]], false).w;
    expect(w.holdUp).toBe(RISE_SECONDS);
    const first = trace({ ...w, scale: 0.9, shed: 0 }, [[60, RISE_SECONDS], [10, SHED_SECONDS]], false).w;
    expect(first.holdUp).toBe(2 * RISE_SECONDS);
  });
  it('simulated machines: frame rate follows pixels and shed levels; a steady state is reached and is never below the floor', () => {
    // fps = full / (scale^2 * 0.9^shed); the fixed choice keeps the tier, so only shed levels and resolution move.
    for (const full of [14, 20, 26, 30, 45, 60, 120]) {
      let w = fresh('normal');
      const seen: number[] = [];
      for (let t = 0; t < 1500; t++) {
        const fps = Math.min(60, full / (w.scale * w.scale * 0.9 ** w.shed));
        w = watch(w, fps, false).next;
        if (t > 1000) seen.push(w.scale + w.shed);
      }
      expect(w.scale).toBeGreaterThanOrEqual(LEAST_SHARP);
      // A machine that can hold 30 at full cost ends at full resolution with nothing shed.
      if (full >= 30) expect(w).toMatchObject({ scale: 1, shed: 0 });
      // No machine is left stuck soft while it could afford more: at 20+ the picture is at least 0.89 some of the time.
      if (full >= 20) expect(Math.max(...seen)).toBeGreaterThanOrEqual(0.89);
    }
  });
  it('a faster screen judges against its own refresh rate', () => {
    // 144 Hz screen: 30 fps is slow there (threshold 36), so it sheds; on 60 Hz it does not.
    expect(trace({ ...fresh('normal'), refresh: 144 }, [[30, 10]], false).changes.length).toBeGreaterThan(0);
    expect(trace({ ...fresh('normal'), refresh: 60 }, [[30, 10]], false).changes).toEqual([]);
  });
  it('explains what it did in words for the stats line', () => {
    const w = fresh('normal');
    const r = trace(w, [[10, 2]]).w;
    const res = watch({ ...r }, 10, true);
    expect(res.change).toBe('shed');
    expect(describeChange('shed', r, res.next, 10)).toMatch(/smaller shadow maps \(10 fps, under 24 for 3 s\)/);
    const low = watch({ ...worn('normal'), scale: 1 }, 10, true);
    expect(low.change).toBeNull();
    const sc = trace({ ...fresh('normal'), shed: 3 }, [[10, 2]]).w;
    const res2 = watch(sc, 10, true);
    expect(describeChange('scale', sc, res2.next, 10)).toMatch(/resolution 0\.90x/);
  });
});

describe('the slow-frame-rate warning (issue 189)', () => {
  const stuck = (tier: Watch['tier'], seconds: number, scale = floorFor(tier, true)): Watch => ({ ...fresh(tier), scale, slowSeconds: seconds });
  it('stays quiet on a normal desktop, even for one bad second', () => {
    expect(slowAdvice(fresh('normal'), 'normal')).toBe('');
    expect(slowAdvice(watch(fresh('normal'), 17, false).next, 'normal')).toBe('');
  });
  it('stays quiet while the resolution still has room to drop', () => {
    expect(slowAdvice(stuck('normal', 30, 0.9), 'normal')).toBe('');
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
    expect(startTier({ ...desktop, cores: 2 }, 'normal')).toBe('medium');
    expect(startTier({ ...desktop, cores: 2 }, null)).toBe('low');
    expect(startTier(desktop, null)).toBe('high');
    // A climb that worked is remembered too, up to what the hardware allows.
    expect(startTier({ ...desktop, width: 2560, height: 1440 }, 'high')).toBe('high');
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
    let w: Watch = { ...fresh('normal'), scale: 0.85, shed: 3 };
    w = run2(w, 60, RISE_SECONDS).w;
    expect(w.scale).toBeGreaterThan(0.85);
    const climbed = w.scale;
    w = run2(w, 15, SHED_SECONDS).w;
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
    expect(run2({ ...fresh('medium', 'normal'), scale: 0.8 }, 40, 2 * CLIMB_SECONDS).changes).not.toContain('up');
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
    const down = run2(w, 8, TRIAL_SLOW);
    expect(down.changes.at(-1)).toBe('tier');
    w = down.w;
    expect(w.tier).toBe('medium');
    expect(w.ceiling).toBe('medium');
    expect(run2({ ...w, scale: 1 }, 60, 3 * CLIMB_SECONDS).changes).toEqual([]);
  });
  it('a slow-down long after a climb is only a slow-down, and the tier may be tried again later', () => {
    let { w } = run2(fresh('medium', 'normal'), 60, CLIMB_SECONDS);
    w = run2(w, 60, FAIL_SECONDS + 1).w;
    const down = run2(w, 8, 30).w;
    expect(down.tier).toBe('medium');
    expect(down.ceiling).toBe('normal');
  });
  it('an interruption starts the runs of seconds again but keeps what was learned', () => {
    const w = interrupted({ ...fresh('medium', 'normal'), calmSeconds: 100, fastSeconds: 3, slowSeconds: 5, floorSeconds: 2, holdUp: 16 });
    expect(w).toMatchObject({ calmSeconds: 0, fastSeconds: 0, slowSeconds: 0, floorSeconds: 0, holdUp: 16, ceiling: 'normal' });
  });
  it('the ceiling never passes the hints, nor what the canvas can multisample', () => {
    expect(ceilingFor(desktop, 'normal')).toBe('high');
    expect(ceilingFor(desktop, 'medium')).toBe('medium');
    expect(ceilingFor(desktop, 'low')).toBe('medium');
    expect(ceilingFor({ ...desktop, cores: 4 }, 'normal')).toBe('normal');
    expect(ceilingFor({ ...desktop, cores: 2 }, 'low')).toBe('medium');
    expect(ceilingFor({ ...desktop, gpu: 'llvmpipe' }, 'low')).toBe('low');
    // A failed climb lowers it for the visit.
    expect(ceilingFor(desktop, 'normal', 'normal')).toBe('normal');
  });
  it('a first-run desktop starts at full sharpness and climbs back from a wrongly low start', () => {
    // Hints say Normal; a bad measurement left Medium; calm play climbs back to the ceiling the canvas allows.
    expect(startTier(desktop, 'medium')).toBe('medium');
    expect(fresh('medium', ceilingFor(desktop, 'normal')).ceiling).toBe('high');
  });
});

describe('going as high as the hardware can (w7-auto-high)', () => {
  const run3 = (from: Watch, fps: number, seconds: number, auto = true) => {
    let w = from;
    const changes: string[] = [];
    for (let i = 0; i < seconds; i++) {
      const r = watch(w, fps, auto);
      w = r.next;
      if (r.change) changes.push(r.change);
    }
    return { w, changes };
  };
  it('climbs from Low to High in steps of ten calm seconds each, and stops at the ceiling', () => {
    const first = run3(fresh('low', 'high'), 60, 2 * CLIMB_SECONDS);
    expect(first.changes).toEqual(['up', 'up']);
    expect(first.w.tier).toBe('high' === first.w.tier ? 'high' : 'normal');
    const more = run3(first.w, 60, 2 * CLIMB_SECONDS);
    expect(more.w.tier).toBe('high');
    expect(run3(more.w, 60, 600).changes).toEqual([]);
  });
  it('waits the ten seconds, and only while the rate is comfortable', () => {
    expect(run3(fresh('normal', 'high'), 60, CLIMB_SECONDS - 1).changes).toEqual([]);
    expect(run3(fresh('normal', 'high'), 60, CLIMB_SECONDS).changes).toEqual(['up']);
    expect(run3(fresh('normal', 'high'), 45, 200).changes).toEqual([]);
  });
  it('gives up a tier that cannot keep a playable rate within five seconds, and never tries it again this visit', () => {
    const { w } = run3(fresh('normal', 'high'), 60, CLIMB_SECONDS);
    expect(w.tier).toBe('high');
    // 34 frames a second is not slow enough to shed resolution, but it is not a win either.
    const r = run3(w, 34, TRIAL_SLOW);
    expect(r.changes).toEqual(['tier']);
    expect(r.w).toMatchObject({ tier: 'normal', ceiling: 'normal', scale: 1 });
    expect(run3(r.w, 60, 1000).changes).toEqual([]);
  });
  it('a single dip during the trial does not end it', () => {
    let { w } = run3(fresh('normal', 'high'), 60, CLIMB_SECONDS);
    for (let i = 0; i < 3; i++) w = watch(w, 30, true).next;
    w = watch(w, 60, true).next;
    for (let i = 0; i < 3; i++) w = watch(w, 30, true).next;
    expect(w.tier).toBe('high');
  });
  it('after the trial a 34 frame second is just a second', () => {
    let { w } = run3(fresh('normal', 'high'), 60, CLIMB_SECONDS);
    w = run3(w, 60, TRIAL_SECONDS + 2).w;
    expect(run3(w, 34, 30).changes).toEqual([]);
  });
  it('does not oscillate: a machine that is fine up to Medium settles there and stays', () => {
    let w = fresh('low', 'high');
    const tiers: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const fps = w.tier === 'low' || w.tier === 'medium' ? 60 : 30;
      const r = watch(w, fps, true);
      w = r.next;
      if (r.change === 'up' || r.change === 'tier') tiers.push(w.tier);
    }
    expect(w.tier).toBe('medium');
    // Up to Medium, one failed try at Normal, then nothing for the rest of the visit.
    expect(tiers).toEqual(['medium', 'normal', 'medium']);
  });
  it('a fixed choice never climbs or gives up a tier', () => {
    expect(run3(fresh('low', 'high'), 60, 200, false).changes).toEqual([]);
    expect(run3(fresh('high', 'high'), 30, 200, false).changes).toEqual([]);
  });
  it('remembers the tier and the failed ceiling for the next visit', () => {
    const now = Date.UTC(2026, 11, 31);
    const raw = remembering('medium', 'medium', now);
    expect(recall(raw, now)).toBe('medium');
    expect(recallCap(raw, now)).toBe('medium');
    expect(recallCap(JSON.stringify({ tier: 'low', at: now }), now)).toBeNull();
    expect(recallCap(raw, now + 4 * 86400000)).toBeNull();
    expect(ceilingFor(desktop, 'normal', recallCap(raw, now))).toBe('medium');
  });
  it('makes the canvas multisampled whenever Auto may reach a tier that has it, so that it can climb', () => {
    expect(wantsMsaa(desktop, 'auto')).toBe(true);
    expect(wantsMsaa({ ...desktop, gpu: 'llvmpipe' }, 'auto')).toBe(false);
    expect(wantsMsaa({ ...desktop, gpu: 'Intel(R) HD Graphics 530' }, 'auto')).toBe(false);
    expect(wantsMsaa(desktop, 'low')).toBe(false);
    expect(wantsMsaa({ ...desktop, gpu: 'llvmpipe' }, 'high')).toBe(true);
  });
  it('knows when High cannot draw its glow', () => {
    expect(highWorks(desktop)).toBe(true);
    expect(highWorks({ ...desktop, floatTargets: false })).toBe(false);
    expect(highWorks({ ...desktop, gpu: 'llvmpipe' })).toBe(false);
  });
});
