import * as THREE from 'three';
import { createAircraft, type AircraftId, type Motion } from './aircraft3d';
import { createAtmosphere, createReflections, createSkyDome } from './atmosphere';
import { bearingTrue, distanceNm, type LatLon } from './nav/geo';
import { createCumulus } from './clouds';
import { createAirfields, type Aeroway } from './terrain/airfield';
import { asphalt, createAirports } from './terrain/airport';
import { visibilityInCloud, type Cloud } from './sky';
import { createBuildings, type Building } from './terrain/buildings';
import { createCityLights, type StreetLights } from './terrain/citylights';
import { DETAIL } from './terrain/tiles';
import { createFlattener } from './terrain/flatten';
import { createShadows } from './terrain/shadows';
import { createTerrain } from './terrain/terrain';
import type { Water } from './terrain/water';

const M_PER_NM = 1852, M_PER_FT = 0.3048;

export interface Airport {
  id: string; name: string; elevFt: number;
  runways: { id: string; widthFt: number; ends: (LatLon & { id: string; elevFt: number | null })[] }[];
}

export type View = 'cockpit' | 'panel' | 'outside';

export function createScene(canvas: HTMLCanvasElement, airports: Airport[]) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, stencil: true });
  // Keeps bright paint and snow from burning out to flat white.
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc3e6');
  scene.fog = new THREE.Fog('#9cc3e6', 6000, 75000);
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 200000);

  // World axes in metres: x east, y up, z south, relative to the origin.
  let origin: LatLon = { lat: 64.815, lon: -147.856 };
  const local = (p: LatLon) => {
    const d = distanceNm(origin, p) * M_PER_NM, b = (bearingTrue(origin, p) * Math.PI) / 180;
    return new THREE.Vector3(d * Math.sin(b), 0, -d * Math.cos(b));
  };

  const strips = airports.flatMap(ap => ap.runways.map(r => {
    const [a, b] = r.ends.map(e => ({ lat: e.lat, lon: e.lon, elevFt: e.elevFt ?? ap.elevFt }));
    return { a, b, widthFt: r.widthFt };
  }));
  const air = createAtmosphere();
  const dome = createSkyDome(air);
  scene.add(dome);
  const reflections = createReflections(renderer, air);
  const envMap = reflections.update(0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const sceneryShadows = createShadows(air);
  const terrain = createTerrain(local, createFlattener(strips), renderer.capabilities.getMaxAnisotropy(), air, sceneryShadows);
  scene.add(terrain.group);

  const buildings = createBuildings(local, terrain.heightAt, sceneryShadows);
  scene.add(buildings.group);
  const streets = createCityLights(local, p => terrain.heightAt(p) ?? terrain.farHeightAt(p));
  scene.add(streets.group);
  let scenery = true;

  const tarmac = asphalt();
  const runways = createAirports(local, airports, tarmac, air);
  scene.add(runways.group);
  const airfields = createAirfields(local, terrain.heightAt, tarmac, envMap, sceneryShadows, air);
  scene.add(airfields.group);

  function setOrigin(at: LatLon) {
    origin = { lat: at.lat, lon: at.lon };
    terrain.clear();
    buildings.clear();
    streets.clear();
    airfields.clear();
    runways.build(origin);
    cumulus.clear();
  }

  let sized = '';
  function render(p: LatLon & { altFt: number; aglFt: number; pitch: number; roll: number; headingTrue: number }, view: View,
    motion: Motion, look: { yaw: number; pitch: number }) {
    const { clientWidth: w, clientHeight: h } = canvas;
    const size = `${w}x${h}@${renderer.getPixelRatio()}:${view}`;
    if (size !== sized) {
      sized = size;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // With the flat instrument panel showing, raise the horizon above it.
      if (view === 'cockpit') camera.clearViewOffset();
      else camera.setViewOffset(w, h, 0, h * 0.18, w, h);
      camera.updateProjectionMatrix();
    }
    const pos = local(p).setY(p.altFt * M_PER_FT);
    const rad = Math.PI / 180;
    camera.position.copy(pos);
    const attitude = new THREE.Euler(p.pitch * rad, -p.headingTrue * rad, -p.roll * rad, 'YXZ');
    const turned = new THREE.Quaternion().setFromEuler(attitude);
    const inside = view === 'cockpit';
    model.group.position.copy(pos);
    model.group.quaternion.copy(turned);
    model.group.visible = view === 'outside';
    model.cockpit.visible = inside;
    model.cockpit.position.copy(pos);
    model.cockpit.quaternion.copy(turned);
    if (view === 'outside') {
      // Dragging the view swings the camera round the aircraft.
      const h2 = p.headingTrue * rad + look.yaw, [back, up] = model.chase;
      camera.position.add(new THREE.Vector3(-back * Math.sin(h2), up + back * Math.sin(-look.pitch) * 0.8, back * Math.cos(h2)));
      camera.lookAt(pos);
    } else {
      const eye = inside ? new THREE.Vector3(...model.eye) : new THREE.Vector3(0, model.eye[1] + 0.4, -1.5);
      camera.position.add(eye.applyQuaternion(turned));
      const glance = new THREE.Euler(look.pitch - (inside ? model.down : 0), look.yaw, 0, 'YXZ');
      camera.quaternion.copy(turned).multiply(new THREE.Quaternion().setFromEuler(glance));
    }
    model.animate(motion, inside);
    weather(pos, p.altFt);
    dome.position.copy(camera.position);
    const reach = inside ? 1.8 : model.chase[0];
    const view3 = sun.shadow.camera;
    if (view3.right !== reach) {
      Object.assign(view3, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 6 });
      view3.updateProjectionMatrix();
    }
    sun.target.position.copy(pos);
    sun.position.copy(air.sunDir.value).multiplyScalar(reach * 3).add(pos);
    flood.position.copy(pos).add(new THREE.Vector3(model.eye[0], model.eye[1] + 0.15, model.eye[2] - 0.2).applyQuaternion(turned));
    // The landing light comes on after dark, low down.
    air.lamp.value = p.aglFt < 1500 ? dark : 0;
    air.lampPos.value.copy(pos);
    air.lampDir.value.set(0, -0.09, -1).normalize().applyQuaternion(turned);
    air.time.value = (performance.now() / 1000) % 1000;
    // The aircraft's shadow falls away from the sun.
    const ground = terrain.heightAt(p);
    const sunUp = air.sunDir.value.y;
    shadow.visible = ground !== null && sunUp > 0.08 && air.dull.value < 0.8 && p.aglFt < 3000;
    if (shadow.visible) {
      const drop = pos.y - ground!;
      shadow.position.set(pos.x - (air.sunDir.value.x / sunUp) * drop, ground! + 0.7, pos.z - (air.sunDir.value.z / sunUp) * drop);
      shadow.rotation.y = -p.headingTrue * rad;
    }
    sceneryShadows.update();
    terrain.update(p, p.aglFt * M_PER_FT);
    runways.update(camera.position);
    buildings.update(p, scenery);
    streets.update(p, dark, (scene.fog as THREE.Fog).far, renderer.getPixelRatio());
    airfields.update(p, scenery);
    renderer.render(scene, camera);
  }

  const hemisphere = new THREE.HemisphereLight('#ffffff', '#5c5e5e', 2.6);
  scene.add(hemisphere);
  const sun = new THREE.DirectionalLight('#ffffff', 1.2);
  sun.position.set(-1, 2, 1);
  scene.add(sun);
  const aircraftFor = createAircraft(envMap, () => { setAircraft(flying); night(); });
  let flying: AircraftId = 'c172';
  let model = aircraftFor(flying);
  scene.add(model.group, model.cockpit);
  // The sun casts the aircraft's own shadows, in the cockpit and on the wings.
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun.target);
  // A soft light over the instruments after dark.
  const flood = new THREE.PointLight('#ffd8b8', 0, 3, 1.5);
  scene.add(flood);
  let dark = 0;
  const night = () => { flood.intensity = dark * 0.22; model.dim(dark); };
  const shade = new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide,
    // Darken each pixel once, however many parts of the aircraft overlap there.
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  /** The aircraft pressed flat and painted dark. */
  function flattened() {
    const flat = model.group.clone(true);
    flat.visible = true;
    flat.position.set(0, 0, 0);
    flat.rotation.set(0, 0, 0);
    flat.traverse(o => { if (o instanceof THREE.Mesh) o.material = shade; });
    const holder = new THREE.Group();
    flat.scale.y = 0.001;
    holder.add(flat);
    return holder;
  }
  let shadow = flattened();
  scene.add(shadow);
  function setAircraft(id: AircraftId) {
    scene.remove(model.group, model.cockpit, shadow);
    flying = id;
    model = aircraftFor(id);
    shadow = flattened();
    scene.add(model.group, model.cockpit, shadow);
  }

  // A flat deck of cloud drawn at the base or top, whichever faces the aircraft.
  const puffs = document.createElement('canvas');
  puffs.width = puffs.height = 512;
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  deck.visible = false;
  scene.add(deck);
  const cumulus = createCumulus();
  scene.add(cumulus.group);
  let cloud: Cloud | null = null, clearSm = 50, daylight = 1;

  /** Paints soft blobs that repeat without seams; more cover leaves less sky between. */
  function paintDeck(cover: number) {
    const g = puffs.getContext('2d')!;
    g.clearRect(0, 0, 512, 512);
    if (cover >= 0.9) {
      g.fillStyle = 'rgba(225,230,236,0.96)';
      g.fillRect(0, 0, 512, 512);
    }
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < cover * 260; i++) {
      const x = random() * 512, y = random() * 512, r = 14 + random() * 34, shade = 215 + Math.floor(random() * 40);
      for (const dx of [-512, 0, 512]) {
        for (const dy of [-512, 0, 512]) {
          const soft = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
          soft.addColorStop(0, `rgba(${shade},${shade},${shade + 4},0.9)`);
          soft.addColorStop(1, `rgba(${shade},${shade},${shade + 4},0)`);
          g.fillStyle = soft;
          g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
        }
      }
    }
    const material = deck.material as THREE.MeshBasicMaterial;
    material.map?.dispose();
    material.map = new THREE.CanvasTexture(puffs);
    material.map.colorSpace = THREE.SRGBColorSpace;
    material.map.wrapS = material.map.wrapT = THREE.RepeatWrapping;
    material.map.repeat.set(16, 16);
    material.needsUpdate = true;
  }

  function setClouds(value: Cloud | null) {
    cloud = value;
    if (value && value.cover >= 0.9) paintDeck(value.cover);
    cumulus.set(value && value.cover < 0.9 ? value.cover : 0);
  }

  let skyColour = new THREE.Color('#9cc3e6'), visibilityDull = 0;
  function weather(at: THREE.Vector3, altFt: number) {
    const visible = visibilityInCloud(cloud, altFt, clearSm), far = visible * 1609;
    const fog = scene.fog as THREE.Fog;
    fog.near = Math.min(6000, far * 0.1);
    fog.far = Math.min(75000, far);
    // Inside cloud everything turns grey-white.
    const thick = visible < clearSm ? Math.min(1, Math.log(clearSm / visible) / Math.log(clearSm / 0.3)) : 0;
    const grey = new THREE.Color('#c9ced4').multiplyScalar(Math.max(daylight, 0.1));
    const under = !!cloud && cloud.cover >= 0.9 && altFt < cloud.topFt;
    air.dull.value = Math.max(thick, under ? 1 : 0, visibilityDull);
    air.horizon.value.copy(skyColour).lerp(new THREE.Color('#ffffff'), 0.22 * daylight).lerp(grey, Math.max(thick, under ? 0.8 : visibilityDull));
    air.zenith.value.copy(skyColour).multiply(new THREE.Color(0.45, 0.65, 0.95)).lerp(air.horizon.value, Math.max(thick, under ? 0.85 : visibilityDull));
    fog.color.copy(air.horizon.value);
    (scene.background as THREE.Color).copy(fog.color);
    // Broken cloud is drawn as separate heaps, overcast as a sheet.
    cumulus.update(at, (cloud?.baseFt ?? 0) * M_PER_FT, daylight);
    deck.visible = !!cloud && cloud.cover >= 0.9 && thick < 1;
    if (!cloud || cloud.cover < 0.9) return;
    const base = cloud.baseFt * M_PER_FT, top = cloud.topFt * M_PER_FT, material = deck.material as THREE.MeshBasicMaterial;
    const height = altFt * M_PER_FT > (base + top) / 2 && cloud.cover >= 0.9 ? top : base;
    deck.position.set(at.x, height, at.z);
    // Keep the puffs fixed over the ground as the deck follows the aircraft.
    material.map!.offset.set((at.x / 120000) * 16 % 1, (-at.z / 120000) * 16 % 1);
    material.color.setScalar(Math.max(daylight, 0.12));
  }

  /** Sky colour, ground brightness, visibility in statute miles, snow and where the sun is. */
  function setConditions({ sky, ground }: { sky: [number, number, number]; ground: number }, visibilitySm: number, snow: number,
    sunAt: { elevation: number; azimuth: number }) {
    skyColour = new THREE.Color().setRGB(sky[0] / 255, sky[1] / 255, sky[2] / 255, THREE.SRGBColorSpace);
    clearSm = visibilitySm;
    daylight = ground;
    visibilityDull = visibilitySm >= 10 ? 0 : visibilitySm >= 3 ? 0.4 : 0.8;
    const el = (sunAt.elevation * Math.PI) / 180, az = (sunAt.azimuth * Math.PI) / 180;
    air.sunDir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az));
    // Orange when low, nearly white when high.
    const high = Math.max(0, Math.min(1, sunAt.elevation / 25));
    air.sunColor.value.set('#ff8a3c').lerp(new THREE.Color('#fff6e8'), high);
    air.daylight.value = ground;
    air.aurora.value = Math.max(0, Math.min(1, (-sunAt.elevation - 7) / 7));
    terrain.setSnow(snow);
    terrain.setBrightness(ground);
    buildings.setConditions(ground, snow);
    runways.setBrightness(ground);
    airfields.setBrightness(ground);
    hemisphere.intensity = 1.7 * Math.max(ground, 0.25);
    sun.intensity = sunAt.elevation > 0 ? 2.3 * ground : 0;
    sun.color.copy(air.sunColor.value);
    envMap.userData.snow = snow;
    reflections.update(snow);
    dark = Math.max(0, Math.min(1, (0.6 - ground) * 2));
    night();
  }

  /** Trades sharpness for speed on slower computers. */
  function setQuality(name: keyof typeof DETAIL) {
    terrain.setDetail(DETAIL[name]);
    scenery = DETAIL[name].scenery;
    sceneryShadows.enabled = sun.castShadow = name !== 'low';
    renderer.setPixelRatio(name === 'low' ? DETAIL.low.pixelRatio : Math.min(DETAIL[name].pixelRatio, devicePixelRatio));
  }

  /** Where a point in the cockpit shows on screen, in CSS pixels. */
  const project = (at: [number, number, number], radius: number) => {
    if (!model.cockpit.visible) return null;
    const p = model.cockpit.localToWorld(new THREE.Vector3(...at)).applyMatrix4(camera.matrixWorldInverse);
    if (p.z > -0.1) return null;
    const far = -p.z, h = canvas.clientHeight;
    p.applyMatrix4(camera.projectionMatrix);
    return { x: ((p.x + 1) / 2) * canvas.clientWidth, y: ((1 - p.y) / 2) * h, radius: (radius * camera.projectionMatrix.elements[5] * h) / 2 / far };
  };

  const loadBuildings = (list: Building[]) => buildings.load(list);
  const loadWater = (data: Water) => terrain.setWater(data);
  const loadAeroway = (data: Aeroway) => airfields.load(data);
  const loadStreets = (data: StreetLights) => streets.load(data);

  /** How much scenery is still loading. */
  const busy = () => terrain.pending + (scenery ? buildings.waiting + airfields.waiting : 0) + (model.ready ? 0 : 1);

  /** Draws the flat instrument canvas onto the cockpit's instruments. */
  const instruments = (panel: HTMLCanvasElement, figures: string[]) => model.instruments(panel, figures);

  /** What the last frame cost to draw. */
  const cost = () => `${renderer.info.render.calls} draws, ${Math.round(renderer.info.render.triangles / 1000)}k triangles`;

  return { project, cost, instruments, busy, loadBuildings, loadWater, loadAeroway, loadStreets, setQuality, setClouds, setConditions, setOrigin, setAircraft, render, heightAt: terrain.heightAt, farHeightAt: terrain.farHeightAt };
}
