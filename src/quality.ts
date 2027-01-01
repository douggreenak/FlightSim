/**
 * The graphics ladder: which tier to start on, when to step down, and when to say a computer is struggling.
 * Pure logic only, so that it can be tested; main.ts feeds it what the browser reports and what it measures.
 */
import { LEAST, RISE_FPS, SHED_FPS } from './resolution';
import { cleanGpuName, rateGpu, type GpuRating } from './hardware';
import { DETAIL } from './terrain/tiles';

export type Tier = 'low' | 'medium' | 'normal' | 'high';
export type Choice = 'auto' | Tier;

/** From lightest to richest. */
export const TIERS: readonly Tier[] = ['low', 'medium', 'normal', 'high'];
export const NAMES: Record<Tier, string> = { low: 'Low', medium: 'Medium', normal: 'Normal', high: 'High' };

export const isTier = (v: unknown): v is Tier => typeof v === 'string' && (TIERS as readonly string[]).includes(v);
export const isChoice = (v: unknown): v is Choice => v === 'auto' || isTier(v);

/** What the browser says about the device. Anything it will not say is null (or left out). */
export interface Hints {
  /** The main pointer is a finger. */
  touch: boolean;
  /** The shorter side of the screen, in CSS pixels. */
  shortSide: number;
  cores: number | null;
  /** navigator.deviceMemory, in GB (Chrome only, and rounded; it never says more than 8). */
  memoryGb: number | null;
  /** The graphics chip's name where the browser gives it (WEBGL_debug_renderer_info). */
  gpu: string | null;
  /** The window's size in CSS pixels and the screen's pixel ratio (how many device pixels one CSS pixel is). Default: 16:9 from `shortSide`, ratio 1. */
  width?: number;
  height?: number;
  dpr?: number;
  /** From a throwaway WebGL context: the biggest texture, the most multisampling, the most anisotropic filtering. */
  maxTexture?: number | null;
  maxSamples?: number | null;
  maxAniso?: number | null;
  /** Can a half-float picture be drawn into (needed by the High tier's glow and exposure)? null: not known. */
  floatTargets?: boolean | null;
  /** On battery and nearly flat: the chip will be throttled soon. */
  lowBattery?: boolean;
}

/** What a tier costs to draw at 1920x1080, one device pixel to the pixel, in the units of `rateGpu`'s power. Doubling the pixels doubles it. */
export const NEED: Record<Tier, number> = { low: 8, medium: 20, normal: 42, high: 110 };
/** How much more than its power a chip may be asked for before Auto stops trying to climb (the seed wants power >= need, the ceiling power * HEADROOM >= need). */
export const HEADROOM = 1.4;
/** 1920 x 1080. */
const FULL_HD = 2073600;

const lower = (a: Tier, b: Tier): Tier => (TIERS.indexOf(a) <= TIERS.indexOf(b) ? a : b);
const below = (t: Tier, steps = 1): Tier => TIERS[Math.max(0, TIERS.indexOf(t) - steps)];

/** The hardware's verdict: where Auto starts, how far it may climb, and why (for the settings). */
export interface Rating {
  seed: Tier;
  ceiling: Tier;
  gpu: GpuRating;
  /** The window's size in 1080p units (1 is 1920x1080 CSS pixels). */
  load: number;
  /** One line each: what limited the result. */
  notes: string[];
}

/** Pixels a tier draws on this window, relative to 1920x1080. */
export function pixelLoad(h: Hints, tier: Tier): number {
  const height = h.height ?? h.shortSide, width = h.width ?? h.shortSide * (16 / 9);
  const ratio = ratioFor(tier, h.dpr ?? 1, h.touch);
  return Math.max(0.4, (width * height * ratio * ratio) / FULL_HD);
}

/**
 * Rates the hardware: the graphics chip's power against what each tier costs on this screen (pixels grow with the
 * window and the screen's sharpness), then held back by processor cores, memory, texture size, multisampling, float
 * targets and a flat battery. `seed` is where Auto starts; `ceiling` is as high as it may climb if the measured frame
 * rate agrees. A chip the browser will not name is given a middling power, so it starts on Normal and may climb.
 */
