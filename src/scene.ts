import './aerial';
import * as THREE from 'three';
import { AERIAL } from './aerial';
import { airFor, alpineClear, type AirKind, type AirState } from './atmos';
import { createSkyLut, hazeShare } from './skyLut';
import { createSkyBake } from './skyBake';
import { deck as flightDeck, FLOOD_COLOUR, FLOOD_POWER } from './cabinShade';
import { createAircraft, releaseGpu, setLampGlare, setLowDetail, setTextureCap, textureUse, type AircraftId, type Motion, parkedJet } from './aircraft3d';
import { TEXTURE_CAP } from './textureBudget';
import { createAtmosphere, createReflections, createSkyDome, createStars, faintStars, readStars } from './atmosphere';
import { auroraFor, DEFAULT_KP, fieldLean, moonWash } from './aurora';
import { nightCast } from './nightGround';
import { bearingTrue, destination, distanceNm, type LatLon } from './nav/geo';
import { createCumulus, createOvercast } from './clouds';
import { cloudAmbient, nearestTown, type CloudAmbient } from './cloudLight';
import { createAirfields, INFILL, PARKED_HEIGHT, type Aeroway } from './terrain/airfield';
import { planKit, wantsKit, type Kit } from './terrain/fieldKit';
import { APRON_DROP_M } from './terrain/pavement';
import { asphalt, createAirports, lampRange } from './terrain/airport';
import { snowlineAt } from './terrain/snowline';
import { lampClock, lampRain, lampReach, lampScale } from './terrain/lamps';
import { type Moon, earthShadowBand, murkBrightness, murkPockets, sheetShown, underCloud, visibilityInCloud, sunlight, skylight, cloudSunlight, skyMatrix, shadowSun, type Cloud } from './sky';
import { createBuildings, withGuessedHeights, type Building } from './terrain/buildings';
import { createCampus, nearCampus, type CampusBuilding, type CampusPark } from './terrain/campus';
import { createFai, largelyWithin, withinAny, type FaiBuilding } from './terrain/fai';
import { createGates, type GatesFile } from './terrain/gates';
import { barePad, gatePad, infillPads } from './terrain/gatePose';
import { createCityLights } from './terrain/citylights';
import { createTraffic } from './terrain/traffic';
import { createLandmarks, type LandmarkData } from './terrain/landmarks';
import { createPrecipitation } from './precip';
import { createStreaks, createWetness } from './wet';
import { createNightLights } from './nightLights';
import { createWindscreenWeather, type Windscreen } from './windscreenWeather';
import { createMist } from './mist';
import { airTempC, createEffects } from './effects';
import { createPlumes } from './terrain/plumes';
import { createPattern } from './terrain/pattern';
import { createBridges, withDecks } from './terrain/bridges';
import { decodeLots, decodeRoads, markDivided, type Lot, type Road, type RoadData } from './terrain/roads';
import { DETAIL, shedDetail } from './terrain/tiles';
import { ratioFor } from './quality';
import { createClearway, createFlattener, createRunwayCheck } from './terrain/flatten';
import { createGrass } from './terrain/grass';
import { createShadows } from './terrain/shadows';
import { createAircraftShadow, strength } from './aircraftShadow';
import { createTerrain } from './terrain/terrain';
import { add as addCost } from './work/meter';
import { createSunShadow, sunReaches } from './terrain/sunShadow';
import { createPost, glareStrength } from './post';
import { aboveGround, CLEARANCE_M, horizontalFov, MAX_VERTICAL_DEG, REFERENCE_ASPECT, scaledHorizontal, SOFT_M, verticalFov } from './camera';
import { createNavSites, sitesOf, stationGround } from './terrain/navsites';
import { POWER_PREFERENCE } from './gpu';
import type { Navaid } from './nav/vor';
import type { Water } from './terrain/water';
import type { FreeCamera } from './cine';

const M_PER_NM = 1852, M_PER_FT = 0.3048;
/** Fields whose ramps are modelled or mapped in full: no small-field kit. */
const KIT_SKIP = new Set(['FAI', 'MRI', 'ANC', 'EIL', 'FBK', 'EDF']);

export interface Airport {
  id: string; name: string; elevFt: number;
  runways: { id: string; widthFt: number; /** paved, gravel, turf or water, where the lists say. */ surface?: string; /** Edge lamps, where the lists say so. */ lit?: number; ends: (LatLon & { id: string; elevFt: number | null })[] }[];
}

export type View = 'cockpit' | 'panel' | 'outside' | 'flyby';

