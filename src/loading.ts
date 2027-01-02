/**
 * The loading screen: a slideshow of stills under a slim bar with the real stages of the start. It is its own small
 * script, started before the simulator's big one arrives, and it only ever adds to the page: the title, the stages and the
 * bar are plain markup in index.html and work without anything here. The pictures come after the first paint, one
 * at a time and at low priority; if the manifest or a picture fails, the screen just stays as it is.
 * If public/loading/loop.webm or loop.mp4 exists, it plays instead of the stills (muted, looping).
 * The logic is in src/ui/loadingPlan.ts (tested). Link aids: ?loading=hold keeps the screen up until a key is pressed,
 * ?loadingdemo=0.4 shows the bar 40 percent of the way and keeps it there (for screenshots).
 */
import { DRIFT_S, FADE_S, HOLD_S, atFraction, createProgress, drift, fadeDelay, frugal, nextSlide, parseManifest, slidesFor, tipAt, type LoadState, type ProgressView } from './ui/loadingPlan';

const root = document.getElementById('loading');
const params = new URLSearchParams(location.search);
const demo = params.has('loadingdemo') ? Math.min(1, Math.max(0, Number(params.get('loadingdemo')) || 0)) : null;
const holding = params.get('loading') === 'hold' || demo !== null;
// Tests and screenshots do not wait on the screen.
const fast = !holding && (params.has('bare') || params.has('paused') || params.has('fastload'));
const progress = createProgress();
const shownAt = performance.now();
let finished = false, gone = false, readyAt = 0, skipped = false, fadeTimer = 0, slideTimer = 0, stopped = false;
const $ = <T extends Element>(sel: string) => root?.querySelector<T>(sel) ?? null;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const connection = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;

function render(view: ProgressView) {
  if (!root || root.classList.contains('failed')) return;
  const fill = $<HTMLElement>('.bar i');
  if (fill) fill.style.width = `${(view.total * 100).toFixed(1)}%`;
  for (const s of view.stages) {
    const li = $<HTMLElement>(`[data-stage="${s.id}"]`);
    if (li) li.className = s.status;
  }
  const note = $<HTMLElement>('#loadingNote');
  if (note) note.textContent = view.note === 'Ready' ? 'Ready.' : view.note;
  root.classList.toggle('ready', view.done);
}

/** What the simulator knows of its start, as often as it likes; the screen only ever moves forward. */
function report(state: LoadState) {
  if (!root || gone || demo !== null) return;
  render(progress.report(state));
}

function fade() {
  if (!root || gone) return;
  gone = true;
  stopped = true;
  clearTimeout(slideTimer);
  root.classList.add('gone');
  setTimeout(() => root.remove(), 1300);
}

/** Everything the simulator needs is in: shows "Ready" for a moment, then fades, or sooner at a key or a click. `now` skips the wait. */
function finish(now = false) {
  // An error stays on the screen: nothing here takes it away.
  if (!root || gone || finished || root.classList.contains('failed')) return;
  finished = true;
  if (demo !== null) return;
  render(progress.complete());
  readyAt = performance.now();
  if (now || (fast && !holding)) return fade();
  const skip = $<HTMLElement>('#loadingSkip');
  if (skip) skip.textContent = 'Press any key or click to start';
  const go = () => {
    skipped = true;
    clearTimeout(fadeTimer);
    removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', go, true);
    fade();
  };
  // The key that skips is not also a control: a held Space would be the brakes.
  const onKey = (e: KeyboardEvent) => { if (e.key !== 'Tab' && !e.metaKey && !e.ctrlKey) { e.stopImmediatePropagation(); e.preventDefault(); go(); } };
  addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', go, true);
  if (!holding) fadeTimer = window.setTimeout(go, fadeDelay({ now: performance.now(), shownAt, readyAt, fast, skipped }));
}

function fail() { root?.classList.add('failed'); }

/** How many times the page has been opened on this browser, to vary the picture the show starts on (a random one where storage is shut). */
function visit(): number {
  try {
    const n = (Number(localStorage.getItem('loadingVisits')) || 0) + 1;
    localStorage.setItem('loadingVisits', String(n % 1000));
    return n;
  } catch { return Math.floor(Math.random() * 1000); }
}