export function rateHardware(h: Hints): Rating {
  const gpu = rateGpu(h.gpu);
  const notes: string[] = [];
  const load = ((h.width ?? h.shortSide * (16 / 9)) * (h.height ?? h.shortSide)) / FULL_HD;
  const pick = (headroom: number): Tier => {
    let best: Tier = 'low';
    for (const t of TIERS) if (gpu.power * headroom >= NEED[t] * pixelLoad(h, t)) best = t;
    return best;
  };
  let seed = pick(1), ceiling = pick(HEADROOM);
  const cap = (top: Tier, why: string, seedToo = true) => {
    if (TIERS.indexOf(ceiling) > TIERS.indexOf(top)) { ceiling = top; notes.push(why); }
    if (seedToo) seed = lower(seed, top);
  };
  if (gpu.kind === 'software') return { seed: 'low', ceiling: 'low', gpu, load, notes: ['drawing on the processor'] };
  // Phones and small tablets. A big touch screen (a tablet, a touch laptop with a mouse) is judged as a laptop.
  if (h.touch && h.shortSide <= 600) return { seed: 'low', ceiling: 'low', gpu, load, notes: ['phone-sized touch screen'] };
  if (h.touch) { cap('normal', 'touch screen', false); seed = lower(seed, 'medium'); }
  if (!gpu.known && h.gpu) notes.push('graphics chip not in the table');
  if (!h.gpu) { notes.push('graphics chip not reported'); seed = lower(seed, 'normal'); }
  if (h.cores !== null && h.cores <= 2) { cap('medium', `${h.cores} processor cores`, false); seed = lower(seed, 'low'); }
  else if (h.cores !== null && h.cores <= 4) cap('normal', `${h.cores} processor cores`);
  if (h.memoryGb !== null && h.memoryGb <= 2) { cap('medium', `${h.memoryGb} GB memory`, false); seed = lower(seed, 'low'); }
  else if (h.memoryGb !== null && h.memoryGb <= 4) { cap('normal', `${h.memoryGb} GB memory`, false); seed = lower(seed, 'medium'); }
  if (h.maxTexture != null && h.maxTexture < 4096) cap('medium', 'small texture limit');
  else if (h.maxTexture != null && h.maxTexture < 8192) cap('normal', 'texture limit under 8192');
  if (h.maxSamples != null && h.maxSamples < 4) cap('normal', 'no 4x multisampling');
  if (h.floatTargets === false) cap('normal', 'no half-float render target (no glow on High)');
  if (h.lowBattery) cap('normal', 'battery nearly flat');
  // Whatever the ceiling ended up as, the seed never starts above it.
  seed = lower(seed, ceiling);
  return { seed, ceiling, gpu, load, notes };
}

/** The tier to start on: the hardware's verdict (see `rateHardware`). Measurement and the settings put it right if it is off. */
export const seedTier = (h: Hints): Tier => rateHardware(h).seed;

/**
 * The tier after a warm-up measurement: the median time a frame took, in milliseconds, with the sim loaded and at rest.
 * It only steps down, and only for a clearly struggling machine: below about 25 frames a second one tier lighter,
 * below 12, two. (A tier lost to a bad measurement is won back by `watch`, which steps up again after calm minutes.)
 */
export function afterWarmup(tier: Tier, medianMs: number): Tier {
  if (!(medianMs > 0) || !Number.isFinite(medianMs)) return tier;
  if (medianMs >= 83) return below(tier, 2);
  if (medianMs >= 40) return below(tier, 1);
  return tier;
}

/** Frames the warm-up measures, after skipping the first few that pay for shader compiling and first uploads. */
export const WARMUP_FRAMES = 120;
export const WARMUP_SKIP = 30;
/** A frame gap longer than this is a hitch (a load, a garbage collection, a background tab), not a measurement. */
export const HITCH_MS = 250;

/**
 * One frame of the warm-up. `calm` is false while the tab is hidden or just came back, the sim is loading or paused:
 * the measurement starts over. A hitch is left out of the sample. Gives the median once there are enough frames.
 */
export function warmupStep(samples: number[], gap: number, calm: boolean): { samples: number[]; medianMs: number | null } {
  if (!calm) return { samples: [], medianMs: null };
  if (!(gap > 0) || gap > HITCH_MS) return { samples, medianMs: null };
  const next = [...samples, gap];
  return next.length >= WARMUP_SKIP + WARMUP_FRAMES ? { samples: [], medianMs: median(next.slice(WARMUP_SKIP)) } : { samples: next, medianMs: null };
}

