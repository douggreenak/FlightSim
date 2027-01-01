#!/usr/bin/env node
/**
 * Works every control of both aircraft in the built simulator, with real key
 * presses and clicks in headless Chromium, and checks what each one does.
 *   npm run build && node tools/controls.mjs [only-these-groups…]
 * SHARD=2/12 runs one share of the groups, as the GitHub runners do: the groups are dealt out by the time each took
 * last time (tools/controls-timings.json, see tools/controls-shards.mjs), so the shares take about as long as each other.
 * Every group prints "<name> took N s"; TIMINGS_OUT=file also writes them as JSON, for a run of the whole list.
 * Nothing is drawn, so that the simulation runs at full speed.
 */
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { startBrowser } from './browser-guard.mjs';
import { DEFAULT_SECONDS, groupsOf, loadTimings, seconds } from './controls-shards.mjs';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };
const server = createServer((req, res) => {
  let path = join('dist', normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  try {
    if (statSync(path).isDirectory()) path = join(path, 'index.html');
    statSync(path);
  } catch { return void res.writeHead(404).end(); }
  res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
  createReadStream(path).pipe(res);
});

// A machine without a graphics card names its own renderer in CHROME_GL.
const browser = startBrowser({ http: 8767, debug: 9445 }, ({ profile, debugPort }) => ['--headless=new', ...(process.env.CHROME_GL ?? '--use-angle=gl-egl').split(' '), '--ignore-gpu-blocklist', '--enable-gpu', '--mute-audio',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=1600,900', 'about:blank']);
server.listen(browser.httpPort, '127.0.0.1');
export const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) {
  await sleep(500);
  target = await fetch(`http://127.0.0.1:${browser.debugPort}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')?.webSocketDebuggerUrl).catch(() => null);
}
const ws = new WebSocket(target);
await new Promise(r => (ws.onopen = r));
let id = 0;
const waiting = new Map(), errors = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) waiting.get(m.id)?.(m);
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300));
};
const send = (method, params = {}) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const run = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable');
await send('Page.enable');
// THROTTLE=6 runs the page six times slower, as on a small shared runner.
if (process.env.THROTTLE) await send('Emulation.setCPUThrottlingRate', { rate: +process.env.THROTTLE });
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
// No drawing, and a joystick the tests can move.
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  for (const gl of [WebGLRenderingContext, WebGL2RenderingContext])
    for (const f of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) if (gl.prototype[f]) gl.prototype[f] = () => {};
  window.pad = null;
  navigator.getGamepads = () => [window.pad];
` });

// A slow machine may take longer over a frame than a press lasts: wait until two have been drawn.
const frames = () => run('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
const state = async () => (await frames(), JSON.parse((await run('document.body.dataset.controls')) || 'null'));
const pause = async ms => (await sleep(ms), await frames());
// Drawing in software, the simulator runs in slow motion: SLOW=3 waits three times as long.
const SLOW = +(process.env.SLOW ?? 1);
/** Waits until the state satisfies `test`, and returns it; after `ms` returns whatever it is. */
async function until(test, ms = 6000) {
  const end = Date.now() + ms * SLOW;
  let s;
  do { await sleep(100); s = await state(); } while (!(s && test(s)) && Date.now() < end);
  return s;
}
async function open(query = '') {
  await send('Page.navigate', { url: `http://127.0.0.1:${browser.httpPort}/?quality=low&radios=all&fastload=1&${query}` });
  await sleep(500);
  for (let i = 0; i < 200; i++) {
    await sleep(300);
    if (await run("!!document.body.dataset.controls && !document.getElementById('loading')")) return;
  }
  throw new Error('did not load ' + query);
}
const KEYS = { Space: [' ', 32], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
  PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], Home: ['Home', 36], End: ['End', 35], Enter: ['Enter', 13],
  BracketLeft: ['[', 219], BracketRight: [']', 221], Comma: [',', 188], Period: ['.', 190], Semicolon: [';', 186], Quote: ["'", 222], Digit9: ['9', 57], Digit0: ['0', 48] };
const keyOf = code => KEYS[code] ?? [code.slice(3).toLowerCase(), code.charCodeAt(3)];
async function keyDown(code, shift = false) {
  const [key, vk] = keyOf(code);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 });
}
async function keyUp(code) {
  const [key, vk] = keyOf(code);
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk });
}
/** Taps a key, or holds it for `ms`, returning the state just before letting go. */
async function key(code, ms = 120, shift = false) {
  await keyDown(code, shift);
  await sleep(ms);
  const s = await state();
  await keyUp(code);
  await pause(150);
  return s;
}
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
const spot = selector => run(`(() => { const e = ${selector.startsWith('js:') ? selector.slice(3) : `document.querySelector(${JSON.stringify(selector)})`};
  if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect();
  if (!b.width) return null; const x = b.x + b.width / 2, y = b.y + b.height / 2, top = document.elementFromPoint(x, y);
  return { x, y, covered: !(e === top || e.contains(top) || top?.contains(e)) && (top?.id || top?.tagName) }; })()`);
/** Clicks as a person would: the control must be showing and not hidden under anything. */
async function click(selector) {
  const at = await spot(selector);
  if (!at) throw new Error(`${selector} is not on screen`);
  if (at.covered) throw new Error(`${selector} is covered by ${at.covered}`);
  await mouse('mousePressed', at.x, at.y);
  await mouse('mouseReleased', at.x, at.y);
  await pause(150);
}
/** Picks from a list, or types into a box, as the page hears it. */
const enter = (selector, value) => run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(String(value))};
  e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return e.value; })()`);
const text = selector => run(`document.querySelector(${JSON.stringify(selector)})?.textContent`);
const value = selector => run(`document.querySelector(${JSON.stringify(selector)})?.value`);

let passed = 0;
const failed = [];
let group = '';
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failed.push(`${group}: ${name}${detail === '' ? '' : ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})`}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${group}: ${name}${ok || detail === '' ? '' : ` -> ${JSON.stringify(detail)}`}`);
}

export const sim = { send, run, state, until, open, key, keyDown, keyUp, mouse, spot, click, enter, text, value, check, sleep: pause, errors };
const only = process.argv.slice(2);
const { GROUPS } = await import('./controls-list.mjs');
const [shard, shards] = (process.env.SHARD ?? '1/1').split('/').map(Number);
const timings = loadTimings();
const mine = groupsOf(Object.keys(GROUPS), timings, shard, shards);
const unknown = mine.filter(name => !(name in timings));
console.log(`shard ${shard}/${shards}: ${mine.length} groups, about ${mine.reduce((sum, name) => sum + seconds(timings, name), 0)} s planned` +
  (unknown.length ? `; no time on record (counted ${DEFAULT_SECONDS} s): ${unknown.join(', ')}` : ''));
const took = {};
for (const name of mine) {
  const started = Date.now();
  if (only.length && !only.some(o => name.startsWith(o))) continue;
  const body = GROUPS[name];
  group = name;
  const before = errors.length;
  try {
    await body(sim);
  } catch (e) {
    check('ran to the end', false, e.message);
  }
  if (errors.length > before) check('no errors in the console', false, errors.slice(before, before + 3).join(' | '));
  took[name] = Math.round((Date.now() - started) / 1000);
  console.log(`     ${name} took ${took[name]} s`);
}
if (process.env.TIMINGS_OUT) writeFileSync(process.env.TIMINGS_OUT, JSON.stringify(took, null, 2) + '\n');
console.log(`\n${passed} passed, ${failed.length} failed`);
for (const f of failed) console.log('  ' + f);
ws.close();
browser.kill();
server.close();
process.exit(failed.length ? 1 : 0);
