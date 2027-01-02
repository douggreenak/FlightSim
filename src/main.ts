import './aerial';
import moduleUrl from '@0x62/jsbsim-wasm/wasm/module?url';
import wasmUrl from '@0x62/jsbsim-wasm/wasm/binary?url';
import geomagnetism from 'geomagnetism';
import { bearing3, bearingTrue, destination, distanceNm, wrap360, type LatLon } from './nav/geo';
import { buildChallenges } from './challenges';
import { readAdf } from './nav/adf';
import { gpsReading } from './nav/gps';
import { indicatedAltitude, windAt } from './sim/instruments';
import { roughness, usualTempC } from './sim/air';
import { createGpsBox } from './ui/gpsBox';
import { centred, createLook, facing, facingBoth, focusOn, glide } from './ui/look';
import { createDials, type Dial } from './ui/dials';
import { pickPaint, readLink } from './ui/link';
import { crashLine, GROUND_HOLD_LINK_MS, GROUND_HOLD_MS, spawnAlt, startGround, type CrashReport } from './sim/crash';
import { createFlightGuard } from './sim/flightGuard';
import { AUTOBRAKE_LABEL, nextAutobrake, surfaceFactor, surfaceName } from './sim/brakes';
import { installCine, wantsCine, type Cine } from './cine';
import { createSound, say } from './sound';
import { createTouch } from './ui/touch';
import { estimateRefresh, floorFor } from './resolution';
import { afterWarmup, autoLabel, ceilingFor, CLIMB_SECONDS, describeChange, describeResolution, explainAuto, fresh, highWorks, interrupted, isChoice, NAMES, rateHardware, recall, recallCap, remembering, slowAdvice, startTier, TIERS, wantsMsaa, warmupStep, watch as watchFrames, type Choice, type Tier, type Watch } from './quality';
import { deviceHints, lowBattery } from './ui/device';
import { cardInUse } from './gpu';
import { createGpuPanel } from './ui/gpuPanel';
import { DETAIL } from './terrain/tiles';
import { gateStart, standLatLon } from './terrain/gatePose';
import { createCallouts } from './sim/callouts';
import { isBlocked } from './nav/sight';
import { hasAzimuth, isFrontLoc, markerOver, readVor, receives, type Navaid } from './nav/vor';
import { createMarker, markerKeyed } from './ui/audio';
import { clampFov, readFov } from './camera';
import { createScene, type Airport, type View } from './scene';
import { regionKind, regionsWanted } from './terrain/regions';
import { AIR_KINDS, type AirKind } from './atmos';
import { parseClouds, sunAzimuth, alaskaDate, autumnFor, lightFor, moonAt, snowFor, sunElevation, veilFor } from './sky';
import { AIRCRAFT, type Aircraft } from './sim/aircraft';
import { createAutopilot, navSource } from './sim/autopilot';
import { createFdm, STEP, type Controls, type Start } from './sim/fdm';
import { takeOver } from './sim/swap';
import { JET_FOOTPRINT, LIGHT_FOOTPRINT, spawnOnGround } from './sim/spawnGround';
import { createInput, typing } from './ui/input';
import { drawBindings, isModifierKey } from './ui/bindings';
import { uiMode, watchIdle } from './ui/idle';
import { createIndicator } from './ui/indicator';
import { createAxisReader, createButtonReader, createControllerSettings, heldActions, loadConfig, type Action } from './ui/controller';
import { createChallengePanel } from './ui/challengePanel';
import { teaching } from './ui/training';
import { drawMap } from './ui/map';
import { fetchWeather, type LiveWeather } from './weather';
import { DEFAULT_KP, fetchKp } from './aurora';
import { landingReport, onRunway } from './sim/touchdown';
import { createRecorder } from './replay';
import { unreachable } from './terrain/source';
import { stretches } from './nav/airways';
import { wingFlex } from './motion';
import { drawPanel, FLAT_WIDTH, PANEL_HEIGHT, SHARP } from './ui/panel';
import { SCREEN_W, SCREEN_H, STANDBY_W, ND_SWITCHES, ND_SWITCH_X, ND_SWITCH_Y, ND_SWITCH_W, MINS_AT, EICAS_AT, createAltAlert, eicas, toggleEicas, cycleMinimums, drawPanel737, nd, ND_RANGES, ndRange, ndStep, ndSwitch, pfd, stepMinimums, toggleMinimums } from './ui/panel737';
import { createTerrainOverlay } from './ui/terrainMap';
import { allMessages, masterCaution } from './ui/engineDisplay';
import { createSystems737, LAMPS } from './sim/systems737';
import { FUEL_LEVERS, FUEL_SWITCHES } from './ui/overheadSwitches';
import { createSystemsPanel } from './ui/systemsPanel';
import { createMcp } from './ui/mcp';
import { createCdu } from './ui/cdu';
import { createCduPanel } from './ui/cduPanel';
import { createFmc, type FmcAirport } from './nav/fmc';
import { createRadios } from './ui/radios';
import { createMapBase } from './ui/mapBase';
import { decodeRoads } from './terrain/roads';
import { loadRoadBridges } from './terrain/bridges';
import { createRadioTabs } from './ui/radioTabs';
import { loading as loadScreen } from './loading';
import { add as addCost, install as installMeter } from './work/meter';
import { configureWorkers, setFinishFloor } from './work/shared';
import { assistFor } from './assist';
installMeter();
import { COVERED_FRAME_MS } from './ui/loadingPlan';

