/**
 * The loading screen's logic, with no page in it so that it can be tested: which pictures to show and in what
 * order, how the slow pan and zoom of each one goes, the stages of the start and how far each has got, and how
 * long the screen stays once the simulator is ready. The page part is src/loading.ts.
 */

/** One still of the slideshow: a file in public/loading/ and the words under it. */
export interface Slide {
  file: string; caption: string;
  /** The aircraft this picture is for (it shows the Cessna or the 737): only shown when that one is about to load. Left out, it is for every aircraft. */
  aircraft?: string[];
}
export interface Manifest {
  slides: Slide[];
  /** False when the manifest says not to look for loop.webm / loop.mp4 (the default is to look). */
  video: boolean;
}

/** More pictures than this would be a download, not a loading screen. */
export const MAX_SLIDES = 10;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(webp|jpg|jpeg|png|avif)$/i;

/**
 * Reads public/loading/manifest.json. Anything that is not right is left out, so a broken entry costs one picture and
 * a broken file costs the slideshow, never the simulator: the screen still has its title, stages and bar.
 */
export function parseManifest(data: unknown): Manifest {
  const none: Manifest = { slides: [], video: true };
  if (typeof data !== 'object' || data === null) return none;
  const { slides, video } = data as { slides?: unknown; video?: unknown };
  const list: Slide[] = [];
  if (Array.isArray(slides)) {
    for (const s of slides) {
      if (typeof s !== 'object' || s === null) continue;
      const { file, caption, aircraft } = s as { file?: unknown; caption?: unknown; aircraft?: unknown };
      // A plain file name only: no folders, so a manifest cannot point anywhere else.
      if (typeof file !== 'string' || !FILE.test(file) || list.some(o => o.file === file)) continue;
      const words = typeof caption === 'string' ? caption.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      // An aircraft id is a plain word; anything else makes the picture one for every aircraft rather than for none.
      const ids = (Array.isArray(aircraft) ? aircraft : typeof aircraft === 'string' ? [aircraft] : []).filter((a): a is string => typeof a === 'string' && /^[a-z0-9]{2,16}$/i.test(a));
      list.push(ids.length ? { file, caption: words, aircraft: ids } : { file, caption: words });
      if (list.length === MAX_SLIDES) break;
    }
  }
  return { slides: list, video: video !== false };
}

/**
 * The pictures to show for the aircraft about to load, in the order to show them: those made for it and those for every
 * aircraft (a Cessna cockpit is not shown while a 737 loads), turned round to start at picture `turn` so that each visit opens
 * on another one. With nothing made for that aircraft, everything is shown rather than nothing.
 */
export function slidesFor(slides: readonly Slide[], aircraft: string | null, turn = 0): Slide[] {
  const mine = slides.filter(s => !s.aircraft || (aircraft !== null && s.aircraft.includes(aircraft)));
  const list = mine.some(s => s.aircraft) ? mine : [...slides];
  if (list.length < 2) return list;
  const k = ((Math.trunc(turn) % list.length) + list.length) % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}

/** Each picture is on screen this long, of which the last FADE_S is the crossfade into the next. */
export const HOLD_S = 5.5;
export const FADE_S = 1.4;
/** How long a picture's pan and zoom lasts: its time on screen, the fade in before it and the fade out after. */
export const DRIFT_S = HOLD_S + FADE_S;

/**
 * The picture after `current`, counting only those that have arrived: the slideshow never waits for one that is slow
 * and never shows an empty frame. Null when nothing else is ready (the one on screen stays).
 */
export function nextSlide(current: number, loaded: readonly boolean[]): number | null {
  const n = loaded.length;
  for (let step = 1; step <= n; step++) {
    const i = (current + step) % n;
    if (loaded[i] && i !== current) return i;
  }
  return null;
}

/** A pan and zoom: scale, and the shift in percent of the picture's own size. */
export interface Drift { from: { s: number; x: number; y: number }; to: { s: number; x: number; y: number } }

/**
 * The slow camera move of picture `i`: four moves that take turns (push in to the left, drift right, pull back, push in to
 * the right), always small, and never so large a shift that an edge of the picture shows.
 */
