/**
 * The graphics ladder: which tier to start on, when to step down, and when to say a computer is struggling.
 * Pure logic only, so that it can be tested; main.ts feeds it what the browser reports and what it measures.
 */
import { LEAST, nextScale } from './resolution';

export type Tier = 'low' | 'medium' | 'normal' | 'high';
export type Choice = 'auto' | Tier;

/** From lightest to richest. */
export const TIERS: readonly Tier[] = ['low', 'medium', 'normal', 'high'];
export const NAMES: Record<Tier, string> = { low: 'Low', medium: 'Medium', normal: 'Normal', high: 'High' };

export const isTier = (v: unknown): v is Tier => typeof v === 'string' && (TIERS as readonly string[]).includes(v);
export const isChoice = (v: unknown): v is Choice => v === 'auto' || isTier(v);

/** What the browser says about the device. Anything it will not say is null. */
export interface Hints {
  /** The main pointer is a finger. */
  touch: boolean;
  /** The shorter side of the screen, in CSS pixels. */
  shortSide: number;
  cores: number | null;
  /** navigator.deviceMemory, in GB (Chrome only, and rounded). */
  memoryGb: number | null;
  /** The graphics chip's name where the browser gives it (WEBGL_debug_renderer_info). */
  gpu: string | null;
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i;
const WEAK = /intel|mali|adreno|powervr|videocore|vivante|tegra|apple gpu|llvm|angle \(google|mesa/i;
const STRONG = /nvidia|geforce|quadro|rtx|gtx|radeon (rx|pro|vii|r9)|apple m\d|arc a\d/i;

const lower = (a: Tier, b: Tier): Tier => (TIERS.indexOf(a) <= TIERS.indexOf(b) ? a : b);
const below = (t: Tier, steps = 1): Tier => TIERS[Math.max(0, TIERS.indexOf(t) - steps)];

/**
 * The tier to start on, from what the device says about itself. It never picks High: that is for the owner to ask for.
 * Deliberately cautious: a strong computer is only held back one tier, and measurement or the settings put it right.
 */
export function seedTier(h: Hints): Tier {
  let tier: Tier = 'normal';
  if (h.gpu && SOFTWARE.test(h.gpu)) return 'low';
  // Phones and small tablets. A big touch screen (a tablet, a touch laptop with a mouse) is judged as a laptop.
  if (h.touch && h.shortSide <= 600) return 'low';
  if (h.touch) tier = lower(tier, 'medium');
  if (h.cores !== null && h.cores <= 2) tier = lower(tier, 'low');
  else if (h.cores !== null && h.cores <= 4) tier = lower(tier, 'medium');
  if (h.memoryGb !== null && h.memoryGb <= 2) tier = lower(tier, 'low');
  else if (h.memoryGb !== null && h.memoryGb <= 4) tier = lower(tier, 'medium');
  if (h.gpu && WEAK.test(h.gpu) && !STRONG.test(h.gpu)) tier = lower(tier, 'medium');
  return tier;
}

/**
 * The tier after a warm-up measurement: the median time a frame took, in milliseconds, with the sim loaded and at rest.
 * It only ever steps down. Above about 40 frames a second is fine; below that, one tier lighter; below 15, two.
 */
export function afterWarmup(tier: Tier, medianMs: number): Tier {
  if (!(medianMs > 0) || !Number.isFinite(medianMs)) return tier;
  if (medianMs >= 66) return below(tier, 2);
  if (medianMs >= 25) return below(tier, 1);
  return tier;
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
}

/** Seconds at the smallest resolution, still slow, before Auto drops a tier. */
export const FLOOR_SECONDS = 10;
/** Frames a second below which a second counts as slow. */
export const SLOW_FPS = 20;
/** Seconds of slowness before anything is said about it. */
export const WARN_SECONDS = 8;

export const fresh = (tier: Tier): Watch => ({ tier, scale: 1, floorSeconds: 0, slowSeconds: 0 });

/**
 * One steady second of play at `fps`. Resolution sheds first; if that is used up and the computer is still slow,
 * Auto goes one tier lighter and starts again at full resolution. Fixed choices never change tier.
 */
export function watch(w: Watch, fps: number, auto: boolean): { next: Watch; change: 'scale' | 'tier' | null } {
  const slow = fps < SLOW_FPS;
  const slowSeconds = slow ? w.slowSeconds + 1 : 0;
  const scale = nextScale(w.scale, fps);
  const stuck = scale <= LEAST && fps < 24;
  const floorSeconds = stuck ? w.floorSeconds + 1 : 0;
  if (auto && floorSeconds >= FLOOR_SECONDS && w.tier !== 'low') {
    return { next: { tier: below(w.tier), scale: 1, floorSeconds: 0, slowSeconds: 0 }, change: 'tier' };
  }
  return { next: { ...w, scale, floorSeconds, slowSeconds }, change: scale !== w.scale ? 'scale' : null };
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

/** What the page remembers between visits, so that a step-down is not forgotten but is not permanent either. */
export interface Remembered { tier: Tier; at: number; }

/** Days a remembered Auto tier stays in force; after that the warm-up starts from the device's hints again. */
export const REMEMBER_DAYS = 14;

export function recall(raw: string | null, now: number): Tier | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Partial<Remembered>;
    if (isTier(r.tier) && typeof r.at === 'number' && now - r.at >= 0 && now - r.at < REMEMBER_DAYS * 86400000) return r.tier;
  } catch { /* not ours */ }
  return null;
}

/** The tier Auto starts on: the lighter of the device's hints and what was remembered. */
export const startTier = (hints: Hints, remembered: Tier | null): Tier => (remembered ? lower(seedTier(hints), remembered) : seedTier(hints));
