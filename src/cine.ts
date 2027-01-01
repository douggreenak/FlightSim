/**
 * A hook for making films and stills frame by frame (tools/media). It does nothing unless the link
 * has `cine` in it (?cine=1), and then only for a script that calls `window.__cine`: normal flying,
 * the links and the tests are not touched.
 *
 * A script (the media renderer in Node, driving the page through the browser's debugging port) calls
 * `__cine.frame(spec)` once per picture. The spec holds everything that makes the picture, so that
 * the same spec always gives the same frame however slow the computer is:
 *
 *   t      seconds on the film's clock (drives the water, cloud, blinking lights and the like)
 *   dt     seconds since the last picture, for the eye's adjustment to light, the spray and the like
 *   state  where the aircraft is and how it is set (lat, lon, altFt or agl, headingTrue, pitch, roll,
 *          ias, gearPos, flapsNorm, rpm, n1 ...): replaces the flight model's figures, so that the
 *          instruments show them too. agl (feet, wheels above the ground) is turned into altFt once
 *          the ground there has loaded.
 *   controls  the lever positions the cockpit shows (throttle, flaps, gear, mixture ...)
 *   view   cockpit | outside | flyby
 *   look   yaw, pitch (radians), distance, tele, lens, aim, sky and free (a camera of its own, see scene.ts)
 *   world  month, hour (fractions allowed), clouds (list index), visibility (miles), air
 *
 * and gets back a promise that settles when the scenery has stopped loading and the new state has been drawn. The flight model is paused throughout.
 */
import type { FlightState } from './sim/fdm';

/**
 * A free camera, in metres east, north and up from the aircraft, heading/pitch/roll in degrees and a vertical field of view in degrees.
 * `ground` is how close to the ground (metres) the camera may come: 2 unless a film asks for less (a low runway-level shot, a camera that goes in through a window on the apron).
 */
export interface FreeCamera { east: number; north: number; up: number; heading: number; pitch: number; roll: number; fov: number; ground?: number }

export interface CineSpec {
  t?: number;
  dt?: number;
  state?: CineState;
  controls?: Record<string, number>;
  view?: 'cockpit' | 'panel' | 'outside' | 'flyby';
  look?: Record<string, unknown> | null;
  world?: { month?: number; hour?: number; clouds?: number; visibility?: number; air?: string };
  /** Skip waiting for the scenery (for warm-up pictures that only move the eye's exposure). */
  quick?: boolean;
  /** Give up waiting after this many milliseconds (default 60 000). */
  limitMs?: number;
}

export type CineState = Partial<FlightState> & { agl?: number };

export interface CineResult { ok: boolean; busy: number; frames: number; waitedMs: number; grounded: boolean }

/** What the aircraft's figures become: the asked-for ones over the model's own, with height above ground turned into height above the sea. */
export function resolveState<T extends { altFt: number; aglFt: number; onGround: boolean }>(
  base: T, asked: CineState, groundM: number | null, wheelsFt: number,
): { state: T; grounded: boolean } {
  const { agl, ...rest } = asked;
  const state = { ...base, ...rest } as T;
  if (agl === undefined) {
    // Given in feet above the sea: the height above ground follows, when the ground is known.
    if (groundM !== null && asked.aglFt === undefined) state.aglFt = state.altFt - groundM / 0.3048;
    if (asked.onGround === undefined) state.onGround = state.aglFt - wheelsFt < 1;
    return { state, grounded: true };
  }
  // Wheels on the ground when agl is 0. With the ground not yet loaded the height is guessed from the start's own, and not trusted.
  if (groundM === null) return { state, grounded: false };
  state.altFt = groundM / 0.3048 + wheelsFt + agl;
  state.aglFt = wheelsFt + agl;
  if (asked.onGround === undefined) state.onGround = agl < 1;
  return { state, grounded: true };
}

export interface CineHooks {
  /** Scenery still arriving: terrain tiles, buildings, trees, the model. */
  busy: () => number;
  /** Height of the ground under a place, metres, or null before it has loaded. */
  groundAt: (p: { lat: number; lon: number }) => number | null;
  wheelsFt: () => number;
  look: Record<string, unknown>;
  setView: (view: NonNullable<CineSpec['view']>) => void;
  setWorld: (world: NonNullable<CineSpec['world']>) => void;
  controls: () => Record<string, number>;
}