/** The middle value, ignoring hitches at either end. */
export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** What the run-time watch is tracking. */
export interface Watch {
  tier: Tier;
  /** Share of full resolution being drawn (see resolution.ts). */
  scale: number;
  /** Whole seconds in a row spent at the smallest resolution and still slow. */
  floorSeconds: number;
  /** Whole seconds in a row under 20 frames a second. */
  slowSeconds: number;
  /** Whole seconds in a row fast enough to win resolution back. */
  fastSeconds: number;
  /** Seconds of that to wait before resolution climbs; it doubles when a climb is followed by a drop straight away, so it does not flutter. */
  holdUp: number;
  /** Seconds since resolution last climbed, or null when it has not lately. */
  sinceRise: number | null;
  /** Whole seconds in a row at full resolution and comfortably fast: the evidence Auto needs to try a richer tier. */
  calmSeconds: number;
  /** The richest tier Auto may climb to: what the device's hints allow, lowered if a climb has failed. */
  ceiling: Tier;
  /** Seconds since Auto last climbed a tier, or null; a drop soon after means the climb was too much. */
  sinceUp: number | null;
  /** Whole seconds in a row under `TRIAL_FPS` while a newly won tier is on trial. */
  trialSlow: number;
}

/** Seconds at the smallest resolution, still slow, before Auto drops a tier. */
export const FLOOR_SECONDS = 10;
/** Frames a second below which a second counts as slow. */
export const SLOW_FPS = 20;
/** Seconds of slowness before anything is said about it. */
export const WARN_SECONDS = 8;
/** Seconds of comfortably fast frames before a lost share of resolution is taken back. */
export const RISE_SECONDS = 4;
/** The most that wait grows to. */
export const MAX_HOLD = 60;
/** A drop this soon after a climb counts as fluttering. */
export const FLUTTER_SECONDS = 30;
/** Frames a second that count as comfortable for trying a richer tier (a 60 Hz screen gives 60). */
export const COMFORT_FPS = 55;
/**
 * Steady seconds, at full resolution and comfortable, before Auto tries one tier richer. Ten, because the warm-up and the
 * few settling seconds come first, and a machine with headroom should be on its best tier within about 20 seconds of play.
 */
export const CLIMB_SECONDS = 10;
/** A newly won tier is on trial for this many seconds: if it gives under `TRIAL_FPS` for `TRIAL_SLOW` seconds in a row it is given up at once, without waiting for the resolution floor. */
export const TRIAL_SECONDS = 40;
export const TRIAL_FPS = 40;
export const TRIAL_SLOW = 5;
/** A tier dropped this soon after a climb means the climb failed, and it is not tried again this visit. */
export const FAIL_SECONDS = 240;

export const fresh = (tier: Tier, ceiling: Tier = tier): Watch =>
  ({ tier, scale: 1, floorSeconds: 0, slowSeconds: 0, fastSeconds: 0, holdUp: RISE_SECONDS, sinceRise: null, calmSeconds: 0, ceiling, sinceUp: null, trialSlow: 0 });

/** The watch after a stretch that was not steady (loading, paused, a hidden tab): the runs of seconds start over. */
export const interrupted = (w: Watch): Watch => ({ ...w, floorSeconds: 0, slowSeconds: 0, fastSeconds: 0, calmSeconds: 0, trialSlow: 0 });

/**
 * One steady second of play at `fps`. Resolution sheds first, and comes back (after a few comfortable seconds) when the
 * frames are quick again. If shedding is used up and the computer is still slow, Auto goes one tier lighter and starts
 * again at full resolution; after minutes of comfortable full-resolution play, Auto goes one tier richer again, up to
 * its ceiling. Fixed choices never change tier.
 */
