import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';
import { lampLit, type Atmosphere } from '../atmosphere';
import { lampGeometry, lampMaterial, nightFactor, type LampSpec } from './lamps';
import { LAMP_COLOURS } from './lighting';
import { pavementLit } from '../wet';
import { APRON_DROP_M, PAVE, pavementRise } from './pavement';
import { ribbonTriangles } from './ribbon';
import { frosted } from './airport';
import { area, nearPath, taken, unit } from './tiedowns';
import { placeAt, type Kit } from './fieldKit';
import { baseAt, militaryShapes, parkMilitary, type Kind, type Spot } from './military';
import { crossRunwayCentre, crossingAt, filletWedges, holdPoints, joinEnds, joinTarget, joinToPaths, leadOn, roundCorners, trackDirection, splitAtRunways, HOLD_LINES, type Crossing, type HoldPoint, type RunwayRect } from './junctions';

/** Airport pavement from OpenStreetMap; the flag marks gravel or dirt. */
export interface Aeroway {
  /** Loose or paved, the path, and the taxiway's letter where the map names it. */
  taxiways: [number, [number, number][], string?][];
  aprons: [number, [number, number][]][];
  windsocks: [number, number][];
}

/** How far a floodlight's glow on the asphalt reaches from its mast, metres per unit of `size` (a pool's plane is 52 m wide). */
const GLOW_REACH_M = 30;
/** The share of the glow that the whole ramp has after dark wherever it lies (the gate floodlights and the sky's glow reach all of it, the masts' pools add to that). */
const LAMP_FLOOR = 0.45;
/** For each vertex (x, y, z triples), the glow: 1 under a mast, falling smoothly with distance to `LAMP_FLOOR` at `GLOW_REACH_M * size` metres and beyond. */
export function lampNear(points: number[], masts: { at: { x: number; z: number }; size: number }[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    let best = 0;
    for (const m of masts) {
      const reach = GLOW_REACH_M * m.size, d = Math.hypot(points[i] - m.at.x, points[i + 2] - m.at.z);
      if (d < reach) best = Math.max(best, (1 - d / reach) ** 1.6);
    }
    out.push(LAMP_FLOOR + (1 - LAMP_FLOOR) * best);
  }
  return out;
}

/** The first number of an apron: 0 paved, 1 loose (gravel), and this for a stand at a gate: paved, and with no floodlight mast of its own, so that a row of stands does not get a mast every few metres. */
const PAD = 2;
/** The same, for the bits of pavement that fill the gaps between pads (`infillPads`): drawn as they are, with no rounded corners. */
export const INFILL = 3;
/** A small field's cleared gravel apron (`fieldKit.ts`): drawn in its own tan gravel, with no floodlight mast. */
const KIT_GRAVEL = 4;
/** How far the airfield lamps are lit for a ground brightness (1 day, 0 night): out above 0.58, at full strength at 0.3 and below. */
export const lampGlow = (brightness: number) => nightFactor(brightness, 0.58, 0.3);
/** How far apart the points of an apron lie at most, on the Normal and High tiers, metres (the terrain mesh at its finest is about 15 m). */
const APRON_TRI_M = 15;
/** An apron bigger than this is an airline ramp, where light aircraft are not tied down. */
const BIG_APRON_M2 = 130000;
const SHOW_NM = 6, CELL = 0.05;
/** Within this many metres a parked aircraft is drawn in full. */
const DETAIL_M = 400;

interface Fleet { places: THREE.Matrix4[]; near: THREE.InstancedBufferAttribute; far: THREE.InstancedMesh; detailed: THREE.InstancedMesh[]; close: number }
/** How far a parked aircraft's middle stands above its wheels. */
export const PARKED_HEIGHT = 1.97;
/** Control towers at Fairbanks International, Fort Wainwright, Eielson, Anchorage International, Merrill Field, Elmendorf and Kenai, as placed by OpenStreetMap. */
const TOWERS: [number, number][] = [[64.81084, -147.84866], [64.83978, -147.61763], [64.66193, -147.08840],
  [61.17673, -149.98302], [61.21720, -149.84383], [61.24949, -149.80001], [60.56916, -151.24094]];
const M_PER_DEG = 111320;

interface Site { at: LatLon; data: Aeroway & { towers: [number, number][]; moorings: Mooring[]; kits: Kit[] }; group?: THREE.Group }
/** A floatplane's place: just off the shore, nose toward it. */
export interface Mooring { lat: number; lon: number; angle: number }

/** Places along a pond's shore for floatplanes. The ring is latitudes and longitudes by turns. */
export function moorings(ring: number[]): Mooring[] {
  const corners: [number, number][] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) corners.push([ring[i], ring[i + 1]]);
  const first = corners[0], k = M_PER_DEG * Math.cos((first[0] * Math.PI) / 180);
  const flat = corners.map(c => ({ x: (c[1] - first[1]) * k, y: (c[0] - first[0]) * M_PER_DEG }));
  const inside = (x: number, y: number) => {
    let odd = false;
    for (let i = 0, j = flat.length - 1; i < flat.length; j = i++) {
      const a = flat[i], b = flat[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
    }
    return odd;
  };
  const found: Mooring[] = [];
  let next = 12; // Metres along the shore to the next place.
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i], b = flat[(i + 1) % flat.length], length = Math.hypot(b.x - a.x, b.y - a.y);
    for (; next < length; next += 24) {
      const t = next / length, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      let nx = -(b.y - a.y) / length, ny = (b.x - a.x) / length; // One side of the shore.
      if (!inside(x + nx * 2, y + ny * 2)) [nx, ny] = [-nx, -ny];
      const px = x + nx * 8, py = y + ny * 8;
      // Room for the wings: skip narrow inlets.
      if (![[0, 0], [-ny * 7, nx * 7], [ny * 7, -nx * 7]].every(([dx, dy]) => inside(px + dx, py + dy))) continue;
      // Anticlockwise from north, the way the model turns.
      found.push({ lat: first[0] + py / M_PER_DEG, lon: first[1] + px / k, angle: Math.atan2(nx, -ny) });
    }
    next -= length;
  }
  return found;
}

