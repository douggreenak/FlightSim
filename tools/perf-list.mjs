#!/usr/bin/env node
/**
 * Writes a shot list for tools/shots.mjs that measures frame time and cost on every graphics tier.
 *   node tools/perf-list.mjs > .cache/perf.json && node tools/shots.mjs .cache/perf.json .cache/perf
 * Each entry runs a short script in the page (the third item of a shot) that draws real frames, times them and leaves
 * the result in window.__bench, which shots.mjs prints next to the debug readout (draws, triangles, geometries,
 * textures, the aircraft's picture memory, milliseconds to submit). Env: TIERS (default low,medium,normal,high),
 * VIEWS (default outside,c172,b737), FRAMES (measured frames, default 60; use about 12 on a software renderer).
 * Run it as `CHROME_GL='--use-angle=swiftshader --enable-unsafe-swiftshader' FRAMES=12 node tools/shots.mjs ...`
 * for the software floor. Frame times on a card are capped by the display's refresh rate; read the submit time too.
 */
const frames = +(process.env.FRAMES ?? 60), warm = Math.min(15, frames);
const tiers = (process.env.TIERS ?? 'low,medium,normal,high').split(',');
const AT = 'paused=1&lat=64.8153&lon=-147.8561&month=6&hour=13&clouds=1';
const views = {
  outside: `view=outside&alt=900&hdg=40&${AT}`,
  c172: `aircraft=c172&view=cockpit&alt=1500&hdg=40&${AT}`,
  b737: `aircraft=b738max&view=cockpit&alt=1500&hdg=40&${AT}`,
};
const script = `(async () => {
  window.drawing = true;
  const next = () => new Promise(r => requestAnimationFrame(r));
  for (let i = 0; i < ${warm}; i++) await next();
  const t = [];
  let last = performance.now();
  for (let i = 0; i < ${frames}; i++) { await next(); const now = performance.now(); t.push(now - last); last = now; }
  t.sort((a, b) => a - b);
  window.__bench = { medianMs: +t[t.length >> 1].toFixed(1), p90Ms: +t[Math.floor(t.length * 0.9)].toFixed(1), frames: t.length };
  return 1;
})()`;
const wanted = (process.env.VIEWS ?? 'outside,c172,b737').split(',');
console.log(JSON.stringify(tiers.flatMap(tier => wanted.map(v => [`${v}-${tier}`, `${views[v]}&quality=${tier}`, script]))));
