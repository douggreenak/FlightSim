import moduleUrl from '@0x62/jsbsim-wasm/wasm/module?url';
import wasmUrl from '@0x62/jsbsim-wasm/wasm/binary?url';
import geomagnetism from 'geomagnetism';
import { bearingTrue, wrap360 } from './nav/geo';
import { buildChallenges } from './challenges';
import { isBlocked } from './nav/sight';
import { readVor, receives, type Navaid } from './nav/vor';
import { createScene, type Airport } from './scene';
import { AIRCRAFT, type Aircraft } from './sim/aircraft';
import { createAutopilot } from './sim/autopilot';
import { createFdm, STEP, type Controls, type Start } from './sim/fdm';
import { createInput, loadMapping, type Mapping } from './ui/input';
import { createChallengePanel } from './ui/challengePanel';
import { drawMap } from './ui/map';
import { drawPanel } from './ui/panel';
import { drawPanel737 } from './ui/panel737';
import { createMcp } from './ui/mcp';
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
  const assets = { moduleUrl, wasmUrl, readFile };
  const [nav, apt, cessna] = await Promise.all([json('data/navaids.json'), json('data/airports.json'), createFdm(assets)]);
  // The 737's flight model is loaded the first time it is chosen.
  const fdms: Partial<Record<Aircraft['id'], typeof cessna>> = { c172: cessna };
  let fdm = cessna, aircraft = AIRCRAFT.c172;
  const aircraftSelect = $<HTMLSelectElement>('aircraft');
  Object.values(AIRCRAFT).forEach(a => aircraftSelect.add(new Option(a.name, a.id)));
  const autopilot = createAutopilot();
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
  const magnetic = geomagnetism.model(new Date());
  // Line of sight is worked out twice a second for each station in use.
  const sight = new Map<string, { at: number; blocked: boolean }>();
  const blocked = (pos: { lat: number; lon: number; altFt: number }) => (s: Navaid) => {
    let known = sight.get(s.id);
    if (!known || performance.now() - known.at > 500) {
      known = { at: performance.now(), blocked: isBlocked(s, pos, scene.farHeightAt) };
      sight.set(s.id, known);
    }
    return known.blocked;
  };
  const mcp = createMcp($('mcp'), autopilot.modes, () => {
    const s = fdm.state();
    return { headingMag: wrap360(s.headingTrue - magnetic.point([s.lat, s.lon]).decl), altFt: s.altFt, ias: s.ias };
  });
  let loading = false;
  let wreck: string | null = null;
  async function restart() {
    if (loading) return;
    loading = true;
    // A new set each time, so progress and random picks start over.
    challenges = buildChallenges(navaids);
    const challenge = challengeSelect.value === '' ? null : challenges[+challengeSelect.value];
    const start = challenge?.start ?? starts[+startSelect.value][1];
    if (challenge) aircraftSelect.value = 'c172'; // The challenges are flown in the Cessna.
    aircraft = AIRCRAFT[aircraftSelect.value as Aircraft['id']];
    fdm = fdms[aircraft.id] ??= await createFdm(assets, aircraft);
    controls = await fdm.reset(start);
    sight.clear();
    autopilot.reset();
    mcp.reset(aircraft.jet);
    scene.setAircraft(aircraft.id);
    wind();
    scene.setOrigin(start);
    radios.reset();
    track = [];
    paused = false;
    wreck = null;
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
  aircraftSelect.onchange = () => { challengeSelect.value = ''; void restart(); aircraftSelect.blur(); };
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
    if (e.code === 'Enter' && wreck) void restart();
    if (e.code === 'KeyV') chase = !chase;
    if (e.code === 'KeyM') toggleMap();
    const obs = { Comma: [0, -1], Period: [0, 1], Semicolon: [1, -1], Quote: [1, 1] }[e.code];
    if (obs) radios.units[obs[0]].turn(obs[1] * (e.shiftKey ? 10 : 1));
    const flapStep = 1 / (aircraft.flaps.length - 1);
    if (e.code === 'BracketRight') controls.flaps = Math.min(1, controls.flaps + flapStep);
    if (e.code === 'BracketLeft') controls.flaps = Math.max(0, controls.flaps - flapStep);
    // The gear handle is locked on the ground.
    if (e.code === 'KeyG' && aircraft.retractableGear && fdm.state().aglFt > 15) controls.gear = 1 - controls.gear;
    if (e.code === 'KeyN' && aircraft.jet) controls.speedbrake = controls.speedbrake ? 0 : 1;
  });

  const leveler = $<HTMLInputElement>('leveler');
  leveler.onchange = () => leveler.blur();
  const panel = $<HTMLCanvasElement>('panel').getContext('2d')!;
  const map = $<HTMLCanvasElement>('map').getContext('2d')!;
  let last = performance.now(), behind = 0, sinceTrack = 0;

  function frame(now: number) {
    if (loading) {
      requestAnimationFrame(frame);
      return;
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused && !wreck) {
      const throttle = controls.throttle;
      updateInput(controls, dt);
      // Taking hold of a control takes it back from the autopilot.
      const modes = autopilot.modes;
      if (Math.abs(controls.aileron) > 0.3) Object.assign(modes, { hdg: null, nav: false });
      if (Math.abs(controls.elevator) > 0.3) modes.alt = null;
      if (Math.abs(controls.throttle - throttle) > 0.005) modes.spd = null;
      const before = fdm.state();
      const ground = scene.heightAt(before);
      if (ground !== null) fdm.setGround(ground / 0.3048);
      const variation = magnetic.point([before.lat, before.lon]).decl;
      for (behind += dt; behind >= STEP; behind -= STEP) {
        let c = controls;
        if (aircraft.jet) {
          const state = fdm.state(), one = radios.tuned()[0];
          const here = { ...state, blocked: blocked(state) };
          c = autopilot.fly(controls, state, wrap360(state.headingTrue - variation),
            { reading: readVor(one.station, here, one.obs), course: one.obs }, STEP);
        }
        const steering = before.aglFt > 100 && (modes.nav || modes.hdg !== null);
        fdm.apply(leveler.checked && !steering ? fdm.assist(c) : c);
        fdm.step();
        wreck = fdm.crash();
        if (wreck) break;
      }
    }
    const state = fdm.state();
    const s = { ...state, blocked: blocked(state) };
    const headingMag = wrap360(s.headingTrue - magnetic.point([s.lat, s.lon]).decl);
    if (!paused && !wreck && (sinceTrack += dt) > 2) {
      sinceTrack = 0;
      track.push({ lat: s.lat, lon: s.lon });
      if (track.length > 1800) track.shift();
    }
    const tuned = radios.tuned();
    scene.render(s, chase);
    const readings = tuned.map(t => ({ obs: t.obs, reading: readVor(t.station, s, t.obs) }));
    const flapsDeg = aircraft.flaps[Math.round(s.flapsNorm * (aircraft.flaps.length - 1))];
    if (aircraft.jet) {
      drawPanel737(panel, {
        s, headingMag, flapsDeg, bug: autopilot.modes.hdg, altBug: autopilot.modes.alt, spdBug: autopilot.modes.spd,
        nav: readings.map((r, i) => {
          const { station, mystery } = tuned[i];
          return {
            ...r, id: mystery || !station ? '' : station.id,
            bearing: station && receives(station, s) ? wrap360(bearingTrue(s, station) - magnetic.point([s.lat, s.lon]).decl) : null,
          };
        }),
      });
    } else drawPanel(panel, { s, headingMag, nav: readings });
    mcp.update();
    radios.update(s, paused || wreck ? 0 : dt);
    // Finishing brings the map back, to see the track flown.
    if (challengePanel.update(s, paused || wreck ? 0 : dt)) setMap(true);
    drawMap(map, navaids, s, s.headingTrue, track, radius, tuned.map(t => (t.mystery ? { obs: t.obs } : t)));
    $('engine').textContent = `Throttle ${Math.round(controls.throttle * 100)}% · Flaps ${aircraft.flaps[Math.round(controls.flaps * (aircraft.flaps.length - 1))]}° · Trim ${controls.trim.toFixed(2)}${controls.speedbrake ? ' · SPEEDBRAKE' : ''}${controls.brake ? ' · BRAKE' : ''}${paused ? ' · PAUSED' : ''}`;
    $('status').textContent = wreck ? `${wreck} Press Restart or Enter.` : '';
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(e => {
  console.error(e);
  $('status').textContent = `The simulator could not start: ${e.message}`;
});
