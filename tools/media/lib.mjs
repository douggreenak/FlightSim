/**
 * Shared parts of the media pipeline: quality presets, shot list reading and checking, and a browser session
 * that draws the simulator through src/cine.ts. It starts the browser with the repo's own guard
 * (tools/browser-guard.mjs: one slot, memory checks, profile with the map tiles already loaded), so it is as safe on a
 * shared computer as tools/shots.mjs. It does not use tools/shots.mjs itself, so it does not depend on what that file is
 * given next: the browser-starting lines are the same.
 *
 * Environment: CHROME (browser program), CHROME_GL (its graphics flags, default --use-angle=gl-egl), DIST (built
 * simulator, default ./dist), SLOT (browser slot, see browser-guard.mjs).
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBrowser } from '../browser-guard.mjs';

process.setMaxListeners(100);
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = join(ROOT, 'media/out');
export const TMP = join(ROOT, 'media/tmp');

/** What `--quality draft|final` means. Every value can still be overridden on the command line. */
export const PRESETS = {
  draft: {
    shot: { width: 1280, height: 720, tier: 'normal', warm: 12, jpeg: 88, webp: 85 },
    film: { width: 960, height: 540, fps: 24, crf: 24, preset: 'veryfast', tier: 'normal', frameFormat: 'jpeg', warm: 12, blur: 1, bits: 8 },
  },
  final: {
    shot: { width: 2560, height: 1440, tier: null, warm: 40, jpeg: 95, webp: 95 },
    film: { width: 2560, height: 1440, fps: 30, crf: 15, preset: 'slow', tier: null, frameFormat: 'png', warm: 40, blur: 2, bits: 8 },
  },
};

export const RESOLUTIONS = { '720p': [1280, 720], '1080p': [1920, 1080], '1440p': [2560, 1440], '4k': [3840, 2160] };

/** "2560x1440", "4k" or "1080p" as [width, height], or null. */
export function parseResolution(text) {
  if (RESOLUTIONS[text?.toLowerCase?.()]) return RESOLUTIONS[text.toLowerCase()];
  const m = /^(\d{3,5})x(\d{3,5})$/.exec(text ?? '');
  return m ? [+m[1], +m[2]] : null;
}

export const SHOT_TIERS = ['low', 'medium', 'normal', 'high'];

/**
 * Problems with a shot list (empty when fine). `parseLink` is readLink from src/ui/link.ts, passed in so that this file
 * stays plain JavaScript; the test that runs it is tests/media.test.ts.
 */
export function validateShots(list, parseLink) {
  const bad = [];
  if (!Array.isArray(list) || !list.length) return ['the shot list is empty'];
  const names = new Set();
  for (const s of list) {
    const at = `shot "${s?.name}"`;
    if (typeof s?.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(s.name)) { bad.push(`${at}: name must be lowercase letters, digits and dashes`); continue; }
    if (names.has(s.name)) bad.push(`${at}: name used twice`);
    names.add(s.name);
    if (typeof s.caption !== 'string' || s.caption.length < 8) bad.push(`${at}: needs a one-line caption`);
    if (typeof s.query !== 'string' || !s.query) { bad.push(`${at}: needs a link query`); continue; }
    if (/^[?]/.test(s.query) || /\s/.test(s.query)) bad.push(`${at}: the query has no leading ? and no spaces`);
    const q = new URLSearchParams(s.query);
    for (const k of ['paused', 'cine']) if (q.has(k)) bad.push(`${at}: leave ${k} out, the pipeline adds it`);
    const link = parseLink(s.query);
    if (!link.start) bad.push(`${at}: the link has no usable lat and lon`);
    if (link.month !== null && String(link.month) !== q.get('month')) bad.push(`${at}: month=${q.get('month')} is outside 1 to 12`);
    if (link.hour !== null && String(link.hour) !== q.get('hour')) bad.push(`${at}: hour=${q.get('hour')} is outside 0 to 23`);
    if (link.aircraft !== null && !['c172', 'b738max'].includes(link.aircraft)) bad.push(`${at}: unknown aircraft ${link.aircraft}`);
    if (q.has('quality')) bad.push(`${at}: the graphics tier is the "tier" field, not part of the query`);
    if (s.tier !== undefined && !SHOT_TIERS.includes(s.tier)) bad.push(`${at}: tier must be one of ${SHOT_TIERS.join(', ')}`);
    if (s.resolution !== undefined && !parseResolution(s.resolution)) bad.push(`${at}: resolution "${s.resolution}" is not WIDTHxHEIGHT, 1440p or 4k`);
    if (s.group !== undefined && typeof s.group !== 'string') bad.push(`${at}: group must be text`);
  }
  return bad;
}