/** Taxiways, aprons, parked aircraft and windsocks, built as the aircraft comes near. */
export function createAirfields(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null,
  tarmac: THREE.Texture, envMap: THREE.Texture, shadows: Shadows, air: Atmosphere) {
  const group = new THREE.Group();
  const sites = new Map<string, Site>();
  let brightness = 1, waiting = 0, lite = false;
  /** Where the flight begins, which no aircraft is parked on. */
  let startAt: LatLon | null = null;
  /** The map's own aprons (every outline point), and the places where a model of the field already has a building: what a small field's kit keeps clear of. */
  let aeroPoints: [number, number][] = [];
  let occupied: [number, number][] = [];
  const within = (list: [number, number][], at: LatLon, reach: number) => {
    const kLon = M_PER_DEG * Math.cos((at.lat * Math.PI) / 180);
    return list.filter(p => Math.abs(p[0] - at.lat) * M_PER_DEG < reach && Math.abs(p[1] - at.lon) * kLon < reach && Math.hypot((p[0] - at.lat) * M_PER_DEG, (p[1] - at.lon) * kLon) < reach).length;
  };
  const aeroApronNear = (at: LatLon, reach: number) => within(aeroPoints, at, reach) > 0;
  const buildingsNear = (at: LatLon, reach: number) => within(occupied, at, reach);
  /** The runways, so that taxiways can be joined to them and stopped short of them. */
  let runways: RunwayRect[] = [];
  /** Materials that dim with the daylight, with their full colour. */
  const lit: { material: THREE.MeshBasicMaterial; colour: THREE.Color; floor: number }[] = [];
  /** `floor` is the least the colour dims to after dark: signs are lit from inside. */
  const paint = (colour: THREE.Color | string, map: THREE.Texture | null = null, floor = 0.2, wets?: 'pave' | 'gravel', side: THREE.Side = THREE.DoubleSide) => {
    const basic = new THREE.MeshBasicMaterial({ map, color: colour, side });
    // Taxiways and aprons darken and mirror the sky when wet (wet.ts); signs keep to the landing light.
    // Taxiways, aprons and their paint rise with the distance, so that the terrain mesh does not stand through them (pavement.ts).
    const material = wets ? pavementRise(pavementLit(basic, air, wets, map === tarmac)) : lampLit(basic, air);
    lit.push({ material, colour: material.color.clone(), floor });
    return material;
  };
  const materials = {
    paved: paint(new THREE.Color(1.35, 1.35, 1.35), tarmac, 0.2, 'pave'),
    loose: paint(new THREE.Color(2.5, 2.25, 1.85), tarmac, 0.2, 'gravel'),
    apron: paint(new THREE.Color(1.35, 1.35, 1.35), tarmac, 0.2, 'pave'),
    line: paint('#c9a21e', null, 0.2, 'pave'),
    /** The cleared gravel of a small field's apron and lane: the runway's own tan, not the grey of old asphalt. */
    gravel: paint(new THREE.Color(3.9, 2.9, 1.6), tarmac, 0.2, 'gravel'),
    /** Tie-down rings and anchor dots on a small field's apron. */
    dots: paint(new THREE.Color('#2b2a28'), null, 0.2, 'pave'),
  };
  /**
   * The ramp's light after dark, by distance from the floodlights and not by the apron's outline: each apron vertex carries how near a mast lies
   * (`lampk`, 1 under it to 0 at its pool's rim), and the asphalt there is lit warm in proportion. It used to be one flat orange over the whole
   * outline, which ended in a hard edge and left the ground beyond it black.
   */
  const rampNight = { value: 0 };
  {
    const before = materials.apron.onBeforeCompile, key = materials.apron.customProgramCacheKey();
    materials.apron.onBeforeCompile = (shader, renderer) => {
      before.call(materials.apron, shader, renderer);
      shader.uniforms.rampNight = rampNight;
      shader.vertexShader = 'attribute float lampk;\nvarying float vLampk;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vLampk = lampk;');
      shader.fragmentShader = 'varying float vLampk;\nuniform float rampNight;\n' + shader.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.rgb *= 1.0 + vLampk * rampNight * 2.3 * vec3(1.0, 0.8, 0.55);');
    };
    materials.apron.customProgramCacheKey = () => `${key}-lampk`;
  }
  /** A small field's huts: vertex-coloured walls and roofs, and a window that is a lamp after dark. */
  const kitWalls = new THREE.MeshLambertMaterial({ vertexColors: true });
  const kitGlass = new THREE.MeshLambertMaterial({ color: '#1c242b', emissive: '#ffc46b', emissiveIntensity: 0 });

  // White on red, the sign that says a runway lies ahead: one board and post for every holding position.
  // Beside it, yellow on black, the sign that says which taxiway this is.
  // Larger than the real thing (about half as big again), so that the lettering reads from 150 m.
  const signBoard = new THREE.PlaneGeometry(5.6, 1.7).translate(0, 1.95, 0);
  const placeBoard = new THREE.PlaneGeometry(1.8, 1.7).translate(0, 1.95, 0);
  const directionBoard = new THREE.PlaneGeometry(5.6, 1.7).translate(0, 1.95, 0);
  const signPost = new THREE.CylinderGeometry(0.08, 0.08, 1.2, 6).translate(0, 0.6, 0);
  const signs = new Map<string, THREE.MeshBasicMaterial>();
  /** 0 by day to 1 at night: the lettering of the signs lights up and their faces dim. */
  const signNight = { value: 0 };
  /** The share of full brightness that a sign's face and its lettering have at night. */
  const SIGN_NIGHT = { hold: [0.5, 1.35], place: [1, 1.4], direction: [0.7, 1] } as const;
  const SIGN_BACK = { hold: '#b3121a', place: '#0b0b0c', direction: '#f2c500' }, SIGN_INK = { hold: '#ffffff', place: '#f2c500', direction: '#0b0b0c' };
  /** An arrow of the given size, pointing left or right, centred on x. */
  const arrow = (g: CanvasRenderingContext2D, x: number, y: number, size: number, left: boolean) => {
    const d = left ? -1 : 1;
    g.beginPath();
    g.moveTo(x + d * size * 0.55, y);
    g.lineTo(x, y - size * 0.5);
    g.lineTo(x, y - size * 0.2);
    g.lineTo(x - d * size * 0.55, y - size * 0.2);
    g.lineTo(x - d * size * 0.55, y + size * 0.2);
    g.lineTo(x, y + size * 0.2);
    g.lineTo(x, y + size * 0.5);
    g.closePath();
    g.fill();
  };
  /** A sign's picture: a runway holding position (white on red), the taxiway's letter (yellow on black), or `a|b` for a direction sign (black on yellow) with an arrow each side. */
  const signFor = (text: string, kind: 'hold' | 'place' | 'direction' = 'hold') => {
    const key = `${kind} ${text}`;
    let material = signs.get(key);
    if (!material) {
      const c = document.createElement('canvas');
      c.width = kind === 'place' ? 160 : 512; c.height = 156;
      const g = c.getContext('2d')!;
      g.fillStyle = SIGN_BACK[kind];
      g.fillRect(0, 0, c.width, 156);
      g.strokeStyle = g.fillStyle = SIGN_INK[kind];
      g.lineWidth = kind === 'place' ? 8 : 6;
      g.strokeRect(5, 5, c.width - 10, 146);
      g.font = 'bold 100px "Arial Narrow", Arial, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      if (kind === 'direction') {
        // Left cell, right cell; the letter and its arrow, with a black bar between when there are two.
        const [left, right] = text.split('|');
        const cells = [left, right].filter(Boolean).length;
        const width = c.width / cells;
        if (left) { arrow(g, width * 0.25, 80, 90, true); g.fillText(left, width * 0.68, 82, width * 0.4); }
        if (right) { const x0 = left ? width : 0; g.fillText(right, x0 + width * 0.32, 82, width * 0.4); arrow(g, x0 + width * 0.75, 80, 90, false); }
        if (cells === 2) g.fillRect(c.width / 2 - 3, 8, 6, 140);
      } else g.fillText(text, c.width / 2, 82, c.width - 42);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      // Internally lit: a little over full brightness at any hour (after dark the board is a lamp), and seen from the front only (the back is a second board, so that the letters never read mirrored).
      material = paint('#ffffff', map, 1.15);
      material.side = THREE.FrontSide;
      // After dark the lettering is the light: the face behind it is dimmed (a lit sign's panel is softly backlit, its text crisp and bright).
      const faceColour = new THREE.Color(SIGN_BACK[kind]), dim = new THREE.Vector2(...SIGN_NIGHT[kind]);
      const before = material.onBeforeCompile;
      material.onBeforeCompile = (shader, renderer) => {
        before.call(material, shader, renderer);
        Object.assign(shader.uniforms, { signNight, signFace: { value: faceColour }, signDim: { value: dim } });
        shader.fragmentShader = 'uniform float signNight;\nuniform vec3 signFace;\nuniform vec2 signDim;\n' + shader.fragmentShader.replace('#include <color_fragment>',
          `#include <color_fragment>
           float inkMask = smoothstep(0.08, 0.3, distance(diffuseColor.rgb / max(diffuse, vec3(0.01)), signFace));
           diffuseColor.rgb *= mix(1.0, mix(signDim.x, signDim.y, inkMask), signNight);`);
      };
      signs.set(key, material);
    }
    return material;
  };

  /**
   * A sign board at `post` facing `face`, with its picture on both sides: the back is a second board a hand's width behind, turned the
   * other way, so that a pilot who meets the sign from behind (on the runway, or taxiing out the other way) reads it the right way round.
   */
  const board = (shape: THREE.BufferGeometry, material: THREE.Material, post: THREE.Vector3, face: THREE.Vector3) => {
    const front = new THREE.Mesh(shape, material), back = new THREE.Mesh(shape, material);
    front.position.copy(post);
    front.lookAt(face.setY(post.y));
    // Exactly behind the front along its own facing, 4 cm, and turned the other way.
    back.position.copy(post).addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(front.quaternion), -0.04);
    back.quaternion.copy(front.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
    return [front, back];
  };

  const socks = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const pole = new THREE.MeshLambertMaterial({ color: '#9a9ea2' });
  // Lying along +x from its pivot at the top of the mast, in five bands of orange and white.
  const sock = new THREE.CylinderGeometry(0.2, 0.5, 2.8, 10, 5, true).rotateZ(-Math.PI / 2).translate(1.4, 0, 0).toNonIndexed();
  const bands = new Float32Array(sock.getAttribute('position').count * 3);
  for (let i = 0; i < bands.length / 3; i += 3) {
    const x = [0, 1, 2].reduce((sum, k) => sum + sock.getAttribute('position').getX(i + k), 0) / 3;
    const colour = new THREE.Color(Math.floor(x / 0.56) % 2 ? '#f2f2ee' : '#f26a1b');
    for (let k = 0; k < 3; k++) bands.set([colour.r, colour.g, colour.b], (i + k) * 3);
  }
  sock.setAttribute('color', new THREE.BufferAttribute(bands, 3));
  const flags: THREE.Mesh[] = [];
  let windFrom = 270, windKts = 0;
  const mast = new THREE.CylinderGeometry(0.06, 0.09, 6, 6).translate(0, 3, 0);

  // A tapering concrete shaft, a balcony, windows leaning outward all round, and a roof with its mast.
  const towerParts = [
    { shape: new THREE.CylinderGeometry(2.6, 3.4, 26, 8).translate(0, 13, 0), material: new THREE.MeshLambertMaterial({ color: '#cfc9bc', flatShading: true }) },
    { shape: new THREE.CylinderGeometry(5, 4, 1.4, 8).translate(0, 26.7, 0), material: new THREE.MeshLambertMaterial({ color: '#8d9095', flatShading: true }) },
    { shape: new THREE.CylinderGeometry(4.6, 3.4, 3.2, 8, 1, true).translate(0, 29, 0),
      material: new THREE.MeshStandardMaterial({ color: '#1d3038', roughness: 0.08, metalness: 0.7, envMap, flatShading: true }) },
    { shape: new THREE.CylinderGeometry(4.2, 5, 0.9, 8).translate(0, 31.05, 0), material: new THREE.MeshLambertMaterial({ color: '#70747a', flatShading: true }) },
    { shape: new THREE.CylinderGeometry(0.08, 0.12, 4.5, 5).translate(0, 33.7, 0), material: pole },
  ];
  const float = new THREE.CapsuleGeometry(0.36, 4.4, 3, 8).rotateX(Math.PI / 2);
  const floats = mergeGeometries([float.clone().translate(1.15, -1.72, -0.2), float.clone().translate(-1.15, -1.72, -0.2)]);
  const aluminium = new THREE.MeshLambertMaterial({ color: '#b9bec2' });
  const towerShapes = new Set<THREE.BufferGeometry>(towerParts.map(p => p.shape));
  /** The airport beacon: green and white in turn. */
  // A round lamp: a bare point would show as a square.
  const round = document.createElement('canvas');
  round.width = round.height = 32;
  const pen = round.getContext('2d')!, fade = pen.createRadialGradient(16, 16, 0, 16, 16, 16);
  fade.addColorStop(0.35, '#ffffff');
  fade.addColorStop(1, 'rgba(255,255,255,0)');
  pen.fillStyle = fade;
  pen.fillRect(0, 0, 32, 32);
  const roundMap = new THREE.CanvasTexture(round);
  // Taxiway edge lamps are blue and small beside the runway's, and carry less far in haze; the centreline lamps are green.
  const lamp = lampMaterial({ size: 4.2, within: 450, least: 0.5, power: 0.7, additive: true, rise: true });
  const centreLamp = lampMaterial({ size: 3.2, within: 380, least: 0.5, power: 0.6, additive: true, rise: true });
  const sodium = lampMaterial({ size: 5.5, within: 900, least: 0.4, power: 1.0, additive: true, rise: true });
  /** Runway guard lights at holding positions: a pair of yellow lamps that flash in turn. */
  const guardLamp = lampMaterial({ size: 5.5, within: 1200, least: 0.5, power: 1.2, additive: true, rise: true });
  const TAXI_BLUE = new THREE.Color(LAMP_COLOURS.blue), TAXI_GREEN = new THREE.Color(LAMP_COLOURS.green), SODIUM = new THREE.Color(LAMP_COLOURS.sodium), GUARD = new THREE.Color(LAMP_COLOURS.yellow);
  const poolShape = new THREE.PlaneGeometry(52, 52).rotateX(-Math.PI / 2);
  const poolMaterial = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!, soft = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    // Bright in the middle, falling smoothly to nothing at the rim, so no edge is seen.
    for (let k = 0; k <= 8; k++) soft.addColorStop(k / 8, `rgba(255,255,255,${(Math.max(0, 1 - k / 8) ** 2.2).toFixed(3)})`);
    g.fillStyle = soft;
    g.fillRect(0, 0, 64, 64);
    return pavementRise(new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: '#8c5626', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  })();
  const beacon = new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, map: new THREE.CanvasTexture(round), transparent: true, depthWrite: false });
  const beaconShape = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 36, 0)]);

  // A dozen boxes' worth of light aircraft, for those too far off to tell apart.
  const slab = (w: number, h: number, l: number, y: number, z: number) => new THREE.BoxGeometry(w, h, l).translate(0, y, z);
  const standIn = mergeGeometries([slab(1.05, 1.2, 5, -0.6, -0.4), slab(0.45, 0.5, 3.4, -0.45, 3.6), slab(11, 0.14, 1.5, 0.2, -0.5), slab(3.5, 0.1, 0.9, -0.4, 4.9), slab(0.1, 1.5, 1, 0.4, 4.9)]);
  const white = new THREE.MeshLambertMaterial({ color: '#d9dcde' });
  const military = militaryShapes();
  const grey = new THREE.MeshLambertMaterial({ color: '#7d848c', flatShading: true });
  const olive = new THREE.MeshLambertMaterial({ color: '#3f4636', flatShading: true });
  let sorted = 0;
  const spot = new THREE.Vector3(), eye = new THREE.Vector3();
  /** Puts the aircraft near this place first, to be drawn in full. */
  function arrange(rows: Fleet) {
    const near: THREE.Matrix4[] = [], far: THREE.Matrix4[] = [];
    for (const m of rows.places) (spot.setFromMatrixPosition(m).distanceTo(eye) < DETAIL_M ? near : far).push(m);
    near.forEach((m, i) => m.toArray(rows.near.array, i * 16));
    far.forEach((m, i) => rows.far.setMatrixAt(i, m));
    // Until the model has arrived the stand-ins serve for all.
    rows.close = rows.detailed.length ? near.length : 0;
    if (!rows.detailed.length) near.forEach((m, i) => rows.far.setMatrixAt(far.length + i, m));
    rows.far.count = rows.places.length - rows.close;
    rows.far.instanceMatrix.needsUpdate = true;
    rows.near.needsUpdate = true;
    for (const mesh of rows.detailed) mesh.count = rows.close;
  }

  /** Parked Cessnas: each piece of the flying model, drawn once for every aircraft. */
  let pieces: Promise<THREE.Mesh[]> | undefined;
  const loadPieces = () => (pieces ??= (async () => {
    const base = `${import.meta.env.BASE_URL}models/`;
    const [gltf, list] = await Promise.all([
      new GLTFLoader().loadAsync(`${base}c172-parked.glb`),
      fetch(`${base}c172-parked.json`).then(r => r.json()) as Promise<{ map: string | null; color: [number, number, number]; glass: boolean }[]>,
    ]);
    const loader = new THREE.TextureLoader();
    const found: THREE.Mesh[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      const info = list[Number((o.material as THREE.Material).name)];
      // The glare pictures of the model's lamps (a pale yellow-green blob at each wing) are for night; a parked aircraft has its lamps off.
      if (info.map && /lights/i.test(info.map)) return;
      const map = info.map ? loader.load(`${base}tex/${info.map}`) : null;
      if (map) {
        map.colorSpace = THREE.SRGBColorSpace;
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
      }
      const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
      found.push(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        map, color: info.glass ? '#223038' : new THREE.Color().setRGB(...info.color, THREE.SRGBColorSpace),
        roughness: info.glass ? 0.1 : 0.4, metalness: info.glass ? 0.6 : 0.05, envMap, envMapIntensity: 0.6,
        side: THREE.DoubleSide, alphaTest: map ? 0.4 : 0,
      })));
    });
    return found;
  })());

  const metres = (from: [number, number], to: [number, number]): [number, number] =>
    [(to[1] - from[1]) * M_PER_DEG * Math.cos((from[0] * Math.PI) / 180), (to[0] - from[0]) * M_PER_DEG];

  /** Extra points every `spacing` metres, so pavement follows the ground. */
  function densify(path: [number, number][], spacing = 25) {
    const out: [number, number][] = [];
    for (let i = 0; i + 1 < path.length; i++) {
      const [a, b] = [path[i], path[i + 1]];
      const steps = Math.max(1, Math.ceil(Math.hypot(...metres(a, b)) / spacing));
      for (let k = 0; k < steps; k++) out.push([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
    }
    out.push(path[path.length - 1]);
    return out;
  }

  const mesh = (points: number[], uvs: number[], index: number[], material: THREE.Material) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(index);
    return new THREE.Mesh(g, material);
  };

  function build(site: Site): THREE.Group | undefined {
    const ground = (p: [number, number], lift: number) => {
      const h = heightAt({ lat: p[0], lon: p[1] });
      return h === null ? null : local({ lat: p[0], lon: p[1] }).setY(h + lift);
    };
    const out = new THREE.Group();
    const shapes = { gravel: { p: [] as number[], uv: [] as number[], i: [] as number[] }, paved: { p: [] as number[], uv: [] as number[], i: [] as number[] }, loose: { p: [] as number[], uv: [] as number[], i: [] as number[] }, line: { p: [] as number[], uv: [] as number[], i: [] as number[] }, apron: { p: [] as number[], uv: [] as number[], i: [] as number[] }, dots: { p: [] as number[], uv: [] as number[], i: [] as number[] } };
    const lamps: LampSpec[] = [], centre: LampSpec[] = [], guards: LampSpec[] = [], masts: { at: THREE.Vector3; size: number; high?: number }[] = [];
    const push = (kind: keyof typeof shapes, v: THREE.Vector3) => {
      const s = shapes[kind];
      s.p.push(v.x, v.y, v.z);
      s.uv.push(v.x / 24, v.z / 24);
      return s.p.length / 3 - 1;
    };

    // Only the runways of this field matter.
    const here = runways.filter(r => Math.abs(r.a[0] - site.at.lat) < 0.15 && Math.abs(r.a[1] - site.at.lon) < 0.4);
    let failed = false;
    /** A point so many metres east and north of another, on the ground. */
    const offset = (from: [number, number], east: number, north: number, lift: number) =>
      ground([from[0] + north / M_PER_DEG, from[1] + east / (M_PER_DEG * Math.cos((from[0] * Math.PI) / 180))], lift);
    /** Four yellow lines across a taxiway, two solid and two dashed, and the sign beside them. */
    const holdShort = (h: HoldPoint, half: number, name?: string) => {
      const [te, tn] = h.toward, ne = -tn, nn = te;
      const quad = (along: number, across0: number, across1: number) => {
        const corners = [[-0.15, across0], [0.15, across0], [-0.15, across1], [0.15, across1]].map(([a, x]) =>
          offset(h.at, te * (along + a) + ne * x, tn * (along + a) + nn * x, PAVE.hold));
        if (corners.includes(null)) return void (failed = true);
        const k = shapes.line.p.length / 3;
        for (const v of corners as THREE.Vector3[]) { shapes.line.p.push(v.x, v.y, v.z); shapes.line.uv.push(v.x / 24, v.z / 24); }
        shapes.line.i.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
      };
      for (const { along, dashed } of HOLD_LINES) {
        if (!dashed) quad(along, -half, half);
        else for (let x = -half; x < half - 0.9; x += 2) quad(along, x, x + 1);
      }
      // Guard lights: a yellow pair either side of the holding position, flashing in turn, facing the aircraft as it comes.
      const guardAim = new THREE.Vector3(-te, 0, tn);
      [1, -1].forEach((s, k) => {
        const at = offset(h.at, ne * s * (half + 2.2) - te * 3, nn * s * (half + 2.2) - tn * 3, 1.0);
        if (at) guards.push({ at, colour: GUARD, aim: guardAim, sharp: 2, floor: 0.15, gain: 2, pulse: [0.8, k * 0.625, 0.5] });
      });
      // The board stands beside the taxiway, on the left, facing the aircraft as it comes.
      const post = offset(h.at, ne * (half + 5), nn * (half + 5), 0), toward = offset(h.at, ne * (half + 5) - te * 10, nn * (half + 5) - tn * 10, 0);
      if (!post || !toward) return void (failed = true);
      const stand = new THREE.Mesh(signPost, pole);
      stand.position.copy(post);
      out.add(...board(signBoard, signFor(h.runway.replace('/', ' - ')), post, toward), stand);
      if (name) {
        // On the right of the taxiway, so that the pilot reads both signs without turning.
        const side = offset(h.at, -ne * (half + 5), -nn * (half + 5), 0), face = offset(h.at, -ne * (half + 5) - te * 10, -nn * (half + 5) - tn * 10, 0);
        if (!side || !face) return void (failed = true);
        const leg = new THREE.Mesh(signPost, pole);
        leg.position.copy(side);
        out.add(...board(placeBoard, signFor(name, 'place'), side, face), leg);
      }
    };

    // The runways as rectangles on the ground, to cut the square end of a strip of taxiway back to a runway's edge.
    const rects = here.map(r => {
      const a = local({ lat: r.a[0], lon: r.a[1] }), b = local({ lat: r.b[0], lon: r.b[1] }), length = Math.hypot(b.x - a.x, b.z - a.z);
      return { a, ux: (b.x - a.x) / length, uz: (b.z - a.z) / length, length, half: r.widthM / 2 };
    });
    /** Pulls a corner of a strip's end that lies on a runway along the strip (`ix`, `iz`: the way the strip runs inwards from that end) to the runway's edge. */
    const offRunway = (v: THREE.Vector3, ix: number, iz: number) => {
      for (const r of rects) {
        const px = v.x - r.a.x, pz = v.z - r.a.z, along = px * r.ux + pz * r.uz, across = -px * r.uz + pz * r.ux;
        if (along < -2 || along > r.length + 2 || Math.abs(across) >= r.half - 0.3) continue;
        const slope = ix * -r.uz + iz * r.ux; // How fast `across` changes per metre inwards.
        if (Math.abs(slope) < 1e-3) continue;
        const t = ((slope > 0 ? 1 : -1) * (r.half - 0.3) - across) / slope; // Metres inwards to the edge ahead.
        if (t > 0 && t < 60) { v.x += ix * t; v.z += iz * t; }
      }
    };

    /** A gravel lane, huts, tie-down dots, fuel drums and a yard lamp for one small field's kit. False while the ground is still loading. */
    const kitDress = (k: Kit): boolean => {
      const at = (u: number, v: number, lift: number) => { const p = placeAt(k.frame, u, v); return ground([p.lat, p.lon], lift); };
      const yaw = Math.atan2(k.frame.along[1], k.frame.along[0]);
      // The taxi lane: a rectangle of loose gravel cut in cells of about 8 m so that it follows the ground.
      const [u0, v0, u1, v1] = k.gravel[1];
      const nu = Math.max(1, Math.ceil((u1 - u0) / 8)), nv = Math.max(1, Math.ceil((v1 - v0) / 8));
      const grid: number[] = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const v = at(u0 + ((u1 - u0) * i) / nu, v0 + ((v1 - v0) * j) / nv, PAVE.apron);
        if (!v) return false;
        grid.push(push('gravel', v));
      }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = grid[j * (nu + 1) + i], b = a + 1, c = a + nu + 1, d = c + 1;
        shapes.gravel.i.push(a, c, b, b, c, d);
      }
      // Tie-down dots: small dark discs.
      for (const [u, v] of k.dots) {
        const c = at(u, v, PAVE.paint);
        if (!c) return false;
        const centre = push('dots', c);
        for (let m = 0; m < 6; m++) {
          const a = (m / 6) * Math.PI * 2;
          const rim = c.clone().add(new THREE.Vector3(Math.cos(a) * 0.3, 0, Math.sin(a) * 0.3));
          push('dots', rim);
        }
        for (let m = 0; m < 6; m++) shapes.dots.i.push(centre, centre + 1 + m, centre + 1 + ((m + 1) % 6));
      }
      // Huts and drums, merged into one mesh with their colours in the vertices, and the lit windows into another.
      const parts: THREE.BufferGeometry[] = [], windows: THREE.BufferGeometry[] = [];
      const tint = (g: THREE.BufferGeometry, colour: string) => {
        const c = new THREE.Color(colour), n = g.getAttribute('position').count, arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
        g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        g.deleteAttribute('uv');
        return g.index ? g.toNonIndexed() : g;
      };
      const place = (g: THREE.BufferGeometry, u: number, v: number, y: number) => {
        const m = new THREE.Matrix4().makeRotationY(yaw);
        const p = at(u, v, 0);
        if (!p) return null;
        m.setPosition(p.x, p.y + y, p.z);
        // Offsets are in the frame's axes: rotate the geometry about its own middle first, then move it there.
        return g.applyMatrix4(m);
      };
      // Local axes of a hut: +x along the runway, +z to the right of its heading, so that the side toward the runway is z = k.side.
      const toRunway = k.side;
      const built = buildingsNear(placeAt(k.frame, ...k.centre), 140) >= 3;
      for (const h of built ? [] : k.huts) {
        const body = tint(new THREE.BoxGeometry(h.width, h.height, h.depth).translate(0, h.height / 2, 0), h.colour);
        const rise = 0.9, roof = new THREE.Shape([new THREE.Vector2(-h.depth / 2 - 0.35, 0), new THREE.Vector2(h.depth / 2 + 0.35, 0), new THREE.Vector2(0, rise)]);
        const gable = tint(new THREE.ExtrudeGeometry(roof, { depth: h.width + 0.7, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-(h.width + 0.7) / 2, h.height, 0), '#7d8286');
        // A door and a window face the runway, and the window is lit after dark.
        const door = tint(new THREE.BoxGeometry(1.0, 2.0, 0.12).translate(-h.width * 0.25, 1.0, toRunway * (h.depth / 2 + 0.02)), '#2a2522');
        for (const g of [body, gable, door]) { const placed = place(g, h.u, h.v, 0); if (!placed) return false; parts.push(placed); }
        if (h.lit) {
          const win = place(new THREE.BoxGeometry(1.3, 0.9, 0.1).translate(h.width * 0.2, 1.5, toRunway * (h.depth / 2 + 0.03)).toNonIndexed(), h.u, h.v, 0);
          if (!win) return false;
          win.deleteAttribute('uv');
          windows.push(win);
        }
      }
      for (const [u, v] of built ? [] : k.drums) {
        const g = place(tint(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 8).translate(0, 0.44, 0), ['#b3342b', '#2d5f9e', '#8e9397', '#b3342b'][Math.abs(Math.round(u * 7 + v * 3)) % 4]), u, v, 0);
        if (g) parts.push(g);
      }
      // The yard lamp: a pole and a lit head, with a pool of light under it.
      const lampAt = built ? null : at(k.lamp[0], k.lamp[1], 0);
      if (!built && !lampAt) return false;
      if (lampAt) {
        const pole_ = place(tint(new THREE.CylinderGeometry(0.08, 0.1, 6, 6).translate(0, 3, 0), '#6d7073'), k.lamp[0], k.lamp[1], 0);
        if (pole_) parts.push(pole_);
        masts.push({ at: lampAt, size: 0.55, high: 6.1 });
      }
      if (parts.length) out.add(new THREE.Mesh(mergeGeometries(parts, false), kitWalls));
      if (windows.length) out.add(new THREE.Mesh(mergeGeometries(windows, false), kitGlass));
      return true;
    };

    const named = site.data.taxiways.map(([, path, name]) => ({ path, name }));
    let directions = 0;
    /** A yellow direction sign short of a junction with a named taxiway, on the left of the pilot coming along `path`. */
    const directionSign = (tip: [number, number], inner: [number, number], cross: Crossing, half: number, edge: number) => {
      const [he0, hn0] = metres(inner, tip), len = Math.hypot(he0, hn0);
      if (!len) return;
      const he = he0 / len, hn = hn0 / len, le = -hn, ln = he;
      const to = cross.dir[0] * le + cross.dir[1] * ln > 0; // The crossing taxiway's drawn direction runs off to the left.
      const left = to ? cross.ahead : cross.behind, right = to ? cross.behind : cross.ahead;
      if (!left && !right) return;
      const back = edge + 18, side = half + 5;
      const post = offset(tip, -he * back + le * side, -hn * back + ln * side, 0), face = offset(tip, -he * (back + 10) + le * side, -hn * (back + 10) + ln * side, 0);
      if (!post || !face) return void (failed = true);
      const stand = new THREE.Mesh(signPost, pole);
      stand.position.copy(post);
      out.add(...board(directionBoard, signFor(`${left ? cross.name : ''}|${right ? cross.name : ''}`, 'direction'), post, face), stand);
      directions++;
    };

    // A taxiway drawn on into or across a runway is cut at the runway's edges: the runway is there already.
    const pieces = site.data.taxiways.flatMap(([loose, whole, name]) => splitAtRunways(whole, here).map((raw, j, all) => ({ loose, raw, whole, name, /** Whether each end was cut where the taxiway crosses a runway (it goes on beyond it): no fillet there. */ crossing: [j > 0, j < all.length - 1] })));
    for (const { loose, raw, whole, name, crossing } of pieces) {
      // Close the gap to a runway the line stops short of, and fill the corners into it.
      const joined = joinEnds(raw, here);
      // An end that stops short of another taxiway runs on to it.
      const hooked = joinToPaths(joined.path, site.data.taxiways.filter(t => t[1] !== whole).map(t => t[1]), 30, joined.meets);
      const half = loose ? 5 : 8;
      // Each joined end gets a fillet: an arc where it meets a runway or another taxiway, tangent to both edges and never wider than the taxiway
      // (it fills the corner only: the strip keeps its width, so that its edge runs straight to the arc).
      const fillets = [0, 1].map(k => {
        if (!hooked.meets[k] || crossing[k]) return null;
        const runway = joined.meets[k];
        return { at: k ? hooked.path[hooked.path.length - 1] : hooked.path[0], r: Math.min(runway ? 24 : 14, half * 2), edge: runway ? 0 : 6.5, k };
      });
      const path = hooked.path;
      const tips = fillets.filter((f): f is NonNullable<typeof f> => !!f);
      // How close p is to meeting the pavement it joins: the strip rises to the runway's own level there.
      const level = (p: [number, number]) => Math.max(0, ...tips.map(t => 1 - Math.min(1, Math.hypot(...metres(t.at, p)) / 25)));
      const allPoints: THREE.Vector3[] = [];
      for (const p of densify(path)) {
        const at = ground(p, PAVE.taxiway + (PAVE.taxiwayAtRunway - PAVE.taxiway) * level(p)); // Rising to the runway's own level.
        if (!at) return undefined;
        allPoints.push(at);
      }
      /** The yellow centreline as polylines: the taxiway's own, cut short where it turns onto a runway's or another taxiway's centreline, and the curves that carry it there. */
      const lineRuns = (): [number, number][][] => {
        let runs: [number, number][][] = [path];
        if (loose) return runs;
        const others = site.data.taxiways.filter(t => t[1] !== whole).map(t => t[1]);
        const turns: [number, number][][] = [];
        const total = path.reduce((sum, p, i) => sum + (i ? Math.hypot(...metres(path[i - 1], p)) : 0), 0);
        if (total < 14) return runs;
        // Tail first, so that cutting it does not move the head's index.
        for (const k of [1, 0]) {
          const main = runs[0];
          if (!hooked.meets[k] || main.length < 2) continue;
          const tip = k ? main[main.length - 1] : main[0], inner = k ? main[main.length - 2] : main[1];
          const [he0, hn0] = metres(inner, tip), len = Math.hypot(he0, hn0);
          const dir = len ? trackDirection(tip, here, others) : null;
          if (!dir) continue;
          const heading: [number, number] = [he0 / len, hn0 / len];
          const corner = joined.meets[k] ? crossRunwayCentre(tip, heading, here) ?? tip : tip;
          // A shallow junction turns the way it points; a square one turns both ways.
          const c = heading[0] * dir[0] + heading[1] * dir[1];
          const dirs: [number, number][] = Math.abs(c) > 0.35 ? [c > 0 ? dir : [-dir[0], -dir[1]]] : [dir, [-dir[0], -dir[1]]];
          let leg = 0;
          const curves: [number, number][][] = [];
          for (const d of dirs) {
            const lead = leadOn(corner, heading, d, 22, Math.min(45, total * 0.4));
            if (!lead) continue;
            leg = Math.max(leg, lead.leg);
            curves.push(lead.points);
          }
          if (!curves.length) continue;
          // Keep the straight line up to where the curves begin.
          const back = (p: [number, number]) => -(metres(corner, p)[0] * heading[0] + metres(corner, p)[1] * heading[1]);
          const kept = k ? main.filter((p, i) => i < main.length - 1 && back(p) > leg + 0.5) : main.filter((p, i) => i > 0 && back(p) > leg + 0.5);
          const start = curves[0][0];
          runs[0] = k ? [...kept, start] : [start, ...kept];
          for (const curve of curves) turns.push(k ? curve : [...curve].reverse());
        }
        return [...runs, ...turns].filter(r => r.length >= 2);
      };
      const strip = (kind: keyof typeof shapes, width: number, lift: number, flared: boolean, line?: THREE.Vector3[]) => {
        const points = line ?? allPoints;
        // The pavement itself: one trapezoid to a stretch, so that it cannot twist at a bend or in a fillet's flare.
        ribbonTriangles(points, points.map((_, i) => width), lift, v => push(kind, v), shapes[kind].i, flared ? offRunway : undefined);
        points.forEach((at, i) => {
          const along = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]);
          const across = width;
          const side = new THREE.Vector3(-along.z, 0, along.x).normalize().multiplyScalar(across);
          if (kind === 'line' && !loose) {
            // In-pavement green lamps every 12 m or so, facing along the taxiway both ways.
            const aim = along.clone().setY(0);
            centre.push({ at: at.clone().setY(at.y + 0.1), colour: TAXI_GREEN, aim, both: true, sharp: 6, floor: 0.07, gain: 0.85 });
            if (i > 0) centre.push({ at: at.clone().lerp(points[i - 1], 0.5).setY(at.y + 0.1), colour: TAXI_GREEN, aim, both: true, sharp: 6, floor: 0.07, gain: 0.85 });
          }
          if (kind !== 'line' && !loose && i % 2 === 0) for (const s of [1, -1]) lamps.push({ at: at.clone().addScaledVector(side, s).setY(at.y + 0.35), colour: TAXI_BLUE, gain: 1.0 });
        });
      };
      strip(loose ? 'loose' : 'paved', half, 0, true);
      // The fillets: the corner between each edge of the strip and the edge of the pavement it joins, filled to an arc (the same height and material as the strip).
      for (const f of tips) {
        const tipAt = f.at, inner = f.k ? hooked.path[hooked.path.length - 2] : hooked.path[1];
        const [he0, hn0] = metres(inner, tipAt), len = Math.hypot(he0, hn0);
        if (!len) continue;
        const heading: [number, number] = [he0 / len, hn0 / len];
        const target = joinTarget(tipAt, heading, here, site.data.taxiways.filter(t => t[1] !== whole).map(t => t[1]), 8);
        if (!target) continue;
        for (const w of filletWedges(tipAt, heading, target.dir, target.edge, half, f.r)) {
          const lift = (p: [number, number]) => PAVE.taxiway + (PAVE.taxiwayAtRunway - PAVE.taxiway) * level(p);
          const rim = w.arc.map(p => ground(p, lift(p))), hub = ground(w.outline[0], lift(w.outline[0]));
          if (!hub || rim.includes(null)) return undefined;
          // Two rings (halfway to the corner, then the arc), so that a wide wedge still follows the ground.
          const mid = rim.map(v => v!.clone().lerp(hub, 0.5));
          const base = push(loose ? 'loose' : 'paved', hub), index = shapes[loose ? 'loose' : 'paved'].i;
          const ring = (vs: THREE.Vector3[]) => vs.map(v => push(loose ? 'loose' : 'paved', v));
          const a = ring(mid), b = ring(rim as THREE.Vector3[]);
          for (let k = 0; k + 1 < a.length; k++) index.push(base, a[k], a[k + 1], a[k], b[k], a[k + 1], a[k + 1], b[k], b[k + 1]);
          // Blue edge lamps round the arc.
          if (!loose) for (let k = 1; k + 1 < w.arc.length; k += 2) lamps.push({ at: rim[k]!.clone().setY(rim[k]!.y + 0.35), colour: TAXI_BLUE, gain: 1.0 });
        }
      }
      if (!loose) {
        for (const run of lineRuns()) {
          const line: THREE.Vector3[] = [];
          for (const p of densify(run)) {
            const at = ground(p, PAVE.taxiway + (PAVE.taxiwayAtRunway - PAVE.taxiway) * level(p));
            if (!at) return undefined;
            line.push(at);
          }
          strip('line', 0.22, PAVE.taxiLine, false, line);
        }
        for (const h of holdPoints(joined.path, here)) holdShort(h, half, name);
        // Where this taxiway ends on a named one, say which way each goes.
        if (directions < 14) {
          [0, 1].forEach(k => {
            const f = fillets[k];
            if (!f || joined.meets[k] || hooked.path.length < 2) return;
            const cross = crossingAt(f.at, named.filter(t => t.path !== whole));
            if (cross && cross.name !== name) directionSign(f.at, k ? hooked.path[hooked.path.length - 2] : hooked.path[1], cross, half, f.edge);
          });
        }
      }
    }
    if (failed) return undefined;

    // Small fields: the kit of the airport's own record (fieldKit.ts), unless the map already has an apron there.
    const kits = site.data.kits.filter(k => !aeroApronNear(placeAt(k.frame, ...k.centre), 75));
    const kitAprons: [number, [number, number][]][] = kits.map(k => {
      const [u0, v0, u1, v1] = k.gravel[0];
      return [KIT_GRAVEL, [[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]].map(([u, v]) => { const p = placeAt(k.frame, u, v); return [p.lat, p.lon] as [number, number]; })];
    });
    for (const k of kits) if (!kitDress(k)) return undefined;
    out.userData.kits = kits.length;

    const spots: (Spot & { big?: boolean })[] = [];
    for (const [loose, outline] of [...site.data.aprons, ...kitAprons]) {
      // Real pavement has rounded corners.
      const path = loose === INFILL ? outline : roundCorners(outline, 9);
      const ring = densify(path, lite ? 24 : APRON_TRI_M);
      ring.pop(); // The last point repeats the first.
      const flat = ring.map(p => new THREE.Vector2(...metres(path[0], p)));
      const kind = loose === 1 ? 'loose' : loose === KIT_GRAVEL ? 'gravel' : 'apron';
      const corner = new Map<string, number>();
      /** A vertex at this many metres from the first point, resting on the ground. */
      const rest = (p: THREE.Vector2) => {
        const key = `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        let k = corner.get(key);
        if (k === undefined) {
          const at = ground([path[0][0] + p.y / M_PER_DEG, path[0][1] + p.x / (M_PER_DEG * Math.cos((path[0][0] * Math.PI) / 180))], PAVE.apron);
          if (!at) return null;
          corner.set(key, (k = push(kind, at)));
        }
        return k;
      };
      // Cut big triangles up, so that the middle of an apron follows the ground too: a ridge or a ditch in the elevation data
      // between two corners would otherwise stand through the pavement, as ragged patches of bare ground (the mesh of the
      // terrain follows it at every 15 m or so). The Low tier cuts them coarser.
      const longest = lite ? 40 : APRON_TRI_M * 1.2;
      const lay = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2): boolean => {
        const sides = [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)];
        const long = sides.indexOf(Math.max(...sides));
        if (sides[long] > longest) {
          const [from, to, other] = [[a, b, c], [b, c, a], [c, a, b]][long];
          const middle = from.clone().add(to).multiplyScalar(0.5);
          return lay(from, middle, other) && lay(middle, to, other);
        }
        const ks = [rest(a), rest(b), rest(c)];
        if (ks.includes(null)) return false;
        shapes[kind].i.push(...(ks as number[]));
        return true;
      };
      for (const tri of THREE.ShapeUtils.triangulateShape(flat, [])) if (!lay(flat[tri[0]], flat[tri[1]], flat[tri[2]])) return undefined;

      // Park rows of aircraft across the apron, clear of its edges.
      const inside = (p: THREE.Vector2) => {
        let odd = false;
        for (let i = 0, j = flat.length - 1; i < flat.length; j = i++) {
          if (flat[i].y > p.y !== flat[j].y > p.y && p.x < ((flat[j].x - flat[i].x) * (p.y - flat[i].y)) / (flat[j].y - flat[i].y) + flat[i].x) odd = !odd;
        }
        return odd;
      };
      const [a, b] = flat.reduce<[THREE.Vector2, THREE.Vector2]>((best, p, i) => {
        const q = flat[(i + 1) % flat.length];
        return p.distanceTo(q) > best[0].distanceTo(best[1]) ? [p, q] : best;
      }, [flat[0], flat[0]]);
      // The longest drawn edge sets the direction of the rows.
      const long = path.reduce<[number, number]>((best, p, i) => {
        const d = i + 1 < path.length ? metres(p, path[i + 1]) : [0, 0] as [number, number];
        return Math.hypot(...d) > Math.hypot(...best) ? d : best;
      }, metres([path[0][0], path[0][1]], [ring[1][0], ring[1][1]]));
      const angle = long[0] || long[1] ? Math.atan2(long[1], long[0]) : Math.atan2(b.y - a.y, b.x - a.x);
      const u = new THREE.Vector2(Math.cos(angle), Math.sin(angle)), v = new THREE.Vector2(-u.y, u.x);
      const us = flat.map(p => p.dot(u)), vs = flat.map(p => p.dot(v));
      const apronArea = area(flat.map(p => [p.x, p.y] as [number, number]));
      const group = Math.round(path[0][0] * 1e4) * 31 + Math.round(path[0][1] * 1e4);
      let row = -1;
      for (let across = Math.min(...vs) + 14; across < Math.max(...vs) - 8; across += 34) {
        row++;
        let col = -1;
        for (let along = Math.min(...us) + 10; along < Math.max(...us) - 8; along += 15) {
          col++;
          const p = u.clone().multiplyScalar(along).addScaledVector(v, across);
          const clear = [[0, 0], [8, 0], [-8, 0], [0, 7], [0, -7]].every(([x, y]) => inside(p.clone().addScaledVector(u, x).addScaledVector(v, y)));
          if (!clear) continue;
          const roomy = [[24, 0], [-24, 0], [0, 22], [0, -22]].every(([x, y]) => inside(p.clone().addScaledVector(u, x).addScaledVector(v, y)));
          spots.push({ lat: path[0][0] + p.y / M_PER_DEG, lon: path[0][1] + p.x / (M_PER_DEG * Math.cos((path[0][0] * Math.PI) / 180)), angle, roomy, group, row, col, big: apronArea > BIG_APRON_M2 });
        }
      }
      // Floodlight masts on a loose grid over the apron, well inside its edge; a big apron gets wider spacing and bigger pools,
      // so that every apron of a field has some light and none uses more than about 30 masts.
      if (loose === 0) {
        const area = (Math.max(...us) - Math.min(...us)) * (Math.max(...vs) - Math.min(...vs));
        const step = Math.max(56, Math.sqrt(area / 28));
        for (let across = Math.min(...vs) + step / 3; across < Math.max(...vs) - 10; across += step) {
          for (let along = Math.min(...us) + step / 3; along < Math.max(...us) - 10; along += step) {
            const p = u.clone().multiplyScalar(along).addScaledVector(v, across);
            if (![[0, 0], [14, 0], [-14, 0], [0, 14], [0, -14]].every(([x, y]) => inside(p.clone().addScaledVector(u, x).addScaledVector(v, y)))) continue;
            const at = ground([path[0][0] + p.y / M_PER_DEG, path[0][1] + p.x / (M_PER_DEG * Math.cos((path[0][0] * Math.PI) / 180))], 0.45);
            if (at && masts.length < 220) masts.push({ at, size: step / 56 });
          }
        }
      }
    }

    // A few light aircraft tied down, as on a real ramp: about a fifth of the places (a tenth on Low) in runs along a row,
    // never on a runway, a taxiway or the aircraft's starting place, and the same for the same field every time.
    const parked: THREE.Matrix4[] = [];
    let seed = 41;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const fits = (s: Spot & { big?: boolean }) => {
      if (s.big || baseAt(s)) return false;
      // The airliners' gates at Fairbanks are no place to tie down a light aircraft.
      if (Math.hypot((s.lat - 64.8172) * M_PER_DEG, (s.lon + 147.868) * 47400) < 400) return false;
      // Nor on the airline and cargo ramps of Anchorage International.
      if (Math.hypot((s.lat - 61.168) * M_PER_DEG, (s.lon + 149.98) * 53700) < 1800) return false;
      const from: [number, number] = [s.lat, s.lon], rel = (p: [number, number]) => metres(from, p);
      if (startAt && Math.hypot(...rel([startAt.lat, startAt.lon])) < 70) return false;
      if (here.some(r => nearPath([rel(r.a), rel(r.b)], 0, 0, r.widthM / 2 + 45))) return false;
      return !site.data.taxiways.some(t => nearPath(t[1].map(p => rel(p)), 0, 0, 22));
    };
    const share = lite ? 0.1 : 0.2;
    const chosen = spots.filter(s => taken(s.group ?? 0, s.row ?? 0, s.col ?? 0, share) && fits(s));
    // A field is never left dead: at least a couple of aircraft where there is a ramp.
    if (chosen.length < 2 && spots.length >= 6) {
      const rest = spots.filter(s => !chosen.includes(s)).sort((p, q) => unit(p.group ?? 0, p.row ?? 0, p.col ?? 0, 9) - unit(q.group ?? 0, q.row ?? 0, q.col ?? 0, 9));
      for (const s of rest) {
        if (chosen.length >= 2) break;
        if (fits(s)) chosen.push(s);
      }
    }
    for (const { lat, lon, angle } of chosen) {
      const at = ground([lat, lon], PARKED_HEIGHT - APRON_DROP_M);
      if (!at) return undefined;
      // Noses point across the row; the model faces north.
      const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle + (random() - 0.5) * 0.08);
      parked.push(new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)));
    }

    // The bases have their own aircraft.
    const ramp: Record<Kind, THREE.Matrix4[]> = { fighter: [], tanker: [], helicopter: [] };
    for (const { spot, kind } of parkMilitary(spots, random)) {
      const at = ground([spot.lat, spot.lon], PAVE.rest);
      if (!at) return undefined;
      const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spot.angle + (random() - 0.5) * 0.08);
      ramp[kind].push(new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)));
    }
    for (const kind of Object.keys(ramp) as Kind[]) {
      if (!ramp[kind].length) continue;
      const copies = new THREE.InstancedMesh(military[kind], kind === 'helicopter' ? olive : grey, ramp[kind].length);
      ramp[kind].forEach((m, i) => copies.setMatrixAt(i, m));
      copies.computeBoundingSphere();
      const shadow = shadows.of(copies, 0.3);
      copies.userData.parked = shadow.userData.parked = true;
      out.add(copies, shadow);
    }

    for (const kind of ['paved', 'apron', 'loose', 'gravel', 'line', 'dots'] as const) {
      const s = shapes[kind];
      if (!s.i.length) continue;
      const made = mesh(s.p, s.uv, s.i, materials[kind]);
      if (kind === 'apron') made.geometry.setAttribute('lampk', new THREE.Float32BufferAttribute(lampNear(s.p, masts), 1));
      out.add(made);
    }
    // Tagged for wet.ts: taxiway lamps and the apron floods are mirrored in wet pavement, and the floods light the aircraft near them.
    const tagged = (specs: LampSpec[], material: THREE.ShaderMaterial, tag: Record<string, unknown>) => {
      const found = new THREE.Points(lampGeometry(specs), material);
      Object.assign(found.userData, tag);
      out.add(found);
    };
    if (lamps.length) tagged(lamps, lamp, { reflects: { lift: 0.3, gain: 0.025, colour: '#3a6cff' } });
    if (centre.length) tagged(centre, centreLamp, { reflects: { lift: 0.2, gain: 0.025, colour: '#2ee878' } });
    if (guards.length) out.add(new THREE.Points(lampGeometry(guards), guardLamp));
    if (masts.length) {
      tagged(masts.map(({ at, high }) => ({ at: at.clone().setY(at.y + (high ?? 11)), colour: SODIUM, gain: 1.5 })), sodium, { reflects: { lift: 11.4, gain: 0.7, colour: '#ffb457' }, flood: true });
      const pools = new THREE.InstancedMesh(poolShape, poolMaterial, masts.length);
      masts.forEach(({ at, size }, k) => pools.setMatrixAt(k, new THREE.Matrix4().makeTranslation(at.x, at.y, at.z).scale(new THREE.Vector3(size, 1, size))));
      pools.computeBoundingSphere();
      pools.renderOrder = 2;
      pools.userData.pools = true;
      out.add(pools);
    }
    for (const p of site.data.windsocks) {
      const at = ground(p, 0);
      if (!at) return undefined;
      const post = new THREE.Mesh(mast, pole), flag = new THREE.Mesh(sock, socks);
      post.position.copy(at);
      flag.position.copy(at).y += 5.8;
      flag.userData.windsock = true;
      flags.push(flag);
      out.add(post, flag);
    }
    for (const p of site.data.towers) {
      const at = ground(p, 0);
      if (!at) return undefined;
      for (const { shape, material } of towerParts) {
        const m = new THREE.Mesh(shape, material);
        m.position.copy(at);
        out.add(m);
      }
      const light = new THREE.Points(beaconShape, beacon);
      light.position.copy(at);
      out.add(light);
    }
    // Floatplanes along the pond, about a quarter of the places taken (fewer on Low).
    const moored: THREE.Matrix4[] = [];
    for (const { lat, lon, angle } of site.data.moorings) {
      if (random() > (lite ? 0.12 : 0.25)) continue;
      const at = ground([lat, lon], PARKED_HEIGHT);
      if (!at) return undefined;
      moored.push(new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle), new THREE.Vector3(1, 1, 1)));
    }
    /** Rows of aircraft: the nearest get the whole model and a shadow, the rest a stand-in. */
    const fleet = (places: THREE.Matrix4[], afloat: boolean) => {
      const near = new THREE.InstancedBufferAttribute(new Float32Array(places.length * 16), 16);
      const far = new THREE.InstancedMesh(standIn, white, places.length);
      places.forEach((m, i) => {
        m.toArray(near.array, i * 16);
        far.setMatrixAt(i, m);
      });
      far.computeBoundingSphere();
      far.userData.parked = true;
      far.userData.afloat = afloat;
      out.add(far);
      const these: Fleet = { places, near, far, detailed: [], close: 0 };
      (out.userData.fleets ??= [] as Fleet[]).push(these);
      return these;
    };
    const fill = (rows: Fleet, geometry: THREE.BufferGeometry, material: THREE.Material, afloat: boolean) => {
      const copies = new THREE.InstancedMesh(geometry, material, rows.places.length);
      copies.instanceMatrix = rows.near;
      copies.boundingSphere = rows.far.boundingSphere;
      const shadow = shadows.of(copies, afloat ? PARKED_HEIGHT : PARKED_HEIGHT - APRON_DROP_M);
      for (const m of [copies, shadow]) {
        m.count = rows.close;
        m.userData.parked = true;
        m.userData.afloat = afloat;
        rows.detailed.push(m);
      }
      out.add(copies, shadow);
    };
    const ashore = parked.length ? fleet(parked, false) : null, adrift = moored.length ? fleet(moored, true) : null;
    if (adrift) fill(adrift, floats, aluminium, true);
    if (ashore || adrift) {
      void loadPieces().then(list => {
        for (const piece of list) {
          if (ashore) fill(ashore, piece.geometry, piece.material as THREE.Material, false);
          if (adrift) fill(adrift, piece.geometry, piece.material as THREE.Material, true);
        }
        sorted = 0;
      });
    }
    return out;
  }

  function clear() {
    for (const site of sites.values()) {
      // Parked aircraft share their shapes, so only the pavement is thrown away.
      site.group?.children.forEach(c => {
        if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose();
        else {
          const shape = (c as THREE.Mesh).geometry;
          if (![mast, sock, beaconShape, floats, standIn, signBoard, placeBoard, directionBoard, signPost, poolShape].includes(shape) && !towerShapes.has(shape)) shape.dispose();
        }
      });
      site.group = undefined;
    }
    group.clear();
    flags.length = 0; // Every site is built again after this.
  }

  let snow = 0;
  const shade = () => {
    lit.forEach(({ material, colour, floor }) => {
      material.color.copy(colour).multiplyScalar(Math.max(brightness, floor));
      // Frost and packed snow pale the pavement.
      if (material.map === tarmac) material.color.multiply(frosted(snow));
    });
    // The ramps are floodlit after dark, each mast lighting the asphalt round it (`lampk`), and the pavement beyond.
    rampNight.value = Math.max(0, 1 - brightness * 2) * (1 - snow * 0.4);
    // The lamps come up with the dusk and are out in the day: a bright sky behind an additive halo shows it as a pale yellow blob,
    // and a lamp at full strength in a winter noon or under dark cloud (brightness a little under 0.6) looked like a floodlight left on.
    const glow = lampGlow(brightness);
    signNight.value = glow;
    kitGlass.emissiveIntensity = glow;
    for (const m of [lamp, centreLamp, sodium, guardLamp]) {
      m.visible = glow > 0.002;
      m.uniforms.level.value = glow;
    }
    // The light pools on the ramps cost fill, so the Low tier has the lamp heads only.
    poolMaterial.visible = glow > 0.002 && !lite;
    poolMaterial.opacity = glow;
  };
  shade();

  return {
    group,
    get waiting() { return waiting; },
    /** How many small-field kits are drawn now (a diagnostic for `cost()`). */
    get kits() { let n = 0; for (const site of sites.values()) if (site.group?.visible) n += (site.group.userData.kits as number | undefined) ?? 0; return n; },
    /** The pieces of the Cessna model, for aircraft drawn elsewhere. */
    parkedModel: loadPieces,
    clear,
    setBrightness(value: number) {
      brightness = value;
      shade();
    },
    setSnow(value: number) {
      snow = value;
      shade();
    },
    /** The Low tier draws apron lamps as points only, with no pools of light. */
    setLite(on: boolean) {
      const changed = lite !== on;
      lite = on;
      shade();
      // Fewer aircraft are parked on Low.
      if (changed) clear();
    },
    load(data: Aeroway) {
      const site = (p: [number, number]) => {
        const key = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL / 2)}`;
        let s = sites.get(key);
        if (!s) sites.set(key, (s = { at: { lat: p[0], lon: p[1] }, data: { taxiways: [], aprons: [], windsocks: [], towers: [], moorings: [], kits: [] } }));
        return s.data;
      };
      data.taxiways.forEach(t => site(t[1][0]).taxiways.push(t));
      data.aprons.forEach(a => site(a[1][0]).aprons.push(a));
      aeroPoints = data.aprons.flatMap(a => a[1]);
      data.windsocks.forEach(w => site(w).windsocks.push(w));
      TOWERS.forEach(t => site(t).towers.push(t));
    },
    /** More aprons (rings of latitude and longitude, the first point repeated at the end), such as the stands at the gates. */
    addAprons(rings: [number, number][][], kind = PAD) {
      for (const ring of rings) {
        const key = `${Math.floor(ring[0][0] / CELL)},${Math.floor(ring[0][1] / CELL / 2)}`;
        let s = sites.get(key);
        if (!s) sites.set(key, (s = { at: { lat: ring[0][0], lon: ring[0][1] }, data: { taxiways: [], aprons: [], windsocks: [], towers: [], moorings: [], kits: [] } }));
        s.data.aprons.push([kind, ring]);
      }
      clear();
    },
    /** The float pond whose shore floatplanes are tied to. */
    setPond(ring: number[]) {
      for (const m of moorings(ring)) {
        const p: [number, number] = [m.lat, m.lon];
        const key = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL / 2)}`;
        let s = sites.get(key);
        if (!s) sites.set(key, (s = { at: { lat: p[0], lon: p[1] }, data: { taxiways: [], aprons: [], windsocks: [], towers: [], moorings: [], kits: [] } }));
        s.data.moorings.push(m);
      }
      clear(); // Build again with them.
    },
    /** Where the aircraft starts: nothing is parked there. */
    setStart(at: LatLon) {
      startAt = at;
      clear();
    },
    /** The runways, which taxiways run on to and stop short of. */
    setRunways(list: RunwayRect[]) {
      runways = list;
      clear();
    },
    /** The small-field kits (fieldKit.ts): each is built when the aircraft comes near, and only where the map has no apron of its own. */
    addKits(kits: Kit[]) {
      for (const k of kits) {
        const at = placeAt(k.frame, ...k.centre), key = `${Math.floor(at.lat / CELL)},${Math.floor(at.lon / CELL / 2)}`;
        let s = sites.get(key);
        if (!s) sites.set(key, (s = { at, data: { taxiways: [], aprons: [], windsocks: [], towers: [], moorings: [], kits: [] } }));
        s.data.kits.push(k);
      }
      clear();
    },
    /** Places where a building stands already (from the models of the fields): a kit leaves out its huts and drums beside them. */
    setOccupied(places: [number, number][]) {
      occupied = places;
      clear();
    },
    /** More windsocks, for fields the map has none for. */
    addWindsocks(places: [number, number][]) {
      places.forEach(w => {
        const key = `${Math.floor(w[0] / CELL)},${Math.floor(w[1] / CELL / 2)}`;
        let s = sites.get(key);
        if (!s) sites.set(key, (s = { at: { lat: w[0], lon: w[1] }, data: { taxiways: [], aprons: [], windsocks: [], towers: [], moorings: [], kits: [] } }));
        s.data.windsocks.push(w);
      });
      clear();
    },
    /** Surface wind, degrees true it blows from. */
    setWind(from: number, kts: number) {
      windFrom = from;
      windKts = kts;
    },
    /** Call every frame. Builds at most one patch of airfield each time. */
    update(at: LatLon, show: boolean, frozen = false) {
      group.visible = show;
      waiting = 0;
      // The beacon flashes by night and in poor light.
      const second = (performance.now() / 1000) % 3;
      beacon.color.set(second < 1.5 ? '#40ff70' : '#ffffff');
      // The same ramp as the lamps: a round green or white disc over a bright sky is a blob in the day, under dark cloud as well.
      const glow = lampGlow(brightness);
      beacon.visible = glow > 0.002 && second % 1.5 < 0.6;
      beacon.opacity = glow;
      if (!show) return;
      if (performance.now() - sorted > 500) {
        sorted = performance.now();
        eye.copy(local(at));
        for (const site of sites.values()) for (const rows of (site.group?.userData.fleets ?? []) as Fleet[]) arrange(rows);
      }
      // A windsock stands straight out at 15 knots and hangs in calm, never quite still.
      const t = performance.now() / 1000;
      flags.forEach((flag, i) => {
        const full = Math.min(1, windKts / 15), flutter = Math.sin(t * 7 + i) * 0.04 * full + Math.sin(t * 1.3 + i * 2) * 0.05;
        flag.rotation.set(0, Math.PI / 2 - ((windFrom + 180) * Math.PI) / 180 + flutter, -(1 - full) * 1.4 - 0.05 + flutter, 'YZX');
      });
      let built = false;
      for (const site of sites.values()) {
        const near = Math.abs(site.at.lat - at.lat) < 0.2 && distanceNm(site.at, at) < SHOW_NM;
        if (near && !site.group) {
          waiting++;
          if (!built) {
            site.group = build(site);
            if (site.group) {
              group.add(site.group);
              built = true;
            }
          }
        }
        if (site.group) {
          site.group.visible = near;
          // Parked aircraft are too small to see from far off.
          const close = near && distanceNm(site.at, at) < 2.5;
          // Floatplanes come out of the water before it freezes.
          site.group.children.forEach(c => c.userData.parked && (c.visible = close && !(frozen && c.userData.afloat)));
        }
      }
    },
  };
}
