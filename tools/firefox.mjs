#!/usr/bin/env node
/**
 * The built simulator in Firefox, to catch what only one browser gets wrong.
 *   npm run build && xvfb-run -a node tools/firefox.mjs <shots.json> <out-dir>
 * shots.json is a list of [name, query, milliseconds to wait, optional script to run].
 * Nothing is downloaded: map tiles are answered with flat stand-ins, and every other outside request fails.
 * Headless Firefox has no WebGL, so it needs the virtual display.
 */
import { spawn } from 'node:child_process';
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
const [list, out] = process.argv.slice(2), dist = 'dist';
mkdirSync(out, { recursive: true });
/** A tile of one colour, as a PNG. */
function flat(rgb) {
  const part = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(256, 0);
  head.writeUInt32BE(256, 4);
  head.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(256).fill(rgb).flat())]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(Array(256).fill(row)))), part('IEND', Buffer.alloc(0))]).toString('base64');
}
// Level ground at Fairbanks' height (134 m in the elevation tiles' code), and dull green.
const dem = flat([128, 134, 0]), img = flat([70, 90, 55]);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
createServer((req, res) => {
  let p = join(dist, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  try { if (statSync(p).isDirectory()) p = join(p, 'index.html'); statSync(p); } catch { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }); createReadStream(p).pipe(res);
}).listen(8767, '127.0.0.1');
const profile = join(process.env.HOME, 'snap/firefox/common/flightsim-ff');
rmSync(profile, { recursive: true, force: true }); mkdirSync(profile, { recursive: true });
// Anything that slips past the stand-ins goes to a dead proxy: nothing is downloaded.
writeFileSync(join(profile, 'user.js'), [['network.proxy.type', 1], ['network.proxy.http', '"127.0.0.1"'], ['network.proxy.http_port', 9], ['network.proxy.ssl', '"127.0.0.1"'], ['network.proxy.ssl_port', 9], ['network.proxy.no_proxies_on', '"127.0.0.1, localhost"'], ['webgl.force-enabled', true]].map(([k, v]) => `user_pref("${k}", ${v});`).join('\n'));
const ff = spawn('firefox', ['--no-remote', '--profile', profile, '--remote-debugging-port=9555', '--window-size=1280,720'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws;
for (let i = 0; i < 60 && !ws; i++) {
  await sleep(1000);
  ws = await new Promise(r => { const s = new WebSocket('ws://127.0.0.1:9555/session'); s.onopen = () => r(s); s.onerror = () => r(null); });
}
if (!ws) { console.log('no connection'); ff.kill(); process.exit(1); }
let id = 0; const waiting = new Map(), messages = [];
const send = (method, params = {}) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) { if (m.error) console.log('bidi', m.error, m.message); waiting.get(m.id)?.(m.result); return; }
  if (m.method === 'log.entryAdded') messages.push(`${m.params.level}: ${m.params.text}`.slice(0, 300));
  if (m.method === 'network.beforeRequestSent' && m.params.isBlocked) {
    const url = m.params.request.url;
    const body = url.includes('terrarium') ? dem : url.includes('tile') || url.includes('wmts') ? img : null;
    if (!body) return void send('network.failRequest', { request: m.params.request.request });
    send('network.provideResponse', { request: m.params.request.request, statusCode: 200, body: { type: 'base64', value: body },
      headers: [['content-type', 'image/png'], ['access-control-allow-origin', '*']].map(([name, value]) => ({ name, value: { type: 'string', value } })) });
  }
};
await send('session.new', { capabilities: {} });
await send('session.subscribe', { events: ['log.entryAdded', 'network.beforeRequestSent'] });
for (const hostname of ['s3.amazonaws.com', 'basemap.nationalmap.gov', 'tiles.maps.eox.at', 'api.weather.gov'])
  await send('network.addIntercept', { phases: ['beforeRequestSent'], urlPatterns: [{ type: 'pattern', protocol: 'https', hostname }] });
const { contexts } = await send('browsingContext.getTree');
const context = contexts[0].context;
await send('browsingContext.setViewport', { context, viewport: { width: 1280, height: 720 } });
const evaluate = async expression => (await send('script.evaluate', { expression, target: { context }, awaitPromise: true }))?.result?.value;
for (const [name, query, wait, script] of JSON.parse(readFileSync(list, 'utf8'))) {
  await send('browsingContext.navigate', { context, url: `http://127.0.0.1:8767/?${query}`, wait: 'complete' });
  await sleep(wait);
  if (script) { console.log(name, 'script:', await evaluate(script)); }
  console.log(name, await evaluate("document.body.dataset.cost + ' | ' + document.getElementById('status').textContent + ' | loading:' + (document.getElementById('loadingNote')?.textContent ?? 'gone')"));
  const shot = await send('browsingContext.captureScreenshot', { context });
  writeFileSync(join(out, `${name}.png`), Buffer.from(shot.data, 'base64'));
}
console.log([...new Set(messages)].slice(0, 30).join('\n'));
await send('session.end'); ff.kill(); process.exit(0);
