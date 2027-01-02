/**
 * A small pool of Web Workers for the jobs of jobs.ts. It sends a job to a free worker (lowest priority number first,
 * oldest first among equals), gives the answer back as a promise, and runs the job inline when there is no worker: no
 * Worker support, a worker that failed to start or died, a job that threw in the worker, or a worker that never answered.
 * The answer is the same either way, so callers never branch. The flight model does not use the pool and never waits for it.
 */
import { runJob, type JobKind, type JobTypes, type Reply, type Request } from './jobs';
import { add } from './meter';

/** The part of a Worker the pool uses (so that a test can pass a fake). */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: { data: Reply }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface PoolOptions {
  /** How many workers; 0 runs everything inline. */
  size: number;
  /** Makes a worker, or throws where workers are not available. */
  make: (() => WorkerLike) | null;
  /** Milliseconds after which a job that was sent and not answered counts as lost (its worker is given up and the job runs inline). */
  timeoutMs?: number;
}

export interface PoolStats {
  mode: 'workers' | 'inline';
  /** Live workers. */
  workers: number;
  queued: number;
  busy: number;
  /** Jobs answered by a worker / run inline here. */
  offloaded: number;
  inline: number;
  /** Jobs that had to be redone inline because a worker failed. */
  retried: number;
  /** Milliseconds workers spent on jobs, as seen from the page (includes messaging). */
  workerMs: number;
  /** Milliseconds the page itself spent running jobs inline. */
  inlineMs: number;
}

interface Waiting {
  id: number;
  kind: JobKind;
  input: unknown;
  transfer: Transferable[];
  priority: number;
  resolve: (v: never) => void;
  reject: (e: unknown) => void;
}
interface Slot { worker: WorkerLike; job: Waiting | null; sentAt: number; timer: ReturnType<typeof setTimeout> | null; dead: boolean }

/** Workers to start on a machine with this many logical cores: leave two for the page and the rest of the system, at most four (more buys nothing for tiles), none on a machine with fewer than three. */
export const workerCount = (cores: number | null | undefined): number => {
  const n = Number.isFinite(cores) && (cores as number) > 0 ? Math.floor(cores as number) : 4;
  return n < 3 ? 0 : Math.max(1, Math.min(4, n - 2));
};

export function createPool({ size, make, timeoutMs = 20000 }: PoolOptions) {
  const slots: Slot[] = [];
  const queue: Waiting[] = [];
  const stats = { offloaded: 0, inline: 0, retried: 0, workerMs: 0, inlineMs: 0 };
  let nextId = 1;

  const live = () => slots.filter(s => !s.dead);

  function start(): void {
    if (!make) return;
    for (let i = 0; i < size; i++) {
      try {
        const worker = make(), slot: Slot = { worker, job: null, sentAt: 0, timer: null, dead: false };
        worker.onmessage = e => answer(slot, e.data);
        worker.onerror = () => lose(slot);
        slots.push(slot);
      } catch { break; }
    }
  }

  const inline = <K extends JobKind>(kind: K, input: unknown): JobTypes[K]['out'] => {
    const t0 = performance.now();
    try { return runJob(kind, input as JobTypes[K]['in']); } finally {
      const ms = performance.now() - t0;
      stats.inline++; stats.inlineMs += ms;
      add(`job:${kind}:inline`, ms);
    }
  };

  /** Runs a job the page's own way, after a worker could not. */
  function redo(job: Waiting): void {
    stats.retried++;
    Promise.resolve().then(() => job.resolve(inline(job.kind, job.input) as never)).catch(job.reject);
  }

  function lose(slot: Slot): void {
    if (slot.dead) return;
    slot.dead = true;
    if (slot.timer) clearTimeout(slot.timer);
    try { slot.worker.terminate(); } catch { /* already gone */ }
    const job = slot.job;
    slot.job = null;
    if (job) redo(job);
    // With no worker left everything that waits runs here.
    if (!live().length) while (queue.length) { const w = queue.shift()!; Promise.resolve().then(() => w.resolve(inline(w.kind, w.input) as never)).catch(w.reject); }
    else pump();
  }

  function answer(slot: Slot, reply: Reply): void {
    const job = slot.job;
    if (!job || reply.id !== job.id) return;
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    slot.job = null;
    const ms = performance.now() - slot.sentAt;
    if (reply.ok) {
      stats.offloaded++; stats.workerMs += ms;
      add(`job:${job.kind}:worker`, ms);
      job.resolve(reply.output as never);
    } else {
      // A job that threw in the worker may throw here too; then the caller hears of it.
      redo(job);
    }
    pump();
  }

  function pump(): void {
    for (const slot of live()) {
      if (slot.job || !queue.length) continue;
      // Lowest number first; the oldest among equals.
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].priority < queue[best].priority) best = i;
      const job = queue.splice(best, 1)[0];
      slot.job = job;
      slot.sentAt = performance.now();
      slot.timer = setTimeout(() => lose(slot), timeoutMs);
      try {
        slot.worker.postMessage({ id: job.id, kind: job.kind, input: job.input } satisfies Request, job.transfer);
      } catch {
        // Not cloneable or not sendable: this job runs here, the worker stays.
        clearTimeout(slot.timer); slot.timer = null; slot.job = null;
        redo(job);
      }
    }
  }

  start();

  return {
    /**
     * Runs a job. `transfer` lists buffers of `input` that are handed over (the page must not use them afterwards); with no worker they are simply used in place.
     * A lower `priority` goes first (tiles nearest the aircraft).
     */
    run<K extends JobKind>(kind: K, input: JobTypes[K]['in'], transfer: Transferable[] = [], priority = 0): Promise<JobTypes[K]['out']> {
      return new Promise((resolve, reject) => {
        const job: Waiting = { id: nextId++, kind, input, transfer, priority, resolve: resolve as (v: never) => void, reject };
        if (!live().length) {
          Promise.resolve().then(() => resolve(inline(kind, input))).catch(reject);
          return;
        }
        queue.push(job);
        pump();
      });
    },
    /** Whether jobs go to a worker (so that a caller may take the answer later); false where they would run on the page anyway. */
    offloads(): boolean { return live().length > 0; },
    stats(): PoolStats {
      return { mode: live().length ? 'workers' : 'inline', workers: live().length, queued: queue.length, busy: live().filter(s => s.job).length, ...stats, workerMs: +stats.workerMs.toFixed(1), inlineMs: +stats.inlineMs.toFixed(1) };
    },
    dispose(): void {
      for (const s of slots) { if (s.timer) clearTimeout(s.timer); try { s.worker.terminate(); } catch { /* gone */ } s.dead = true; }
      for (const w of queue.splice(0)) Promise.resolve().then(() => w.resolve(inline(w.kind, w.input) as never)).catch(w.reject);
    },
  };
}

export type Pool = ReturnType<typeof createPool>;

/** A pool that works everywhere: module workers where the browser has them (Vite bundles `worker.ts` into its own file), inline otherwise. */
export function createBrowserPool(cores: number | null | undefined, exact = false): Pool {
  // `exact`: `cores` is the number of workers wanted, not a core count.
  const size = typeof Worker === 'undefined' ? 0 : exact ? Math.max(0, Math.floor(cores ?? 0)) : workerCount(cores);
  return createPool({
    size,
    make: size ? () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike : null,
  });
}
