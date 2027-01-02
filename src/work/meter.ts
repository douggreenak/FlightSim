/**
 * A small cost meter: how many milliseconds of the main thread each part of the sim has used. Read in the page as
 * `window.__cost()` (by part: total ms, calls, worst single call) and used by the perf scripts to say where the time goes
 * (tile meshes, tree placement, shore fields, textures, ...). It also counts browser "long tasks" (over 50 ms).
 * Costs almost nothing: two `performance.now()` calls a measured section.
 */
export interface Cost { ms: number; calls: number; worst: number }

const parts = new Map<string, Cost>();
const longTasks = { count: 0, ms: 0, worst: 0 };

export function add(label: string, ms: number): void {
  let c = parts.get(label);
  if (!c) parts.set(label, (c = { ms: 0, calls: 0, worst: 0 }));
  c.ms += ms;
  c.calls++;
  if (ms > c.worst) c.worst = ms;
}

/** Runs `fn` and charges its time to `label`. */
export function time<T>(label: string, fn: () => T): T {
  const t0 = performance.now();
  try { return fn(); } finally { add(label, performance.now() - t0); }
}

export function snapshot(): { parts: Record<string, Cost>; longTasks: typeof longTasks } {
  const out: Record<string, Cost> = {};
  for (const [k, v] of parts) out[k] = { ms: +v.ms.toFixed(1), calls: v.calls, worst: +v.worst.toFixed(1) };
  return { parts: out, longTasks: { ...longTasks, ms: +longTasks.ms.toFixed(1), worst: +longTasks.worst.toFixed(1) } };
}

export function reset(): void {
  parts.clear();
  longTasks.count = longTasks.ms = longTasks.worst = 0;
}

/** Starts counting long tasks and puts the meter on `window` (for the perf scripts). Safe where PerformanceObserver or the type is missing. */
export function install(): void {
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) { longTasks.count++; longTasks.ms += e.duration; longTasks.worst = Math.max(longTasks.worst, e.duration); }
    }).observe({ entryTypes: ['longtask'] });
  } catch { /* not supported */ }
  (window as unknown as { __cost: unknown; __costReset: unknown }).__cost = snapshot;
  (window as unknown as { __costReset: unknown }).__costReset = reset;
}
