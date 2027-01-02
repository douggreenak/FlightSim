/**
 * The page's one worker pool, made on first use. `?workers=0` in the link turns workers off (every job runs inline, as it does
 * where the browser has no Worker); `?workers=N` asks for N. The measuring scripts read `window.__pool()`.
 */
import { createBrowserPool, workerCount, type Pool } from './pool';

let pool: Pool | null = null;
/** Workers the CPU-assist profile asked for (assist.ts), used when the pool is first made; a link's `workers=` wins. */
let profile: number | null = null;

export function configureWorkers(n: number | null): void {
  if (!pool) profile = n;
}

/** Milliseconds a frame may spend finishing tiles on the page (work/gate.ts); the CPU-assist profile lowers it on a weak chip. */
let finishMs = 5;
export const setFinishFloor = (ms: number): void => { finishMs = Math.max(1, ms); };
export const finishFloor = (): number => finishMs;

/** Workers asked for in the link, or null. */
export function requestedWorkers(search: string): number | null {
  const v = new URLSearchParams(search).get('workers');
  if (v === null || v.trim() === '' || !Number.isFinite(Number(v))) return null;
  return Math.max(0, Math.min(8, Math.floor(Number(v))));
}

export function sharedPool(): Pool {
  if (!pool) {
    const asked = typeof location === 'undefined' ? null : requestedWorkers(location.search);
    const cores = typeof navigator === 'undefined' ? null : navigator.hardwareConcurrency || null;
    const exact = asked ?? profile;
    pool = createBrowserPool(exact ?? cores, exact !== null);
    if (typeof window !== 'undefined') (window as unknown as { __pool: unknown }).__pool = () => pool!.stats();
  }
  return pool;
}

export { workerCount };
