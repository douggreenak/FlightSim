import { describe, expect, it } from 'vitest';
import { createGate } from '../src/work/gate';

/** A gate on a fake clock, frames and timers that the test moves by hand. */
function rig(o: { floorMs?: number; share?: number; maxWaitMs?: number } = {}) {
  let t = 1000;
  const frames: (() => void)[] = [], timers: { at: number; f: () => void }[] = [];
  const gate = createGate({
    floorMs: 4, share: 0.25, maxWaitMs: 400, ...o,
    now: () => t, nextFrame: f => frames.push(f), later: (f, ms) => timers.push({ at: t + ms, f }),
  });
  const advance = (ms: number) => {
    t += ms;
    for (const x of timers.filter(x => x.at <= t)) { timers.splice(timers.indexOf(x), 1); x.f(); }
  };
  const frame = (ms = 16.7) => { advance(ms); const f = frames.splice(0); f.forEach(x => x()); };
  /** A finish that takes `ms` of the fake clock and logs its name. */
  const work = (log: string[], name: string, ms: number) => () => { t += ms; log.push(name); return name; };
  return { gate, frame, advance, work, clock: () => t };
}

describe('the finish gate', () => {
  it('runs the first finish at once and holds the rest of a frame that has used its budget', async () => {
    const r = rig(), log: string[] = [];
    const all = [r.gate.run(r.work(log, 'a', 3)), r.gate.run(r.work(log, 'b', 3)), r.gate.run(r.work(log, 'c', 3)), r.gate.run(r.work(log, 'd', 3))];
    // a ran (3 ms of 4), b ran (spent 3 < 4 so it may start), c and d are held.
    expect(log).toEqual(['a', 'b']);
    r.frame();
    expect(log).toEqual(['a', 'b', 'c', 'd']);
    expect(await Promise.all(all)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('keeps the order of finishes that wait', async () => {
    const r = rig({ floorMs: 1 }), log: string[] = [];
    const all = 'abcdef'.split('').map(n => r.gate.run(r.work(log, n, 2)));
    for (let i = 0; i < 10; i++) r.frame();
    await Promise.all(all);
    expect(log).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
  it('spends more on a slow machine: a 1 s frame may spend a quarter of it, so that nothing starves', async () => {
    const r = rig(), log: string[] = [];
    const all = Array.from({ length: 30 }, (_, i) => r.gate.run(r.work(log, `t${i}`, 5)));
    r.frame(1000); // the next frame comes a second later
    // Budget of that frame: 250 ms, 5 ms each: about 50, so all 30 are through in the first slow frame.
    expect(log.length).toBe(30);
    await Promise.all(all);
  });
  it('forces a finish that has waited too long when no frame comes (a hidden tab)', async () => {
    const r = rig({ maxWaitMs: 400 }), log: string[] = [];
    const all = [r.gate.run(r.work(log, 'a', 10)), r.gate.run(r.work(log, 'b', 10)), r.gate.run(r.work(log, 'c', 10))];
    expect(log).toEqual(['a']);
    r.advance(450); // no frame callback ever runs; the timers do
    expect(log).toEqual(['a', 'b', 'c']);
    await Promise.all(all);
    expect(r.gate.stats().forced + r.gate.stats().ran).toBeGreaterThan(0);
  });
  it('passes errors to the caller and keeps working', async () => {
    const r = rig();
    await expect(r.gate.run(() => { throw new Error('bad tile'); })).rejects.toThrow('bad tile');
    expect(await r.gate.run(() => 7)).toBe(7);
  });
  it('an idle gate does not let a burst through on an old clock', async () => {
    const r = rig(), log: string[] = [];
    r.advance(60000); // idle for a minute
    const all = 'abc'.split('').map(n => r.gate.run(r.work(log, n, 6)));
    expect(log).toEqual(['a']);
    r.frame();
    expect(log).toEqual(['a', 'b']);
    r.frame();
    await Promise.all(all);
    expect(log).toEqual(['a', 'b', 'c']);
  });
});