export function drift(i: number): Drift {
  const moves: Drift[] = [
    { from: { s: 1.04, x: 1.2, y: 0.6 }, to: { s: 1.15, x: -1.6, y: -0.8 } },
    { from: { s: 1.12, x: -2.4, y: 0.4 }, to: { s: 1.12, x: 2.4, y: -0.4 } },
    { from: { s: 1.16, x: 0.8, y: -1.0 }, to: { s: 1.05, x: -0.6, y: 0.8 } },
    { from: { s: 1.05, x: -1.2, y: -0.6 }, to: { s: 1.15, x: 1.8, y: 0.6 } },
  ];
  return moves[((i % moves.length) + moves.length) % moves.length];
}

/** The largest shift (percent) a zoom can hide: half of what the zoom adds on each side. */
export const hiddenBy = (scale: number) => ((scale - 1) / 2) * 100;

export interface Stage { id: 'model' | 'terrain' | 'aircraft' | 'scenery'; label: string; note: string; weight: number }
/** The real steps of the start, in the order a person would list them; the weights add up to 1 and say how much of the bar each is. */
export const STAGES: readonly Stage[] = [
  { id: 'model', label: 'Flight model', note: 'Loading the flight model…', weight: 0.2 },
  { id: 'terrain', label: 'Terrain', note: 'Laying out the terrain…', weight: 0.3 },
  { id: 'aircraft', label: 'Aircraft', note: 'Loading the aircraft…', weight: 0.2 },
  { id: 'scenery', label: 'Scenery', note: 'Placing the scenery…', weight: 0.3 },
];

/** What the simulator knows at a moment of its start; leave out what is not known yet. */
export interface LoadState {
  /** The flight model and the data files have arrived. */
  model?: boolean;
  /** The aircraft's model has arrived. */
  aircraft?: boolean;
  /** Terrain tiles still being built. */
  terrain?: number;
  /** Buildings, roads, airport scenery and the other files still to come. */
  scenery?: number;
}
export interface StageView { id: Stage['id']; label: string; status: 'wait' | 'active' | 'done'; fraction: number }
export interface ProgressView { stages: StageView[]; total: number; note: string; done: boolean }

/**
 * Keeps how far each stage has got. Counts of things still to load become a fraction against the most that was ever
 * waiting, and nothing ever goes backwards: new tiles that turn up later never move the bar back.
 */
export function createProgress(stages: readonly Stage[] = STAGES) {
  const fraction = new Map<Stage['id'], number>(stages.map(s => [s.id, 0]));
  const peak = new Map<Stage['id'], number>();
  const raise = (id: Stage['id'], value: number) => fraction.set(id, Math.max(fraction.get(id)!, Math.min(1, Math.max(0, value))));
  const count = (id: Stage['id'], left: number | undefined) => {
    if (left === undefined) return;
    const most = Math.max(peak.get(id) ?? 0, left);
    peak.set(id, most);
    raise(id, left <= 0 ? 1 : 1 - left / most);
  };
  const view = (): ProgressView => {
    const firstOpen = stages.findIndex(s => fraction.get(s.id)! < 1);
    const views = stages.map((s, i): StageView => {
      const f = fraction.get(s.id)!;
      return { id: s.id, label: s.label, fraction: f, status: f >= 1 ? 'done' : i === firstOpen || f > 0 ? 'active' : 'wait' };
    });
    const total = stages.reduce((sum, s) => sum + s.weight * fraction.get(s.id)!, 0);
    return { stages: views, total: Math.min(1, total), note: firstOpen < 0 ? 'Ready' : stages[firstOpen].note, done: firstOpen < 0 };
  };
  return {
    /** Takes what is known now; returns how things stand. */
    report(state: LoadState): ProgressView {
      if (state.model) raise('model', 1);
      if (state.aircraft) raise('aircraft', 1);
      count('terrain', state.terrain);
      count('scenery', state.scenery);
      return view();
    },
    /** Everything is in. */
    complete(): ProgressView {
      for (const s of stages) raise(s.id, 1);
      return view();
    },
    view,
  };
}

/** Short and friendly, one at a time, each for TIP_S seconds. Nothing here is an instruction the sim depends on. */
export const TIPS: readonly string[] = [
  'Drag the picture to look around; the wheel zooms.',
  'Press V to change the view.',
  'Press H to put the instruments away for a clear view.',
  'Press P to pause whenever you like.',
  'The map in the corner follows you; double-click it to move there.',
  'Nothing here is in a hurry. Take your time.',
];
export const TIP_S = 7;
export const tipAt = (seconds: number): string => TIPS[Math.floor(Math.max(0, seconds) / TIP_S) % TIPS.length];

/** How long the screen stays up at least, counted from when it first appeared, and how long after everything is in. */
export const MIN_SHOW_MS = 4500;
export const READY_HOLD_MS = 2500;

