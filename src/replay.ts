/** The last few minutes of a flight, kept ten times a second so it can be watched again. */
const EVERY_S = 0.1;
/** Values that go round a circle, taken the short way between two samples. */
const ANGLES = new Set(['headingTrue', 'roll', 'pitch']);

/** Part way from one sample to the next: numbers slide, everything else holds. */
export function between<T>(a: T, b: T, share: number, key = ''): T {
  if (typeof a === 'number' && typeof b === 'number') {
    const change = ANGLES.has(key) ? ((((b - a) % 360) + 540) % 360) - 180 : b - a;
    return (a + change * share) as T;
  }
  // Lists stay lists (lamp names, per-engine figures); a list of another length holds.
  if (Array.isArray(a)) return (Array.isArray(b) && b.length === a.length ? a.map((v, i) => between(v, b[i], share, key)) : a) as T;
  if (a && typeof a === 'object') {
    return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, between(v, (b as Record<string, unknown>)[k], share, k)])) as T;
  }
  return a;
}

export function createRecorder<T>(keepSeconds = 300) {
  let samples: T[] = [], since = EVERY_S;
  return {
    /** Call as the flight moves on by `dt` seconds. */
    add(dt: number, moment: () => T) {
      since += dt;
      if (since < EVERY_S - 1e-9) return;
      since = Math.min(since - EVERY_S, EVERY_S);
      samples.push(moment());
      if (samples.length > keepSeconds / EVERY_S) samples.shift();
    },
    /** Seconds held. */
    get length() {
      return Math.max(0, samples.length - 1) * EVERY_S;
    },
    /** The moment this many seconds after the oldest one held. */
    at(seconds: number): T | null {
      if (!samples.length) return null;
      const place = Math.max(0, Math.min(samples.length - 1, seconds / EVERY_S)), i = Math.floor(place);
      return place > i ? between(samples[i], samples[i + 1], place - i) : samples[i];
    },
    clear() {
      samples = [];
      since = EVERY_S;
    },
  };
}