export function watch(w: Watch, fps: number, auto: boolean): { next: Watch; change: 'scale' | 'tier' | 'up' | null } {
  const slow = fps < SLOW_FPS;
  const slowSeconds = slow ? w.slowSeconds + 1 : 0;
  let sinceRise = w.sinceRise === null || w.sinceRise >= FLUTTER_SECONDS ? null : w.sinceRise + 1;
  let sinceUp = w.sinceUp === null || w.sinceUp >= FAIL_SECONDS ? null : w.sinceUp + 1;
  let scale = w.scale, holdUp = w.holdUp, fastSeconds = fps > RISE_FPS ? w.fastSeconds + 1 : 0;
  if (fps < SHED_FPS) {
    scale = Math.max(LEAST, scale * 0.85);
    // Shedding right after a climb: wait longer next time.
    if (scale < w.scale && sinceRise !== null) holdUp = Math.min(MAX_HOLD, holdUp * 2);
    if (scale < w.scale) sinceRise = null;
  } else if (fps > RISE_FPS && fastSeconds >= holdUp && scale < 1) {
    scale = Math.min(1, scale / 0.9);
    sinceRise = 0;
  }
  const stuck = scale <= LEAST && fps < 24;
  const floorSeconds = stuck ? w.floorSeconds + 1 : 0;
  // A quiet stretch at full resolution resets the wait, so that one old flutter does not slow recovery for ever.
  if (scale >= 1 && fastSeconds >= 2 * MAX_HOLD) holdUp = RISE_SECONDS;
  // One dip to the low fifties does not undo minutes of calm; a real slowdown does.
  const calmSeconds = scale < 1 || fps < COMFORT_FPS - 10 ? 0 : fps >= COMFORT_FPS ? w.calmSeconds + 1 : w.calmSeconds;
  // A tier just won must hold a playable rate; if it does not, it goes back at once and is not tried again this visit.
  const trial = w.sinceUp !== null && w.sinceUp < TRIAL_SECONDS;
  const trialSlow = trial && fps < TRIAL_FPS ? w.trialSlow + 1 : 0;
  const base: Watch = { ...w, scale, floorSeconds, slowSeconds, fastSeconds, holdUp, sinceRise, sinceUp, calmSeconds, trialSlow };
  if (auto && trialSlow >= TRIAL_SLOW && w.tier !== 'low') {
    return { next: { ...fresh(below(w.tier), below(w.tier)), holdUp }, change: 'tier' };
  }
  if (auto && floorSeconds >= FLOOR_SECONDS && w.tier !== 'low') {
    // A tier that was only just won and cannot be kept is not tried again this visit.
    const failed = w.sinceUp !== null && w.sinceUp < FAIL_SECONDS;
    return { next: { ...fresh(below(w.tier), w.ceiling), holdUp, ceiling: failed ? below(w.tier) : w.ceiling }, change: 'tier' };
  }
  if (auto && calmSeconds >= CLIMB_SECONDS && TIERS.indexOf(w.tier) < TIERS.indexOf(w.ceiling)) {
    return { next: { ...fresh(TIERS[TIERS.indexOf(w.tier) + 1], w.ceiling), holdUp, sinceUp: 0 }, change: 'up' };
  }
  return { next: base, change: scale !== w.scale ? 'scale' : null };
}

/**
 * The hint to show beside the frame rate, or ''. Only after sustained slowness with the resolution already as low
 * as it goes, and only when there is something the player can do: Auto has done what it can, and Low is the floor.
 */
export function slowAdvice(w: Watch, choice: Choice): string {
  if (w.slowSeconds < WARN_SECONDS || w.scale > LEAST + 0.01) return '';
  if (choice === 'auto' || w.tier === 'low') return '';
  return ' · slow? Try Auto or Low graphics';
}

/** What the page remembers between visits, so that a step-down is not forgotten but is not permanent either. `cap` is the richest tier Auto may try (lowered by a climb that failed). */
export interface Remembered { tier: Tier; at: number; cap?: Tier; }

/** Days a remembered Auto tier stays in force; after that the warm-up starts from the device's hints again. Short, so that one bad evening does not blur the sim for long. */
export const REMEMBER_DAYS = 3;

function recallAll(raw: string | null, now: number): Remembered | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Partial<Remembered>;
    if (isTier(r.tier) && typeof r.at === 'number' && now - r.at >= 0 && now - r.at < REMEMBER_DAYS * 86400000) return { tier: r.tier, at: r.at, cap: isTier(r.cap) ? r.cap : undefined };
  } catch { /* not ours */ }
  return null;
}

export const recall = (raw: string | null, now: number): Tier | null => recallAll(raw, now)?.tier ?? null;
/** The richest tier a failed climb left Auto allowed to try, or null. */
export const recallCap = (raw: string | null, now: number): Tier | null => recallAll(raw, now)?.cap ?? null;