// The slideshow.
async function slides() {
  const reel = $<HTMLElement>('.reel');
  if (!root || !reel) return;
  const base = import.meta.env.BASE_URL + 'loading/';
  let manifest;
  try {
    const res = await fetch(base + 'manifest.json');
    if (!res.ok) return;
    manifest = parseManifest(await res.json());
  } catch { return; }
  // The pictures of the aircraft about to load (the link's, else the Cessna, which the page starts with), opening on another one each visit.
  const list = slidesFor(manifest.slides, ['c172', 'b738max'].find(a => a === params.get('aircraft')) ?? 'c172', visit()).slice(0, frugal(connection) ? 1 : undefined);
  if (!list.length) return void probeVideo(manifest.video);
  const loaded = list.map(() => false);
  const holders: HTMLElement[] = [];
  let current = -1, busyLoading = false;
  const caption = $<HTMLElement>('#loadingCaption');

  /** Fetches and decodes the next picture that has not arrived, one at a time, behind the simulator's own files. */
  async function loadMore() {
    if (busyLoading || stopped) return;
    const i = loaded.findIndex(l => !l);
    // Two ahead of the one on show is plenty: the rest can wait, and a slow line is not kept busy.
    if (i < 0 || i > current + 2) return;
    busyLoading = true;
    try {
      const img = new Image();
      img.decoding = 'async';
      (img as HTMLImageElement & { fetchPriority: string }).fetchPriority = i === 0 ? 'auto' : 'low';
      img.alt = '';
      img.src = base + list[i].file;
      await img.decode();
      const holder = document.createElement('div');
      holder.className = 'slide';
      const d = drift(i);
      holder.style.cssText = `--s0:${d.from.s};--x0:${d.from.x}%;--y0:${d.from.y}%;--s1:${d.to.s};--x1:${d.to.x}%;--y1:${d.to.y}%;--drift:${DRIFT_S}s;--fade:${FADE_S}s`;
      holder.append(img);
      reel!.append(holder);
      holders[i] = holder;
      loaded[i] = true;
    } catch {
      // This one will not come: count it as done so the next is tried, and it is never shown.
      loaded[i] = false;
      list.splice(i, 1);
      loaded.splice(i, 1);
      holders.splice(i, 1);
    } finally { busyLoading = false; }
    if (!stopped && list.length) void (current < 0 ? first() : loadMore());
  }
  function show(i: number) {
    const old = holders[current];
    if (old) {
      old.classList.remove('on');
      setTimeout(() => old.classList.remove('live'), (FADE_S + 0.3) * 1000);
    }
    const next = holders[i];
    // Restarting the drift of a picture that comes round again.
    next.classList.remove('live');
    void next.offsetWidth;
    next.classList.add('live', 'on');
    current = i;
    void loadMore();
    if (caption) {
      caption.classList.remove('in');
      const words = list[i].caption;
      setTimeout(() => { if (current === i) { caption.textContent = words; caption.classList.toggle('in', !!words); } }, 450);
    }
  }
  function tick() {
    if (stopped) return;
    const n = nextSlide(current, loaded);
    if (n !== null) show(n);
    slideTimer = window.setTimeout(tick, HOLD_S * 1000);
  }
  async function first() {
    if (current >= 0 || !loaded[0]) return void loadMore();
    root!.classList.add('pictures');
    show(0);
    slideTimer = window.setTimeout(tick, HOLD_S * 1000);
    void probeVideo(manifest!.video);
    void loadMore();
  }
  // The pictures wait until the page has painted and the simulator's own script has had its start.
  await new Promise<void>(r => requestAnimationFrame(() => setTimeout(r, 0)));
  await loadMore();
  // For looking at one picture (?loading=hold or ?loadingdemo): show it and leave it for half a minute.
  if (window.__loadingHooks !== undefined) window.__loadingHooks.show = (i: number) => {
    if (!holders[i]) return;
    clearTimeout(slideTimer);
    show(i);
    slideTimer = window.setTimeout(tick, 30000);
  };
}

/** A short film, if someone has put one next to the stills: loop.webm or loop.mp4 in public/loading/. It replaces the stills once it plays. */
async function probeVideo(allowed: boolean) {
  if (!allowed || !root || reducedMotion || frugal(connection) || stopped) return;
  const base = import.meta.env.BASE_URL + 'loading/';
  const probe = document.createElement('video');
  for (const [file, type] of [['loop.webm', 'video/webm'], ['loop.mp4', 'video/mp4']] as const) {
    if (!probe.canPlayType(type)) continue;
    try {
      // A host that answers every unknown address with a page must not pass for a film.
      const res = await fetch(base + file, { method: 'HEAD' });
      if (!res.ok || (res.headers.get('content-type') ?? '').startsWith('text/')) continue;
    } catch { continue; }
    const video = document.createElement('video');
    video.className = 'loop';
    video.muted = true;
    video.loop = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('aria-hidden', 'true');
    video.addEventListener('playing', () => { root.classList.add('video'); stopped = true; clearTimeout(slideTimer); }, { once: true });
    video.addEventListener('error', () => video.remove(), { once: true });
    video.src = base + file;
    $<HTMLElement>('.reel')?.append(video);
    void video.play().catch(() => video.remove());
    return;
  }
}

/** A friendly line under the title, a new one every few seconds. */
function tips() {
  const tip = $<HTMLElement>('#loadingTip');
  if (!tip) return;
  const set = () => { tip.textContent = tipAt((performance.now() - shownAt) / 1000); };
  set();
  const timer = setInterval(() => (gone ? clearInterval(timer) : set()), 1000);
}

declare global { interface Window { __loadingHooks?: { show?: (i: number) => void } } }

if (root) {
  if (holding) window.__loadingHooks = {};
  if (demo !== null) render(atFraction(demo));
  else render(progress.view());
  tips();
  // The typeface of the cockpit displays for the words; the system's own until it arrives.
  try {
    const face = new FontFace('B612', `url(${import.meta.env.BASE_URL}fonts/B612-Regular.woff2) format("woff2")`, { weight: '400' });
    void face.load().then(f => document.fonts.add(f)).catch(() => undefined);
  } catch { /* no font loading here */ }
  void slides();
}

export const loading = { report, finish, fail };