export interface Cine {
  /** The aircraft's figures for this frame, or null before any frame was asked for. */
  figures<T extends { lat: number; lon: number; altFt: number; aglFt: number; onGround: boolean }>(base: T): T;
  /** Seconds the effects that depend on time move on in the next picture (0 while the script waits), or null when not filming. */
  readonly dt: number | null;
  /** The film's own clock in seconds, or null before the first frame. */
  readonly clock: number | null;
  /** Called by the main loop after each picture is drawn. */
  drawn(): void;
}

/** True when the link asks for the filming hook. */
export const wantsCine = (search: string) => new URLSearchParams(search).has('cine');

export function installCine(hooks: CineHooks): Cine {
  let asked: CineState | null = null, dt: number | null = null, clock: number | null = null;
  let frames = 0, grounded = true, changed = 0, budget = 0;
  const world: Record<string, unknown> = {};
  const realNow = performance.now.bind(performance);
  const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => r()));
  /** Waits for n pictures to be drawn by the main loop. */
  async function pictures(n: number, limitMs: number) {
    const began = realNow(), from = frames;
    while (frames - from < n && realNow() - began < limitMs) await nextFrame();
  }

  const cine: Cine = {
    figures(base) {
      if (!asked) return base;
      const at = { ...base, ...asked } as { lat: number; lon: number };
      const { state, grounded: known } = resolveState(base, asked, hooks.groundAt(at), hooks.wheelsFt());
      grounded = known;
      return state;
    },
    get dt() { return dt; },
    get clock() { return clock; },
    drawn() {
      frames++;
      if (budget > 0 && --budget === 0) dt = 0;
    },
  };

  (window as unknown as { __cine: unknown }).__cine = {
    version: 1,
    /** Draws one frame of a film, or a still: see the header of src/cine.ts. */
    async frame(spec: CineSpec = {}): Promise<CineResult> {
      const began = realNow();
      if (spec.t !== undefined) {
        // From here the film's clock, not the computer's, drives everything that blinks, drifts or flows.
        clock = spec.t;
        performance.now = () => clock! * 1000;
      }
      // Time passes for the eye's adjustment, spray and the like only in the last two pictures, so that the number of pictures
      // a slow card happens to draw while the scenery arrives does not change the result.
      const passes = spec.dt ?? 0;
      dt = 0;
      if (spec.state) asked = spec.state;
      if (spec.controls) Object.assign(hooks.controls(), spec.controls);
      if (spec.view) hooks.setView(spec.view);
      if (spec.look !== undefined) {
        for (const k of ['yaw', 'pitch', 'distance', 'tele', 'lens', 'aim', 'sky', 'free', 'glide']) delete hooks.look[k];
        Object.assign(hooks.look, { yaw: 0, pitch: 0, distance: 1, lens: 1 }, spec.look);
      }
      if (spec.world) {
        const next = { ...world, ...spec.world };
        if (JSON.stringify(next) !== JSON.stringify(world)) {
          Object.assign(world, next);
          hooks.setWorld(spec.world);
        }
      }
      changed = frames;
      if (spec.quick) {
        [dt, budget] = [passes, 1];
        await pictures(1, 10_000);
        return { ok: true, busy: hooks.busy(), frames, waitedMs: realNow() - began, grounded };
      }
      // One picture of the new state first: what is needed (tiles, trees) is asked for by drawing. Then quiet for a couple of pictures running,
      // and one last picture, the only one in which time passes.
      const limit = spec.limitMs ?? 60_000;
      let quiet = 0;
      await pictures(1, limit);
      while (quiet < 2 && realNow() - began < limit) {
        await pictures(1, limit);
        quiet = hooks.busy() === 0 && grounded ? quiet + 1 : 0;
      }
      [dt, budget] = [passes, 1];
      await pictures(1, limit);
      return { ok: quiet >= 2, busy: hooks.busy(), frames: frames - changed, waitedMs: realNow() - began, grounded };
    },
    /** What the script may want to know: the aircraft's wheel height and how many pictures were drawn. */
    info: () => ({ wheelsFt: hooks.wheelsFt(), frames, busy: hooks.busy(), view: hooks.look }),
  };
  return cine;
}
