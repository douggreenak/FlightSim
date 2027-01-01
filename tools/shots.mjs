#!/usr/bin/env node
/**
 * Screenshots of the built simulator in headless Chromium.
 *   npm run build && node tools/shots.mjs <shots.json> <out-dir>
 * shots.json is a list of [name, query] pairs; the query is a link as read by src/ui/link.ts.
 * The browser profile is kept, so map tiles are only downloaded once.
 * Without a graphics card a frame takes a second or so to draw, so nothing is put on
 * screen while the scenery loads: only the frames that are photographed are drawn.
 */
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { startBrowser } from './browser-guard.mjs';

const [list, out] = process.argv.slice(2);
const shots = JSON.parse(readFileSync(list, 'utf8'));
mkdirSync(out, { recursive: true });
const width = +(process.env.W ?? 1600), height = +(process.env.H ?? 900);
// DSF: the display's device pixel ratio (1.5 or 2 to see a scaled or hi-DPI screen; the picture is then DSF times as large).
const dsf = +(process.env.DSF ?? 1);

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = createServer((req, res) => {
  let path = join('dist', normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  try {
    if (statSync(path).isDirectory()) path = join(path, 'index.html');
    statSync(path);
  } catch {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
  createReadStream(path).pipe(res);
});

// Snap Chromium can only write inside its own folder (the guard keeps the profiles there).
// Several runs may go at once: each gets a slot with its own profile and ports.
const browser = startBrowser({ http: 8766, debug: 9444 }, ({ profile, debugPort }) => ['--headless=new', ...(process.env.CHROME_GL ?? '--use-angle=gl-egl').split(' '), '--ignore-gpu-blocklist', '--enable-gpu',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank']);
server.listen(browser.httpPort, '127.0.0.1');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) {
  await sleep(500);
  target = await fetch(`http://127.0.0.1:${browser.debugPort}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')?.webSocketDebuggerUrl).catch(() => null);
}
const ws = new WebSocket(target);
await new Promise(r => (ws.onopen = r));
let id = 0;
const wait = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) wait.get(m.id)?.(m);
  else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) console.log(m.params.type, m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 600));
  else if (m.method === 'Runtime.exceptionThrown') console.log('exception', m.params.exceptionDetails.exception?.description?.slice(0, 600));
};
const send = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const run = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile: false });

await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.drawing = false;
  for (const gl of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const bind = gl.prototype.bindFramebuffer;
    gl.prototype.bindFramebuffer = function (target, buffer) { this.offScreen = !!buffer; return bind.call(this, target, buffer); };
    // Pictures made off screen (reflections, shadows) are still drawn.
    for (const f of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
      const draw = gl.prototype[f];
      if (draw) gl.prototype[f] = function (...args) { if (window.drawing || this.offScreen) draw.apply(this, args); };
    }
  }
` });
const frames = "new Promise(d => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(d))))";

for (const [name, query, script] of shots) {
  const began = Date.now();
  await send('Page.navigate', { url: `${process.env.BASE ?? `http://127.0.0.1:${browser.httpPort}/`}?${query}` });
  await sleep(2500);
  // Ready once nothing has been loading for three seconds.
  for (let quiet = 0; quiet < 6 && Date.now() - began < +(process.env.LIMIT ?? 90000);) {
    await sleep(500);
    quiet = (await run('document.body.dataset.busy')) === '0' ? quiet + 1 : 0;
  }
  if (script) await run(script);
  if (script) await sleep(1500);
  await run(`window.drawing = true, ${frames}`);
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, `${name}.png`), Buffer.from(result.data, 'base64'));
  console.log(name, `${((Date.now() - began) / 1000).toFixed(0)} s`, 'busy', await run('document.body.dataset.busy'), await run("document.getElementById('engine').textContent.split('·').pop()"), '|', await run('document.body.dataset.cost'), ...(await run('window.__bench != null') ? ['| bench', await run('JSON.stringify(window.__bench)')] : []));
}
browser.kill();
server.close();
process.exit(0);