/** Reads shots.json (an object with defaults and a list). */
export function readShots(file = join(ROOT, 'tools/media/shots.json')) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const defaults = data.defaults ?? {};
  return { defaults, shots: data.shots.map(s => ({ ...defaults, ...s })) };
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.bin': 'application/octet-stream' };

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Opens the simulator in a browser of its own. `width` x `height` are the size of the pictures made (physical pixels);
 * `dsf` is the device scale factor: the page then sees a window of width/dsf CSS pixels drawn with dsf times the detail,
 * as on a high-resolution screen.
 */
export async function openSession({ width, height, dsf = 1, dist = process.env.DIST ?? join(ROOT, 'dist'), log = console.log }) {
  if (!existsSync(join(dist, 'index.html'))) throw new Error(`No built simulator in ${dist}: run "npm run build" first.`);
  const server = createServer((req, res) => {
    let path = join(dist, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    try {
      if (statSync(path).isDirectory()) path = join(path, 'index.html');
      statSync(path);
    } catch { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(res);
  });
  const browser = startBrowser({ http: 8766, debug: 9444 }, ({ profile, debugPort }) => ['--headless=new', ...(process.env.CHROME_GL ?? '--use-angle=gl-egl').split(' '), '--ignore-gpu-blocklist', '--enable-gpu',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank']);
  server.listen(browser.httpPort, '127.0.0.1');
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    target = await fetch(`http://127.0.0.1:${browser.debugPort}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')?.webSocketDebuggerUrl).catch(() => null);
  }
  if (!target) { browser.kill(); server.close(); throw new Error('The browser did not start.'); }
  const ws = new WebSocket(target);
  await new Promise(r => (ws.onopen = r));
  let id = 0;
  const wait = new Map();
  const problems = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) wait.get(m.id)?.(m);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
    else if (m.method === 'Runtime.exceptionThrown') problems.push(`exception ${m.params.exceptionDetails.exception?.description?.slice(0, 300)}`);
  };
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const mine = ++id;
    wait.set(mine, m => { wait.delete(mine); m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result); });
    ws.send(JSON.stringify({ id: mine, method, params }));
  });
  const run = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: Math.round(width / dsf), height: Math.round(height / dsf), deviceScaleFactor: dsf, mobile: false });
  // Anything that is not the picture (hints, tooltips, the loading note) is hidden for the camera.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '#status, #tip, #toast, #callout, #landing, .hint { visibility: hidden !important; }';
      document.head.append(style);
    });` });

  const session = {
    browser, send, run, problems,
    /** Opens a link (without the leading ?) and waits until the simulator has started and the film hook is there. */
    async open(query, { limitMs = 180_000 } = {}) {
      const began = Date.now();
      await send('Page.navigate', { url: `http://127.0.0.1:${browser.httpPort}/?${query}&paused=1&cine=1` });
      while (Date.now() - began < limitMs) {
        await sleep(500);
        if (await run("typeof window.__cine === 'object' && document.body.dataset.busy !== undefined").catch(() => false)) return Date.now() - began;
      }
      throw new Error(`The simulator did not start within ${limitMs / 1000} s (${query}). ${problems.slice(-3).join(' | ')}`);
    },
    /** One frame (see src/cine.ts for the spec). */
    frame: spec => run(`window.__cine.frame(${JSON.stringify(spec)})`),
    /** The picture as it is now: a Buffer. */
    async picture({ format = 'png', quality = 100, fast = false } = {}) {
      const { data } = await send('Page.captureScreenshot', { format, ...(fast ? { optimizeForSpeed: true } : {}), ...(format === 'jpeg' ? { quality } : {}) });
      return Buffer.from(data, 'base64');
    },
    /** What the page says about itself, for the log. */
    engine: () => run("document.getElementById('engine')?.textContent.split('·').pop()?.trim()"),
    cost: () => run('document.body.dataset.cost'),
    close() { browser.kill(); server.close(); },
  };
  log(`browser slot ${browser.slot}, ${width}x${height} at scale ${dsf}`);
  return session;
}
