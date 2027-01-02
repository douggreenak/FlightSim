#!/usr/bin/env node
/**
 * Shot list for the CPU-assist measurements (HANDOFF.md, "CPU assist"): five scenes, each timed for a few seconds of real frames.
 *   node tools/perf-assist.mjs > /path/list.json && node tools/shots.mjs /path/list.json /path/out      (or the machine's shot.sh)
 * Env: QUALITY (default: the page's own choice, Auto), SCENES (comma list of the names below), SUFFIX (added to each name), EXTRA (added to every query, e.g. workers=0 for the inline fallback), FRAMES (default 90).
 * Each script leaves window.__bench (and prints it as `BENCH <name> <piece> <text>` page warnings, which tools/shots.mjs shows; join the pieces) = { medianMs, p95Ms, frames, load, frame, longTasks, pool }:
 *  - load: main-thread milliseconds by part (tile meshes, tree spots, shore fields ...) from the page's start up to the moment the scene was ready,
 *    which is what streaming the scene in cost the page (src/work/meter.ts);
 *  - frame: the same by part, per frame, over the measured frames (frame:js is the whole frame function, frame:render the draw calls' submit time);
 *  - longTasks: browser long tasks (over 50 ms) during loading and during the measured frames;
 *  - gpu: GPU time per frame from timer queries (null where the browser has none);
 *  - pool: what the worker pool did.
 * Frame times on a card are capped by the display's refresh rate: read frame:js and frame:render too.
 */
const frames = +(process.env.FRAMES ?? 90), extra = process.env.EXTRA ? `&${process.env.EXTRA}` : '', quality = process.env.QUALITY ? `&quality=${process.env.QUALITY}` : '';
const scenes = {
  'fairbanks-ground': 'aircraft=c172&view=cockpit&paused=1&lat=64.8153&lon=-147.8561&alt=439&hdg=40&month=6&hour=13&clouds=1',
  'downtown-low-pass': 'aircraft=c172&view=outside&paused=1&lat=64.8444&lon=-147.7206&alt=1100&hdg=90&month=6&hour=14&clouds=1',
  'denali': 'aircraft=c172&view=outside&paused=1&lat=63.30&lon=-150.6&alt=13000&hdg=330&month=6&hour=15&clouds=1',
  'b737-cockpit': 'aircraft=b738max&view=cockpit&paused=1&lat=64.8153&lon=-147.8561&alt=439&hdg=40&month=6&hour=13&clouds=1',
  'night-final': 'aircraft=b738max&view=cockpit&paused=1&lat=64.78&lon=-147.95&alt=1500&hdg=40&month=11&hour=1&clouds=1',
};
const script = name => `(async () => { try {
  const cost = window.__cost ? window.__cost() : null;
  window.drawing = true;
  const next = () => new Promise(r => requestAnimationFrame(r));
  for (let i = 0; i < 20; i++) await next();
  const a = window.__cost ? window.__cost() : null;
  // GPU time of each frame's draw calls where the browser has timer queries (EXT_disjoint_timer_query_webgl2).
  let gl = null, ext = null;
  try { gl = [...document.querySelectorAll('canvas')].map(c => c.getContext('webgl2')).find(Boolean); ext = gl && gl.getExtension('EXT_disjoint_timer_query_webgl2'); } catch (e) { ext = null; }
  const queries = [];
  if (ext) {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = cb => raf(ts => {
      const q = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      try { cb(ts); } finally { gl.endQuery(ext.TIME_ELAPSED_EXT); queries.push(q); }
    });
  }
  const t = [];
  let last = performance.now();
  for (let i = 0; i < ${frames}; i++) { await next(); const now = performance.now(); t.push(now - last); last = now; }
  const b = window.__cost ? window.__cost() : null;
  let gpu = null;
  if (ext) try {
    for (let i = 0; i < 20; i++) await next();
    const ms = queries.filter(q => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT)).map(q => gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6).filter(v => v > 0.05).sort((x, y) => x - y);
    if (ms.length) gpu = { medianMs: +ms[ms.length >> 1].toFixed(2), p95Ms: +ms[Math.floor(ms.length * 0.95)].toFixed(2), samples: ms.length };
  } catch (e) { gpu = { error: String(e) }; }
  t.sort((x, y) => x - y);
  const perFrame = {};
  if (a && b) for (const k of Object.keys(b.parts)) perFrame[k] = +(((b.parts[k].ms - (a.parts[k]?.ms ?? 0)) / ${frames})).toFixed(2);
  window.__bench = { medianMs: +t[t.length >> 1].toFixed(1), p95Ms: +t[Math.floor(t.length * 0.95)].toFixed(1), frames: t.length,
    load: cost && Object.fromEntries(Object.entries(cost.parts).map(([k, v]) => [k, v.ms + '/' + v.calls + '/' + v.worst])), loadLongTasks: cost && cost.longTasks,
    frame: perFrame, frameLongTasks: a && b && { count: b.longTasks.count - a.longTasks.count, ms: +(b.longTasks.ms - a.longTasks.ms).toFixed(1) },
    gpu, pool: window.__pool ? window.__pool() : null };
  } catch (e) { window.__bench = { error: String(e && e.stack || e) }; }
  // shots.mjs prints page warnings (up to 600 characters each), so the result goes out that way, in pieces.
  const text = JSON.stringify(window.__bench);
  for (let i = 0; i < text.length; i += 500) console.warn('BENCH ${name} ' + (i / 500) + ' ' + text.slice(i, i + 500));
  return 1;
})()`;
const only = process.env.SCENES ? process.env.SCENES.split(',') : Object.keys(scenes);
console.log(JSON.stringify(Object.entries(scenes).filter(([name]) => only.includes(name)).map(([name, q]) => [`${name}${process.env.SUFFIX ?? ''}`, `${q}${quality}${extra}`, script(`${name}${process.env.SUFFIX ?? ''}`)])));
