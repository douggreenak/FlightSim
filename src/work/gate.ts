/**
 * A frame-time budget for the part of a job that must run on the page (turning a worker's answer into a mesh, uploading a
 * picture). Several tiles finish in the same moment; done all at once they make one long frame, which on a weak chip is
 * also a burst of picture uploads, and a long frame delays the flight model's steps and the controls (the sim catches up
 * at most 0.1 s of a frame). The gate lets a finish run straight away while the frame has spent less than `budget` on such
 * work, and holds the next until the next frame. The budget is `floorMs` at least and `share` of the frame's length, so that a slow machine
 * (a frame of a second on a software renderer) still finishes many tiles a frame and nothing starves; a finish that has
 * waited `maxWaitMs` goes whatever the budget says, and so does one that meets a hidden tab that draws no frames.
 */
export interface GateOptions {
  /** The least milliseconds a frame may spend on finishing work (one finish always runs if nothing has run this frame). */
  floorMs: number | (() => number);
  /** The share of the frame's length it may spend, at most. */
  share: number;
  maxWaitMs: number;
  /** For tests: the clock, and how the next frame and a timer are asked for. */
  now?: () => number;
  nextFrame?: (f: () => void) => void;
  later?: (f: () => void, ms: number) => void;
}

/** The frame length assumed when the gate has been idle (60 frames a second). */
const IDLE_FRAME_MS = 1000 / 60;

export function createGate(o: GateOptions) {
  const now = o.now ?? (() => performance.now());
  const nextFrame = o.nextFrame ?? ((f: () => void) => requestAnimationFrame(() => f()));
  const later = o.later ?? ((f: () => void, ms: number) => void setTimeout(f, ms));
  let windowStart = -Infinity, spent = 0, armed = false, ran = 0;
  const waiting: { go: () => void; since: number }[] = [];
  const stats = { ran: 0, held: 0, forced: 0, spentMs: 0 };

  const floor = () => (typeof o.floorMs === 'number' ? o.floorMs : o.floorMs());
  const budget = () => Math.max(floor(), (now() - windowStart) * o.share);
  /** May another finish start in this frame? The first of a frame always may. */
  const open = () => ran === 0 || spent < budget();

  function tick(): void {
    if (!armed) return;
    armed = false;
    windowStart = now();
    spent = 0;
    ran = 0;
    drain();
    if (waiting.length || ran) arm();
  }
  function arm(): void {
    if (armed) return;
    armed = true;
    // Whichever comes first: the next frame, or a timer (a hidden tab draws no frames).
    let done = false;
    const once = () => { if (!done) { done = true; tick(); } };
    nextFrame(once);
    later(once, 250);
  }
  function drain(): void {
    while (waiting.length && open()) waiting.shift()!.go();
  }

  return {
    /** Runs `fn` now if the frame has room, or in a later frame; gives its answer. Work is never dropped and never reordered among waiting ones. */
    run<T>(fn: () => T): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const go = () => {
          const t0 = now();
          try { resolve(fn()); } catch (e) { reject(e); }
          const took = now() - t0;
          spent += took; ran++; stats.ran++; stats.spentMs += took;
        };
        if (!armed) { windowStart = now() - IDLE_FRAME_MS; spent = 0; ran = 0; }
        if (!waiting.length && open()) { go(); arm(); return; }
        stats.held++;
        const entry = { go, since: now() };
        waiting.push(entry);
        arm();
        // A finish that has waited too long goes regardless (its turn comes out of the next frame's budget).
        later(() => {
          const i = waiting.indexOf(entry);
          if (i >= 0) { waiting.splice(i, 1); stats.forced++; go(); }
        }, o.maxWaitMs);
      });
    },
    stats: () => ({ ...stats, waiting: waiting.length, spentMs: +stats.spentMs.toFixed(1) }),
  };
}

export type Gate = ReturnType<typeof createGate>;
