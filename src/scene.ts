import * as THREE from 'three';
import { bearingTrue, distanceNm, type LatLon } from './nav/geo';
import { createModels } from './models';
import { visibilityInCloud, type Cloud } from './sky';
import { createBuildings, type Building } from './terrain/buildings';
import { DETAIL } from './terrain/tiles';
import { createFlattener } from './terrain/flatten';
import { createTerrain } from './terrain/terrain';

const M_PER_NM = 1852, M_PER_FT = 0.3048;

export interface Airport {
  id: string; name: string; elevFt: number;
  runways: { id: string; widthFt: number; ends: (LatLon & { id: string; elevFt: number | null })[] }[];
}

export function createScene(canvas: HTMLCanvasElement, airports: Airport[]) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc3e6');
  scene.fog = new THREE.Fog('#9cc3e6', 6000, 75000);
  const camera = new THREE.PerspectiveCamera(70, 1, 1, 200000);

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
  const terrain = createTerrain(local, createFlattener(strips), renderer.capabilities.getMaxAnisotropy());
  scene.add(terrain.group);

  const buildings = createBuildings(local, terrain.heightAt);
  scene.add(buildings.group);
  let scenery = true;

  const runways = new THREE.Group();
  scene.add(runways);
  const paint = new THREE.MeshBasicMaterial({ color: '#3b3d40', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
  const stripe = new THREE.MeshBasicMaterial({ color: '#e8e8e8', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8 });
  /** A painted rectangle from a to b, following their heights. */
  function strip(a: THREE.Vector3, b: THREE.Vector3, width: number, lift: number, material: THREE.Material) {
    const side = new THREE.Vector3(b.z - a.z, 0, a.x - b.x).normalize().multiplyScalar(width / 2);
    const corners = [a.clone().sub(side), a.clone().add(side), b.clone().sub(side), b.clone().add(side)];
    corners.forEach(c => (c.y += lift));
    const geometry = new THREE.BufferGeometry().setFromPoints(corners);
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    runways.add(new THREE.Mesh(geometry, material));
  }

  function setOrigin(at: LatLon) {
    origin = { lat: at.lat, lon: at.lon };
    terrain.clear();
    buildings.clear();
    runways.children.forEach(m => (m as THREE.Mesh).geometry.dispose());
    runways.clear();
    for (const ap of airports) {
      if (distanceNm(origin, ap.runways[0].ends[0]) > 40) continue;
      for (const r of ap.runways) {
        const [a, b] = r.ends.map(e => local(e).setY((e.elevFt ?? ap.elevFt) * M_PER_FT));
        strip(a, b, r.widthFt * M_PER_FT, 0.4, paint);
        const count = Math.floor((a.distanceTo(b) - 120) / 60);
        for (let i = 0; i < count; i++) {
          const from = (60 + i * 60) / a.distanceTo(b), to = from + 30 / a.distanceTo(b);
          strip(a.clone().lerp(b, from), a.clone().lerp(b, to), 0.9, 0.6, stripe);
        }
      }
    }
  }

  function render(p: LatLon & { altFt: number; aglFt: number; pitch: number; roll: number; headingTrue: number; gearPos: number }, chase: boolean,
    surfaces: { aileron: number; elevator: number; rudder: number; flaps: number }) {
    const { clientWidth: w, clientHeight: h } = canvas;
    const ratio = renderer.getPixelRatio();
    if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Raise the horizon so the instrument panel does not cover it.
      camera.setViewOffset(w, h, 0, h * 0.18, w, h);
    }
    const pos = local(p).setY(p.altFt * M_PER_FT);
    const rad = Math.PI / 180;
    camera.position.copy(pos);
    camera.rotation.set(p.pitch * rad, -p.headingTrue * rad, -p.roll * rad, 'YXZ');
    const attitude = new THREE.Euler(p.pitch * rad, -p.headingTrue * rad, -p.roll * rad, 'YXZ');
    if (chase) {
      const h2 = p.headingTrue * rad, [back, up] = model.chase;
      camera.position.add(new THREE.Vector3(-back * Math.sin(h2), up, back * Math.cos(h2)));
      // Look below the aircraft so it sits above the instrument panel.
      camera.lookAt(pos.x, pos.y - back * 0.22, pos.z);
    } else {
      const [forward, up] = model.eye;
      camera.position.add(new THREE.Vector3(0, up, -forward).applyEuler(attitude));
    }
    model.group.position.copy(pos);
    model.group.rotation.copy(attitude);
    model.group.visible = chase;
    model.setGear(p.gearPos > 0.5);
    model.animate?.(surfaces);
    weather(pos, p.altFt);
    terrain.update(p, p.aglFt * M_PER_FT);
    buildings.update(p, scenery);
    renderer.render(scene, camera);
  }

  const hemisphere = new THREE.HemisphereLight('#ffffff', '#556655', 2.6);
  scene.add(hemisphere);
  const sun = new THREE.DirectionalLight('#ffffff', 1.2);
  sun.position.set(-1, 2, 1);
  scene.add(sun);
  const models = createModels();
  let model = models.c172;
  scene.add(model.group);
  function setAircraft(id: keyof typeof models) {
    scene.remove(model.group);
    model = models[id];
    scene.add(model.group);
  }

  // A flat deck of cloud drawn at the base or top, whichever faces the aircraft.
  const puffs = document.createElement('canvas');
  puffs.width = puffs.height = 512;
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  deck.visible = false;
  scene.add(deck);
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
    if (value) paintDeck(value.cover);
  }

  let skyColour = new THREE.Color('#9cc3e6');
  function weather(at: THREE.Vector3, altFt: number) {
    const visible = visibilityInCloud(cloud, altFt, clearSm), far = visible * 1609;
    const fog = scene.fog as THREE.Fog;
    fog.near = Math.min(6000, far * 0.1);
    fog.far = Math.min(75000, far);
    // Inside cloud everything turns grey-white.
    const thick = visible < clearSm ? Math.min(1, Math.log(clearSm / visible) / Math.log(clearSm / 0.3)) : 0;
    const colour = skyColour.clone().lerp(new THREE.Color('#c9ced4').multiplyScalar(Math.max(daylight, 0.1)), thick);
    (scene.background as THREE.Color).copy(colour);
    fog.color.copy(colour);
    deck.visible = !!cloud && thick < 1;
    if (!cloud) return;
    const base = cloud.baseFt * M_PER_FT, top = cloud.topFt * M_PER_FT, material = deck.material as THREE.MeshBasicMaterial;
    const height = altFt * M_PER_FT > (base + top) / 2 && cloud.cover >= 0.9 ? top : base;
    deck.position.set(at.x, height, at.z);
    // Keep the puffs fixed over the ground as the deck follows the aircraft.
    material.map!.offset.set((at.x / 120000) * 16 % 1, (-at.z / 120000) * 16 % 1);
    material.color.setScalar(Math.max(daylight, 0.12));
  }

  /** Sky colour, ground brightness, visibility in statute miles and how snowy the ground is. */
  function setConditions({ sky, ground }: { sky: [number, number, number]; ground: number }, visibilitySm: number, snow: number) {
    const colour = new THREE.Color().setRGB(sky[0] / 255, sky[1] / 255, sky[2] / 255, THREE.SRGBColorSpace);
    skyColour = colour;
    clearSm = visibilitySm;
    daylight = ground;
    terrain.setSnow(snow);
    terrain.setBrightness(ground);
    // Runway paint stays readable at night, as if lit.
    paint.color.set('#3b3d40').multiplyScalar(Math.max(ground, 0.3));
    stripe.color.set('#e8e8e8').multiplyScalar(Math.max(ground, 0.8));
    hemisphere.intensity = 2.6 * Math.max(ground, 0.25);
    sun.intensity = 1.2 * ground;
  }

  /** Trades sharpness for speed on slower computers. */
  function setQuality(name: keyof typeof DETAIL) {
    terrain.setDetail(DETAIL[name]);
    scenery = DETAIL[name].scenery;
    renderer.setPixelRatio(name === 'low' ? DETAIL.low.pixelRatio : Math.min(DETAIL[name].pixelRatio, devicePixelRatio));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  }

  const loadBuildings = (list: Building[]) => buildings.load(list);

  return { loadBuildings, setQuality, setClouds, setConditions, setOrigin, setAircraft, render, heightAt: terrain.heightAt, farHeightAt: terrain.farHeightAt };
}
