/**
 * The CPU-assist profile: what the sim does differently on a weak graphics chip, where the processor's spare cores can take
 * work off the chip's and the page's hands. Pure logic (hints in, numbers out) so that it can be tested; main.ts feeds it
 * what the browser reports (the same hints and rating the graphics tier uses, quality.ts) and hands the result to the scene.
 *
 * A browser cannot draw pixels on the CPU, but it can run Web Workers (threads): tile meshes, tree placement and shore
 * fields are worked out there (work/jobs.ts), and on a weak chip the page also does less of its own CPU work per frame.
 * Strong chips keep the GPU-heavy path untouched.
 */
import type { Hints, Rating } from './quality';
import { workerCount } from './work/pool';

/** Chips rated below this (quality.ts `rateGpu`: about 15 for an Intel HD 530, 40 for Iris Xe, 75 for a GTX 1650) are weak. */
export const WEAK_POWER = 30;
/** With this few processor cores a chip rated below `WEAK_CORE_POWER` counts as weak as well (the page is short of both). */
export const WEAK_CORES = 4;
export const WEAK_CORE_POWER = 45;

export interface Assist {
  /** The weak-chip profile is on. */
  weak: boolean;
  /** One line each: why (for the settings and the tooltip). */
  reasons: string[];
  /** Workers to start; 0 where there are too few cores (everything then runs on the page, as before). */
  workers: number;
  /** Milliseconds of each frame the page may spend finishing tiles (turning a worker's answer into a mesh and uploading its picture, work/gate.ts): less on a weak chip, whose picture uploads are slow. More tiles are finished when frames are long. */
  finishFloorMs: number;
}

/** Is this chip weak? A software renderer, an integrated chip under `WEAK_POWER`, a small texture limit, a phone chip, or few cores with a middling chip. */
export function weakReasons(h: Hints, r: Rating): string[] {
  const why: string[] = [];
  if (r.gpu.kind === 'software') why.push('drawing on the processor');
  else if (r.gpu.kind === 'mobile') why.push('phone or tablet graphics chip');
  else if (r.gpu.known && r.gpu.power < WEAK_POWER) why.push(`${r.gpu.name} is a weak chip (power ${r.gpu.power})`);
  else if (h.cores !== null && h.cores <= WEAK_CORES && r.gpu.known && r.gpu.power < WEAK_CORE_POWER) why.push(`${h.cores} cores with a modest chip (power ${r.gpu.power})`);
  if (h.maxTexture != null && h.maxTexture < 4096 && !why.length) why.push('small texture limit');
  return why;
}

export function assistFor(h: Hints, r: Rating): Assist {
  const reasons = weakReasons(h, r), weak = reasons.length > 0;
  return { weak, reasons, workers: workerCount(h.cores), finishFloorMs: weak ? 3 : 5 };
}

/** What to show in the tooltip. */
export const describeAssist = (a: Assist): string =>
  a.weak ? `CPU assist on (${a.reasons.join('; ')}): ${a.workers ? `${a.workers} worker thread${a.workers > 1 ? 's' : ''} for scenery` : 'no spare cores, scenery built on the page'}.`
    : `CPU assist: ${a.workers ? `${a.workers} worker thread${a.workers > 1 ? 's' : ''} for scenery` : 'no spare cores, scenery built on the page'}.`;