/** The date of the navigation data as a flight management computer writes it: 24DEC26. */
const cycleText = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(m) - 1] ?? ''}${(y ?? '').slice(2)}`;
};
/** How many degrees top to bottom the view covers when it looks at the flight and navigation displays together (Q). */
const DISPLAYS_VIEW_DEG = 34;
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
  const [nav, apt, cessna, fixData, victor, gateData] = await Promise.all(
    [json('data/navaids.json'), json('data/airports.json'), createFdm(assets), json('data/fixes.json'), json('data/airways.json'), json('data/gates.json').catch(() => null)]);
  loadScreen.report({ model: true });
  // The 737's flight model is loaded the first time it is chosen.
  const fdms: Partial<Record<Aircraft['id'], typeof cessna>> = { c172: cessna };
  let fdm = cessna, aircraft = AIRCRAFT.c172;
  const aircraftSelect = $<HTMLSelectElement>('aircraft');
  Object.values(AIRCRAFT).forEach(a => aircraftSelect.add(new Option(a.name, a.id)));
  // The aircraft and the switches stay as you left them; a link's own choices still come first.
  for (const id of ['aircraft', 'leveler', 'sounds', 'hsi', 'airways', 'autoQnh', 'training']) {
    const control = $<HTMLInputElement | HTMLSelectElement>(id);
    const box = control instanceof HTMLInputElement;
    try {
      const kept = localStorage.getItem(`set-${id}`);
      if (kept !== null && box) control.checked = kept === '1';
      else if (kept !== null && kept in AIRCRAFT) control.value = kept;
    } catch { /* storage disabled */ }
    control.addEventListener('change', () => {
      try { localStorage.setItem(`set-${id}`, box ? (control.checked ? '1' : '0') : control.value); } catch { /* storage disabled */ }
    });
  }
  const autopilot = createAutopilot();
  const navaids: Navaid[] = nav.navaids, airports: Airport[] = apt.airports, airways = stretches(victor.legs);
  $('cycle').textContent = nav.cycle;
  // Graphics: the choice (Auto unless the player picked, or a link did), and the tier it starts on. Multisampling
  // belongs to the canvas, so the tier is settled before the scene is made.
  const hints = { ...deviceHints(), lowBattery: await lowBattery() };
  let rating = rateHardware(hints);
  // The CPU-assist profile (assist.ts): worker threads for scenery, and what a weak graphics chip leaves to the processor.
  const assist = assistFor(hints, rating);
  configureWorkers(assist.workers);
  setFinishFloor(assist.finishFloorMs);
  document.body.dataset.assist = JSON.stringify(assist);
  const lookup = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
  const wanted = new URLSearchParams(location.search).get('quality') ?? lookup('quality');
  let choice: Choice = isChoice(wanted) ? wanted : 'auto';
  const remembered = lookup('quality-auto');
  let failedCap = recallCap(remembered, Date.now());
  let tier: Tier = choice === 'auto' ? startTier(hints, recall(remembered, Date.now())) : choice;
  // Multisampling belongs to the canvas: it is made with it whenever the hardware could use a tier that has it, so that Auto can climb there.
  const msaa = wantsMsaa(hints, choice);
  const canvasTier: Tier = msaa ? 'normal' : tier;
  const scene = createScene($<HTMLCanvasElement>('view'), airports, navaids, { antialias: msaa, tier, floatTargets: hints.floatTargets });
  // The chip the running context reports is the one drawing, so that is the one the tier is scored on: if the browser
  // moved to another card after the probe, rate again, and never start above what that card allows.
  const running = scene.resolution().card, moved = cardInUse(hints.gpu, running);
  if (moved) {
    hints.gpu = moved;
    rating = rateHardware(hints);
    if (choice === 'auto' && TIERS.indexOf(tier) > TIERS.indexOf(ceilingFor(hints, canvasTier))) tier = ceilingFor(hints, canvasTier);
  }
  createGpuPanel(running ?? hints.gpu, hints.cores);
  // The flight deck dimmer (night lighting of the cockpits), remembered.
  const deckLights = $<HTMLInputElement>('deckLights');
  try { const kept = localStorage.getItem('set-deckLights'); if (kept !== null && Number.isFinite(+kept)) deckLights.value = kept; } catch { /* storage disabled */ }
  deckLights.addEventListener('input', () => {
    scene.setDeckLights(+deckLights.value / 100);
    try { localStorage.setItem('set-deckLights', deckLights.value); } catch { /* storage disabled */ }
  });
  scene.setDeckLights(+deckLights.value / 100);
  // The Cessna's dome and map lights, on unless the player has switched them off (remembered).
  const cabinLamps = $<HTMLInputElement>('cabinLamps');
  try { cabinLamps.checked = localStorage.getItem('set-cabinLamps') !== '0'; } catch { /* storage disabled */ }
  cabinLamps.addEventListener('change', () => {
    scene.setCabinLamps(cabinLamps.checked);
    try { localStorage.setItem('set-cabinLamps', cabinLamps.checked ? '1' : '0'); } catch { /* storage disabled */ }
  });
  scene.setCabinLamps(cabinLamps.checked);
  // The field of view: the aircraft's own until the player moves the slider (then it is remembered).
  const fovBox = $<HTMLInputElement>('fov'), fovOut = $('fovOut'), fovReset = $<HTMLButtonElement>('fovReset');
  let fovOwn = readFov(new URLSearchParams(location.search).get('fov')) ?? readFov(lookup('set-fov'));
  const showFov = () => {
    const deg = fovOwn ?? scene.aircraftFov();
    fovBox.value = String(deg);
    fovOut.textContent = String(deg);
    fovReset.hidden = fovOwn === null;
  };
  const useFov = () => { scene.setFov(fovOwn); showFov(); };
  fovBox.addEventListener('input', () => {
    fovOwn = clampFov(+fovBox.value);
    try { localStorage.setItem('set-fov', String(fovOwn)); } catch { /* storage disabled */ }
    useFov();
  });
  fovReset.addEventListener('click', () => {
    fovOwn = null;
    try { localStorage.removeItem('set-fov'); } catch { /* storage disabled */ }
    useFov();
  });
  useFov();

  const fai = airports.find(a => a.id === 'FAI')!;
  const main = fai.runways.find(r => r.id === '02L/20R')!;
  const [south, north] = main.ends;
  const starts: [string, Start][] = [
    ['Fairbanks, runway 02L', { lat: south.lat + (north.lat - south.lat) * 0.04, lon: south.lon + (north.lon - south.lon) * 0.04, headingTrue: 38,
      groundElevFt: (south.elevFt ?? fai.elevFt) + ((north.elevFt ?? fai.elevFt) - (south.elevFt ?? fai.elevFt)) * 0.04 }],
    ['In the air, south of Fairbanks, 4500 ft', { lat: 64.6, lon: -147.9, headingTrue: 0, groundElevFt: fai.elevFt, altFt: 4500 }],
    ['In the air, toward Nenana, 5500 ft', { lat: 64.7, lon: -148.4, headingTrue: 240, groundElevFt: fai.elevFt, altFt: 5500 }],
  ];
  // Eight miles out on an ILS, a little below the glide slope.
  const approaches = new Map<Start, Navaid>();
  // The station to have tuned when starting away from Fairbanks.
  const localStation = new Map<Start, Navaid>();
  let tunedForStart: number | null = null;
  const approach = (name: string, id: string, threshold: LatLon, fieldElevFt: number) => {
    const ils = navaids.find(n => n.id === id);
    if (!ils) return;
    const at = destination(threshold, ils.ils!.course + 180, 8);
    const start: Start = { ...at, headingTrue: ils.ils!.course, groundElevFt: fieldElevFt, altFt: fieldElevFt + 2200, approach: true };
    approaches.set(start, ils);
    starts.push([name, start]);
  };
  approach('ILS approach to runway 02L, 8 miles out', 'I-CNA', south, fai.elevFt);
  // The long runway at Eielson Air Force Base, landing southward.
  const eielson = airports.find(a => a.id === 'EIL'), threshold = eielson?.runways[0]?.ends.find(e => e.id === '14');
  const far = eielson?.runways[0]?.ends.find(e => e.id === '32');
  if (eielson && threshold && far) {
    const heading = bearingTrue(threshold, far);
    starts.push(['Eielson AFB, runway 14', { ...destination(threshold, heading, 0.17), headingTrue: heading,
      groundElevFt: (threshold.elevFt ?? eielson.elevFt) + ((far.elevFt ?? eielson.elevFt) - (threshold.elevFt ?? eielson.elevFt)) * (0.17 / distanceNm(threshold, far)) }]);
    approach('ILS approach to Eielson runway 14, 8 miles out', 'I-EIL', threshold, eielson.elevFt);
  }
  // Ted Stevens Anchorage International: two parallel runways and a crosswind one, its VOR on the field, and the
  // ramp in front of the concourses. Runway ends and ILS courses come from the navigation data, as everywhere.
  const anchorage = airports.find(a => a.id === 'ANC');
  if (anchorage) {
    const onRunway = (id: string, end: string, nm: number): { start: Start; threshold: LatLon } | null => {
      const r = anchorage.runways.find(x => x.id === id);
      const a = r?.ends.find(e => e.id === end), b = r?.ends.find(e => e.id !== end);
      if (!r || !a || !b) return null;
      const heading = bearingTrue(a, b), ea = a.elevFt ?? anchorage.elevFt, eb = b.elevFt ?? anchorage.elevFt;
      return { threshold: a, start: { ...destination(a, heading, nm), headingTrue: heading, groundElevFt: ea + (eb - ea) * (nm / distanceNm(a, b)) } };
    };
    const ted = navaids.find(n => n.id === 'TED' && n.type.startsWith('VOR'));
    for (const [id, end, label] of [['07R/25L', '07R', 'runway 07R'], ['15/33', '15', 'runway 15']]) {
      const at = onRunway(id, end, 0.17);
      if (!at) continue;
      if (ted) localStation.set(at.start, ted);
      starts.push([`Anchorage (PANC), ${label}`, at.start]);
    }
    // At a gate, nose toward the terminal: the aircraft stands where the bridge meets its front left door.
    const gate = (gateData?.ANC as { gates: { ref: string; bridge: [number, number][]; head: number; start?: 1 }[] } | undefined)?.gates.find(g => g.start);
    if (gate) {
      const last = gate.bridge[gate.bridge.length - 1], spot = standLatLon({ lat: last[0], lon: last[1] }, gate.head);
      const start: Start = { ...spot, headingTrue: gate.head, groundElevFt: 128 };
      if (ted) localStation.set(start, ted);
      starts.push([`Anchorage (PANC), at gate ${gate.ref}`, start]);
    }
    const final07 = onRunway('07R/25L', '07R', 0);
    if (final07) approach('ILS approach to Anchorage runway 07R, 8 miles out', 'I-ANC', final07.threshold, anchorage.elevFt);
    const final15 = onRunway('15/33', '15', 0);
    if (final15) approach('ILS approach to Anchorage runway 15, 8 miles out', 'I-BSC', final15.threshold, anchorage.elevFt);
  }
  // Other fields with a VOR close by, each on its longest runway, facing the way the first end does.
  for (const [name, id] of [['Nenana', 'ENN'], ['Delta Junction (Allen AAF)', 'BIG'], ['Fort Yukon', 'FYU'], ['Bettles', 'BTT']]) {
    const field = airports.find(a => a.id === id);
    const longest = field?.runways.filter(r => !r.ends[0].id.endsWith('W'))
      .sort((a, b) => distanceNm(b.ends[0], b.ends[1]) - distanceNm(a.ends[0], a.ends[1]))[0];
    if (!field || !longest) continue;
    const [a, b] = longest.ends, heading = bearingTrue(a, b);
    // Past the numbers, or a sixth of the way along a strip too short for that.
    const nm = Math.min(0.14, distanceNm(a, b) / 6), from = a.elevFt ?? field.elevFt;
    // At the height of that spot: a sloping strip would otherwise drop the aircraft onto itself.
    const start: Start = { ...destination(a, heading, nm), headingTrue: heading, groundElevFt: from + ((b.elevFt ?? field.elevFt) - from) * (nm / distanceNm(a, b)) };
    const vor = navaids.find(n => n.id === id && n.type.startsWith('VOR'));
    if (vor) localStation.set(start, vor);
    starts.push([`${name}, runway ${a.id}`, start]);
  }
  starts.push(['Sightseeing: Denali, 12,500 ft', { lat: 63.5, lon: -150.85, headingTrue: 190, groundElevFt: 2000, altFt: 12500 }]);
  const startSelect = $<HTMLSelectElement>('start');
  starts.forEach(([name], i) => startSelect.add(new Option(name, String(i))));

  const link = readLink(location.search);
  // gate=4 or gate=ANC:B-5 puts the aircraft on that stand, unless the link names a place itself.
  const atGate = link.start ? null : gateStart(link.gate, gateData);
  if (atGate) link.start = atGate;
  if (link.start) {
    const away = (a: Airport) => distanceNm(link.start!, a.runways[0].ends[0]);
    const nearest = airports.reduce((best, a) => (away(a) < away(best) ? a : best));
    const named = `Linked position, ${Math.round(away(nearest))} NM from ${nearest.id}`;
    startSelect.add(new Option(named, String(starts.length)));
    startSelect.value = String(starts.length);
    starts.push([named, link.start]);
  }
  if (link.aircraft && link.aircraft in AIRCRAFT) aircraftSelect.value = link.aircraft;
  // Scenery can arrive after the flight has started.
  // The airport first, so that the town's plain boxes can leave its buildings out.
  if (gateData) scene.loadGates(gateData);
  json('data/fai.json').then(scene.loadFai).catch(e => console.warn('No airport model', e))
    .then(() => json('data/fields.json')).then(scene.loadFields).catch(e => console.warn('No models of the other fields', e))
    .then(() => json('data/campus.json')).then(scene.loadCampus).catch(e => console.warn('No campus model', e))
    .then(() => json('data/campus-park.json')).then(file => scene.loadCampusParks(file.parks)).catch(e => console.warn('No campus parks', e))
    .then(() => json('data/buildings.json')).then(scene.loadBuildings).catch(e => console.warn('No buildings', e));
  const regionsLoaded = new Set<string>();
  json('data/aeroway.json').then(scene.loadAeroway).catch(e => console.warn('No taxiways', e));
  // The map lays the same water and roads under its lines; each file is fetched once.
  const mapBase = createMapBase((p, z) => scene.mapHeightAt(p, z));
  json('data/roads.json').then(data => { scene.loadRoads(data); mapBase.loadRoads(decodeRoads(data)); }).catch(e => console.warn('No roads', e));
  json('data/places.json').then(mapBase.loadPlaces).catch(e => console.warn('No place names', e));
  json('data/bridges.json').then(loadRoadBridges).catch(e => console.warn('No road bridges', e));
  json('data/landmarks.json').then(scene.loadLandmarks).catch(e => console.warn('No railway or pipeline', e));
  json('data/water.json').then(data => { scene.loadWater(data); mapBase.loadWater(data); }).catch(e => console.warn('No water outlines', e));
  const radios = createRadios($('radios'), navaids);
  // Waypoints by name: stations first, then airports (FAI or PAFA), then FAA fixes.
  const waypoint = (id: string) => {
    const station = navaids.find(n => n.id === id && !n.ils);
    if (station) return station;
    const airport = airports.find(a => a.id === id || (a as Airport & { icao?: string }).icao === id);
    if (airport) return airport.runways[0].ends[0];
    const fix = fixData.fixes[id] as [number, number] | undefined;
    return fix && { lat: fix[0], lon: fix[1] };
  };
  const gpsBox = createGpsBox($('radios'), waypoint, () => fdm.state(), () => radios.showSecond(false));
  // The flight management computer works on the GPS route; two control display units share it.
  const fmc = createFmc({
    gps: gpsBox.gps, find: waypoint, airports: airports as unknown as FmcAirport[], ils: navaids.filter(n => n.ils), airways: victor.legs,
    cycle: cycleText(fixData.cycle), onExecute: () => gpsBox.adopt(true),
    tuneIls: ({ freq, course }) => radios.set(0, { freq, obs: Math.round(course) % 360 }),
  });
  const cduRadios = {
    read: () => radios.tuned().map((t, i) => ({ freq: radios.units[i].radio.freq, obs: t.obs, id: t.mystery ? null : t.station?.id ?? null })),
    set: (i: number, v: { freq?: number; obs?: number }) => radios.set(i, v),
  };
  const cdus = [createCdu(fmc, 'pos', cduRadios), createCdu(fmc, 'prog', cduRadios)];
  const cduPanel = createCduPanel(cdus);
  const cduButton = document.createElement('button');
  cduButton.id = 'cduOpen';
  cduButton.textContent = 'CDU';
  cduButton.title = 'The 737 flight management computer: route, legs, progress, performance';
  cduButton.hidden = true;
  cduButton.onclick = () => cduPanel.toggle();
  $('radios').append(cduButton);
  // The 737's systems: the ordinary start leaves everything on and running; cold and dark starts from the battery.
  const systems = createSystems737('ready');
  /** Whether each engine is running in the flight model: the systems layer starts and stops them. */
  let engineOn = [true, true];
  const startState = $<HTMLSelectElement>('startState');
  if (link.cold) startState.value = 'cold';
  const systemsPanel = createSystemsPanel(() => systems, { cold: () => startState.value === 'cold', setCold: on => (startState.value = on ? 'cold' : 'ready') });
  if (link.eicas) eicas.page = 'sys';
  const systemsButton = document.createElement('button');
  systemsButton.id = 'systemsOpen';
  systemsButton.textContent = 'Systems';
  systemsButton.title = 'The 737 electrics, APU, engine start, fuel, hydraulics and air: switches, an Autostart, and what to do next';
  systemsButton.hidden = true;
  systemsButton.onclick = () => systemsPanel.toggle();
  $('radios').append(systemsButton);
  // A phone held upright shows one radio at a time, picked from a row of tabs.
  // On a wide screen in the cockpit view the column starts folded to its row of tabs, so that it covers none of the cockpit's own radios and displays.
  if (link.allRadios) document.body.classList.add('radios-all');
  // An open page folds 10 s after the pointer and keyboard leave it (ui=show in a link keeps it open, for screenshots).
  const RADIO_FOLD_MS = 10000;
  const foldRadios = !link.allRadios && innerWidth > 760 && innerHeight > 600;
  createRadioTabs(document.querySelector('footer')!, [
    { name: 'AP', element: $('mcp') }, { name: 'NAV 1', element: radios.units[0].box }, { name: 'NAV 2', element: radios.units[1].box },
    { name: 'ADF', element: radios.adfBox }, { name: 'GPS', element: gpsBox.box },
  ], foldRadios ? -1 : 1, foldRadios && link.ui !== 'show' ? RADIO_FOLD_MS : 0, () => document.body.classList.contains('cockpit') && !document.body.classList.contains('radios-all'));
  radios.set(1, { freq: 115.8, standby: 108.6, obs: 240 });
  const magnetic = geomagnetism.model(new Date());
  const variationHere = () => magnetic.point([64.8, -147.86]).decl;
  let challenges = buildChallenges(navaids, Math.random, variationHere());
  const challengeSelect = $<HTMLSelectElement>('challenge');
  challenges.forEach((c, i) => challengeSelect.add(new Option(c.title, String(i))));
  const challengePanel = createChallengePanel($('challengeBox'), () => {
    challengeSelect.value = '';
    void restart();
  }, () => vorHelp());
  /** Help, opened at the guide to the VOR. */
  function vorHelp() {
    openHelp();
    $<HTMLDetailsElement>('guides').open = true;
    $('vorHelp').scrollIntoView();
  }
  $('toVorHelp').onclick = vorHelp;
  // The training aids (challenges, the VOR guide, the map overlay) show only when asked for; the radios never depend on them.
  const training = $<HTMLInputElement>('training');
  const showTraining = () => {
    const on = training.checked;
    challengeSelect.hidden = !on;
    for (const id of ['explainLabel', 'toVorHelp', 'vorLesson']) $(id).hidden = !on;
    $('vorOff').hidden = on;
    if (!on && challengeSelect.value !== '') {
      challengeSelect.value = '';
      void restart();
    }
  };
  training.addEventListener('change', showTraining);

  const stored = (key: string) => {
    try { return localStorage.getItem(key); } catch { return null; /* storage disabled */ }
  };
  const controller = loadConfig(stored);
  const updateInput = createInput();
  const applyAxes = createAxisReader(controller);
  const gamepads = () => [...(navigator.getGamepads?.() ?? [])].filter(p => !!p);
  const controllerSettings = createControllerSettings($<HTMLDialogElement>('padBox'), controller, () => {
    try { localStorage.setItem('controller', JSON.stringify(controller)); } catch { /* storage disabled */ }
  }, gamepads);
  /** The flight waits while the controller is being set up, so that trying things out flies nothing. */
  function openController() {
    const box = $<HTMLDialogElement>('padBox');
    if (box.open) return;
    $<HTMLDialogElement>('helpBox').close();
    // Closing the help restarts the flight a moment later; wait for that first.
    setTimeout(() => {
      const was = paused;
      paused = true;
      box.addEventListener('close', () => (paused = was), { once: true });
      controllerSettings.open();
    });
  }
  $('controller').onclick = openController;
  $('toController').onclick = openController;
  let controls: Controls;
  const readButtons = createButtonReader();
  const look = createLook($('view'), () => view === 'outside'), sound = createSound(), markerSound = createMarker(), callouts = createCallouts();
  // (act is declared further down, and hoisted.)
  const touch = createTouch($('touch'), what => act(what));
  const indicate = createIndicator($('ctl'));
  $('ctl').hidden = false;
  // Today's pressure, and what the altimeter and heading gyro have been set to.
  let pressure = 29.92, gyroError = 0, fieldTempC = 15;
  /** The real pressure, once live weather has been asked for. */
  let livePressure: number | null = null;
  const setting = $<HTMLInputElement>('setting');
  $('sync').onclick = () => { gyroError = 0; $('sync').blur(); };
  let paused = false, radius = 40;
  let cine: Cine | null = null;
  // The 737's glass displays are redrawn about twenty times a second, not every frame: they are
  // the heaviest 2D drawing there is, and the texture upload that follows is the heaviest copy.
  const GLASS_MS = 40;
  let glassAt = -1e9;
  /** How long the 737's glass takes to draw, milliseconds (moving average), for the cost read-out. */
  let glassMs = 0;
  const terrainOverlay = createTerrainOverlay((p, z) => scene.mapHeightAt(p, z)), altAlert = createAltAlert();
  // Inside the cockpit, the flat instrument panel over the view, or outside.
  let view: View = 'cockpit';
  function setView(next: View) {
    view = next;
    glassAt = -1e9;
    document.body.classList.toggle('cockpit', view === 'cockpit');
    document.body.classList.toggle('outside', view === 'outside' || view === 'flyby');
    sizePanel();
  }
  /** The gauge drawing grows a tachometer only when the 3D cockpit is using it. */
  function sizePanel() {
    const canvas = $<HTMLCanvasElement>('panel');
    // The 737's standby instrument is only needed on the screens in the 3D cockpit.
    const width = aircraft.jet ? 3 * SCREEN_W + (view === 'cockpit' ? STANDBY_W : 0) : view === 'cockpit' ? 800 : FLAT_WIDTH;
    canvas.classList.toggle('wide', aircraft.jet || view !== 'cockpit');
    canvas.width = width * SHARP;
    canvas.height = (!aircraft.jet && view === 'cockpit' ? PANEL_HEIGHT : 344) * SHARP;
    canvas.style.width = `${width}px`;
    canvas.style.setProperty('--aspect', String(width / (canvas.height / SHARP)));
  }
  const VIEWS: View[] = ['cockpit', 'panel', 'outside', 'flyby'];
  // The flight as it was, for watching again.
  const recorder = createRecorder<{ p: Parameters<typeof scene.render>[0]; m: Omit<Parameters<typeof scene.render>[2], 'dt' | 'marker'> }>();
  let replay: { at: number; playing: boolean; paused: boolean; view: View } | null = null;
  const replayAt = $<HTMLInputElement>('replayAt'), replayPlay = $<HTMLButtonElement>('replayPlay');
  function toggleReplay() {
    if (!replay) {
      if (recorder.length < 2 || loading) return;
      // Begins a minute back, which covers most landings.
      replay = { at: Math.max(0, recorder.length - 60), playing: true, paused, view };
      paused = true;
      if (view !== 'flyby') setView('outside');
    } else {
      paused = replay.paused;
      setView(replay.view);
      replay = null;
    }
    document.body.classList.toggle('replaying', !!replay);
    $('replayBar').hidden = !replay;
    replayAt.max = String(recorder.length);
  }
  $('replayToggle').onclick = () => { toggleReplay(); $('replayToggle').blur(); };
  $('replayEnd').onclick = toggleReplay;
  replayPlay.onclick = () => {
    if (!replay) return;
    replay.playing = !replay.playing;
    // Play from the start again once it has run out.
    if (replay.playing && replay.at >= recorder.length) replay.at = 0;
    replayPlay.blur();
  };
  replayAt.oninput = () => { if (replay) [replay.at, replay.playing] = [+replayAt.value, false]; };
  replayAt.onchange = () => replayAt.blur();
  // A replay is only watched from outside: the gauges record nothing.
  const nextView = () => replay ? setView(view === 'outside' ? 'flyby' : 'outside') : setView(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]);
  let track: { lat: number; lon: number }[] = [];
  // A surprise wind stays in force, unseen, until you show it or type your own.
  let secretWind: [number, number] | null = null;
  let windNow: [number, number] | null = null;
  const windDir = $<HTMLInputElement>('windDir'), windKts = $<HTMLInputElement>('windKts');
  const aloftDir = $<HTMLInputElement>('aloftDir'), aloftKts = $<HTMLInputElement>('aloftKts');
  const month = $<HTMLSelectElement>('month'), hour = $<HTMLSelectElement>('hour'), visibility = $<HTMLSelectElement>('visibility'), clouds = $<HTMLSelectElement>('clouds');
  const airKind = $<HTMLSelectElement>('airKind');
  'January February March April May June July August September October November December'.split(' ')
    .forEach((name, i) => month.add(new Option(name, String(i + 1))));
  for (let h = 0; h < 24; h++) hour.add(new Option(`${String(h).padStart(2, '0')}:00 local`, String(h)));
  // A bright summer afternoon to begin with.
  month.value = String(link.date?.month ?? link.month ?? 6);
  hour.value = String(link.hour ?? 14);
  if (link.clouds !== null) clouds.selectedIndex = link.clouds;
  if (link.visibility !== null) visibility.value = String(link.visibility);
  // Whatever a link asked for, no list is left empty (an empty visibility would draw the ground black).
  for (const [list, usual] of [[month, 5], [hour, 14], [clouds, 0], [visibility, 0]] as const) if (list.selectedIndex < 0) list.selectedIndex = usual;
  if (link.air && AIR_KINDS.includes(link.air as AirKind)) airKind.value = link.air;
  // The northern lights follow NOAA's Kp index, asked for once when the sky is dark enough to show them; offline they show a usual night.
  const auroraSelect = $<HTMLSelectElement>('aurora');
  // A Kp given in the link is used as it stands, even where the list has no such step (Kp 5, say): it gets an entry of its own.
  let linkKp: number | null = null;
  if (link.kp !== null) {
    if (link.kp < 0) auroraSelect.value = '-1';
    else {
      linkKp = Math.min(9, link.kp);
      auroraSelect.value = String(linkKp);
      if (auroraSelect.selectedIndex < 0) {
        auroraSelect.add(new Option(`From link (Kp ${linkKp})`, 'link'));
        auroraSelect.value = 'link';
      }
    }
  }
  if (auroraSelect.selectedIndex < 0) auroraSelect.value = 'live';
  let liveKp: number | null = null, askedKp = false;
  const auroraKp = () => (auroraSelect.value === 'live' ? liveKp ?? DEFAULT_KP : auroraSelect.value === 'link' ? linkKp ?? DEFAULT_KP : +auroraSelect.value);
  function updateAurora(lat = 64.815) {
    const live = auroraSelect.options[0];
    live.textContent = liveKp === null ? (askedKp ? `Northern lights: live (offline, Kp ${DEFAULT_KP})` : 'Northern lights: live') : `Northern lights: live (Kp ${liveKp.toFixed(1)})`;
    scene.setAurora(auroraKp(), lat, magnetic.point([lat, -147.86]).decl);
  }
  let auroraTick = 0;
  function askKp() {
    askedKp = true;
    void fetchKp().then(kp => {
      liveKp = kp;
      updateAurora(fdm.state().lat);
    });
  }
  auroraSelect.onchange = () => { updateAurora(fdm.state().lat); auroraSelect.blur(); };
  /** How much the ground rises and falls within about five miles, feet; looked at every few seconds, not every frame. */
  let relief = { at: -1e9, lat: 0, lon: 0, ft: 0 };
  function reliefFt(s: { lat: number; lon: number }): number {
    const now = performance.now();
    if (now - relief.at < 4000 && distanceNm(relief, s) < 1) return relief.ft;
    const heights: number[] = [];
    for (const [nm, bearing] of [[0, 0], [2.5, 0], [2.5, 90], [2.5, 180], [2.5, 270], [5, 45], [5, 135], [5, 225], [5, 315]]) {
      const h = scene.heightAt(nm ? destination(s, bearing, nm) : s);
      if (h !== null) heights.push(h / 0.3048);
    }
    relief = { at: now, lat: s.lat, lon: s.lon, ft: heights.length > 3 ? Math.max(...heights) - Math.min(...heights) : relief.ft };
    return relief.ft;
  }
  function wind() {
    const surface = secretWind ?? [+windDir.value, +windKts.value] as [number, number];
    const aloft: [number, number] | null = secretWind || aloftKts.value === '' ? null : [+aloftDir.value, +aloftKts.value];
    const { aglFt, lat, lon } = fdm.state();
    const here = windAt(aglFt, surface, aloft);
    fdm.setWind(...here);
    // The navigation display shows the wind, unless it is a secret.
    windNow = secretWind ? null : here;
    scene.setWind(...surface);
    // Today's report has its own temperature and gusts; otherwise a usual day for the month and hour.
    const tempC = live?.tempC ?? usualTempC(+month.value, +hour.value);
    fdm.setAir(tempC);
    fieldTempC = tempC;
    // Dust and insects on the windscreen: most in summer.
    scene.setWindscreenAir(tempC, [0.1, 0.1, 0.15, 0.25, 0.4, 0.5, 0.55, 0.5, 0.35, 0.2, 0.12, 0.1][+month.value - 1]);
    $('tempNote').textContent = `${Math.round(tempC)} °C at the field`;
    const { cover = 0, baseFt = 0 } = parseClouds(clouds.value)[0] ?? {};
    const rough = roughness({
      windKts: surface[1], gustKts: live && surface[1] === live.wind[1] ? live.gustKts : 0, aglFt, sunElevation: sunUp, tempC,
      baseAglFt: cover ? baseFt - 439 : null, cover: cover || 0, reliefFt: reliefFt({ lat, lon }),
    });
    const much = +$<HTMLSelectElement>('bumps').value;
    fdm.setRoughness({ across: much * Math.max(rough.across, much > 1 ? 4 : 0), upDown: much * Math.max(rough.upDown, much > 1 && aglFt > 60 ? 3 : 0) });
  }
  let live: LiveWeather | null = null, sunUp = 30;
  function surprise() {
    secretWind = secretWind ? null : [Math.floor(Math.random() * 36) * 10, 10 + Math.floor(Math.random() * 21)];
    if (!secretWind) [windDir.value, windKts.value] = lastSecret.map(String);
    else {
      lastSecret = secretWind;
      windDir.value = windKts.value = '';
    }
    $('surprise').textContent = secretWind ? 'Show wind' : 'Surprise wind';
    wind();
  }
  let lastSecret: [number, number] = [0, 0];
  /** What the pilot had typed, kept while a challenge brings its own wind. */
  let typedWind: [string, string] | null = null;
  function challengeWind(value: [number, number] | undefined) {
    if (value) {
      typedWind ??= [windDir.value, windKts.value];
      secretWind = lastSecret = value;
      windDir.value = windKts.value = '';
    } else if (typedWind) {
      [windDir.value, windKts.value] = typedWind;
      typedWind = null;
      secretWind = null;
    } else return;
    $('surprise').textContent = secretWind ? 'Show wind' : 'Surprise wind';
  }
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
  // The numbers behind the crash (ground height, sink, attitude), so that a report of a false one can be diagnosed: T shows them, ?crashinfo starts with them shown.
  let wreckInfo: CrashReport | null = null, showCrash = link.crashInfo;
  // After a crash the flight goes on where it is (the default) or stops (the setting): a notice asks what to do next.
  const afterCrash = $<HTMLSelectElement>('afterCrash');
  try { const kept = localStorage.getItem('set-afterCrash'); if (kept === 'keep' || kept === 'stop') afterCrash.value = kept; } catch { /* storage disabled */ }
  afterCrash.addEventListener('change', () => { try { localStorage.setItem('set-afterCrash', afterCrash.value); } catch { /* storage disabled */ } afterCrash.blur(); });
  const crashNotice = $('crashNotice');
  let crashes = 0, noticeUntil = 0;
  const hideNotice = () => { crashNotice.hidden = true; crashNotice.classList.remove('fading'); noticeUntil = 0; };
  // The ground height given to the flight model and the verdict that the flight is over (see sim/flightGuard.ts), one per aircraft.
  const guards = new Map<typeof fdm, ReturnType<typeof createFlightGuard>>();
  const guardOf = () => guards.get(fdm) ?? guards.set(fdm, createFlightGuard(fdm, STEP)).get(fdm)!;
  // For the landing report: how long since the wheels last touched, and how fast it was coming down.
  let flying = 0, sinking = 0, landed = { words: '', until: 0 };
  // Until someone has been airborne once, the runway says how to get there.
  let flown = false;
  try { flown = localStorage.getItem('flown') === '1'; } catch { /* storage disabled */ }
  const fingers = matchMedia('(pointer: coarse)').matches;
  // Only a takeoff counts: starting in the air teaches nothing about leaving the ground.
  let fromRunway = false, hintSince = 0, flownS = 0;
  /** Seconds the simulation has run, for the drift in the engine display's last digits. */
  let displayT = 0;
  // When a map server was first found to be out of reach: the warning shows for half a minute.
  let cutOff = 0;
  async function restart(from?: Start) {
    if (loading) return;
    loading = true;
    // A new set each time, so progress and random picks start over.
    challenges = buildChallenges(navaids, Math.random, variationHere());
    const chosen = teaching(training.checked, challengeSelect.value, false).challenge;
    const challenge = chosen === '' ? null : challenges[+chosen];
    let start = from ?? challenge?.start ?? starts[+startSelect.value][1];
    // The radios are looked up by the start as listed, whatever is worked out for it below.
    const listed = start;
    // The first look at the ground starts the elevation tile loading and finds nothing, so wait for it (briefly). The
    // approach starts are set well above the field already, and are not held up (the autopilot is engaged right after).
    // A link (and any paused start) waits much longer for the ground: a start that did not get its height in time began at another height
    // than the same link opened a moment later (day and night of one link must stand at the same height). Offline it still gives up.
    const holdMs = link.start || link.paused ? GROUND_HOLD_LINK_MS : GROUND_HOLD_MS;
    const under = start.altFt === undefined || start.approach ? null : startGround(scene.farHeightAt(start) ?? await scene.farHeightReady(start, holdMs), scene.heightAt(start) ?? await scene.heightReady(start, holdMs));
    // The ground to clear is the higher of the coarse and the fine elevation reading (on a mountainside the coarse one can lie well below the slope).
    // A height at or under the ground (a link's alt= that lands in the hillside, the trees, or just the field's own height) sets the aircraft down on the ground there.
    let snapped = false;
    if (under !== null) {
      const alt = spawnAlt(start.altFt!, under / 0.3048);
      if (alt === null) { const { altFt: _asked, ...onGround } = start; start = onGround; snapped = true; } else start = { ...start, altFt: alt };
    }
    // On the ground: stand on the surface that is drawn there (the frame loop sets that ground before every step), never
    // inside it, whatever the listed field height says. A start that was snapped down takes the drawn height as it is.
    if (start.altFt === undefined) {
      const drawn = scene.heightAt(start) ?? await scene.heightReady(start, holdMs).then(() => scene.heightAt(start));
      if (drawn !== null && (snapped || drawn / 0.3048 > start.groundElevFt)) start = { ...start, groundElevFt: drawn / 0.3048 };
    }
    // Open country only (an altitude that landed in the ground, or a linked spot away from every airport; never a runway or a gate): when the
    // ground under the gear is not level, stand on level ground nearby, or on the highest point under the gear, not with the nose in the hill.
    if (start.altFt === undefined && !start.approach && (snapped || listed === link.start) && airports.every(a => a.runways.every(r => r.ends.every(e => distanceNm(start, e) > 1.5)))) {
      const jet = AIRCRAFT[(challenge ? 'c172' : aircraftSelect.value) as Aircraft['id']].jet;
      const spot = spawnOnGround(start, start.headingTrue, jet ? JET_FOOTPRINT : LIGHT_FOOTPRINT, p => scene.heightAt(p), p => scene.onWater(p));
      if (spot && (spot.moved || spot.lifted)) start = { ...start, lat: spot.lat, lon: spot.lon, groundElevFt: spot.heightM / 0.3048 };
    }
    if (challenge) aircraftSelect.value = 'c172'; // The challenges are flown in the Cessna.
    aircraft = AIRCRAFT[aircraftSelect.value as Aircraft['id']];
    fdm = fdms[aircraft.id] ??= await createFdm(assets, aircraft);
    // The 737 starts cold and dark only on the ground, by choice, and never in a challenge.
    const cold = aircraft.jet && !challenge && start.altFt === undefined && !start.approach && startState.value === 'cold';
    controls = await fdm.reset(cold ? { ...start, cold: true } : start);
    guardOf().reset(start);
    systems.reset(cold ? 'cold' : 'ready');
    if (cold && link.coldStage) systems.pose(link.coldStage);
    engineOn = [!cold, !cold];
    fromRunway = start.altFt === undefined && !start.approach;
    hintSince = 0;
    flownS = 0;
    sight.clear();
    gyroError = 0;
    pressure = livePressure ?? Math.round((29.7 + Math.random() * 0.5) * 100) / 100;
    setting.value = ($<HTMLInputElement>('autoQnh').checked ? pressure : 29.92).toFixed(2);
    autopilot.reset(aircraft.jet ? 'jet' : 'light');
    callouts.reset();
    mcp.reset(aircraft.jet);
    document.body.classList.toggle('jet', aircraft.jet);
    touch.setAircraft(aircraft.jet);
    scene.setAircraft(aircraft.id);
    showFov();
    void offerPaints();
    sizePanel();
    // Ready the radios for the approach.
    const ils = approaches.get(listed);
    const near = localStation.get(listed);
    // A station tuned for the last start goes back to Fairbanks, unless you have since dialled your own.
    if (!ils && !near && tunedForStart !== null && radios.tuned()[0].station?.freq === tunedForStart) radios.set(0, { freq: 108.6, obs: 0 });
    tunedForStart = ils?.freq ?? near?.freq ?? null;
    if (ils) radios.set(0, { freq: ils.freq!, obs: wrap360(Math.round(ils.ils!.course - ils.declination!)) });
    if (near) radios.set(0, { freq: near.freq!, obs: 0 });
    challengeWind(challenge?.wind);
    wind();
    scene.setOrigin(start);
    radios.reset();
    if (replay) toggleReplay();
    recorder.clear();
    track = [];
    paused = false;
    wreck = wreckInfo = null;
    crashes = 0;
    hideNotice();
    flying = 0;
    landed.until = 0;
    challengePanel.show(challenge);
    if (challenge) {
      gpsBox.gps.clear(); // Challenges are flown on the radios.
      challenge.radios.forEach((r, i) => radios.set(i, { ...r, standby: challenge.mystery && i === 1 ? challenge.radios[1].freq : challenge.radios[1 - i].freq, mystery: i === 0 && !!challenge.mystery }));
      radios.showSecond(!!challenge.usesNav2);
    }
    // A challenge that keeps the map shut (it would give the answer away) holds it so until the challenge is done.
    mapLocked = challenge?.map === 'hidden';
    // A small window has no room for the map; its button still brings it up.
    setMap(!mapLocked && !matchMedia('(max-height: 600px), (max-width: 760px)').matches);
    loading = false;
  }
  /** The Cessna's paint to wear: the one last chosen (or the link's), shown in the list only while the aircraft has a choice. */
  const paintSelect = $<HTMLSelectElement>('livery');
  async function offerPaints() {
    const model = scene.cockpit();
    const list = await model.paints;
    if (scene.cockpit() !== model) return;
    paintSelect.hidden = list.length < 2;
    paintSelect.replaceChildren(...list.map(p => new Option(p.name, p.id)));
    let kept: string | null = null;
    try { kept = localStorage.getItem(`set-paint-${aircraft.id}`); } catch { /* storage disabled */ }
    const chosen = pickPaint(list.map(p => p.id), link.paint, kept, link.paused || link.view !== null);
    if (chosen) {
      paintSelect.value = chosen;
      model.setPaint(chosen);
    }
  }
  paintSelect.onchange = () => {
    scene.cockpit().setPaint(paintSelect.value);
    try { localStorage.setItem(`set-paint-${aircraft.id}`, paintSelect.value); } catch { /* storage disabled */ }
    paintSelect.blur();
  };
  /** The other aircraft takes over where this one is, with the radios, map and weather left alone. */
  async function swap() {
    const next = AIRCRAFT[aircraftSelect.value as Aircraft['id']];
    if (loading || next === aircraft) return;
    loading = true;
    try {
      // Loaded before the place is read, so that nothing is lost while it comes.
      const model = fdms[next.id] ??= await createFdm(assets, next);
      if (replay) toggleReplay();
      const start = takeOver(fdm.state(), next);
      const { hdg, alt, nav, app } = autopilot.modes;
      aircraft = next;
      fdm = model;
      controls = await fdm.reset(start);
      guardOf().reset(start);
      systems.reset('ready');
      engineOn = [true, true];
      fromRunway = start.altFt === undefined;
      autopilot.reset(aircraft.jet ? 'jet' : 'light');
      if (start.altFt !== undefined) Object.assign(autopilot.modes, { hdg, alt, nav, app });
      callouts.reset();
      mcp.reset(aircraft.jet);
      document.body.classList.toggle('jet', aircraft.jet);
      touch.setAircraft(aircraft.jet);
      scene.setAircraft(aircraft.id);
      showFov();
      void offerPaints();
      sizePanel();
      wind();
      recorder.clear();
      wreck = wreckInfo = null;
      hideNotice();
      flying = 0;
      landed.until = 0;
      // A challenge was set for the aircraft it began in.
      challengeSelect.value = '';
      challengePanel.show(null);
      mapLocked = false;
      setMap(!$('map').hidden);
    } finally {
      loading = false;
    }
  }
  let mapLocked = false;
  const setMap = (visible: boolean) => {
    visible &&= !mapLocked;
    $('map').hidden = !visible;
    const button = $<HTMLButtonElement>('mapToggle');
    button.textContent = mapLocked ? 'Map off' : visible ? 'Hide map (M)' : 'Show map (M)';
    button.disabled = mapLocked;
    button.title = mapLocked ? 'This challenge is flown without the map. It comes back when you finish.' : '';
  };
  showTraining();
  await restart();
  // The loading screen stays until the first scenery is in (it shows Ready for a moment, and goes at a key or a click), or
  // long enough that a slow line shows what it has.
  let covered = true;
  const uncover = (now = false) => {
    if (!covered) return;
    covered = false;
    loadScreen.finish(now);
  };
  setTimeout(() => uncover(true), 20000);

  const toggleMap = () => setMap(!!$('map').hidden);
  // A phone starts with a clear view: the map and, held sideways, the radios wait to be asked for.
  const panels = document.querySelector('footer')!;
  $('panelToggle').onclick = () => panels.toggleAttribute('hidden');
  if (innerWidth <= 600 || innerHeight <= 500) setMap(false);
  if (innerHeight <= 500) panels.hidden = true;
  // A small window in the cockpit starts with the radios put away: they would cover its own radios and dials. The Radios button brings them back.
  else if (innerWidth > 600 && innerWidth <= 760 && (link.view ?? 'cockpit') === 'cockpit') panels.hidden = true;
  const showToggle = () => $('panelToggle').setAttribute('aria-pressed', String(!panels.hidden));
  new MutationObserver(showToggle).observe(panels, { attributes: true, attributeFilter: ['hidden'] });
  showToggle();
  // In a replay the pause key stops and starts the playing instead.
  const togglePause = () => (replay ? replayPlay.click() : void (paused = !paused));
  $('reset').onclick = () => void restart();
  startState.onchange = () => { void restart(); startState.blur(); };
  startSelect.onchange = () => { challengeSelect.value = ''; void restart(); startSelect.blur(); };
  challengeSelect.onchange = () => { void restart(); challengeSelect.blur(); };
  aircraftSelect.onchange = () => { void swap(); aircraftSelect.blur(); };
  $('pause').onclick = togglePause;
  $('chase').onclick = nextView;
  aloftDir.onchange = aloftKts.onchange = wind;
  windDir.onchange = windKts.onchange = () => {
    secretWind = null;
    $('surprise').textContent = 'Surprise wind';
    wind();
  };
  $('surprise').onclick = surprise;

  /** Set only by the film hook (src/cine.ts): the hour with its fraction. */
  let filmHour: number | null = null;
  function conditions() {
    // A film may ask for a time between the listed hours; a link may add minutes to the hour.
    const clockHour = filmHour ?? +hour.value;
    // A link with date= pins the year and day, so that the moon and the haze are the same whenever it is opened.
    const day = link.date && link.date.month === +month.value ? link.date : null;
    const when = new Date(alaskaDate(+month.value, clockHour, day?.year, day?.day).getTime() + (link.minute ?? 0) * 60000);
    const sun = sunElevation(when, 64.815, -147.856);
    sunUp = sun;
    scene.setConditions(lightFor(sun), +visibility.value, snowFor(+month.value),
      { elevation: sun, azimuth: sunAzimuth(when, 64.815, -147.856) }, link.moon ?? moonAt(day ? when : new Date(when.getTime() + (new Date().getDate() - 15) * 86400000), 64.815, -147.856),
      veilFor(+month.value, day?.day ?? new Date().getDate()), { kind: airKind.value as AirKind, tempC: live?.tempC ?? usualTempC(+month.value, clockHour) }, when);
    // The real Kp is asked for once, the first time it could matter: a dark sky.
    // (A link that opens paused, as screenshots do, never asks, so that they are the same each time.)
    if (sun < -6 && !askedKp && auroraSelect.value === 'live' && !link.paused) askKp();
    updateAurora(fdm.state().lat);
    // (The moon takes today's day of the month, so that tonight's flight has tonight's moon.)
    scene.setAutumn(autumnFor(+month.value));
    // Cover, base and top in feet above sea level.
    const [main, ...more] = parseClouds(clouds.value);
    scene.setClouds(main ?? null, more);
  }
  month.onchange = hour.onchange = visibility.onchange = clouds.onchange = airKind.onchange = () => {
    // Choosing another time leaves today's weather behind.
    if (document.activeElement === month || document.activeElement === hour) live = null;
    conditions();
    (document.activeElement as HTMLElement)?.blur();
  };
  conditions();
  $('live').onclick = async () => {
    const button = $<HTMLButtonElement>('live'), note = $('liveNote');
    button.disabled = true;
    note.textContent = 'Asking…';
    try {
      const now = await fetchWeather();
      live = now;
      // A challenge's secret wind stays; today's is kept for afterwards.
      if (typedWind) typedWind = now.wind.map(String) as [string, string];
      else {
        secretWind = null;
        $('surprise').textContent = 'Surprise wind';
        [windDir.value, windKts.value] = now.wind.map(String);
        aloftDir.value = aloftKts.value = '';
        wind();
      }
      // The month and hour it is in Alaska now.
      const alaska = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Anchorage', month: 'numeric', hour: 'numeric', hourCycle: 'h23' })
        .formatToParts(now.at);
      const part = (type: string) => String(Number(alaska.find(p => p.type === type)!.value));
      [month.value, hour.value] = [part('month'), part('hour')];
      visibility.value = String(now.visibility);
      airKind.value = now.air;
      clouds.querySelector('[data-live]')?.remove();
      if (now.cloud) {
        const option = new Option(`Live: ${now.cloud.label}`, now.cloud.value, true, true);
        option.dataset.live = '';
        clouds.add(option);
      } else clouds.value = '0';
      conditions();
      if (now.inHg) {
        pressure = livePressure = now.inHg;
        setting.value = pressure.toFixed(2);
      }
      note.textContent = `${now.summary} (${now.at.toLocaleTimeString('en-US', { timeZone: 'America/Anchorage', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} Alaska time)`;
    } catch (e) {
      console.warn('No live weather', e);
      note.textContent = 'Live weather is not available just now.';
    }
    button.disabled = false;
  };
  /** The controls sheet opens beside the view and the flight goes on behind it: nothing here pauses. */
  function openHelp() {
    const box = $<HTMLDialogElement>('helpBox');
    if (box.open) return;
    drawBindings($('bindings'), aircraft.jet);
    box.show();
    // Keep the keyboard for flying: the close button must not take a Space meant for the brakes.
    (document.activeElement as HTMLElement | null)?.blur();
  }
  $('help').onclick = () => {
    const box = $<HTMLDialogElement>('helpBox');
    if (box.open) return box.close();
    openHelp();
    box.scrollTop = 0;
  };
  // H, ? or F1 open the sheet, and any key closes it; a key meant for flying still flies. While the guides are open to be read, only Esc, H and ? close it.
  addEventListener('keydown', e => {
    const box = $<HTMLDialogElement>('helpBox');
    const sheetKey = e.code === 'KeyH' || e.key === '?' || e.code === 'F1' || e.code === 'Escape';
    if (box.open) {
      if (isModifierKey(e.code) || e.ctrlKey || e.metaKey || (e.target instanceof HTMLElement && e.target.closest('#helpBox input, #helpBox select'))) return;
      if (sheetKey || !$<HTMLDetailsElement>('guides').open) box.close();
      if (sheetKey) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if (sheetKey && e.code !== 'Escape' && !typing(e)) { e.preventDefault(); openHelp(); }
  }, true);
  $('mapToggle').onclick = toggleMap;
  // Widen the map until the whole flight so far fits, to look back over it.
  $('fit').onclick = () => {
    const now = fdm.state(), cos = Math.cos((now.lat * Math.PI) / 180);
    const far = Math.max(5, ...track.map(p => Math.max(Math.abs(p.lat - now.lat) * 60, Math.abs(p.lon - now.lon) * 60 * cos)));
    radius = Math.min(160, far * 1.1);
    setMap(true);
  };
  const quality = $<HTMLSelectElement>('quality');
  const autoOption = quality.querySelector<HTMLOptionElement>('option[value=auto]')!;
  /** The line that says what the picture is drawn at, for the settings and the status line. */
  const picture = () => {
    const r = scene.resolution();
    // High without its glow and exposure pass (no half-float picture, or software drawing) says so rather than pretending.
    const plain = tier === 'high' && !r.post ? ' without glow' : '';
    return `${NAMES[tier]}${plain}, ${describeResolution(r.width, r.height, r.ratio, r.scale)}`;
  };
  const ceiling = () => ceilingFor(hints, canvasTier, failedCap);
  /** Keep the picture sharp (Settings): the resolution floor stays high and the frame rate gives way first. On by default. */
  const sharpBox = $<HTMLInputElement>('sharp');
  let sharp = true;
  try { sharp = localStorage.getItem('sharp') !== '0'; } catch { /* storage disabled */ }
  sharpBox.checked = sharp;
  /** The display's refresh rate as measured from animation-frame gaps (60 until known), and the last thing the watch changed. */
  let refresh = 60;
  let lastChange: { text: string; at: number } | null = null;
  const mint = (t: Tier, c: Tier) => fresh(t, c, sharp, refresh);
  /** For the stats line: `shed 2 min ago: resolution 0.89x (19 fps, under 24 for 3 s)`, or what it is drawing with nothing shed. */
  const whatChanged = (now: number) => {
    const shedNow = watching.shed > 0 || watching.scale < 0.995;
    if (!lastChange) return shedNow ? '' : ' · nothing shed';
    const ago = Math.max(0, Math.round((now - lastChange.at) / 1000));
    return ` · last change ${ago < 90 ? `${ago} s` : `${Math.round(ago / 60)} min`} ago: ${lastChange.text}${refresh !== 60 ? ` · screen ${refresh} Hz` : ''}`;
  };
  /** Settings show the tier Auto is on and what it is drawing at. Kept current as Auto changes tier or resolution. */
  let labelled = '', liveFps = 0;
  function showTier() {
    // Frame rate in steps of five, so that the entry does not change every second.
    const shown = Math.round(liveFps / 5) * 5;
    const text = choice === 'auto' ? autoLabel(tier, hints.gpu, scene.resolution().height, shown) : 'Auto graphics';
    const key = `${text}|${picture()}|${watching.shed}|${lastChange?.text ?? ''}|${sharp}`;
    if (key === labelled) return;
    labelled = key;
    autoOption.textContent = text;
    document.body.dataset.graphics = JSON.stringify({ choice, tier, seed: rating.seed, ceiling: ceiling(), gpu: rating.gpu, notes: rating.notes, label: text, post: scene.resolution().post, floatTargets: hints.floatTargets, maxSamples: hints.maxSamples, maxAniso: hints.maxAniso, maxTexture: hints.maxTexture, cores: hints.cores, memoryGb: hints.memoryGb, dpr: hints.dpr, scale: scene.resolution().scale, ratio: scene.resolution().ratio, buffer: [scene.resolution().width, scene.resolution().height], shed: watching.shed, sharp, refresh, lastChange: lastChange?.text ?? null });
    quality.title = `Drawing now: ${picture()}. ${highNote()}${choice === 'auto' ? explainAuto(hints, rating, tier, canvasTier) : `${NAMES[tier]} is your choice and stays. On this hardware Auto would start on ${NAMES[rating.seed]}.`} Choosing a tier yourself keeps it; the sim is drawn at your screen's own sharpness (up to 1x on Low, 1.25x on Medium, 1.5x on Normal, 2x on High) and, only when the frame rate stays low for a few seconds, first shrinks shadow maps, thins trees and drops the glow, and only then some resolution (never below ${Math.round(floorFor(tier, sharp) * 100)}%).${lastChange ? ` Last change: ${lastChange.text}.` : ''}`;
  }
  const highNote = () => (choice !== 'auto' && tier === 'high' && !highWorks(hints) ? 'High is on, but this graphics chip cannot draw the glow and exposure pass, so it is the Normal look with the longer reach. ' : '');
  /** Moves to a tier, and shows which one Auto is using. `keep` carries the watch's memory across a change Auto made itself. */
  function useTier(next: Tier, keep?: Watch) {
    tier = next;
    scene.setQuality(tier, hints.touch);
    watching = keep ?? mint(tier, ceiling());
    scene.setShed(watching.shed);
    labelled = '';
    showTier();
  }
  // The measuring of the first calm seconds, which Auto uses once to settle its tier.
  let watching: Watch = mint(tier, ceilingFor(hints, canvasTier, failedCap)), warmup: number[] | null = choice === 'auto' ? [] : null;
  /** The tab was hidden or has just come back: whatever was being measured is not to be trusted. */
  let settleUntil = 0;
  document.addEventListener('visibilitychange', () => { settleUntil = performance.now() + 3000; });
  addEventListener('blur', () => { settleUntil = performance.now() + 3000; });
  /** Remembers what Auto settled on, for a few days; or forgets it when Auto has won back the tier the hints allow. */
  const remember = () => {
    try {
      if (tier === ceilingFor(hints, canvasTier)) localStorage.removeItem('quality-auto');
      else localStorage.setItem('quality-auto', remembering(tier, watching.ceiling, Date.now()));
    } catch { /* storage disabled */ }
  };
  quality.value = choice;
  quality.onchange = () => {
    choice = quality.value as Choice;
    try {
      // Only a deliberate choice is kept; Auto forgets what it learned and measures again.
      localStorage.setItem('quality', choice);
      if (choice === 'auto') localStorage.removeItem('quality-auto');
    } catch { /* storage disabled */ }
    failedCap = null;
    scale = 1;
    scene.setScale(1);
    lastChange = null;
    warmup = choice === 'auto' ? [] : null;
    useTier(choice === 'auto' ? startTier(hints, null) : choice);
    quality.blur();
  };
  useTier(tier);
  // The slow-picture hint is a bar of its own under the top bar (the old tail of the status line was easy to miss), with one click for each way out.
  const slowNote = $('slowNote');
  let slowShown = false, slowDismissed = false;
  const showSlow = (on: boolean) => {
    on &&= !slowDismissed;
    if (on === slowShown) return;
    slowShown = on;
    slowNote.hidden = !on;
    if (on) slowNote.querySelector('span')!.innerHTML = `<b>Running slowly</b> (${liveFps} frames/s). Try:`;
  };
  const chooseGraphics = (value: Choice) => { quality.value = value; quality.onchange?.(new Event('change')); showSlow(false); };
  $('slowAuto').onclick = () => chooseGraphics('auto');
  $('slowLow').onclick = () => chooseGraphics('low');
  $('slowDismiss').onclick = () => { slowDismissed = true; showSlow(false); };
  sharpBox.onchange = () => {
    sharp = sharpBox.checked;
    try { localStorage.setItem('sharp', sharp ? '1' : '0'); } catch { /* storage disabled */ }
    // The floor changes at once: a picture shed below the new floor is brought up to it.
    watching = { ...watching, sharp };
    const floor = floorFor(tier, sharp);
    if (scale < floor) scene.setScale((scale = floor));
    labelled = '';
    showTier();
  };
  // The screen's sharpness is read again whenever it may have changed: a resize (browser zoom, maximise, fullscreen), a move to another
  // display, or Windows display scaling (checked each second in the frame loop as well, since not every browser says so).
  const resync = () => { scene.syncRatio(); seenRatio = devicePixelRatio; gaps.length = 0; };
  let seenRatio = devicePixelRatio;
  addEventListener('resize', resync);
  // A phone or small tablet starts on the flat instrument panel: no cockpit model to draw, and the controls are large.
  const small = hints.touch && hints.shortSide <= 600;
  setView(link.view ?? (small ? 'panel' : 'cockpit'));
  if (link.paused) paused = true;
  // The film hook (tools/media): with ?cine=1 a script draws the frames one at a time; the flight model stays paused.
  if (wantsCine(location.search)) {
    paused = true;
    cine = installCine({
      busy: () => scene.busy(), groundAt: p => scene.heightAt(p), wheelsFt: () => aircraft.groundHeightFt, look: look as unknown as Record<string, unknown>,
      setView, controls: () => controls as unknown as Record<string, number>,
      setWorld: w => {
        if (w.month !== undefined) month.value = String(w.month);
        if (w.hour !== undefined) { filmHour = w.hour; hour.value = String(Math.floor(w.hour)); }
        if (w.clouds !== undefined) clouds.selectedIndex = w.clouds;
        if (w.visibility !== undefined) visibility.value = String(w.visibility);
        if (w.air !== undefined && AIR_KINDS.includes(w.air as AirKind)) airKind.value = w.air;
        conditions();
      },
    });
  }
  if (Object.keys(link.glass).length) scene.holdWindscreen(link.glass);
  if (link.wet !== null || link.ice !== null) scene.holdWetness(link.wet, link.ice ?? 0);
  if (link.bare) document.body.classList.add('bare');
  watchIdle(uiMode(link.ui));
  let showDisplays = link.look === 'displays';
  if (link.ndRange !== null) nd.range = Math.max(0, ND_RANGES.findIndex(r => r >= link.ndRange!) < 0 ? ND_RANGES.length - 1 : ND_RANGES.findIndex(r => r >= link.ndRange!));
  nd.terr = link.terr;
  if (link.yaw !== null) look.yaw = (link.yaw * Math.PI) / 180;
  if (link.pitch !== null) look.pitch = (link.pitch * Math.PI) / 180;
  if (link.zoom !== null) look.distance = link.zoom;
  if (link.lens !== null) Object.assign(look, { tele: link.lens });
  if (link.aim?.length === 3) Object.assign(look, { aim: link.aim });
  if (link.sky?.length === 2) Object.assign(look, { sky: link.sky });
  // A larger map, drawn at its own larger size, for the zoomed-out view where 300 pixels hold too little.
  // The big map is drawn at the size the style sheet gives it (which keeps it above the cockpit's own panel or the 737's MCP), so that its text stays sharp.
  const mapCanvas = $<HTMLCanvasElement>('map');
  const sizeBigMap = () => {
    if (!document.body.classList.contains('bigmap')) return;
    // The style sheet may enlarge the map's window on a very large screen (zoom); the picture is drawn at the size before that, as the other controls are.
    const side = Math.round(mapCanvas.getBoundingClientRect().width / (parseFloat(getComputedStyle(document.querySelector('aside')!).zoom) || 1));
    if (side >= 200 && mapCanvas.width !== side) mapCanvas.width = mapCanvas.height = side;
  };
  new ResizeObserver(sizeBigMap).observe(mapCanvas);
  $('mapBig').onclick = () => {
    const big = !document.body.classList.contains('bigmap');
    document.body.classList.toggle('bigmap', big);
    mapCanvas.width = mapCanvas.height = 300;
    sizeBigMap();
    $('mapBig').setAttribute('aria-pressed', String(big));
    $('mapBig').textContent = big ? 'Small map' : 'Big map';
  };
  $('zoomIn').onclick = () => (radius = Math.max(5, radius / 2));
  $('zoomOut').onclick = () => (radius = Math.min(160, radius * 2));
  // Keep Space for the brakes rather than re-pressing the last clicked button.
  document.querySelectorAll('button').forEach(b => b.addEventListener('mouseup', () => b.blur()));
  addEventListener('keydown', e => {
    if (typing(e)) return;
    if (e.code === 'KeyL') leveler.click();
    if (e.code === 'KeyP') togglePause();
    if (e.code === 'Enter' && wreck) void restart();
    else if (e.code === 'Enter' && !crashNotice.hidden) void restartHere();
    if (e.code === 'Escape' && !crashNotice.hidden) hideNotice();
    if (e.code === 'KeyT' && wreckInfo) showCrash = !showCrash;
    if (e.code === 'KeyV') nextView();
    if (e.code === 'KeyQ' && aircraft.jet && view === 'cockpit') lookAtDisplays();
    if (e.code === 'KeyY') toggleReplay();
    if (e.code === 'KeyM') toggleMap();
    const obs = { Comma: [0, -1], Period: [0, 1], Semicolon: [1, -1], Quote: [1, 1] }[e.code];
    if (obs) radios.units[obs[0]].turn(obs[1] * (e.shiftKey ? 10 : 1));
    if (e.code === 'BracketRight') act('flapsDown');
    if (e.code === 'BracketLeft') act('flapsUp');
    if (e.code === 'KeyG') act('gear');
    if (e.code === 'KeyN') act('speedbrake');
    if (e.code === 'KeyJ') act('reverse');
    // The autobrake selector turns one place each press: OFF, 1, 2, 3, MAX, RTO.
    if (e.code === 'KeyU' && aircraft.jet) controls.autobrake = nextAutobrake(controls.autobrake ?? 0);
  });

  // Esc hands the keyboard back to flying, from a list or slider that was left focused.
  addEventListener('keydown', e => {
    if (e.code !== 'Escape' || document.activeElement?.closest('#cdu, #systems, #padBox')) return;
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
    $<HTMLDetailsElement>('settings').open = false;
  });
  // A slider dragged with the mouse is let go of, so that the arrow keys fly and do not nudge it.
  document.querySelectorAll<HTMLInputElement>('input[type=range]').forEach(r => r.addEventListener('pointerup', () => r.blur()));
  const leveler = $<HTMLInputElement>('leveler');
  leveler.onchange = () => leveler.blur();
  /** What the altimeter shows, and the pressure it is set to: the standard one in the jet high up. */
  function readAltimeter(altFt: number) {
    const set = aircraft.jet && indicatedAltitude(altFt, 29.92, pressure) >= 18000 ? 29.92 : +setting.value || pressure;
    return { set, shown: indicatedAltitude(altFt, set, pressure) };
  }
  /** One-shot actions, from either the keyboard or a joystick button. */
  function act(action: Action) {
    // Counted in notches, so that no rounding builds up.
    const notches = aircraft.flaps.length - 1, notch = Math.round(controls.flaps * notches);
    if (action === 'flapsDown') controls.flaps = Math.min(notches, notch + 1) / notches;
    if (action === 'flapsUp') controls.flaps = Math.max(0, notch - 1) / notches;
    // The gear handle is locked on the ground.
    if (action === 'gear' && aircraft.retractableGear && fdm.state().aglFt > 15) controls.gear = 1 - controls.gear;
    if (action === 'speedbrake' && aircraft.jet) controls.speedbrake = controls.speedbrake ? 0 : 1;
    if (action === 'reverse' && aircraft.jet) controls.reverse = controls.reverse ? 0 : fdm.state().onGround ? 1 : 0;
    if (action === 'obs1Down' || action === 'obs1Up') radios.units[0].turn(action === 'obs1Up' ? 1 : -1);
    if (action === 'obs2Down' || action === 'obs2Up') radios.units[1].turn(action === 'obs2Up' ? 1 : -1);
    if (action === 'view') nextView();
    if (action === 'pause') togglePause();
    if (action === 'lookAhead') centred(look);
    if (action === 'map') toggleMap();
    if (action === 'replay') toggleReplay();
    if (action === 'easy') leveler.click();
  }
  /** Buttons that do what holding a key does. */
  const AS_KEYS: Partial<Record<Action, string>> = { brake: 'Space', trimUp: 'KeyK', trimDown: 'KeyI', throttleUp: 'KeyR', throttleDown: 'KeyF',
    rudderLeft: 'KeyZ', rudderRight: 'KeyX', mixtureUp: 'Digit0', mixtureDown: 'Digit9' };
  /** Acts on the controller's buttons, and returns the keys they are holding down. */
  function joystickButtons(dt: number): Set<string> {
    const keys = new Set<string>();
    // While it is being set up, pressing things does nothing to the aircraft.
    const open = !!document.querySelector('dialog:modal');
    for (const a of readButtons(open ? new Set() : heldActions(controller, gamepads()))) {
      const key = AS_KEYS[a];
      if (key) keys.add(key);
      else if (a === 'lookLeft' || a === 'lookRight') look.yaw += (a === 'lookLeft' ? 1.5 : -1.5) * dt;
      else if (a === 'lookUp' || a === 'lookDown') look.pitch = Math.max(-1, Math.min(1, look.pitch + (a === 'lookUp' ? -1 : 1) * dt));
      else act(a);
    }
    return keys;
  }

  // After a crash: carry on where the aircraft lies (the default), or start a new flight in the air above the spot.
  $('crashKeep').onclick = hideNotice;
  const restartHere = async () => {
    hideNotice();
    if (loading) return;
    const here = fdm.state(), ground = scene.farHeightAt(here);
    challengeSelect.value = '';
    await restart({ lat: here.lat, lon: here.lon, headingTrue: here.headingTrue, groundElevFt: (ground ?? 135) / 0.3048, altFt: (ground ?? 135) / 0.3048 + 1500 });
  };
  $('crashRestart').onclick = restartHere;

  // Double-click the map to carry on from somewhere else.
  $<HTMLCanvasElement>('map').ondblclick = async e => {
    if (loading) return;
    const canvas = e.target as HTMLCanvasElement, box = canvas.getBoundingClientRect();
    const here = fdm.state(), px = canvas.width / 2 / radius;
    const x = ((e.clientX - box.left) / box.width) * canvas.width - canvas.width / 2;
    const y = ((e.clientY - box.top) / box.height) * canvas.height - canvas.height / 2;
    const at = { lat: here.lat - y / px / 60, lon: here.lon + x / px / 60 / Math.cos((here.lat * Math.PI) / 180) };
    const ground = scene.farHeightAt(at);
    const altFt = Math.max(here.altFt, (ground ?? 1500) / 0.3048 + 2000);
    challengeSelect.value = '';
    await restart({ ...at, headingTrue: here.headingTrue, groundElevFt: (ground ?? 135) / 0.3048, altFt });
  };

  const panel = $<HTMLCanvasElement>('panel').getContext('2d')!;
  const map = $<HTMLCanvasElement>('map').getContext('2d')!;
  const gaps: number[] = [];
  let last = performance.now(), behind = 0, sinceTrack = 0, frames = 0, since = last, fps = 0, scale = 1, steady = 0;

  // The knobs and windows of the two cockpits, worked with the mouse.
  const signed = (v: number) => String(Math.round(v) % 360).padStart(3, '0');
  const course = (i: number, at: [number, number, number], radius: number): Dial => ({
    at, radius,
    tip: () => `NAV ${i + 1} course ${signed(radios.units[i].radio.obs)}° · scroll to turn (Shift: 10°)`,
    turn: (step, big) => radios.units[i].turn(step * (big ? 10 : 1)),
  });
  const altimeter: Dial = {
    at: [-0.132, 0.1, -0.376], radius: 0.042,
    tip: () => `Altimeter setting ${setting.value} inHg (field pressure ${pressure.toFixed(2)}) · scroll to turn`,
    turn: step => (setting.value = Math.max(28, Math.min(31, (+setting.value || pressure) + step * 0.01)).toFixed(2)),
  };
  // Frequencies are set as on the real radio: dial the standby window, then click to swap.
  const receiver = (i: number, y: number): Dial[] => [
    {
      at: [0.162, y, -0.3485], radius: 0.017,
      tip: () => (radios.units[i].radio.mystery ? `NAV ${i + 1} is hidden in this challenge` : `NAV ${i + 1} standby ${radios.units[i].radio.standby.toFixed(2)} · scroll to tune (Shift: MHz), click to swap`),
      turn: (step, big) => radios.units[i].tune(step, big),
      press: () => radios.units[i].swap(),
    },
    {
      at: [0.13, y, -0.3485], radius: 0.017,
      tip: () => (radios.units[i].radio.mystery ? `NAV ${i + 1} is hidden in this challenge` : `NAV ${i + 1} in use ${radios.units[i].radio.freq.toFixed(2)} · click to swap with standby`),
      press: () => radios.units[i].swap(),
    },
  ];
  const cessnaDials = [course(0, [-0.042, 0.101, -0.382], 0.042), course(1, [-0.042, -0.002, -0.382], 0.042), altimeter,
    ...receiver(0, 0.1), ...receiver(1, 0.046)];
  const hold = (m: 'hdg' | 'alt' | 'spd', at: [number, number, number], name: string, step: number, unit: string, radius = 0.035): Dial => ({
    at, radius,
    tip: () => `${name} ${mcp.selected(m) ?? '—'}${unit} · scroll to set, click to ${autopilot.modes[m] === null ? 'hold' : 'let go'}`,
    turn: (notch, big) => mcp.turn(m, notch * step * (big ? 10 : 1)),
    press: () => mcp.press(m),
  });
  const held = (m: 'hdg' | 'alt' | 'spd', x: number, name: string, step: number, unit: string) => hold(m, [x, 0.181, -0.6165], name, step, unit);
  // The KAP 140's altitude, and the heading from the gyro's bug.
  cessnaDials.push(hold('alt', [0.108, -0.0915, -0.3485], 'Autopilot altitude', 100, ' ft', 0.03), hold('hdg', [-0.222, -0.001, -0.382], 'Autopilot heading', 1, '°', 0.042));
  const jetDials = [course(0, [-0.243, 0.181, -0.6165], 0.03), held('spd', -0.153, 'Speed', 1, ' kt'), held('hdg', -0.059, 'Heading', 1, '°'),
    held('alt', 0.037, 'Altitude', 100, ' ft'), course(1, [0.249, 0.181, -0.6165], 0.03), {
      at: [0.381, -0.07, -0.705] as [number, number, number], radius: 0.035,
      tip: () => `Landing gear ${controls.gear ? 'down' : 'up'} · click to ${controls.gear ? 'raise' : 'lower'}`,
      press: () => act('gear'),
    }];
  // The levers and wheels on the pedestal or under the panel.
  const clamped = (v: number, lo = 0) => Math.max(lo, Math.min(1, Math.round(v * 100) / 100));
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const thrust = (at: [number, number, number], radius: number): Dial => ({
    at, radius,
    tip: () => `Throttle ${percent(controls.throttle)} · scroll to move (Shift: more)`,
    turn: (step, big) => {
      controls.throttle = clamped(controls.throttle + step * (big ? 0.25 : 0.05));
      autopilot.modes.spd = null;
    },
  });
  const flapLever = (at: [number, number, number], radius: number): Dial => ({
    at, radius,
    tip: () => `Flaps ${aircraft.flaps[Math.round(controls.flaps * (aircraft.flaps.length - 1))]}° · scroll down to lower, up to raise`,
    turn: step => act(step < 0 ? 'flapsDown' : 'flapsUp'),
  });
  const trimWheel = (at: [number, number, number], radius: number): Dial => ({
    at, radius,
    tip: () => `Pitch trim ${controls.trim.toFixed(2)} · scroll up for nose down, down for nose up`,
    turn: (step, big) => (controls.trim = clamped(controls.trim + step * (big ? 0.05 : 0.01), -1)),
  });
  cessnaDials.push(thrust([0, -0.2, -0.255], 0.03), flapLever([0.179, -0.187, -0.31], 0.028), trimWheel([-0.042, -0.41, -0.385], 0.05), {
    at: [0.092, -0.2, -0.255], radius: 0.03,
    tip: () => `Mixture ${percent(controls.mixture)} · scroll to move (Shift: more)`,
    turn: (step, big) => (controls.mixture = clamped(controls.mixture + step * (big ? 0.25 : 0.05))),
  });
  jetDials.push(thrust([-0.012, -0.17, -0.27], 0.055), flapLever([0.09, -0.155, -0.43], 0.045), trimWheel([-0.148, -0.3, -0.41], 0.06),
    trimWheel([0.135, -0.3, -0.41], 0.06), {
      at: [-0.103, -0.145, -0.5], radius: 0.045,
      tip: () => `Speedbrake ${controls.speedbrake ? 'out' : 'in'} · click to ${controls.speedbrake ? 'stow' : 'raise'}`,
      press: () => act('speedbrake'),
    });
  // Clicking a display looks closely at it; clicking it again goes back to the view as it was.
  const screens = (): Dial[] => scene.cockpit().displays.map(({ name, at }) => ({
    at, radius: 0.1,
    tip: () => `${name} · click to ${look.focus === name ? 'go back' : 'look closely'}`,
    press: () => {
      const m = scene.cockpit();
      focusOn(look, name, facing(m.eye, at, m.down, 23.8 / scene.cockpitFov()));
    },
  }));
  // The captain's flight display and the navigation display together, filling the view (the Q key, or link look=displays):
  // at the usual wide lens their figures are only a few pixels tall. Pressed again, it goes back.
  const displaysPose = () => {
    const m = scene.cockpit(), a = m.displays[0]?.at, b = m.displays[1]?.at;
    if (!a || !b) return null;
    return facingBoth(m.eye, a, b, m.down, DISPLAYS_VIEW_DEG / scene.cockpitFov());
  };
  const lookAtDisplays = () => {
    const pose = displaysPose();
    if (pose) focusOn(look, 'Flight displays', pose);
  };
  // The control display units: a screen to look closely at, and the keys of the keypad.
  const cduDials = (): Dial[] => scene.cockpit().cdus.flatMap((unit, i) => [{
    at: unit.screen, radius: 0.045,
    tip: () => `CDU ${i + 1} · click to ${look.focus === `CDU ${i + 1}` ? 'go back' : 'look closely'} · the CDU button opens a larger keypad`,
    press: () => {
      const m = scene.cockpit(), n = unit.keys.find(k => k.key === 'N');
      // The middle of the unit: halfway from the screen's centre to the middle of the letters.
      const mid = (n ? [0, 1, 2].map(k => (unit.screen[k] + n.at[k]) / 2) : unit.screen) as [number, number, number];
      focusOn(look, `CDU ${i + 1}`, facing(m.eye, mid, m.down, 11.9 / scene.cockpitFov()));
    },
  } as Dial, ...unit.keys.map((k): Dial => ({
    at: k.at, radius: 0.0045,
    tip: () => `CDU ${i + 1} · ${k.label}`,
    press: () => cdus[i].press(k.key),
  }))]);
  // The fuel panel's switches on the overhead and the fuel levers on the pedestal.
  const switchDials = (): Dial[] => {
    const sw = systems.switches, flip = (name: 'pumps' | 'lever', i: number) => systems.setAt(name, i, !systems.switches[name][i]);
    const state = (on: boolean) => (on ? 'on' : 'off');
    return [
      ...FUEL_SWITCHES.filter(s => s.name.startsWith('pump')).map((s, i): Dial => ({ at: s.at, radius: 0.012, tip: () => `${s.label} is ${state(sw.pumps[i])} · click to switch it ${state(!sw.pumps[i])}`, press: () => flip('pumps', i) })),
      ...FUEL_SWITCHES.filter(s => s.name === 'crossfeed').map((s): Dial => ({ at: s.at, radius: 0.015, tip: () => `Fuel crossfeed is ${sw.crossfeed ? 'open' : 'closed'} · click to ${sw.crossfeed ? 'close' : 'open'} it`, press: () => systems.set('crossfeed', !systems.switches.crossfeed) })),
      ...FUEL_LEVERS.map((s, i): Dial => ({ at: s.at, radius: 0.012, tip: () => `${s.label} is at ${sw.lever[i] ? 'IDLE' : 'CUTOFF'} · click to move it`, press: () => flip('lever', i) })),
    ];
  };
  // The pedestal's navigation radios: dial the standby window, click to swap, as on the real radio.
  const pedestalRadios = (): Dial[] => {
    const w = scene.cockpit().radioWindows?.() ?? [];
    return [0, 1].flatMap(i => {
      const active = w[i * 6 + 2], standby = w[i * 6 + 3];
      if (!active || !standby) return [];
      const hidden = () => radios.units[i].radio.mystery;
      return [{
        at: standby, radius: 0.02,
        tip: () => (hidden() ? `NAV ${i + 1} is hidden in this challenge` : `NAV ${i + 1} standby ${radios.units[i].radio.standby.toFixed(2)} · scroll to tune (Shift: MHz), click to swap`),
        turn: (step, big) => radios.units[i].tune(step, big),
        press: () => radios.units[i].swap(),
      } as Dial, {
        at: active, radius: 0.02,
        tip: () => (hidden() ? `NAV ${i + 1} is hidden in this challenge` : `NAV ${i + 1} in use ${radios.units[i].radio.freq.toFixed(2)} · click to swap with standby`),
        press: () => radios.units[i].swap(),
      } as Dial];
    });
  };
  // The navigation display's range and mode, worked at the foot of its glass.
  const ndName = () => (nd.map ? `MAP ${ndRange()} NM` : 'VOR');
  jetDials.push({
    at: [-0.147, -0.15, -0.732], radius: 0.03,
    tip: () => `Navigation display range, now ${ndName()} · scroll to change, click for ${nd.map ? 'VOR' : 'MAP'}`,
    turn: step => ndStep(step < 0 ? 1 : -1), press: () => (nd.map = !nd.map),
  }, {
    at: [-0.307, -0.15, -0.732], radius: 0.03,
    tip: () => `Navigation display mode, now ${ndName()} · click for ${nd.map ? 'VOR' : 'MAP'}, scroll to change range`,
    turn: step => ndStep(step < 0 ? 1 : -1), press: () => (nd.map = !nd.map),
  });
  // The four display switches along the foot of the navigation display, and the radio minimums on the flight display.
  const glassAt3 = (centre: number, px: number, py: number): [number, number, number] => [centre + (px - SCREEN_W / 2) * (0.29 / SCREEN_W), -0.069 - (py - SCREEN_H / 2) * (0.222 / SCREEN_H), -0.732];
  const onOff = (on: boolean) => (on ? 'on' : 'off');
  ND_SWITCHES.forEach(([key, label], i) => jetDials.push({
    at: glassAt3(-0.227, ND_SWITCH_X[i], ND_SWITCH_Y), radius: 0.011,
    tip: () => `Navigation display ${label} is ${onOff(nd[key])} · click to switch it ${onOff(!nd[key])}`,
    press: () => ndSwitch(key),
  }));
  jetDials.push({
    at: glassAt3(0.208, EICAS_AT.x, EICAS_AT.y), radius: 0.012,
    tip: () => `Engine display page: ${eicas.page === 'eng' ? 'engines' : 'systems (fuel, electrics, hydraulics, brakes)'} · click for ${eicas.page === 'eng' ? 'systems' : 'engines'}`,
    press: toggleEicas,
  }, {
    at: glassAt3(-0.567, MINS_AT.x, MINS_AT.y), radius: 0.02,
    tip: () => (pfd.dh === null ? 'Radio minimums off · click to set them' : `Radio minimums ${pfd.dh} ft · scroll to change (Shift: 50 ft), click to switch off`),
    turn: (step, big) => stepMinimums(step, big), press: toggleMinimums,
  });
  // On the flat panel: the foot of the navigation display, left half for the mode, right half for the range,
  // with the four switches between; the flight display's lower left for the radio minimums.
  const flatPanel = $<HTMLCanvasElement>('panel');
  const flatSpot = (e: MouseEvent) => {
    const box = flatPanel.getBoundingClientRect();
    return { x: ((e.clientX - box.left) / box.width) * (flatPanel.width / SHARP), y: ((e.clientY - box.top) / box.height) * (flatPanel.height / SHARP) };
  };
  /** The display switch under a point of the flat panel, if any. */
  const switchAt = (x: number, y: number) => ND_SWITCHES.find((_, i) => Math.abs(x - SCREEN_W - ND_SWITCH_X[i]) < ND_SWITCH_W / 2 && Math.abs(y - ND_SWITCH_Y) < 10)?.[0];
  const onMinimums = (x: number, y: number) => Math.abs(x - MINS_AT.x) < MINS_AT.w / 2 && Math.abs(y - MINS_AT.y) < MINS_AT.h / 2;
  const onEicas = (x: number, y: number) => Math.abs(x - 2 * SCREEN_W - EICAS_AT.x) < EICAS_AT.w / 2 && Math.abs(y - EICAS_AT.y) < EICAS_AT.h / 2;
  flatPanel.addEventListener('click', e => {
    if (!aircraft.jet || view === 'cockpit') return;
    const { x, y } = flatSpot(e);
    if (onMinimums(x, y)) { cycleMinimums(); return; }
    if (onEicas(x, y)) { toggleEicas(); return; }
    const key = switchAt(x, y);
    if (key) { ndSwitch(key); return; }
    if (x < SCREEN_W || x >= 2 * SCREEN_W || y < 280) return;
    if (x < 1.5 * SCREEN_W) nd.map = !nd.map; else ndStep(nd.range >= 6 ? -6 : 1);
  });
  flatPanel.title = '';
  flatPanel.addEventListener('pointermove', e => {
    const { x, y } = flatSpot(e);
    const jetFlat = aircraft.jet && view !== 'cockpit';
    const key = jetFlat ? switchAt(x, y) : undefined, mins = jetFlat && onMinimums(x, y), page = jetFlat && onEicas(x, y);
    const foot = jetFlat && x >= SCREEN_W && x < 2 * SCREEN_W && y >= 280;
    flatPanel.title = page ? 'Engine display: click to switch between engines and systems' : key ? `Navigation display: click to switch ${ND_SWITCHES.find(([k]) => k === key)![1]} ${onOff(!nd[key])}`
      : mins ? 'Radio minimums: click for the next setting' : foot ? (x < 1.5 * SCREEN_W ? `Navigation display: click for ${nd.map ? 'VOR' : 'MAP'}` : 'Navigation display: click to change range') : '';
    flatPanel.style.cursor = foot || mins || page ? 'pointer' : '';
  });
  createDials($('view'), $('tip'), () => (view !== 'cockpit' ? [] : aircraft.jet ? [...jetDials, ...screens(), ...cduDials(), ...pedestalRadios(), ...switchDials()] : cessnaDials), scene.project);

  let probeTick = 0;
  // Behind the loading screen nothing can be seen: the scene is still updated, because that is what asks for the terrain, the scenery and
  // the aircraft, but only about twelve times a second. Drawing it every frame under a full-screen picture took the main thread and the
  // graphics card from the screen's own slideshow and made it crawl (measured, HANDOFF.md).
  let coveredDrawn = -Infinity, warmth: 'none' | 'building' | 'built' = 'none';
  function frame(now: number) {
    const began = performance.now();
    try { frameBody(now); } finally { addCost('frame:js', performance.now() - began); }
  }
  function frameBody(now: number) {
    if (loading) {
      requestAnimationFrame(frame);
      return;
    }
    if (!cine && loadScreen.covering() && now - coveredDrawn < COVERED_FRAME_MS) {
      requestAnimationFrame(frame);
      return;
    }
    coveredDrawn = now;
    // Nothing is drawn while the screen hides a simulator that is still arriving; once its programs are built, frames are drawn (slowly) behind it.
    scene.setDrawing(!(loadScreen.covering() && covered && warmth !== 'built'));
    const gap = now - last, dt = Math.min(0.1, gap / 1000);
    last = now;
    if (showDisplays && !loading && view === 'cockpit' && aircraft.jet) {
      const pose = displaysPose();
      if (pose) { Object.assign(look, pose); showDisplays = false; }
    }
    glide(look, dt);
    // Frames drawn each second, to judge whether a computer needs lower graphics.
    frames++;
    if (!document.hidden && gaps.length < 240) gaps.push(gap);
    // A long gap is a hidden tab or a stall, not a slow computer: count again from here.
    if (gap > 1000) {
      frames = 1;
      since = now;
      steady = 0;
    }
    if (now - since >= 1000) {
      fps = liveFps = Math.round((frames * 1000) / (now - since));
      if (devicePixelRatio !== seenRatio) resync();
      // The display's rate, from the quick end of the animation-frame gaps; it may rise as more are seen, and starts again after a change of display.
      if (gaps.length >= 240) {
        const hz = estimateRefresh(gaps);
        if (hz) watching = { ...watching, refresh: (refresh = hz) };
        gaps.length = 0;
      }
      frames = 0;
      since = now;
      // Judged only in steady flight, a few seconds after anything changes.
      steady = paused || document.hidden || now < settleUntil || scene.busy() > 0 ? 0 : steady + 1;
      if (steady === 0) watching = interrupted(watching);
      if (steady >= 4) {
        const before = { ...watching, scale, refresh };
        const { next, change } = watchFrames(before, fps, choice === 'auto');
        watching = next;
        if (change) lastChange = { text: describeChange(change, before, next, fps), at: now };
        if (change === 'tier' || change === 'up') {
          // Resolution is used up and it is still slow (a tier lighter), or it has been calm for several seconds (a tier richer): remember it for the next visit.
          scale = 1;
          scene.setScale(1);
          useTier(next.tier, next);
          remember();
          steady = change === 'up' ? 2 : 1;
        } else if (change === 'scale') {
          scene.setScale((scale = next.scale));
          steady = 1;
        } else if (change === 'shed') {
          scene.setShed(next.shed);
          steady = 1;
        }
      }
      showTier();
    }
    // Auto's one-off warm-up: the median frame time over a calm stretch (nothing loading, not paused, tab showing and settled, no hitches).
    if (warmup) {
      const step = warmupStep(warmup, gap, !(paused || document.hidden || now < settleUntil || scene.busy() > 0));
      warmup = step.samples;
      if (step.medianMs !== null) {
        const settled = afterWarmup(tier, step.medianMs);
        warmup = null;
        if (settled !== tier) {
          useTier(settled);
          remember();
        }
      }
    }
    // Buttons still work while paused, so that pause can be released.
    if (noticeUntil && now > noticeUntil) hideNotice();
    // The notice fades out over its last two seconds.
    else if (noticeUntil) crashNotice.classList.toggle('fading', now > noticeUntil - 2000);
    if (paused || wreck) joystickButtons(0);
    if (!paused && !wreck) {
      const throttle = controls.throttle;
      updateInput(controls, dt, joystickButtons(dt));
      applyAxes(controls, gamepads(), aircraft.flaps.length - 1);
      touch.apply(controls, dt);
      // Taking hold of a control takes it back from the autopilot.
      const modes = autopilot.modes;
      if (Math.abs(controls.aileron) > 0.3) Object.assign(modes, { hdg: null, nav: false, app: false });
      if (Math.abs(controls.elevator) > 0.3) Object.assign(modes, { alt: null, app: false });
      if (Math.abs(controls.throttle - throttle) > 0.005) modes.spd = null;
      const before = fdm.state();
      const guard = guardOf(), ground = scene.heightAt(before);
      // The terrain under the aircraft (feet), or null while its tile is not loaded: the guard decides what the flight model is told.
      // A landing on mapped water (outside the runways, which sit near lakes) counts as a crash: the aircraft has no floats. Looked for only when low.
      const wet = before.aglFt < 30 && scene.onWater(before) && [[25, 0], [-25, 0], [0, 25], [0, -25]].every(([n, e]) => scene.onWater({ lat: before.lat + n / 111320, lon: before.lon + e / (111320 * Math.cos((before.lat * Math.PI) / 180)) }))
        && !onRunway({ ...before, sinkFpm: before.vsFpm }, airports);
      guard.frame(ground === null ? null : ground / 0.3048, dt, wet);
      const variation = magnetic.point([before.lat, before.lon]).decl;
      fdm.setSurface(surfaceFactor(scene.surface()));
      for (behind += dt; behind >= STEP; behind -= STEP) {
        const state = fdm.state(), one = radios.tuned()[0];
        // It lets go of itself when the thrust levers or the pedals say so.
        if (state.autobrakeDisarmed && controls.autobrake) controls.autobrake = 0;
        const here = { ...state, blocked: blocked(state) };
        const route = gpsBox.following ? gpsBox.gps.update(state) : null;
        const nav1 = { reading: readVor(one.station, here, one.obs), course: one.station?.ils ? wrap360(one.station.ils.course - variation) : one.obs };
        const gps = route && { reading: gpsReading(route), course: wrap360(route.track - variation) };
        const c = autopilot.fly(controls, { ...state, altFt: readAltimeter(state.altFt).shown }, wrap360(state.headingTrue - variation), navSource(modes.app, nav1, gps), STEP);
        const steering = before.aglFt > 100 && (modes.nav || modes.app || modes.hdg !== null);
        // While the autopilot holds height, its pitch is left exactly as it commands it.
        fdm.apply(leveler.checked && !steering ? { ...fdm.assist(c), ...((modes.alt !== null || modes.app) && { elevator: c.elevator }) } : c);
        const stepped = performance.now();
        fdm.step();
        addCost('sim:step', performance.now() - stepped);
        const crashed = guard.step();
        if (crashed) {
          // Left in the console and the page's data, so that a flight wrongly ended can be explained afterwards.
          console.info(`[crash] ${crashed.reason} ${crashLine(crashed.numbers)}`);
          const keep = crashed.kind === 'stuck' || afterCrash.value !== 'stop';
          if (crashed.kind !== 'stuck') document.body.dataset.crash = JSON.stringify({ reason: crashed.reason, ...crashed.numbers });
          if (keep) {
            // The flight goes on in the same place: level on the ground there, at rest, with the engine still running.
            guard.recover();
            if (aircraft.retractableGear) controls.gear = 1;
            if (crashed.kind !== 'stuck') {
              controls.throttle = 0;
              Object.assign(autopilot.modes, { hdg: null, alt: null, nav: false, app: false, spd: null });
              wreckInfo = crashed;
              crashes++;
              $('crashWhy').textContent = `${crashed.reason}${showCrash ? ` [${crashLine(crashed.numbers)}]` : ''}`;
              crashNotice.hidden = false;
              noticeUntil = now + 20_000;
            }
            flying = 0;
            continue;
          }
          wreck = crashed.reason;
          wreckInfo = crashed;
          break;
        }
        // A bounce is part of the same landing, so only a real flight counts.
        if (!state.onGround) {
          flying += STEP;
          if (flying > 3 && !flown && fromRunway) {
            flown = true;
            try { localStorage.setItem('flown', '1'); } catch { /* storage disabled */ }
          }
          sinking = state.vsFpm;
        } else {
          if (flying > 3 && state.groundKts > 30) {
            landed = { words: landingReport({ ...state, sinkFpm: sinking }, airports), until: now + 9000 };
          }
          flying = 0;
        }
      }
    }
    const state = cine ? cine.figures(fdm.state()) : fdm.state();
    // The 737's systems run beside the flight model: they start and stop its engines and say what has power.
    let sys: ReturnType<typeof systems.state> | null = null, sysMessages: ReturnType<typeof systems.messages> = [];
    let shownEngines = state.engines;
    if (aircraft.jet) {
      const live = !paused && !wreck;
      const out = systems.step({
        dt: live ? dt : 0, onGround: state.onGround, altFt: state.altFt, ias: state.ias,
        oatC: fieldTempC - 0.00198 * (Math.min(state.altFt, 36089) - 439), tanks: state.tanks, engines: state.engines,
      });
      // The flight model's own figures are right only from the frame after it was told to run.
      const handed = [...engineOn];
      out.engines.forEach((e, i) => {
        if (e.running !== engineOn[i]) fdm.engine(i, (engineOn[i] = e.running));
      });
      if (live) fdm.burn((out.fuelBurnApuPph * dt) / 3600);
      sys = systems.state(state);
      sysMessages = systems.messages(state);
      // While an engine is not running on its own the displays show the systems layer's figures.
      shownEngines = state.engines.map((e, i) => (out.engines[i].state === 'run' && handed[i] ? e : { ...e, n1: out.engines[i].n1, n2: out.engines[i].n2, egtC: out.engines[i].egtC, fuelPph: out.engines[i].fuelPph }));
      systemsPanel.update();
    }
    const s = { ...state, blocked: blocked(state), engines: shownEngines, n1: shownEngines[0]?.n1 ?? state.n1 };
    if (!paused && !wreck) {
      // Wind layers change with height; a drifting gyro wanders about a degree a minute.
      wind();
      if ($<HTMLInputElement>('drift').checked) gyroError += dt / 60;
    }
    const headingMag = wrap360(s.headingTrue - magnetic.point([s.lat, s.lon]).decl);
    if (!paused && !wreck) displayT += dt;
    if (!paused && !wreck && !state.onGround) flownS += dt;
    if (!paused && !wreck && (sinceTrack += dt) > 2) {
      sinceTrack = 0;
      track.push({ lat: s.lat, lon: s.lon });
      if (track.length > 1800) track.shift();
    }
    const tuned = radios.tuned();
    const beacon = markerOver(navaids, s);
    const keyed = beacon && markerKeyed(beacon, performance.now() / 1000) ? beacon : null;
    markerSound(paused || wreck || !$<HTMLInputElement>('sounds').checked ? null : beacon);
    const motion = {
      aileron: controls.aileron, elevator: controls.elevator, rudder: controls.rudder, steer: s.steerDeg, flaps: s.flapsNorm,
      speedbrake: s.speedbrakePos, groundSpoilers: s.groundSpoilerPos, speedbrakeLever: s.groundSpoilerPos > 0 ? 1 : controls.speedbrake,
      flapLever: controls.flaps, throttle: controls.throttle, mixture: controls.mixture, trim: controls.trim, reverser: s.reverserPos,
      flex: wingFlex(s.load, s.onGround, s.ias), parked: s.parked,
      fuelLbs: s.fuelLbs, clock: (filmHour ?? +$<HTMLSelectElement>('hour').value) + 0.17,
      gearLever: controls.gear, gear: s.gearPos, rpm: aircraft.jet ? s.n1 : s.rpm, n1s: aircraft.jet ? s.engines.map(e => e.n1) : undefined,
      master: aircraft.jet && !wreck && !!sys?.power.lamps && masterCaution(allMessages(s, sysMessages)),
      powered: sys ? sys.power.lamps : true,
      lamps: sys ? LAMPS.filter(n => sys!.lamps(n)) : [],
    };
    if (!paused && !wreck) {
      recorder.add(dt, () => ({
        p: { lat: s.lat, lon: s.lon, altFt: s.altFt, aglFt: s.aglFt, pitch: s.pitch, roll: s.roll, headingTrue: s.headingTrue, onGround: s.onGround, groundKts: s.groundKts, reverserPos: s.reverserPos },
        m: motion,
      }));
    }
    let played = 0;
    if (replay?.playing) {
      played = dt * +$<HTMLSelectElement>('replaySpeed').value;
      replay.at = Math.min(recorder.length, replay.at + played);
      if (replay.at >= recorder.length) replay.playing = false;
    }
    const shown = replay ? recorder.at(replay.at) : null;
    if (replay) {
      replayAt.value = String(replay.at);
      replayPlay.textContent = replay.playing ? 'Pause' : 'Play';
      const back = Math.round(recorder.length - replay.at);
      $('replayTime').textContent = `${Math.floor(back / 60)}:${String(back % 60).padStart(2, '0')} ago`;
    }
    // Cities beyond Fairbanks bring their buildings, and each city its service roads and parking lots, as the aircraft nears them; tracks and gravel lanes come once flying.
    for (const file of regionsWanted(shown?.p ?? s, regionsLoaded)) {
      regionsLoaded.add(file);
      const kind = regionKind(file);
      const arrive = kind === 'roads' ? (d: number[][]) => scene.loadRoads(d, true) : kind === 'city' ? scene.loadCity : scene.loadBuildings;
      void scene.expect(json(file).then(arrive as (d: unknown) => void).catch(e => console.warn('No scenery', file, e)));
    }
    if (++auroraTick % 120 === 0) updateAurora(s.lat);
    scene.render(shown?.p ?? s, view, { ...(shown?.m ?? motion), marker: shown ? null : keyed, dt: cine?.dt ?? (shown ? played : paused || wreck ? 0 : dt), held: paused && !shown && !cine, ...link.pose,
      // pose=n1:90 holds both fans of the 737 at that N1, to look at them.
      ...(link.pose.n1 !== undefined ? { n1s: [link.pose.n1, link.pose.n1] } : {}) },
      look, view === 'cockpit' && innerWidth > 900 ? document.querySelector('footer')!.offsetWidth : 0);
    sound({
      jet: aircraft.jet, rpm: shown?.m.rpm ?? (aircraft.jet ? s.engines.reduce((sum, e) => sum + e.n1, 0) / Math.max(1, s.engines.length) : s.rpm), kts: shown?.p.groundKts ?? s.ias, aglFt: shown?.p.aglFt ?? s.aglFt,
      flaps: shown?.m.flaps ?? s.flapsNorm, gear: shown?.m.gear ?? s.gearPos, onGround: shown?.p.onGround ?? s.onGround,
      stalling: !replay && s.aglFt > 5 && s.ias > 25 && s.alphaDeg > (aircraft.jet ? 12 : 13),
      quiet: (replay ? !replay.playing : paused || !!wreck) || !$<HTMLInputElement>('sounds').checked,
    });
    if (aircraft.jet && !paused && !wreck) {
      const word = callouts.update(s, dt, pfd.dh);
      if (word && $<HTMLInputElement>('sounds').checked) say(word);
    }
    const readings = tuned.map(t => ({ obs: t.obs, reading: readVor(t.station, s, t.obs) }));
    const variation = magnetic.point([s.lat, s.lon]).decl;
    const route = gpsBox.gps.update(s);
    gpsBox.show(route, s.groundKts, variation);
    cduButton.hidden = systemsButton.hidden = !aircraft.jet;
    if (!aircraft.jet) systemsPanel.box.hidden = true;
    if (aircraft.jet) {
      fmc.update({ lat: s.lat, lon: s.lon, groundKts: s.groundKts, altFt: s.altFt, headingMag: wrap360(s.headingTrue - variation), fuelLbs: s.fuelLbs, weightLbs: s.weightLbs, variation, onGround: s.onGround, data: route });
      cduPanel.update();
    } else cduPanel.box.hidden = true;
    // With GPS following, the first indicator shows the GPS course.
    if (route && gpsBox.following && !(autopilot.modes.app && isFrontLoc(readings[0].reading))) readings[0] = { obs: Math.round(wrap360(route.track - variation)), reading: gpsReading(route) };
    const flapsDeg = aircraft.flaps[Math.round(s.flapsNorm * (aircraft.flaps.length - 1))];
    const headingTrue = s.headingTrue;
    const adf = readAdf(radios.ndb(), s, headingTrue);
    const bearingTo = (t: (typeof tuned)[number]) => t.station && hasAzimuth(t.station) && receives(t.station, s)
      ? wrap360(bearingTrue(s, t.station) - magnetic.point([s.lat, s.lon]).decl) : null;
    const gpsDrives = !!route && gpsBox.following && !(autopilot.modes.app && isFrontLoc(readings[0].reading));
    // Miles from each receiver's DME.
    const miles = radios.units.map(u => (u.sample.id && !u.radio.mystery ? u.sample.nm : null));
    // Whether the 737's displays are drawn this frame (see GLASS_MS); the Cessna's gauges move every frame.
    const glassDue = aircraft.jet && (now - glassAt >= GLASS_MS || !!cine);
    if (glassDue) {
      glassAt = now;
      const drawBegan = performance.now();
      const { set, shown } = readAltimeter(s.altFt);
      drawPanel737(panel, {
        lnav: gpsDrives, minimums: pfd.dh, alert: altAlert(s.altFt, autopilot.modes.alt),
        altFt: shown, t: displayT,
        // Ram heating on top of the day's temperature, which falls two degrees each thousand feet up to the stratosphere.
        tat: (fieldTempC - 0.00198 * (Math.min(s.altFt, 36089) - 439) + 273.15) * (1 + 0.2 * s.mach ** 2) - 273.15,
        marker: keyed, adf, vor: autopilot.modes.nav, app: autopilot.modes.app, setting: set,
        map: {
          navaids, airports, route: gpsBox.gps.route, variation, wind: windNow,
          leg: route && gpsBox.following ? { to: route.to, nm: route.distanceNm } : null,
          traffic: nd.tfc ? scene.traffic() : [],
          terrain: nd.map && nd.terr ? terrainOverlay.grid(s, s.headingTrue, ndRange(), now) : null, tuned: [tuned[0].mystery ? null : tuned[0].station?.id ?? null, tuned[1].mystery ? null : tuned[1].station?.id ?? null],
          // The course set on the first receiver, through its station, as on the map.
          course: !gpsDrives && !tuned[0].mystery && tuned[0].station && hasAzimuth(tuned[0].station)
            ? { lat: tuned[0].station.lat, lon: tuned[0].station.lon, bearing: wrap360(tuned[0].obs + (tuned[0].station.declination ?? 0)), ils: !!tuned[0].station.ils } : null,
        },
        sys: sys ? { snap: sys, messages: sysMessages } : undefined,
        s, headingMag, flapsDeg, command: autopilot.command, bug: autopilot.modes.hdg, altBug: autopilot.modes.alt, spdBug: autopilot.modes.spd,
        nav: readings.map((r, i) => {
          const { station, mystery } = tuned[i];
          const gpsShown = i === 0 && route && gpsBox.following && !(autopilot.modes.app && isFrontLoc(r.reading));
          return { ...r, id: gpsShown ? `GPS ${route.to}` : mystery || !station ? '' : station.id, bearing: bearingTo(tuned[i]), dme: gpsShown ? route.distanceNm : miles[i] };
        }),
      });
      glassMs += (performance.now() - drawBegan - glassMs) * 0.1;
    } else if (!aircraft.jet) drawPanel(panel, {
      altFt: indicatedAltitude(s.altFt, +setting.value || pressure, pressure), setting: +setting.value || pressure,
      gyroHeading: wrap360(headingMag + gyroError), s, headingMag, flownS,
      clock: (filmHour ?? +$<HTMLSelectElement>('hour').value) + 0.17, gps: gpsDrives, bug: autopilot.modes.hdg, nav: readings, adf, vorBearing: bearingTo(tuned[1]), hsi: $<HTMLInputElement>('hsi').checked });
    const lit = radios.windows(), ap = autopilot.modes;
    // With no power on the transfer buses the autopilot panel, radios and control display units are blank.
    const dark = (figures: string[]) => (sys && !sys.power.main ? figures.map(() => '') : figures);
    const figure = bearing3;
    // The jet's glass is only copied to its screens when it has been redrawn, and only if the cockpit is in view.
    if (!aircraft.jet || (glassDue && view === 'cockpit')) scene.instruments($<HTMLCanvasElement>('panel'), aircraft.jet
      // Course, speed, heading, altitude, vertical speed and the other course.
      ? dark([figure(tuned[0].obs), String(Math.round(ap.spd ?? mcp.selected('spd') ?? s.ias)), figure(ap.hdg ?? mcp.selected('hdg') ?? headingMag),
        String(Math.round((ap.alt ?? mcp.selected('alt') ?? s.altFt) / 100) * 100), ap.alt === null && !ap.app ? '' : String(Math.round(s.vsFpm / 100) * 100), figure(tuned[1].obs),
        // The pedestal's radios, left column then right, each as active and standby: the communication radios are only for show.
        '118.30', '121.50', ...lit.nav[0], lit.adf, lit.adf, '121.90', '118.30', ...lit.nav[1], lit.adf, lit.adf,
        // The two display units.
        // Drawn only when the cockpit is in view.
        ...cdus.map(c => (view === 'cockpit' ? JSON.stringify(c.screen()) : ''))])
      // Tower and ground on the communication radios, which are only for show.
      // Then the DME, a transponder squawking visual flight, and the time of day chosen.
      : ['118.30', '121.50', ...lit.nav[0], '121.90', '118.30', ...lit.nav[1], lit.adf, lit.adf,
        lit.dme, '1200  ALT', `${$<HTMLSelectElement>('hour').value.padStart(2, '0')}:10`,
        [ap.app ? 'APR' : ap.nav ? 'NAV' : ap.hdg !== null ? 'HDG' : ap.alt !== null ? 'ROL' : '',
          ap.alt !== null ? `ALT ${ap.alt}` : ''].join('  ').trim()]);
    mcp.update(!!radios.tuned()[0].station?.ils);
    radios.update(s, paused || wreck ? 0 : dt);
    // Finishing brings the map back, to see the track flown.
    if (challengePanel.update(s, paused || wreck ? 0 : dt)) {
      mapLocked = false;
      setMap(true);
    }
    // Lets scripts wait for the scenery before taking a picture.
    document.body.dataset.flight = [s.ias, s.aglFt, s.headingTrue, s.pitch, s.roll, s.onGround].map(v => Math.round(Number(v))).join(' ');
    document.body.dataset.cost = scene.cost() + (aircraft.jet ? `, 737 glass ${glassMs.toFixed(1)} ms per redraw (every ${GLASS_MS} ms)` : '');
    document.body.dataset.busy = String(scene.busy());
    if (link.probe && probeTick++ % 15 === 0) {
      // The ground the aircraft stands on against the ground that is drawn, and where the wheels and the eye are (metres above sea level).
      const m = scene.cockpit(), wheel = s.altFt * 0.3048 + (m.wheels[0]?.[1] ?? 0);
      document.body.dataset.ground = JSON.stringify({ sim: scene.heightAt(s), drawn: scene.drawnHeightAt(s), wheel, eye: s.altFt * 0.3048 + m.eye[1] + m.lift, agl: s.aglFt });
    }
    // And lets them check what every control does (tools/controls.mjs).
    document.body.dataset.controls = JSON.stringify({ ...controls, view, paused, modes: autopilot.modes, gearPos: s.gearPos, flapsPos: s.flapsNorm,
      brakePos: s.speedbrakePos, spoilers: s.groundSpoilerPos, reverser: s.reverserPos, parked: s.parked, rpm: aircraft.jet ? s.n1 : s.rpm,
      systems: sys && { engines: sys.engines.map(e => e.state), apuRpm: Math.round(sys.apu.rpm), main: sys.power.main, standby: sys.power.standby, lamps: sys.power.lamps, ac: sys.buses.ac, battery: Math.round(sys.battery.pct), pumps: sys.switches.pumps, hyd: sys.hyd.map(Math.round) },
      lat: s.lat, lon: s.lon, alt: s.altFt, hdg: headingMag, ias: s.ias, gs: s.groundKts, steerDeg: s.steerDeg, yawRate: s.yawRate, pitch: s.pitch, roll: s.roll, wreck, crashes, notice: !crashNotice.hidden, afterCrash: afterCrash.value, crash: wreckInfo?.numbers ?? null, gyroError, radius, look, replay });
    if (covered) {
      loadScreen.report(scene.loadState());
      if (scene.busy() === 0) {
        // Everything is in. The shader programs are built in the background first (no stall of the page), then the screen says Ready and
        // the first frames are drawn behind it.
        if (warmth === 'none') {
          warmth = 'building';
          void scene.warm().then(() => { warmth = 'built'; });
        } else if (warmth === 'built') uncover();
      }
    }
    // In a replay the map follows the aircraft being watched.
    const watched = replay ? recorder.at(replay.at)?.p ?? s : s;
    drawMap(map, navaids, watched, watched.headingTrue, track, radius, gpsBox.gps.route, tuned.map(t => (t.mystery ? { obs: t.obs } : t)), airports,
      $<HTMLInputElement>('airways').checked ? airways : [],
      // Not in a challenge, where it would give the answers away.
      teaching(training.checked, challengeSelect.value, $<HTMLInputElement>('explain').checked).overlay && !challengeSelect.value, magnetic.point([watched.lat, watched.lon]).decl, mapBase);
    indicate(controls, aircraft.flaps[Math.round(controls.flaps * (aircraft.flaps.length - 1))], aircraft.jet);
    $('engine').textContent = `Throttle ${Math.round(controls.throttle * 100)}% · Flaps ${aircraft.flaps[Math.round(controls.flaps * (aircraft.flaps.length - 1))]}° · Trim ${controls.trim.toFixed(2)}${aircraft.jet ? '' : ` · Mixture ${Math.round(controls.mixture * 100)}%`}${s.reverserPos > 0 ? ' · REVERSE' : ''}${s.groundSpoilerPos > 0 ? ' · SPOILERS UP' : controls.speedbrake ? ' · SPEEDBRAKE' : ''}${s.parked ? ' · PARKING BRAKE' : controls.brake ? ' · BRAKE' : controls.brakeLeft || controls.brakeRight ? ` · ${controls.brakeLeft && controls.brakeRight ? '' : controls.brakeLeft ? 'LEFT ' : 'RIGHT '}BRAKE` : ''}${aircraft.jet && controls.autobrake ? ` · AUTOBRAKE ${AUTOBRAKE_LABEL[controls.autobrake]}${s.autobrakeOn ? ' ON' : ''}` : ''}${s.onGround && surfaceName(scene.surface()) !== 'dry' ? ` · RUNWAY ${surfaceName(scene.surface()).toUpperCase()}` : ''}${beacon ? ` · ${{ OM: 'OUTER', MM: 'MIDDLE', IM: 'INNER' }[beacon]} MARKER` : ''}${paused ? ' · PAUSED' : ''} · ${fps} frames/s · ${picture()}${whatChanged(now)}`;
    showSlow(slowAdvice(watching, choice) !== '');
    $('status').textContent = wreck ? `${wreck} Press Restart or Enter.${wreckInfo ? (showCrash ? ` [${crashLine(wreckInfo.numbers)}]` : ' (T: details)') : ''}` : now < landed.until ? landed.words : '';
    hintSince ||= now;
    const hint = now - hintSince < 25_000 && !flown && fromRunway && now >= landed.until && !paused && !wreck && state.onGround && !challengeSelect.value && !document.querySelector<HTMLDetailsElement>('header details')!.open;
    // The weather broadcast: the field pressure, to set the altimeter from, for a while after starting.
    const atis = now - hintSince < ($<HTMLInputElement>('autoQnh').checked ? 12_000 : 40_000) && !paused && !wreck && !challengeSelect.value && now >= landed.until
      && !document.querySelector<HTMLDetailsElement>('header details')!.open;
    const atisWords = `Weather broadcast: altimeter ${pressure.toFixed(2)}${$<HTMLInputElement>('autoQnh').checked ? ', already set for you.' : '. Turn the altimeter knob to set it.'}`;
    if (atis) $('status').textContent = atisWords;
    if (hint) {
      $('status').textContent = (atis ? `${atisWords} ` : '') + (aircraft.jet
        ? `To take off: ${fingers ? 'set flaps 5 with the flap button, slide the throttle up, and drag the stick toward you' : 'tap ] until the flaps read 5, hold R for full power, and pull back with the Down arrow'} at about 145 knots.`
        : `To take off: ${fingers ? 'slide the throttle up, then drag the stick gently toward you' : 'hold R for full power, then pull back gently with the Down arrow'} at 55 knots.${fingers ? '' : ' Help lists every control.'}`);
    }
    const lost = unreachable();
    if (lost.length) cutOff ||= now;
    const warn = lost.length > 0 && now - cutOff < 30_000 && !wreck && now >= landed.until;
    if (warn) $('status').textContent = `Some scenery cannot be loaded: this network may be blocking ${lost.join(' and ')}. The instruments and radios still work.`;
    $('status').classList.toggle('hint', hint || warn || (atis && !wreck));
    if (replay) $('status').textContent = '';
    cine?.drawn();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(e => {
  console.error(e);
  const words = `The simulator could not start: ${String(e.message).replace(/\.+$/, '')}`;
  // Still behind the loading screen, the message has to go on it.
  const note = document.getElementById('loadingNote');
  if (!note) return void ($('status').textContent = words);
  loadScreen.fail();
  note.textContent = `${words}. Try reloading the page. It needs a recent browser with WebGL, and every file of the site uploaded.`;
  document.querySelector('#loading .bar')?.remove();
});

// A button or switch clicked with the mouse gives up the keyboard, so that Space still brakes
// and does not press it again. Reaching one with Tab works as usual.
addEventListener('click', e => {
  if (e.detail > 0) (e.target as HTMLElement).closest<HTMLElement>('button, summary, input[type=checkbox], label')?.blur();
  if (e.detail > 0 && document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'checkbox') document.activeElement.blur();
});

// Opening the GPS or a station's notes low in the column brings what opened into sight.
document.querySelector('footer')!.addEventListener('toggle', e => {
  const opened = e.target as HTMLDetailsElement;
  if (opened.open) opened.scrollIntoView({ block: 'nearest' });
}, true);