/**
 * Milliseconds to wait before the screen starts to fade, once the simulator is ready: long enough to have shown a picture
 * properly and to read "Ready", unless a test or a screenshot asked for no wait, or a key was pressed.
 */
export function fadeDelay(o: { now: number; shownAt: number; readyAt: number; fast: boolean; skipped: boolean }): number {
  if (o.fast || o.skipped) return 0;
  return Math.max(0, o.shownAt + MIN_SHOW_MS - o.now, o.readyAt + READY_HOLD_MS - o.now);
}

/** Whether the slideshow should stay to the first picture and a plain screen: the visitor asked the browser to save data, or the line is slow. */
export function frugal(c: { saveData?: boolean; effectiveType?: string } | undefined): boolean {
  return !!c && (c.saveData === true || c.effectiveType === 'slow-2g' || c.effectiveType === '2g');
}

/** How things stand when the bar is `p` of the way (0 to 1), for looking at the screen in a screenshot: stage by stage, by weight. */
export function atFraction(p: number, stages: readonly Stage[] = STAGES): ProgressView {
  let before = 0;
  const views = stages.map((s): StageView => {
    const f = Math.min(1, Math.max(0, (p - before) / s.weight));
    before += s.weight;
    return { id: s.id, label: s.label, fraction: f, status: f >= 1 ? 'done' : f > 0 ? 'active' : 'wait' };
  });
  const open = views.findIndex(v => v.status !== 'done');
  if (open >= 0 && views[open].status === 'wait') views[open].status = 'active';
  return { stages: views, total: Math.min(1, Math.max(0, p)), note: open < 0 ? 'Ready' : stages[open].note, done: open < 0 };
}

/** The number beside the line: a whole percent, never 100 before everything is in (a bar that says 100 and waits looks frozen). */
export function percentText(total: number, done: boolean): string {
  if (done) return '100%';
  const p = Number.isFinite(total) ? Math.round(Math.min(1, Math.max(0, total)) * 100) : 0;
  return `${Math.min(99, p)}%`;
}

/** No movement of the bar for this long and the line starts to breathe, so that it never looks frozen. */
export const STALL_MS = 4000;

/** Whether progress has stood still long enough to show the breathing pulse: not once ready, not after an error. */
export function isStalled(o: { now: number; lastMove: number; done: boolean; failed?: boolean }): boolean {
  return !o.done && !o.failed && o.now - o.lastMove >= STALL_MS;
}

/** A median frame interval above this (ms) while the screen is up, over the last FRAME_WINDOW frames, means the slideshow should be simpler. */
export const SLOW_FRAME_MS = 24;
/** And under this over the last RECOVER_WINDOW frames means it can have its pan and zoom back. */
export const SMOOTH_FRAME_MS = 19;
export const FRAME_WINDOW = 60;
export const RECOVER_WINDOW = 120;
/** After a change the verdict waits this long, so that a borderline machine does not flip back and forth; a second drop stays for good. */
export const SETTLE_MS = 6000;

const median = (v: readonly number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/**
 * The slideshow's safety net: watches the time between frames and says when to go to a simpler show (crossfade only, no pan
 * or zoom) and when it is smooth enough for the full one again. An interval over a second is a hidden tab or a stall, not a
 * verdict, and is left out.
 */
export function createFrameWatch() {
  const recent: number[] = [];
  let simple = false, since = -Infinity, drops = 0;
  return {
    get simple() { return simple; },
    /** One frame: the interval since the last one and the time now (both ms). Returns the new mode when it changes, else null. */
    push(interval: number, now: number): 'simple' | 'full' | null {
      if (!(interval > 0) || interval > 1000) return null;
      recent.push(interval);
      if (recent.length > RECOVER_WINDOW) recent.shift();
      if (now - since < SETTLE_MS) return null;
      if (!simple && recent.length >= FRAME_WINDOW && median(recent.slice(-FRAME_WINDOW)) > SLOW_FRAME_MS) {
        simple = true; since = now; drops++; recent.length = 0;
        return 'simple';
      }
      if (simple && drops < 2 && recent.length >= RECOVER_WINDOW && median(recent) < SMOOTH_FRAME_MS) {
        simple = false; since = now; recent.length = 0;
        return 'full';
      }
      return null;
    },
  };
}

/** While the loading screen hides the simulator the scene is updated (and drawn) at most this often (ms): about twelve times a second. */
export const COVERED_FRAME_MS = 80;
