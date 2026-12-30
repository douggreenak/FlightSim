import moduleUrl from '@0x62/jsbsim-wasm/wasm/module?url';
import wasmUrl from '@0x62/jsbsim-wasm/wasm/binary?url';
import geomagnetism from 'geomagnetism';
import { wrap360 } from './nav/geo';
import { buildChallenges } from './challenges';
import { readVor, type Navaid } from './nav/vor';
import { createScene, type Airport } from './scene';
import { createFdm, STEP, type Controls, type Start } from './sim/fdm';
import { createInput, loadMapping, type Mapping } from './ui/input';
import { createChallengePanel } from './ui/challengePanel';
import { drawMap } from './ui/map';
import { drawPanel } from './ui/panel';
import { createRadios } from './ui/radios';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const json = async (path: string) => {
  const res = await fetch(import.meta.env.BASE_URL + path);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  return res.json();
};

const readFile = async (path: string) => {
  const res = await fetch(`${import.meta.env.BASE_URL}jsbsim/${path}`);
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  return res.text();
};

async function main() {
  const [nav, apt, fdm] = await Promise.all([json('data/navaids.json'), json('data/airports.json'), createFdm({ moduleUrl, wasmUrl, readFile })]);
  const navaids: Navaid[] = nav.navaids, airports: Airport[] = apt.airports;
  $('cycle').textContent = nav.cycle;
  const scene = createScene($<HTMLCanvasElement>('view'), airports);

  const fai = airports.find(a => a.id === 'FAI')!;
  const main = fai.runways.find(r => r.id === '02L/20R')!;
  const [south, north] = main.ends;
  const starts: [string, Start][] = [
    ['Fairbanks, runway 02L', { lat: south.lat + (north.lat - south.lat) * 0.02, lon: south.lon + (north.lon - south.lon) * 0.02, headingTrue: 38, groundElevFt: fai.elevFt }],
    ['In the air, south of Fairbanks, 4500 ft', { lat: 64.6, lon: -147.9, headingTrue: 0, groundElevFt: fai.elevFt, altFt: 4500 }],
    ['In the air, toward Nenana, 5500 ft', { lat: 64.7, lon: -148.4, headingTrue: 240, groundElevFt: fai.elevFt, altFt: 5500 }],
  ];
  const startSelect = $<HTMLSelectElement>('start');
  starts.forEach(([name], i) => startSelect.add(new Option(name, String(i))));

  const radios = createRadios($('radios'), navaids);
  radios.set(1, { freq: 115.8, standby: 108.6, obs: 240 });
  let challenges = buildChallenges(navaids);
  const challengeSelect = $<HTMLSelectElement>('challenge');
  challenges.forEach((c, i) => challengeSelect.add(new Option(c.title, String(i))));
  const challengePanel = createChallengePanel($('challengeBox'), () => {
    challengeSelect.value = '';
    void restart();
  });

  const mapping = loadMapping();
  const updateInput = createInput(mapping);
  for (const name of Object.keys(mapping) as (keyof Mapping)[]) {
    const row = document.createElement('div');
    row.innerHTML = `<label>${name} axis <input type="number" min="0" max="15" value="${mapping[name].axis}"></label>
      <label><input type="checkbox" ${mapping[name].invert ? 'checked' : ''}> reversed</label>`;
    const [axis, invert] = row.querySelectorAll('input');
    row.onchange = () => {
      mapping[name] = { axis: +axis.value, invert: invert.checked };
      try { localStorage.setItem('axes', JSON.stringify(mapping)); } catch { /* storage disabled */ }
    };
    $('axes').append(row);
  }

  let controls: Controls;
  let paused = false, chase = false, radius = 40;
  let track: { lat: number; lon: number }[] = [];
  const wind = () => fdm.setWind(+$<HTMLInputElement>('windDir').value, +$<HTMLInputElement>('windKts').value);
  let loading = false;
  async function restart() {
    if (loading) return;
    loading = true;
    // A new set each time, so progress and random picks start over.
    challenges = buildChallenges(navaids);
    const challenge = challengeSelect.value === '' ? null : challenges[+challengeSelect.value];
    const start = challenge?.start ?? starts[+startSelect.value][1];
    controls = await fdm.reset(start);
    wind();
    scene.setOrigin(start);
    radios.reset();
    track = [];
    paused = false;
    challengePanel.show(challenge);
    if (challenge) {
      challenge.radios.forEach((r, i) => radios.set(i, { ...r, standby: challenge.radios[1 - i].freq, mystery: i === 0 && !!challenge.mystery }));
      setMap(false); // The map would give the answer away.
    } else setMap(true);
    loading = false;
  }
  const setMap = (visible: boolean) => {
    $('map').hidden = !visible;
    $('mapToggle').textContent = visible ? 'Hide map (M)' : 'Show map (M)';
  };
  await restart();

  const toggleMap = () => setMap(!!$('map').hidden);
  const togglePause = () => (paused = !paused);
  $('reset').onclick = restart;
  startSelect.onchange = () => { challengeSelect.value = ''; void restart(); startSelect.blur(); };
  challengeSelect.onchange = () => { void restart(); challengeSelect.blur(); };
  $('pause').onclick = togglePause;
  $('chase').onclick = () => (chase = !chase);
  $('windDir').onchange = $('windKts').onchange = wind;
  $('help').onclick = () => $<HTMLDialogElement>('helpBox').showModal();
  $('mapToggle').onclick = toggleMap;
  $('zoomIn').onclick = () => (radius = Math.max(5, radius / 2));
  $('zoomOut').onclick = () => (radius = Math.min(160, radius * 2));
  // Keep Space for the brakes rather than re-pressing the last clicked button.
  document.querySelectorAll('button').forEach(b => b.addEventListener('mouseup', () => b.blur()));
  addEventListener('keydown', e => {
    if (e.target instanceof HTMLInputElement && e.target.type === 'number') return;
    if (e.code === 'KeyL') leveler.checked = !leveler.checked;
    if (e.code === 'KeyP') togglePause();
    if (e.code === 'KeyV') chase = !chase;
    if (e.code === 'KeyM') toggleMap();
    const obs = { Comma: [0, -1], Period: [0, 1], Semicolon: [1, -1], Quote: [1, 1] }[e.code];
    if (obs) radios.units[obs[0]].turn(obs[1] * (e.shiftKey ? 10 : 1));
    if (e.code === 'BracketRight') controls.flaps = Math.min(1, controls.flaps + 1 / 3);
    if (e.code === 'BracketLeft') controls.flaps = Math.max(0, controls.flaps - 1 / 3);
  });

  const leveler = $<HTMLInputElement>('leveler');
  leveler.onchange = () => leveler.blur();
  const panel = $<HTMLCanvasElement>('panel').getContext('2d')!;
  const map = $<HTMLCanvasElement>('map').getContext('2d')!;
  const magnetic = geomagnetism.model(new Date());
  let last = performance.now(), behind = 0, sinceTrack = 0;

  function frame(now: number) {
    if (loading) {
      requestAnimationFrame(frame);
      return;
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused) {
      updateInput(controls, dt);
      const before = fdm.state();
      const ground = scene.heightAt(before);
      if (ground !== null) fdm.setGround(ground / 0.3048);
      for (behind += dt; behind >= STEP; behind -= STEP) {
        fdm.apply(leveler.checked ? fdm.assist(controls) : controls);
        fdm.step();
      }
    }
    const s = fdm.state();
    const headingMag = wrap360(s.headingTrue - magnetic.point([s.lat, s.lon]).decl);
    if (!paused && (sinceTrack += dt) > 2) {
      sinceTrack = 0;
      track.push({ lat: s.lat, lon: s.lon });
      if (track.length > 1800) track.shift();
    }
    const tuned = radios.tuned();
    scene.render(s, chase);
    drawPanel(panel, { s, headingMag, nav: tuned.map(t => ({ obs: t.obs, reading: readVor(t.station, s, t.obs) })) });
    radios.update(s, paused ? 0 : dt);
    // Finishing brings the map back, to see the track flown.
    if (challengePanel.update(s, paused ? 0 : dt)) setMap(true);
    drawMap(map, navaids, s, s.headingTrue, track, radius, tuned.map(t => (t.mystery ? { obs: t.obs } : t)));
    $('engine').textContent = `Throttle ${Math.round(controls.throttle * 100)}% · Flaps ${Math.round(controls.flaps * 30)}° · Trim ${controls.trim.toFixed(2)}${controls.brake ? ' · BRAKE' : ''}${paused ? ' · PAUSED' : ''}`;
    $('status').textContent = '';
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(e => {
  console.error(e);
  $('status').textContent = `The simulator could not start: ${e.message}`;
});