/** What to store: the tier Auto is on now and the richest it may still try. */
export const remembering = (tier: Tier, cap: Tier, now: number): string => JSON.stringify({ tier, at: now, cap });

/**
 * The tier Auto starts on. With nothing remembered, the hardware's verdict. With a memory (a step-down, or a climb that
 * worked), that tier, but never above what the hardware allows.
 */
export function startTier(hints: Hints, remembered: Tier | null): Tier {
  const r = rateHardware(hints);
  return remembered ? lower(r.ceiling, remembered) : r.seed;
}

/**
 * The richest tier Auto may reach on this device: what the hardware allows (`rateHardware`), no richer than what the
 * canvas can draw (multisampling is fixed when the canvas is made), and no richer than a failed climb left it.
 */
export function ceilingFor(hints: Hints, canvasTier: Tier, cap: Tier | null = null): Tier {
  let top = rateHardware(hints).ceiling;
  while (top !== canvasTier && DETAIL[top].msaa && !DETAIL[canvasTier].msaa) top = below(top);
  return cap ? lower(top, cap) : top;
}

/**
 * Whether the canvas should be made with multisampling (decided once, when the canvas is made): when the hardware could
 * ever use a tier that has it, so that Auto can climb there, or when the player asked for such a tier. Not for a fixed Low.
 */
export function wantsMsaa(hints: Hints, choice: Choice): boolean {
  if (choice === 'low') return false;
  return DETAIL[rateHardware(hints).ceiling].msaa || (isTier(choice) && DETAIL[choice].msaa);
}

/** Can this tier draw with all its features here? High without a half-float picture to draw into has no glow or exposure. */
export const highWorks = (hints: Hints): boolean => hints.floatTargets !== false && rateGpu(hints.gpu).kind !== 'software';

/**
 * What Auto tells the player: `Auto: High (NVIDIA GeForce RTX 3060, 1440p, 144 fps)`. `height` is the drawn picture's height in pixels, `fps` the last second's rate (0 before there is one).
 */
export function autoLabel(tier: Tier, gpuName: string | null, height: number, fps: number): string {
  const parts = [gpuName ? cleanGpuName(gpuName) : 'graphics chip not reported', `${Math.round(height)}p`];
  if (fps > 0) parts.push(`${fps} fps`);
  return `Auto: ${NAMES[tier]} (${parts.join(', ')})`;
}

/** The reason Auto gives for where it started and how far it may go, for the tooltip. */
export function explainAuto(hints: Hints, r: Rating, tier: Tier, canvasTier: Tier): string {
  const bits = [`${r.gpu.name}${r.gpu.known ? '' : ' (not recognised, assumed middling)'}, power ${r.gpu.power}`];
  if (hints.cores !== null) bits.push(`${hints.cores} cores`);
  if (hints.memoryGb !== null) bits.push(`${hints.memoryGb} GB`);
  bits.push(`window ${Math.round(hints.width ?? 0)}x${Math.round(hints.height ?? 0)} at ${hints.dpr ?? 1}x`);
  const top = ceilingFor(hints, canvasTier);
  const why = r.notes.length ? ` Held back by: ${r.notes.join('; ')}.` : '';
  return `Auto chose ${NAMES[tier]} from this hardware: ${bits.join(', ')}. It started on ${NAMES[r.seed]}, may climb to ${NAMES[top]} while the frame rate stays high, and steps down if it does not.${why}`;
}

/**
 * The pixel ratio a tier draws at, given the display's `devicePixelRatio`: the screen's own sharpness, up to the tier's limit
 * (Low 1, Medium 1.25, Normal 1.5, High 2), never less than one device pixel per drawn pixel where the screen has none to spare.
 * Phones and software drawing (`light`) keep the older, smaller ratios.
 */
export function ratioFor(tier: Tier, devicePixelRatio: number, light = false): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(light ? DETAIL[tier].lightRatio : DETAIL[tier].pixelRatio, dpr);
}

/** What the player is told about the picture: `1920x1080 (1.00x)`, with the share of resolution shed shown only when there is some. */
export function describeResolution(width: number, height: number, ratio: number, scale = 1): string {
  return `${Math.round(width)}x${Math.round(height)} at ${ratio.toFixed(2)}x${scale < 0.995 ? ` (${Math.round(scale * 100)}% of full)` : ''}`;
}
