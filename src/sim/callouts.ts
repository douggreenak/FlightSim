/** The things a 737 says out loud, decided from the flight state. */
export interface Heard {
  aglFt: number; vsFpm: number; roll: number; gearPos: number; onGround: boolean;
}

/** Heights called on the way down, in feet of radio altitude. */
const HEIGHTS = [2500, 1000, 500, 400, 300, 200, 100, 50, 40, 30, 20, 10];
const WORDS: Record<number, string> = { 2500: 'Twenty five hundred', 1000: 'One thousand' };
/** Seconds before a warning that is still true is repeated. */
const REPEAT = 4;

export function createCallouts() {
  let height = 0, since = REPEAT, gearWarned = false;
  return {
    reset() { height = 0; since = REPEAT; gearWarned = false; },
    /** What to say now, if anything. Call every step of the flight with its length in seconds. */
    update(s: Heard, dt: number, minimums: number | null = null): string | null {
      const was = height;
      // The radio altimeter reads from the wheels.
      height = Math.max(0, s.aglFt - 3);
      since += dt;
      if (s.onGround) {
        gearWarned = false;
        return null;
      }
      const warning = s.vsFpm < -Math.max(1500, 1000 + height) && height < 2000 ? 'Sink rate'
        : Math.abs(s.roll) > 35 ? 'Bank angle' : null;
      if (warning && since >= REPEAT) {
        since = 0;
        return warning;
      }
      if (s.gearPos < 0.9 && height < 500 && s.vsFpm < -100 && (!gearWarned || since >= REPEAT)) {
        gearWarned = true;
        since = 0;
        return 'Too low, gear';
      }
      if (s.vsFpm >= 0) return null;
      // The decision height set on the PFD: a call a hundred feet above it, and one at it.
      if (minimums !== null && minimums > 0) {
        if (was > minimums && height <= minimums) return 'Minimums';
        if (was > minimums + 100 && height <= minimums + 100) return 'Approaching minimums';
      }
      const passed = HEIGHTS.filter(h => was > h && height <= h).pop();
      return passed === undefined ? null : (WORDS[passed] ?? String(passed));
    },
  };
}