/** `antialias` is fixed when the canvas is first used, so main.ts decides it from the tier it starts on. */
export function createScene(canvas: HTMLCanvasElement, airports: Airport[], navaids: Navaid[] = [], options: { antialias?: boolean; /** The tier it starts on, so that the aircraft's pictures are loaded at the right size the first time. */ tier?: keyof typeof DETAIL; /** False when a half-float picture cannot be drawn into (High then has no glow or exposure pass, and says so). */ floatTargets?: boolean | null } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: options.antialias ?? true, logarithmicDepthBuffer: true, stencil: true, powerPreference: POWER_PREFERENCE });
  // Keeps bright paint and snow from burning out to flat white.
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc3e6');
  scene.fog = new THREE.Fog('#9cc3e6', 6000, 75000);
  // Far enough for Denali from Fairbanks (about 245 km); the depth buffer is logarithmic, so the range costs no precision.
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 320000);
  const post = createPost(renderer, scene, camera);
  // With no graphics card (the browser draws on the processor) the extra passes would only slow it: mountain shadows and glare go without.
  /** The chip this context really runs on (what the browser chose after being asked for high-performance), or null when hidden. */
  const cardName = (() => {
    try {
      const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
      return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || null : null;
    } catch { return null; }
  })();
  const software = !!cardName && /swiftshader|llvmpipe|softpipe|software/i.test(cardName);

  // World axes in metres: x east, y up, z south, relative to the origin.
  let origin: LatLon = { lat: 64.815, lon: -147.856 };
  /** Where the nearest town's glare on the cloud was last worked out (see townGlare). */
  let townLooked: LatLon | null = null;
  const local = (p: LatLon) => {
    const d = distanceNm(origin, p) * M_PER_NM, b = (bearingTrue(origin, p) * Math.PI) / 180;
    return new THREE.Vector3(d * Math.sin(b), 0, -d * Math.cos(b));
  };

  const strips = airports.flatMap(ap => ap.runways.map(r => {
    const [a, b] = r.ends.map(e => ({ lat: e.lat, lon: e.lon, elevFt: e.elevFt ?? ap.elevFt }));
    return { a, b, widthFt: r.widthFt };
  }));
  const air = createAtmosphere();
  // The baked sky and aerial perspective: where the card cannot make them, the gradient sky and linear fog stay.
  const bake = createSkyBake(renderer, air);
  const lut = createSkyLut(renderer, air);
  let airState: AirState = airFor(50), cameraAltM = 134;
  const dome = createSkyDome(air);
  scene.add(dome);
  const reflections = createReflections(renderer, air);
  const envMap = reflections.update(0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const sceneryShadows = createShadows(air);
  const sunShadow = createSunShadow();
  // The ground levelled for the runways.
  const level = createFlattener(strips);
  const terrain = createTerrain(local, level, renderer.capabilities.getMaxAnisotropy(), air, sceneryShadows, (clearway => {
    const site = stationGround(sitesOf(navaids));
    return (p: LatLon) => clearway(p) || site(p);
  })(createClearway(strips)), sunShadow.uniforms, () => origin);
  scene.add(terrain.group);

  // Grass stands up round the camera, except on the runways.
  const grass = createGrass(local, {
    heightAt: p => terrain.heightAt(p),
    coverAt: p => (onRunway(p) ? null : terrain.coverAt(p)),
  });
  scene.add(grass.object);
  const onRunway = createRunwayCheck(strips);
  let snowLying = 0;
  const buildings = createBuildings(local, terrain.heightAt, sceneryShadows, terrain.roofAt, terrain.farHeightAt);
  // Roofs take their colour from the aerial picture as the close pictures arrive.
  terrain.onPicture = buildings.repaint;
  scene.add(buildings.group);
  const campus = createCampus(local, terrain.heightAt, sceneryShadows);
  scene.add(campus.group);
  let campusList: CampusBuilding[] = [];
  const fieldFai = createFai(local, terrain.heightAt);
  scene.add(fieldFai.group);
  // The gates: jet bridges, markings and the airliners at them, at Fairbanks and Anchorage. One airliner model, made once.
  let jetModel: ReturnType<typeof parkedJet> | undefined;
  const gates = createGates(local, terrain.heightAt, () => (jetModel ??= parkedJet(envMap)), air);
  scene.add(gates.group);
  /** The terminals drawn at the gates, which the town's plain boxes must leave out. */
  let gateList: FaiBuilding[] = [];
  /** Its buildings, which the plain boxes of the town must leave out. */
  let faiList: FaiBuilding[] = [];
  /** Hangars and terminals of the other fields, which the town's plain boxes leave out as well. */
  let fieldList: FaiBuilding[] = [];
  const streets = createCityLights(local, p => terrain.heightAt(p) ?? terrain.farHeightAt(p));
  scene.add(streets.group);
  const traffic = createTraffic(local, withDecks(terrain.heightAt), sceneryShadows);
  scene.add(traffic.group);
  const landmarks = createLandmarks(local, terrain.heightAt, sceneryShadows);
  scene.add(landmarks.group);
  const plumes = createPlumes(local, p => terrain.heightAt(p) ?? terrain.farHeightAt(p));
  scene.add(plumes.group);
  const effects = createEffects();
  scene.add(effects.group);
  const bridges = createBridges(local, p => terrain.heightAt(p) ?? terrain.farHeightAt(p));
  scene.add(bridges.group);
  const navSites = createNavSites(navaids, local, p => {
    const height = terrain.heightAt(p) ?? terrain.farHeightAt(p);
    return height === null ? null : level(p, height);
  });
  scene.add(navSites.group);
  // Other aeroplanes, once their model has arrived.
  const pattern = createPattern(local, airports, PARKED_HEIGHT - APRON_DROP_M);
  scene.add(pattern.group);
  const precipitation = createPrecipitation();
  scene.add(precipitation.object);
  const mist = createMist();
  scene.add(mist.object);
  let scenery = true, towns = true;

  const tarmac = asphalt();
  const runways = createAirports(local, airports, tarmac, air);
  scene.add(runways.group);
  const airfields = createAirfields(local, terrain.heightAt, tarmac, envMap, sceneryShadows, air);
  scene.add(airfields.group);
  // Rain, melt and ice on the pavement, the lamps' reflections in it (wet.ts), and the aircraft's own lamps as light on its surfaces (nightLights.ts).
  const wetness = createWetness(air);
  const streaks = createStreaks(air, lampReach);
  scene.add(streaks.group);
  let quality: keyof typeof DETAIL = 'normal', streakTier: keyof typeof DETAIL = 'normal', streaksAt = 0, mast: THREE.Vector3 | null = null;
  // A windsock left of each runway, by the touchdown zone, where the map marks none near.
  void airfields.parkedModel().then(pattern.dress).catch(e => console.warn('No traffic model', e));
  airfields.setRunways(airports.flatMap(ap => ap.runways.filter(r => !r.ends[0].id.endsWith('W')).map(r => ({
    name: r.id, a: [r.ends[0].lat, r.ends[0].lon] as [number, number], b: [r.ends[1].lat, r.ends[1].lon] as [number, number], widthM: r.widthFt * M_PER_FT }))));
  airfields.addWindsocks(airports.flatMap(ap => ap.runways.filter(r => !r.ends[0].id.endsWith('W')).map((r): [number, number] => {
    const [a, b] = r.ends, side = (r.widthFt * M_PER_FT) / 2 + 30;
    const length = distanceNm(a, b) * 1852, along = Math.min(300, length / 4) / length;
    const h = (bearingTrue(a, b) * Math.PI) / 180;
    return [a.lat + (b.lat - a.lat) * along + (Math.sin(h) * side) / 111320, a.lon + (b.lon - a.lon) * along - (Math.cos(h) * side) / (111320 * Math.cos((a.lat * Math.PI) / 180))];
  })));

  // The small fields' kit (fieldKit.ts): a cleared gravel apron, a hut or two, tie-down dots and fuel drums beside the runway, from the airport's own record.
  // Merrill Field and the fields with big ramps of their own are left as the map has them.
  airfields.addKits(airports.flatMap((ap): Kit[] => {
    if (KIT_SKIP.has(ap.id)) return [];
    const land = ap.runways.filter(r => !r.ends[0].id.endsWith('W') && r.surface !== 'water' && r.ends.length === 2);
    const longest = land.sort((p, q) => distanceNm(q.ends[0], q.ends[1]) - distanceNm(p.ends[0], p.ends[1]))[0];
    if (!longest) return [];
    const runway = { a: longest.ends[0], b: longest.ends[1], widthM: longest.widthFt * M_PER_FT };
    return wantsKit(runway) ? [planKit(ap.id, runway)] : [];
  }));

  function setOrigin(at: LatLon) {
    origin = { lat: at.lat, lon: at.lon };
    townLooked = null;
    terrain.clear();
    grass.clear();
    buildings.clear();
    campus.clear();
    fieldFai.clear();
    gates.clear();
    streets.clear();
    traffic.clear();
    landmarks.clear();
    plumes.clear();
    bridges.clear();
    navSites.clear();
    effects.clear();
    airfields.setStart(at);
    runways.build(origin);
    cumulus.clear();
  }

  let sized = '', lensed = 0, fovSet = 0;
  // The fly-by camera stands beside the path ahead, watches the aircraft pass, then moves on.
  let stand: THREE.Vector3 | null = null, reachM = 0;
  const lastPos = new THREE.Vector3();
  let lastAt = 0, speedMs = 0;
  /** Metres a second, from how far the aircraft has moved since the last frame. */
  function follow(pos: THREE.Vector3) {
    const now = performance.now(), moved = lastPos.distanceTo(pos);
    // A jump to a new start is not movement.
    speedMs = lastAt && moved < 200 ? Math.min(300, moved / Math.max(0.016, (now - lastAt) / 1000)) : 0;
    lastPos.copy(pos);
    lastAt = now;
  }
  function flyby(p: LatLon & { headingTrue: number }, pos: THREE.Vector3, size: number) {
    if (!stand || stand.distanceTo(pos) > reachM) {
      const h = (p.headingTrue * Math.PI) / 180, ahead = Math.max(size * 2, Math.min(600, speedMs * 4));
      const x = Math.sin(h) * ahead + Math.cos(h) * size * 1.4, z = -Math.cos(h) * ahead + Math.sin(h) * size * 1.4;
      stand = new THREE.Vector3(pos.x + x, pos.y + size * 0.15, pos.z + z);
      const floor = terrain.heightAt({ lat: p.lat - z / 111320, lon: p.lon + x / (111320 * Math.cos((p.lat * Math.PI) / 180)) });
      if (floor !== null) stand.y = Math.max(stand.y, floor + 2.5);
      reachM = Math.max(150, ahead * 2.2);
    }
    camera.position.copy(stand);
    camera.lookAt(pos);
  }

  /** The world position back to a place on the map (the inverse of `local`). */
  const unlocal = (v: THREE.Vector3): LatLon => {
    const d = Math.hypot(v.x, v.z);
    return d < 1e-3 ? origin : destination(origin, (Math.atan2(v.x, -v.z) * 180) / Math.PI, d / M_PER_NM);
  };
  /** The ground as drawn under the camera has been read at this place and time, and how far it lay above the aircraft's ground. */
  const drawn = { x: NaN, z: NaN, at: 0, lead: 0 };
  /** Height of the ground (or runway) under the camera, metres, or null where no height is known yet. */
  function floorUnder(at: THREE.Vector3): number | null {
    const place = unlocal(at);
    const ground = terrain.heightAt(place) ?? terrain.farHeightAt(place);
    if (ground === null) return null;
    // The mesh on show can lie a little above the ground the aircraft stands on (a coarse tile on a slope). Read it only
    // near the ground, a few times a second: cutting a ray through the mesh is not cheap.
    if (at.y - ground < 40) {
      const now = performance.now();
      if (!(Math.hypot(at.x - drawn.x, at.z - drawn.z) < 6 && now - drawn.at < 400)) {
        const seen = terrain.drawnHeightAt(place);
        Object.assign(drawn, { x: at.x, z: at.z, at: now, lead: seen === null ? 0 : Math.max(0, Math.min(25, seen - ground)) });
      }
      return ground + drawn.lead;
    }
    return ground;
  }
  /** Lifts the camera to the floor if it is under it. Returns true if it moved. */
  function keepAboveGround(inside: boolean, filmGround?: number): boolean {
    const floor = floorUnder(camera.position), k = inside ? 'inside' : 'outside';
    // A film may ask for a lower camera (a free camera with `ground`); everything else keeps the usual margins.
    const y = filmGround !== undefined ? aboveGround(camera.position.y, floor, filmGround, 0.05) : aboveGround(camera.position.y, floor, CLEARANCE_M[k], SOFT_M[k]);
    if (y === camera.position.y) return false;
    camera.position.y = y;
    return true;
  }

  /** The player's own width setting (degrees across on a 16:9 screen), or null for each aircraft's own. */
  let fovSetting: number | null = null;
  /** How wide each view is to begin with, degrees across on a 16:9 screen: the cockpit per aircraft, the others a natural lens. */
  const viewWidth = (view: View) => view === 'cockpit' ? model.fov : view === 'panel' ? 78 : 70;
  /** The vertical field of view (degrees) of a view at a lens of 1, for a screen of this shape. */
  function viewFov(view: View, aspect: number) {
    return verticalFov(scaledHorizontal(viewWidth(view), fovSetting, model.fov), aspect);
  }
  /** Milliseconds the CPU takes to hand a frame to the graphics card, smoothed. */
  let submit = 0;
  function render(p: LatLon & { altFt: number; aglFt: number; pitch: number; roll: number; headingTrue: number; onGround: boolean; groundKts: number; reverserPos: number }, view: View,
    motion: Motion, look: { yaw: number; pitch: number; distance?: number; lens?: number; tele?: number; aim?: number[]; sky?: number[]; free?: FreeCamera }, covered = 0) {
    const { clientWidth: w, clientHeight: h } = canvas;
    // The lens, in degrees top to bottom, follows from a width across on a 16:9 screen and the shape of this one (camera.ts).
    // The fly-by camera zooms in as the aircraft draws away; outside, only a link asks for a long lens (tele); the wheel moves the camera instead.
    const aspect = w / h;
    const lens = view === 'outside' ? look.tele ?? 1 : look.lens ?? 1;
    const base = view === 'flyby'
      ? verticalFov(horizontalFov(Math.round(Math.max(12, Math.min(60, (Math.atan(((model.chase[0] * 1.1) / Math.max(1, camera.position.distanceTo(lastPos)))) * 360) / Math.PI))), REFERENCE_ASPECT), aspect)
      : viewFov(view, aspect);
    const vertical = Math.max(2, Math.min(MAX_VERTICAL_DEG, base * lens));
    const size = `${w}x${h}@${renderer.getPixelRatio()}:${view}:${covered}${look.free ? ':free' : ''}`;
    // A film's own camera (tools/media) has its own field of view: vertical degrees.
    const fovHeld = look.free?.fov ?? 0;
    // Easing in on a display changes the lens every frame: that must not resize the canvas each time.
    if (size !== sized || vertical !== lensed || fovHeld !== fovSet) {
      fovSet = fovHeld;
      if (size !== sized) {
        renderer.setSize(w, h, false);
        post.setSize(w, h);
      }
      sized = size;
      lensed = vertical;
      camera.aspect = aspect;
      camera.fov = fovHeld || vertical;
      // With the flat instrument panel showing, raise the horizon above it.
      // In the cockpit, centre the view in what the radios at the side leave clear.
      // Held upright, the radios lie along the bottom instead, so the panel is raised above them.
      if (view === 'cockpit') camera.setViewOffset(w, h, covered / 2, w < 600 && h > w ? h * 0.22 : 0, w, h);
      else if (view === 'flyby' || look.free) camera.clearViewOffset();
      else camera.setViewOffset(w, h, 0, h * 0.18, w, h);
      camera.updateProjectionMatrix();
    }
    const pos = local(p).setY(p.altFt * M_PER_FT);
    follow(pos);
    const rad = Math.PI / 180;
    camera.position.copy(pos);
    const attitude = new THREE.Euler(p.pitch * rad, -p.headingTrue * rad, -p.roll * rad, 'YXZ');
    const turned = new THREE.Quaternion().setFromEuler(attitude);
    const inside = view === 'cockpit';
    if (view !== 'flyby') stand = null;
    model.group.position.copy(pos);
    model.group.quaternion.copy(turned);
    model.group.visible = view === 'outside' || view === 'flyby';
    // The flight deck stands above the flight model's reference point by the same height as the drawn body (the 737's).
    let flightDeckAt = pos.clone().add(new THREE.Vector3(0, model.lift, 0).applyQuaternion(turned));
    model.cockpit.position.copy(flightDeckAt);
    model.cockpit.quaternion.copy(turned);
    model.cockpit.visible = inside;
    // Where the camera looks at, for views that aim it: kept so that lifting the camera off the ground can aim it again.
    let aimAt: THREE.Vector3 | null = null;
    if (view === 'flyby') {
      flyby(p, pos, model.chase[0]);
      aimAt = pos;
    } else if (view === 'outside' && look.sky) {
      // A link asked to look at the sky: from the aircraft's place, at a bearing and height, the aircraft itself left out.
      const az = (look.sky[0] * Math.PI) / 180, el = (look.sky[1] * Math.PI) / 180;
      model.group.visible = false;
      camera.lookAt(pos.clone().add(new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az))));
    } else if (view === 'outside') {
      // Dragging the view swings the camera round the aircraft.
      const h2 = p.headingTrue * rad + look.yaw, far = look.distance ?? 1, [back, up] = model.chase.map(v => v * far);
      const target = look.aim ? pos.clone().add(new THREE.Vector3(...(look.aim as [number, number, number])).applyQuaternion(turned)) : pos;
      camera.position.copy(target).add(new THREE.Vector3(-back * Math.sin(h2), up + back * Math.sin(-look.pitch) * 0.8, back * Math.cos(h2)));
      camera.lookAt(target);
      aimAt = target;
    } else {
      const eye = (inside ? new THREE.Vector3(...model.eye) : new THREE.Vector3(0, model.eye[1] + 0.4, -1.5)).add(new THREE.Vector3(0, model.lift, 0));
      camera.position.add(eye.applyQuaternion(turned));
      const glance = new THREE.Euler(look.pitch - (inside ? model.down : 0), look.yaw, 0, 'YXZ');
      camera.quaternion.copy(turned).multiply(new THREE.Quaternion().setFromEuler(glance));
    }
    if (look.free) {
      // A film's camera: placed from the aircraft in metres (east, up, south is z), never under the ground.
      const f = look.free, at = pos.clone().add(new THREE.Vector3(f.east, f.up, -f.north));
      const under = { lat: p.lat + f.north / 111320, lon: p.lon + f.east / (111320 * Math.cos((p.lat * Math.PI) / 180)) };
      // The coarse elevation stands in until the fine tile has come, so that the first frames are not spent inside the hill.
      const low = terrain.heightAt(under) ?? terrain.farHeightAt(under);
      if (low !== null) at.y = Math.max(at.y, low + (f.ground ?? 2));
      camera.position.copy(at);
      camera.quaternion.setFromEuler(new THREE.Euler(f.pitch * rad, -f.heading * rad, -f.roll * rad, 'YXZ'));
    }
    // Never under the ground, in any view: dragged down, zoomed, or swung round the aircraft on the apron.
    const lifted = keepAboveGround(inside, look.free?.ground);
    if (lifted && aimAt && !look.free) camera.lookAt(aimAt);
    // Seen from outside through the windows: the flight deck itself, drawn at its place in the body while the camera is close
    // enough to make it out (beyond that the tinted glass hides it, and it is not drawn at all).
    const deckFrom = flightDeckAt.clone().add(new THREE.Vector3(...model.deck.at).applyQuaternion(turned));
    const seen = !inside && model.group.visible && camera.position.distanceTo(deckFrom) < model.deck.reach;
    if (seen) {
      flightDeckAt = deckFrom;
      model.cockpit.position.copy(deckFrom);
      model.cockpit.visible = true;
    }
    deckSeen = seen;
    model.deck.show(seen);
    model.animate(motion, inside);
    weather(pos, p.altFt, p);
    dome.position.copy(camera.position);
    const reach = inside ? 1.8 : model.chase[0];
    const view3 = sun.shadow.camera;
    if (view3.right !== reach) {
      Object.assign(view3, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 6 });
      view3.updateProjectionMatrix();
      // Inside, the picture covers 3.6 m: a larger normal offset keeps the small curved switches from speckling.
      sun.shadow.normalBias = inside ? 0.03 : 0.02;
    }
    // Inside, the sun's shadow picture covers the flight deck, which is where the eye is.
    const shaded = inside ? flightDeckAt : pos;
    sun.target.position.copy(shaded);
    sun.position.copy(air.sunDir.value).multiplyScalar(reach * 3).add(shaded);
    floods.forEach((lamp, i) => {
      const at = model.lamps[i];
      if (at) lamp.position.copy(flightDeckAt).add(new THREE.Vector3(...at.at).applyQuaternion(turned));
      lamp.color.set(at?.colour ?? FLOOD_COLOUR);
    });
    // The landing and taxi light comes on after dark, from the nose gear, aimed a little below the nose. It is left on in the
    // air (its pool thins out and is gone by 900 m, so it lights only what is near) and goes off in the high air.
    air.lamp.value = dark * (1 - Math.min(1, Math.max(0, (p.altFt - 9000) / 1500)));
    const nose = model.wheels[0] ?? [0, 0, 0];
    air.lampPos.value.copy(pos).add(new THREE.Vector3(nose[0], nose[1] + 0.5, nose[2] - 0.3).applyQuaternion(turned));
    air.lampDir.value.set(0, -0.07, -1).normalize().applyQuaternion(turned);
    // Rain, melting snow and ice on the pavement; lamps found again now and then, as airfields build and drop theirs.
    const settled = (envMap.userData.snow as number) >= 0.5;
    wetness.update(motion.dt, { rain: !!cloud?.falling && !settled, snowfall: !!cloud?.falling && settled, tempC: fieldTempC, snowLying });
    const clock = performance.now();
    if (clock - streaksAt > 500) {
      streaksAt = clock;
      if (wetness.showing || dark > 0.02) {
        streaks.sync([runways.group, airfields.group, gates.group, fieldFai.group]);
        mast = streaks.nearestFlood(pos, 70);
      } else mast = null;
    }
    streaks.update(streakTier);
    nightLights.update(model, pos, turned, dark, mast, clock, inside);
    air.time.value = (performance.now() / 1000) % 1000;
    bake.update(air.time.value);
    air.starScale.value = renderer.getPixelRatio();
    // The aircraft's shadow falls away from the sun.
    // Above an overcast, it falls on the cloud tops instead.
    const ground = terrain.heightAt(p), sunUp = air.sunDir.value.y;
    const onDeck = deck.visible && cloud !== null && pos.y > cloud.topFt * M_PER_FT && pos.y - cloud.topFt * M_PER_FT < 1500;
    const floor = onDeck ? cloud!.topFt * M_PER_FT - 80 : ground;
    // The contact shadow needs no sun, so it stays under cloud; it fades out in the dark and when high or on the cloud tops.
    const contact = floor === null || onDeck || !windowLayer ? 0 : Math.max(0, Math.min(1, sunUp * 8 + 0.25)) * Math.max(0, Math.min(1, 1 - (p.aglFt - 40) / 160));
    shadow.update(pos, turned, floor ?? 0, floor === null ? 0 : onDeck ? strength(sunUp, 0, 0) : strength(sunUp, air.dull.value, p.aglFt), !inside, contact);
    // The airliners at the gates have the same shadow strengths as the aircraft flown.
    gates.setShadow(strength(sunUp, air.dull.value, 0), Math.max(0, Math.min(1, sunUp * 8 + 0.25)));
    const updating = performance.now();
    sceneryShadows.update();
    terrain.update(p, p.aglFt * M_PER_FT, camera);
    sunShadow.update(renderer, scene, new THREE.Vector3(pos.x, ground ?? 0, pos.z), terrain.revision, air.dull.value, sunElevation, air.sunDir.value);
    mountains(p, pos);
    grass.update(p, camera.position, scenery && snowLying < 0.05 && daylight > 0.15, daylight);
    runways.update(camera.position);
    buildings.update(p, towns);
    campus.update(p, towns);
    fieldFai.update(p, towns);
    gates.update(p, towns);
    lampReach.value = lampRange((scene.fog as THREE.Fog).far);
    lampClock.value = (performance.now() / 1000) % 3600;
    lampScale.value = Math.min(2, Math.max(0.8, renderer.domElement.height / 900));
    streets.update(p, dark, (scene.fog as THREE.Fog).far, renderer.getPixelRatio());
    airfields.update(p, towns, (envMap.userData.snow as number) > 0.3);
    // Too small to see from high up.
    setLampGlare(dark);
    traffic.update(p, dark > 0.3, scenery && p.aglFt < 6000, p.aglFt * M_PER_FT, renderer.getPixelRatio());
    pattern.update(p, scenery && p.aglFt < 6000);
    landmarks.update(p, towns && p.aglFt < 6000);
    bridges.update(p, towns);
    navSites.update(p, towns, dark > 0.3);
    // Steam shows in cold weather: thick in winter, a trace in spring and autumn.
    plumes.update(p, scenery, 0.25 + 0.75 * (envMap.userData.snow as number), camera.quaternion);
    effects.update({ position: pos, attitude: turned, jet: flying === 'b738max', altFt: p.altFt, onGround: p.onGround, groundKts: p.groundKts, reverser: p.reverserPos, airC: airTempC(fieldTempC, p.altFt) },
      motion.dt, (envMap.userData.snow as number) >= 0.5, daylight, camera.position);
    const falling = !!cloud?.falling && p.altFt < cloud.topFt, snowing = (envMap.userData.snow as number) >= 0.5;
    precipitation.update(camera.position, falling ? 1 : 0, snowing, daylight, cloudThick);
    // (A paused frame has no time to ease in, so it takes the wet look at once.)
    lampRain.value = motion.dt > 0 ? lampRain.value + ((falling ? 1 : 0) - lampRain.value) * Math.min(1, motion.dt * 0.8) : falling ? 1 : 0;
    if (inside) {
      // What is on the windscreen, and the sun in it.
      const glass = windscreenWeather.update(motion.dt, {
        falling, snow: snowing, tempC: airTempC(fieldTempC, p.altFt), cloud: cloudThick, kts: p.groundKts, onGround: p.onGround, dirt: windscreenDirt,
      });
      const sunVisible = Math.max(0, Math.min(1, 1 - air.dull.value * 1.2)) * Math.max(0, Math.min(1, (air.sunDir.value.y + 0.03) / 0.1));
      model.windscreen({ ...glass, ...glassHeld, sun: air.sunDir.value, glare: sunVisible, light: Math.max(0.05, Math.min(1, daylight * 1.1)), kts: p.groundKts });
    }
    // Behind the loading screen nothing is drawn (main.ts): the scene is updated, which is what asks for its parts, but the first
    // draw waits until the programs are built in the background, so that it does not stall the page on each of them.
    if (!drawing) return;
    const began = performance.now();
    if (post.enabled) {
      // Lens glare when the sun is in the picture (High only).
      camera.updateMatrixWorld();
      const forward = camera.getWorldDirection(glareAt), behind = forward.dot(air.sunDir.value) <= 0.05;
      glareAt.copy(air.sunDir.value).multiplyScalar(1000).add(camera.position).project(camera);
      const power = glareStrength(glareAt.x, glareAt.y, behind, sunElevation) * (1 - air.dull.value) * (0.4 + 0.6 * air.sunDisc.value);
      glareTint.copy(air.sunColor.value);
      glareTint.multiplyScalar(1 / Math.max(glareTint.r, glareTint.g, glareTint.b, 1e-3)).lerp(white, 0.3);
      post.setSun(glareAt.x * 0.5 + 0.5, glareAt.y * 0.5 + 0.5, power, glareTint, camera.aspect);
      post.render(motion.dt, daylight);
    }
    else renderer.render(scene, camera);
    addCost('frame:render', performance.now() - began);
    submit += (performance.now() - began - submit) * 0.05;
  }

  let drawing = true, warming: Promise<void> | null = null;
  /** Turns the drawing of frames off (the scene is still updated) or on. */
  const setDrawing = (on: boolean) => { drawing = on; };
  /**
   * Builds the shader programs of everything in the scene without waiting for them on the main thread (three's compileAsync polls
   * KHR_parallel_shader_compile), so that the first draw finds them ready. The link of dozens of programs used to stop the page for
   * many seconds at the first frame and again as each new kind of scenery came in (measured: most of the main thread's time at the start).
   */
  const warm = (): Promise<void> => (warming ??= (async () => {
    try { await renderer.compileAsync(scene, camera); } catch { /* they are built when first drawn instead */ }
  })());
  const glareAt = new THREE.Vector3(), glareTint = new THREE.Color(), white = new THREE.Color(1, 1, 1);
  const hemisphere = new THREE.HemisphereLight('#ffffff', '#5c5e5e', 2.6);
  scene.add(hemisphere);
  const sun = new THREE.DirectionalLight('#ffffff', 1.2);
  sun.position.set(-1, 2, 1);
  scene.add(sun);
  if (options.tier) setTextureCap(TEXTURE_CAP[options.tier]);
  const aircraftFor = createAircraft(envMap, () => { setAircraft(flying); night(); });
  let flying: AircraftId = 'c172';
  let model = aircraftFor(flying);
  /** The flight deck is drawn (through the windows) in a view from outside. */
  let deckSeen = false;
  /** Rain, snow and ice on the windscreen, and the air they come from. */
  const windscreenWeather = createWindscreenWeather();
  let fieldTempC = 10, windscreenDirt = 0.3, cloudThick = 0, windowLayer = true;
  model.setEffects(windowLayer);
  scene.add(model.group, model.cockpit);
  // The sun casts the aircraft's own shadows, in the cockpit and on the wings.
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun.target);
  // A dim, cool light, as the flood lights of a modern flight deck: the lit panels, not the lining, lead at night.
  const floods = [0, 1, 2].map(() => Object.assign(new THREE.PointLight(FLOOD_COLOUR, 0, 3, 1.5), { visible: false }));
  scene.add(...floods);
  const nightLights = createNightLights(scene, air);
  let dark = 0, cabinLampsOn = true;
  const night = () => {
    floods.forEach((lamp, i) => {
      const entry = model.lamps[i];
      lamp.color.set(entry?.colour ?? FLOOD_COLOUR);
      // A cabin lamp the player has switched off gives nothing; the dimmer setting scales the rest.
      lamp.intensity = dark * flightDeck.level * FLOOD_POWER * (entry?.power ?? 0) * (entry?.switched && !cabinLampsOn ? 0 : 1);
    });
    model.cabinLamps?.(cabinLampsOn);
    // A light at no strength still costs every lit pixel its share of the shader. Out of the scene by day (the aircraft's
    // shaders are rebuilt once as the dark comes on, and once as it goes), with a margin so that it never flickers at the edge.
    const on = floods[0].visible ? dark > 0.002 : dark > 0.004;
    // Only as many lamps as the flight deck has: each one in the scene costs every lit pixel.
    floods.forEach((lamp, i) => (lamp.visible = on && i < model.lamps.length));
    model.dim(dark);
  };
  const shadow = createAircraftShadow(air);
  scene.add(shadow.root);
  shadow.use(model.group, model.wheels, model.contactReach);
  function setAircraft(id: AircraftId) {
    scene.remove(model.group, model.cockpit);
    // The one leaving keeps its place in the list but gives its graphics memory back (the 737 holds about 350 MB of pictures).
    if (flying !== id) releaseGpu(model.group, model.cockpit);
    flying = id;
    model = aircraftFor(id);
    model.setEffects(windowLayer);
    shadow.use(model.group, model.wheels, model.contactReach);
    scene.add(model.group, model.cockpit);
    night();
  }

  // Overcast is a sheet at the base or top, whichever faces the aircraft; broken cloud is separate heaps.
  const deck = createOvercast(air);
  scene.add(deck);
  const cumulus = createCumulus(air);
  scene.add(cumulus.group);
  // Further layers, as a report may give them: each its own sheet and its own heaps, none of them casting shadows.
  const above = [0, 1].map(() => ({ deck: createOvercast(air), cumulus: createCumulus(air, false), cloud: null as Cloud | null }));
  for (const layer of above) scene.add(layer.deck, layer.cumulus.group);
  // On High, a few cumulus heads stand up through an overcast deck seen from above (lit like any heap, no shadows): a deck is not a flat sheet to the horizon.
  const poke = createCumulus(air, false, 0.6);
  poke.setBounce(1);
  scene.add(poke.group);
  let poking = false;
  let cloud: Cloud | null = null, clearSm = 50, daylight = 1, sunElevation = 45, fullClouds = true;

  /** Every layer in the sky, the main one first. */
  const skyLayers = () => [cloud, ...above.map(l => l.cloud)].filter((c): c is Cloud => !!c);

  /** Each layer is lit by the sun as it is seen at that height: gold and red at dusk, long after the ground is dark; its shade by the sky, moon and towns. */
  function lightClouds() {
    const light = (c: Cloud | null) => {
      const { colour, strength } = cloudSunlight(sunElevation, ((c?.baseFt ?? 0) + (c?.topFt ?? 0)) * 0.5 * M_PER_FT);
      return {
        sun: new THREE.Color().setRGB(colour[0] * strength, colour[1] * strength, colour[2] * strength, THREE.SRGBColorSpace),
        ambient: cloudAmbient(sunElevation, colour, strength, moonLitNow, moonElevationNow),
      };
    };
    const set = (c: Cloud | null, deckSheet: { setLight: (colour: THREE.Color, full?: boolean, ambient?: CloudAmbient) => unknown }, heaps: { setLight: (colour: THREE.Color, full?: boolean, ambient?: CloudAmbient) => unknown }) => {
      const { sun: colour, ambient } = light(c);
      deckSheet.setLight(colour, fullClouds, ambient);
      heaps.setLight(colour, fullClouds, ambient);
    };
    townLooked = null;
    set(cloud, deck, cumulus);
    for (const layer of above) set(layer.cloud, layer.deck, layer.cumulus);
    poke.setLight(light(cloud).sun, true, light(cloud).ambient);
  }

  /** The glare of the nearest town on cloud above it: none by day, growing as the sun sinks below about 6 degrees. */
  function townGlare(p: LatLon, at: THREE.Vector3) {
    if (townLooked && distanceNm(townLooked, p) < 0.5) return;
    townLooked = { lat: p.lat, lon: p.lon };
    const t = nearestTown(p), dark = 1 - Math.max(0, Math.min(1, (sunElevation + 12) / 8));
    const sheets = [[deck, cumulus], ...above.map(l => [l.deck, l.cumulus] as const)] as const;
    for (const [d, c] of sheets) {
      if (t) { d.setTown(at.x + t.east, at.z - t.north, t.reach, dark * t.strength); c.setTown(at.x + t.east, at.z - t.north, t.reach, dark * t.strength); }
      else { d.setTown(0, 0, 1, 0); c.setTown(0, 0, 1, 0); }
    }
    poke.setTown(at.x + (t?.east ?? 0), at.z - (t?.north ?? 0), t?.reach ?? 1, t ? dark * t.strength : 0);
  }

  function setClouds(value: Cloud | null, more: Cloud[] = []) {
    cloud = value;
    cumulus.set(value && value.cover < 0.9 ? value.cover : 0);
    above.forEach((layer, i) => {
      layer.cloud = more[i] ?? null;
      layer.cumulus.set(layer.cloud && layer.cloud.cover < 0.9 ? layer.cloud.cover : 0);
    });
    lightClouds();
  }

  /** How much of the sun reaches the aircraft past the mountains (smoothed), and when that was last worked out. */
  let sunReached = 1, sunReachedAt = 0, sunReachTarget = 1;
  /** Looks along the sun's rays for ridges, a couple of times a second: the trees, buildings and aircraft dim in a valley's shade like the ground. */
  function mountains(p: LatLon, pos: THREE.Vector3) {
    const now = performance.now(), lifted = shadowSun(sunElevation);
    if (now - sunReachedAt > 500) {
      sunReachedAt = now;
      if (sunShadow.uniforms.sunShadowOn.value <= 0 || lifted === null) sunReachTarget = 1;
      else {
        const horizontal = Math.hypot(air.sunDir.value.x, air.sunDir.value.z) || 1, kx = 111320 * Math.cos((p.lat * Math.PI) / 180);
        // The coarse heights (already fetched for radio paths) do for far ridges; the close ones need the fine.
        sunReachTarget = sunReaches((x, z) => {
          const at = { lat: p.lat - (z - pos.z) / 111320, lon: p.lon + (x - pos.x) / kx };
          return Math.hypot(x - pos.x, z - pos.z) < 3000 ? terrain.heightAt(at) : terrain.farHeightAt(at);
        }, pos.x, pos.y, pos.z,
          [air.sunDir.value.x / horizontal, air.sunDir.value.z / horizontal], Math.tan((lifted * Math.PI) / 180));
        // Only as strong as the shadows themselves are.
        sunReachTarget = 1 - (1 - sunReachTarget) * sunShadow.uniforms.sunShadowOn.value;
      }
    }
    sunReached += (sunReachTarget - sunReached) * 0.06;
    sceneryShadows.sunlit = sunReached;
  }

  let skyColour = new THREE.Color('#9cc3e6'), visibilityDull = 0, puffMurk = 0, puffMurkAt = 0;
  /** What the sun and sky would light the aircraft with in clear air. */
  let lighting = { hemisphere: 1.7, sun: 1.2 }, reflectedDull = 0;
  function weather(at: THREE.Vector3, altFt: number, where: LatLon) {
    townGlare(where, at);
    const layers = skyLayers();
    // Inside a heap of cumulus the view fills with its murk, eased in and out as the aircraft passes through the puffs.
    const nowMs = performance.now(), heapped = Math.max(cumulus.density(at, (cloud?.baseFt ?? 0) * M_PER_FT), ...above.map(l => l.cumulus.density(at, (l.cloud?.baseFt ?? 0) * M_PER_FT)));
    puffMurk += (heapped - puffMurk) * (1 - Math.exp(-Math.min(0.25, (nowMs - puffMurkAt) / 1000) / 0.45));
    puffMurkAt = nowMs;
    let visible = Math.min(visibilityInCloud(cloud, altFt, clearSm), ...above.map(l => visibilityInCloud(l.cloud, altFt, clearSm)), clearSm * Math.pow(0.08 / clearSm, puffMurk * 0.95));
    // Inside cloud there are large pockets of denser and thinner murk (murkPockets): the view thickens and thins as the aircraft flies through them.
    const pocket = murkPockets(at.x, at.y, at.z);
    if (visible < clearSm) visible = Math.min(clearSm, visible * (1 + (0.5 - pocket) * 0.8));
    const far = visible * 1609;
    const fog = scene.fog as THREE.Fog;
    fog.near = Math.min(4500, far * 0.1);
    fog.far = Math.min(58000, far);
    // Inside cloud everything turns grey-white.
    const thick = visible < clearSm ? Math.min(1, Math.log(clearSm / visible) / Math.log(clearSm / 0.3)) : 0;
    // The murk inside a layer is darker near its base, brighter near its top, and patchy.
    const murkLight = layers.reduce((product, c) => product * murkBrightness(c, altFt, performance.now() / 1000), 1);
    const pocketLight = 1 + (0.5 - pocket) * 0.32 * thick;
    const grey = new THREE.Color('#c9ced4').multiplyScalar(Math.max(daylight, 0.1) * (1 + (murkLight - 1) * thick) * pocketLight);
    // How far under an overcast the aircraft is: 1 below the tops, easing to 0 over the top few hundred feet on the way out.
    const under = Math.max(0, ...layers.map(c => underCloud(c, altFt)));
    // How far up its layer the aircraft is: the murk glows where the sun shows through the thinner top.
    const within = layers.find(c => c.cover >= 0.9 && altFt >= c.baseFt && altFt <= c.topFt && c.topFt > c.baseFt);
    air.murkGlow.value = within ? thick * (0.3 + 0.7 * ((altFt - within.baseFt) / (within.topFt - within.baseFt)) ** 1.3) : 0;
    air.dull.value = Math.max(thick, under, visibilityDull);
    cameraAltM = at.y;
    lut.update(cameraAltM);
    const sky = lut.supported ? lut.colours() : null;
    if (sky) {
      // The physical sky: haze is already in its colours, so only cloud and murk grey it.
      const murk = Math.max(thick, under);
      air.skyDull.value = murk;
      air.skyGap.value = (1 - Math.max(0, Math.min(1, (sunElevation - 2) / 8))) * under * (1 - thick);
      air.horizon.value.copy(sky.horizon).lerp(grey, Math.max(thick, 0.8 * under));
      air.zenith.value.copy(sky.zenith).lerp(air.horizon.value, Math.max(thick, 0.85 * under));
      // Ice fog, inversion haze and the murk inside cloud, which the baked table does not hold.
      const layer = airState.layer, inCloud = visible < clearSm ? 3.912 / (visible * 1609) - 3.912 / (clearSm * 1609) : 0;
      AERIAL.aerLayer.value.set(layer?.k ?? 0, layer?.tailM ?? 100, layer?.topM ?? 0, Math.max(0, inCloud));
      const warm = layer?.warmth ?? 1;
      // (Inside cloud the light is the cloud's own plain grey, whatever warm haze lies below.)
      const warmth = warm + (1 - warm) * Math.max(thick, 0.8 * under);
      AERIAL.aerTint.value.copy(air.horizon.value).multiply(new THREE.Color(1, 0.6 + 0.4 * warmth, 0.3 + 0.7 * warmth));
    } else {
      air.skyDull.value = air.dull.value;
      air.horizon.value.copy(skyColour).lerp(new THREE.Color('#ffffff'), 0.22 * daylight).lerp(grey, Math.max(thick, 0.8 * under, visibilityDull));
      air.zenith.value.copy(skyColour).multiply(new THREE.Color(0.45, 0.65, 0.95)).lerp(air.horizon.value, Math.max(thick, 0.85 * under, visibilityDull));
    }
    // In cloud or under an overcast there is no direct sun: the aircraft is lit evenly and more dimly, not as in open sun.
    const dull = air.dull.value;
    sun.intensity = lighting.sun * sunlight(dull) * (0.2 + 0.8 * sunReached);
    hemisphere.intensity = lighting.hemisphere * skylight(dull, thick);
    model.murk(Math.round(thick * 0.5 * 20) / 20);
    cloudThick = thick;
    // The paint reflects the grey of the cloud, not the blue sky it was last drawn for.
    if (Math.abs(dull - reflectedDull) > 0.1) {
      reflectedDull = dull;
      reflections.update((envMap.userData.snow as number | undefined) ?? 0);
    }
    fog.color.copy(air.horizon.value);
    // Wisps of cloud belong inside a layer: falling snow below one veils the distance, but does not put grey wisps over the lamps beside the aircraft.
    mist.update(camera.position, within ? thick : 0, fog.color, fog.far);
    (scene.background as THREE.Color).copy(fog.color);
    cumulus.update(at, (cloud?.baseFt ?? 0) * M_PER_FT);
    above.forEach(l => l.cumulus.update(at, (l.cloud?.baseFt ?? 0) * M_PER_FT));
    // Heads standing up through the main deck, only while the aircraft is above it (and clear of its top, so that none is flown through).
    const topM = (cloud?.topFt ?? 0) * M_PER_FT;
    poke.set(poking && cloud && cloud.cover >= 0.9 && at.y > topM + 150 ? 0.3 : 0);
    poke.update(at, topM - 90);
    // A sheet lies at the base or the top, whichever faces the aircraft. It melts away as the aircraft comes to it and takes the murk's colour, so that
    // nothing is swapped when the aircraft enters or leaves (and which face it lies at is decided where it is invisible).
    for (const [sheet, c] of [[deck, cloud], ...above.map(l => [l.deck, l.cloud] as const)] as const) {
      const altM = altFt * M_PER_FT, base = (c?.baseFt ?? 0) * M_PER_FT, top = (c?.topFt ?? 0) * M_PER_FT, face = altM > (base + top) / 2 ? top : base;
      const shown = c && c.cover >= 0.9 ? sheetShown(altM - face, thick) : 0;
      sheet.visible = shown > 0.004;
      if (!sheet.visible) continue;
      sheet.setCover(c!.cover);
      sheet.setShown(shown, thick);
      sheet.position.set(at.x, face, at.z);
    }
  }

  let lastSun = 30, kp = DEFAULT_KP, northLat = 64.8, skyLoading = false;
  /** Turns the stars and the Milky Way to the date, hour and place. */
  function turnSky(when: Date) {
    const m = skyMatrix(when, 64.815, -147.856);
    const [a, b, c, d, e, f, g, h, i] = m;
    air.skyTurn.value.set(a, d, g, b, e, h, c, f, i); // The scene's axes back to the equatorial ones: the transpose.
    air.skyPole.value.set(c, f, i);
    if (stars) (stars.material as THREE.ShaderMaterial).uniforms.turn.value.set(a, b, c, d, e, f, g, h, i);
  }
  let stars: THREE.Points | null = null, lastWhen = new Date();
  /** Fetches the catalogue, Milky Way and Moon pictures the first time the sky is dark enough to need them: about 150 KB. */
  function loadSky() {
    if (skyLoading) return;
    skyLoading = true;
    const base = import.meta.env.BASE_URL + 'data/sky/';
    fetch(base + 'stars.bin').then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status))))).then(data => {
      // Faint made-up stars (thickest along the Milky Way) add the grain of the real sky: fewer on the Low tier.
      stars = createStars(air, readStars(data), faintStars(air.skyDetail.value > 0.5 ? 30000 : 5000));
      dome.add(stars);
      turnSky(lastWhen);
    }).catch(e => console.warn('No star catalogue: the sky stays plain', e));
    const loader = new THREE.TextureLoader();
    const picture = (name: string, done: (t: THREE.Texture) => void) => loader.load(base + name, t => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.wrapS = THREE.RepeatWrapping;
      done(t);
    }, undefined, () => console.warn('No ' + name));
    picture('moon.jpg', t => { air.moonMap.value = t; air.moonMapOn.value = 1; });
    if (air.skyDetail.value > 0.5) picture('milkyway.jpg', t => { air.milkyWay.value = t; air.milkyOn.value = 1; });
  }
  /** The northern lights follow the real Kp (or the default) and the latitude; they show only in a dark sky, and cloud hides them. */
  let moonLitNow = 0, moonElevationNow = -90;
  /** The ground's night cast from the moon and the aurora as they are now (nightGround.ts). */
  function setNightCast() {
    const [r, g, b] = nightCast(moonLitNow * Math.max(0, Math.min(1, Math.sin((moonElevationNow * Math.PI) / 180) * 1.6)), air.aurora.value);
    air.nightCast.value.set(r, g, b);
  }
  function showAurora() {
    const night = Math.max(0, Math.min(1, (-lastSun - 7) / 7));
    const show = auroraFor(kp, northLat);
    air.auroraAt.value.x = show.arcKm;
    air.auroraAt.value.z = show.spread;
    air.auroraStyle.value.set(fieldLean(northLat), show.activity, show.lowKm, show.lowGain);
    // A bright moon washes out some of it; cloud hides it.
    air.aurora.value = night * (1 - (cloud?.cover ?? 0)) * show.strength * 0.8 * moonWash(moonLitNow, moonElevationNow);
    setNightCast();
  }
  /** Sets the planetary Kp index (0 to 9), the latitude of the aircraft and the magnetic declination (east positive), for the northern lights. */
  function setAurora(newKp: number, latitude: number, declinationDeg: number) {
    air.auroraAt.value.y = (declinationDeg * Math.PI) / 180;
    if (newKp === kp && Math.abs(latitude - northLat) < 0.1) return;
    kp = newKp;
    northLat = latitude;
    showAurora();
    air.snowLine.value = snowlineAt(lastWhen, northLat);
  }

  /** Sky colour, ground brightness, visibility in statute miles, snow and where the sun is. */
  function setConditions({ sky, ground }: { sky: [number, number, number]; ground: number }, visibilitySm: number, snow: number,
    sunAt: { elevation: number; azimuth: number }, moon: Moon, veil: { seed: [number, number]; cover: number } = { seed: [0, 0], cover: 0.6 },
    weatherAir: { kind: AirKind; tempC: number } = { kind: 'auto', tempC: 10 },
    when: Date = new Date()) {
    // Stars show as the sky darkens; the moon's glare takes some of them.
    const dusk = Math.max(0, Math.min(1, (0.35 - ground) / 0.27));
    air.starShow.value = dusk * dusk * (3 - 2 * dusk);
    lastWhen = when;
    air.snowLine.value = snowlineAt(when, northLat);
    turnSky(when);
    lastSun = sunAt.elevation;
    if (sunAt.elevation < 2 || moon.elevation > -2) loadSky();
    air.veilSeed.value.set(veil.seed[0], veil.seed[1]);
    air.veilCover.value = veil.cover;
    const towards = (az: number, el: number) => new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az));
    air.moonDir.value.copy(towards((moon.azimuth * Math.PI) / 180, (moon.elevation * Math.PI) / 180));
    air.moonLit.value = moon.lit;
    air.moonPhase.value = moon.forced ? moon.lit : -1;
    moonLitNow = moon.lit;
    moonElevationNow = moon.elevation;
    // The night sky's floor (the dome's, and the haze far land melts into): faint blue, lifted by a moon that is up.
    const moonSky = 1 + 3.2 * moon.lit * Math.max(0, Math.sin((moon.elevation * Math.PI) / 180));
    air.nightSky.value.set(0.0026 * moonSky, 0.0040 * moonSky, 0.0112 * moonSky);
    // A high bright moon on snow is light enough to see the country by.
    if (sunAt.elevation < -6) ground += 0.09 * moon.lit * Math.max(0, Math.min(1, moon.elevation / 30)) * (0.4 + 0.6 * snow);
    skyColour = new THREE.Color().setRGB(sky[0] / 255, sky[1] / 255, sky[2] / 255, THREE.SRGBColorSpace);
    clearSm = visibilitySm;
    daylight = ground;
    visibilityDull = visibilitySm >= 10 ? 0 : visibilitySm >= 3 ? 0.4 : 0.8;
    // The physical air: haze, smoke and ice fog from the visibility, the kind of weather and the cold.
    airState = airFor(visibilitySm, weatherAir.kind, weatherAir.tempC);
    if (weatherAir.kind === 'smoke') visibilityDull = Math.max(visibilityDull, 0.5);
    if (airState.layer) visibilityDull = Math.max(visibilityDull, 0.4);
    // Far ranges stand above the haze only in clear air: with under about 20 miles of sight, in smoke or in ice fog they take the full haze.
    AERIAL.aerCam.value.x = weatherAir.kind === 'smoke' || airState.layer ? 0 : alpineClear(visibilitySm);
    lut.setAir(airState, snow);
    lut.setSun(sunAt.elevation);
    const band = earthShadowBand(sunAt.elevation);
    air.twilightBand.value.set(band.strength, band.radius);
    lut.update(cameraAltM);
    const baked = lut.supported ? lut.colours() : null;
    bake.refresh();
    sunElevation = sunAt.elevation;
    lightClouds();
    const el = (sunAt.elevation * Math.PI) / 180, az = (sunAt.azimuth * Math.PI) / 180;
    air.sunDir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az));
    // Orange when low, nearly white when high.
    const high = Math.max(0, Math.min(1, sunAt.elevation / 25));
    if (baked) {
      // Physical: the sun's light less what the air takes out of each colour, so smoke turns it red.
      air.sunColor.value.copy(baked.sun);
      air.sunDisc.value = 0.25 + 0.75 * hazeShare(sunAt.elevation, cameraAltM, airState.params);
    } else air.sunColor.value.set('#ff8a3c').lerp(new THREE.Color('#fff6e8'), high);
    air.daylight.value = ground;
    showAurora();
    terrain.setSnow(snow);
    snowLying = snow;
    landmarks.setSnow(snow);
    plumes.setBrightness(ground);
    bridges.setBrightness(ground);
    terrain.setBrightness(ground);
    buildings.setConditions(ground, snow);
    campus.setConditions(ground, snow);
    fieldFai.setConditions(ground, snow);
    gates.setConditions(ground, snow);
    runways.setBrightness(ground);
    runways.setSnow(snow);
    airfields.setSnow(snow);
    landmarks.setBrightness(ground);
    airfields.setBrightness(ground);
    lighting = { hemisphere: 1.7 * Math.max(ground, 0.25), sun: sunAt.elevation > 0 ? 2.3 * ground : 0 };
    sun.color.copy(air.sunColor.value);
    envMap.userData.snow = snow;
    reflections.update(snow);
    dark = Math.max(0, Math.min(1, (0.6 - ground) * 2));
    night();
  }

  /** The air at the field, °C, and how dusty and buggy the season is (0 to 1): what the windscreen weather starts from. */
  let glassHeld: Partial<Windscreen> = {};
  function setWindscreenAir(tempC: number, dirt: number) {
    fieldTempC = tempC;
    windscreenDirt = dirt;
  }
  /** A link can hold the windscreen's weather as it is, to look at it. */
  const holdWindscreen = (state: Partial<Windscreen>) => { glassHeld = state; };
  /** A link can hold the pavement wet (0 to 1) or icy, to look at it. */
  /** The pavement as the brakes meet it: the film of water, puddles and ice showing now, and the snow lying (see sim/brakes.ts). */
  const surface = () => { const w = wetness.effective; return { film: w.film, puddle: w.puddle, ice: w.ice, snow: snowLying }; };
  const holdWetness = (film: number | null, ice = 0) => wetness.hold(film === null && !ice ? null : { film: film ?? 1, puddle: film ?? 1, ice });

  /** Trades sharpness for speed on slower computers. */
  let fullRatio = 1, scale = 1;
  /** What is drawn: the picture's size in pixels, the pixels per CSS pixel and the share of full resolution shed. */
  const resolution = () => {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    return { width: size.x, height: size.y, ratio: renderer.getPixelRatio(), scale, post: post.enabled, software, card: cardName };
  };
  /** Draws at this share of full resolution. */
  function setScale(value: number) {
    scale = value;
    renderer.setPixelRatio(fullRatio * scale);
  }
  /**
   * The cheap things the frame-rate watch sheds before it lowers resolution (quality.ts `maxShed`): 1 halves the shadow
   * maps, 2 also thins the trees (no rebuild: the budgets are read each frame), 3 also drops the glow pass and shortens
   * the lamp reflections. Taken back in reverse order when the computer has room again.
   */
  let shedLevel = 0;
  function applyShadowSize() {
    const half = shedLevel >= 1 ? 0.5 : 1;
    const size = DETAIL[tierName].shadowSize * half;
    sceneryShadows.enabled = sun.castShadow = size > 0;
    if (size > 0 && sun.shadow.mapSize.x !== size) {
      // A new size needs a new map; the old one is let go.
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      sun.shadow.mapSize.set(size, size);
    }
    sunShadow.resolution = (tierName === 'high' ? 2048 : 1024) * half;
  }
  const lean = (on: boolean) => { post.lean = on; streakTier = on && tierName !== 'low' ? 'medium' : tierName; };
  function setShed(level: number) {
    if (level === shedLevel) return;
    shedLevel = level;
    terrain.setDetail(shedDetail(DETAIL[tierName], level));
    applyShadowSize();
    lean(level >= 3);
  }
  /** `light`: a phone or small tablet, which draws fewer pixels (software drawing always does). */
  let tierName: keyof typeof DETAIL = options.tier ?? 'normal', lightDevice = false;
  /** The screen's pixel ratio changed (browser zoom, or the window moved to another display): draw at the new sharpness. */
  function syncRatio() {
    const ratio = ratioFor(tierName, devicePixelRatio, lightDevice || software);
    if (ratio !== fullRatio) {
      fullRatio = ratio;
      setScale(scale);
    }
  }
  function setQuality(name: keyof typeof DETAIL, light = false) {
    tierName = name;
    lightDevice = light;
    terrain.setDetail(shedDetail(DETAIL[name], shedLevel));
    buildings.setLite(name === 'low');
    streets.setPools(name !== 'low');
    traffic.setLite(name === 'low');
    airfields.setLite(name === 'low');
    gates.setLite(name === 'low');
    fieldFai.setLite(name === 'low');
    scenery = DETAIL[name].scenery;
    towns = DETAIL[name].towns;
    applyShadowSize();
    // The Low tier keeps the cheap linear fog; the sky itself is baked and costs less than the gradient's cloud noise did.
    // The weather layer over the windscreen costs a window's worth of fill: not on Low.
    windowLayer = name !== 'low';
    quality = name;
    wetness.setTier(name);
    grass.setTier(name);
    nightLights.setTier(name);
    setLowDetail(name === 'low');
    setTextureCap(TEXTURE_CAP[name]);
    model.setEffects(windowLayer);
    lut.setAerial(name !== 'low');
    fullClouds = name !== 'low';
    poking = name === 'high';
    sunShadow.enabled = name !== 'low' && !software;
    post.enabled = name === 'high' && !software && options.floatTargets !== false;
    // Through post.ts the scene is drawn as linear light and encoded afterwards, so fogged materials must not decode it as sRGB.
    AERIAL.aerLinear.value = post.enabled ? 1 : 0;
    applyShadowSize();
    lean(shedLevel >= 3);
    lightClouds();
    air.skyDetail.value = name === 'low' ? 0 : 1;
    fullRatio = ratioFor(name, devicePixelRatio, light || software);
    setScale(scale);
  }

  /** Where a point in the cockpit shows on screen, in CSS pixels. */
  const project = (at: [number, number, number], radius: number) => {
    if (!model.cockpit.visible || deckSeen) return null;
    const p = model.cockpit.localToWorld(new THREE.Vector3(...at)).applyMatrix4(camera.matrixWorldInverse);
    if (p.z > -0.1) return null;
    const far = -p.z, h = canvas.clientHeight;
    p.applyMatrix4(camera.projectionMatrix);
    return { x: ((p.x + 1) / 2) * canvas.clientWidth, y: ((1 - p.y) / 2) * h, radius: (radius * camera.projectionMatrix.elements[5] * h) / 2 / far };
  };

  /** Every list of buildings so far: the town mask and the trees' keep-out are made from all of them. */
  const town: Building[] = [];
  const loadBuildings = (measured: Building[]) => {
    const list = withGuessedHeights(measured);
    buildings.load(list.filter(b => !withinAny(faiList, b[0], b[1]) && !withinAny(fieldList, b[0], b[1]) && !largelyWithin(gateList, b) && !nearCampus(campusList, b[0], b[1])));
    for (const b of list) town.push(b);
    terrain.setTown(town);
  };
  /** Files still on their way count as scenery that is not ready. */
  let expected = 0;
  const expect = async (load: Promise<unknown>) => {
    expected++;
    try { await load; } finally { expected--; }
  };
  const loadWater = (data: Water) => {
    terrain.setWater(data);
    // The Fairbanks float pond: the outline round the middle of its water lane.
    const lane = airports.find(a => a.id === 'FAI')?.runways.find(r => r.ends[0].id.endsWith('W'));
    if (!lane) return;
    const lat = (lane.ends[0].lat + lane.ends[1].lat) / 2, lon = (lane.ends[0].lon + lane.ends[1].lon) / 2;
    const pond = data.find(([ring]) => {
      let odd = false;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        if (ring[i] > lat !== ring[j] > lat && lon < ((ring[j + 1] - ring[i + 1]) * (lat - ring[i])) / (ring[j] - ring[i]) + ring[i + 1]) odd = !odd;
      }
      return odd;
    });
    if (pond) airfields.setPond(pond[0]);
  };
  /** The outlines of pavement the ground is sunk under (and where no trees stand): the map's aprons, then the stand pads at the gates. */
  let apronRings: [number, number][][] = [], padRings: [number, number][][] = [], taxiLines: { points: [number, number][]; widthM: number }[] = [];
  /** The airports' land for the ground shader: every runway, the map's taxiways (a typical width) and the aprons and pads. */
  const sendAirZone = () => terrain.setAirfield({
    lines: [...strips.map(r => ({ points: [[r.a.lat, r.a.lon], [r.b.lat, r.b.lon]] as [number, number][], widthM: r.widthFt * 0.3048 })), ...taxiLines],
    rings: [...apronRings, ...padRings],
  });
  const loadAeroway = (data: Aeroway) => {
    airfields.load(data);
    apronRings = data.aprons.map(a => a[1]);
    taxiLines = data.taxiways.map(([loose, points]) => ({ points, widthM: loose ? 9 : 16 }));
    terrain.setPaved([...apronRings, ...padRings]);
    sendAirZone();
  };
  // Roads come in several files (the main ones, then tracks and unclassified roads, then a city's service roads and parking lots); each adds to the rest.
  let roadList: Road[] = [], lotList: Lot[] = [];
  const loadRoads = (data: RoadData, extra = false) => {
    const fresh = decodeRoads(data);
    // The main file has the divided roads, whose carriageways get their own lane lines.
    if (!extra) markDivided(fresh);
    // Only the main file has the roads that are lit.
    if (!extra) streets.load(fresh);
    roadList = roadList.concat(fresh);
    traffic.load(roadList);
    terrain.setRoads(roadList);
  };
  /** A city's file: its service roads and parking lots. */
  const loadCity = (data: { roads: RoadData; lots: number[][] }) => {
    lotList = lotList.concat(decodeLots(data.lots));
    traffic.loadLots(lotList);
    terrain.setLots(lotList);
    loadRoads(data.roads, true);
  };

  /** How much scenery is still loading. */
  const busy = () => expected + terrain.pending + (towns ? buildings.waiting + campus.waiting + airfields.waiting : 0) + (model.ready ? 0 : 1);
  /** The same count in the parts the loading screen names: terrain tiles, the aircraft's model, and the rest of the scenery. */
  const loadState = () => ({ terrain: terrain.pending, aircraft: model.ready, scenery: expected + (towns ? buildings.waiting + campus.waiting + airfields.waiting : 0) });

  /** Draws the flat instrument canvas onto the cockpit's instruments. */
  const instruments = (panel: HTMLCanvasElement, figures: string[]) => model.instruments(panel, figures);

  /** What the last frame cost to draw, and how much sits in graphics memory (to see a leak: these should stay level across aircraft swaps). */
  const cost = () => {
    const t = terrain.trees();
    const pictures = textureUse(texture => renderer.properties.has(texture));
    return `${renderer.info.render.calls} draws, ${Math.round(renderer.info.render.triangles / 1000)}k triangles, ${renderer.info.memory.geometries} geometries, ${renderer.info.memory.textures} textures (aircraft ${pictures.count}, about ${Math.round(pictures.megabytes)} MB), `
      + `trees ${t.near} near ${t.shadow} shadow ${t.far} far ${t.ring} ring (${t.slots} slots), ${submit.toFixed(1)} ms to submit, ${airfields.kits} field kits`;
  };

  /** The dimmer of the flight deck's lights at night: 0 off, 1 the usual, up to 1.5. */
  const setDeckLights = (level: number) => {
    flightDeck.level = Math.max(0, Math.min(1.5, level));
    night();
  };

  /** The Cessna's dome and map lights at night: on or off (the player's switch). */
  const setCabinLamps = (on: boolean) => {
    cabinLampsOn = on;
    night();
  };

  /** The player's width setting (degrees across on 16:9), or null for the aircraft's own. */
  const setFov = (deg: number | null) => { fovSetting = deg; sized = ''; };
  /** The cockpit's usual vertical field of view at this moment, degrees: what a lens of 1 shows. */
  const cockpitFov = () => viewFov('cockpit', camera.aspect);
  return { setDrawing, warm, project, cost, setDeckLights, setCabinLamps, setFov, loadState, cockpitFov, aircraftFov: () => model.fov, traffic: () => pattern.traffic, instruments, busy, loadBuildings, expect, loadCampus: (list: CampusBuilding[]) => {
    campusList = list;
    campus.load(list);
  }, loadCampusParks: (list: CampusPark[]) => campus.loadParks(list), loadFai: (list: FaiBuilding[]) => {
    faiList = list;
    fieldFai.load(list);
  }, loadGates: (file: GatesFile) => {
    gates.load(file);
    // The map has only scraps of the airline ramp at Anchorage: pave the stands so that no ground shows through.
    if (file.ANC && typeof file.ANC !== 'string') {
      const pads = [...file.ANC.gates.map(g => gatePad(g.bridge, g.head)), ...file.ANC.bare.map(b => barePad(b.at))];
      airfields.addAprons(pads);
      // Where a concourse bends the pads fan apart: what lies between them is paved too.
      const infill = infillPads(pads);
      airfields.addAprons(infill, INFILL);
      padRings = [...pads, ...infill];
      terrain.setPaved([...apronRings, ...padRings]);
      sendAirZone();
    }
    gateList = gates.outlines().filter((_, i) => i >= 0).map(o => ({ kind: 'terminal', ring: o.ring, box: [0, 0, 0, 0, 0] }));
  }, loadFields: (data: { fields: { id: string; buildings: FaiBuilding[]; fuel?: [number, number, number][]; tanks?: [number, number, number][] }[] }) => {
    // The concourses and terminals drawn at the gates replace any box the map has under or against them.
    const clash = (b: FaiBuilding) => withinAny(gateList, b.box[0], b.box[1]) || b.ring.some(([lat, lon]) => withinAny(gateList, lat, lon));
    data = { fields: data.fields.map(f => ({ ...f, buildings: f.buildings.filter(b => !clash(b)) })) };
    fieldList = data.fields.flatMap(f => f.buildings);
    airfields.setOccupied([...fieldList.map((b): [number, number] => [b.box[0], b.box[1]]), ...data.fields.flatMap(f => (f.fuel ?? []).map((p): [number, number] => [p[0], p[1]]))]);
    fieldFai.loadFields(data.fields, airports.flatMap(ap => ap.runways.filter(r => !r.ends[0].id.endsWith('W')).map((r): [LatLon, LatLon] => [r.ends[0], r.ends[1]])));
  }, setWindscreenAir, holdWindscreen, holdWetness, surface, loadWater, loadAeroway, loadRoads, loadCity, loadLandmarks: (data: LandmarkData) => landmarks.load(data), setQuality, setScale, setShed, resolution, syncRatio, setClouds, setConditions, setAutumn: terrain.setAutumn, setWind: (from: number, kts: number) => {
    airfields.setWind(from, kts);
    plumes.setWind(from, kts);
    pattern.setWind(from, kts);
    // The water reads the wind it is blown by: toward, not from, in the scene's axes (x east, z south).
    const toward = ((from + 180) * Math.PI) / 180, ms = kts * 0.5144;
    air.wind.value.set(Math.sin(toward) * ms, -Math.cos(toward) * ms);
  }, setAurora, setOrigin, setAircraft, render, cockpit: () => model, heightAt: terrain.heightAt, onWater: terrain.onWater, heightReady: terrain.heightReady, drawnHeightAt: terrain.drawnHeightAt, farHeightAt: terrain.farHeightAt, farHeightReady: terrain.farHeightReady, mapHeightAt: terrain.mapHeightAt };
}
