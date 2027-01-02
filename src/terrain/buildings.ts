import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';
import { wallTint, type Rgb } from './roofs';
import { MEMBRANE_GLSL } from './roofGlsl';

/** [lat, lon, width m, depth m, angle anticlockwise from east, height m] from Overture Maps (OpenStreetMap, Microsoft, Esri, 3DEP). */
export type Building = [number, number, number, number, number, number];

const fract = (x: number) => x - Math.floor(x);
const CELL_LAT = 0.02, CELL_LON = 0.045, SHOW_NM = 5.5;
/** Beyond SHOW_NM a neighbourhood is drawn as plain instanced massing (the bigger buildings only, no windows or roofs) out to this distance. */
export const FAR_NM = 13, FAR_KEEP_NM = 15, FAR_MOST = 900;

/** The buildings worth drawing from afar: the largest footprints and the tall ones, at most `most`, biggest first. */
export function farMassing(list: Building[], most = FAR_MOST): Building[] {
  return list.filter(b => b[2] * b[3] >= 140 || b[5] >= 10).sort((a, b) => b[2] * b[3] * (1 + b[5] / 20) - a[2] * a[3] * (1 + a[5] / 20)).slice(0, most);
}

/**
 * The data gives a building with no measured height one of three stock values by footprint (4 m under 200 square metres,
 * 6 m under 2000, else 9 m), which made whole neighbourhoods the same height. This guesses a height from the footprint
 * instead (small sheds and garages low, houses 4.5 to 7 m, shops and halls a floor or three, big footprints taller and
 * varied), with a little of each building's own luck so that no two neighbours match. Only buildings that sit at a stock
 * value of their footprint's size are changed; a measured height is kept.
 */
export function guessHeight(b: Building): number {
  const [, , width, depth, , height] = b, area = width * depth;
  const stock = (height === 4 && area < 230) || (height === 6 && area > 170 && area < 2300) || (height === 9 && area > 1700);
  if (!stock) return height;
  const r = luck(b, 40), r2 = luck(b, 41);
  let h: number;
  if (area < 60) h = 3 + 1.5 * r;
  else if (area < 200) h = 4.5 + 2.4 * r * r + 0.1 * r2; // stays at or under 7 m: a house keeps its pitched roof
  else if (area < 2000) h = 5.5 + 3 * Math.min(1, (area - 200) / 1800) + 3.5 * r * r2 + 1.5 * r;
  else h = 7.5 + 4.5 * Math.min(1, (area - 2000) / 10000) + 3 * r * r2 + (r2 > 0.93 ? 6 : 0);
  return Math.round(h * 2) / 2;
}

/** The list with each building's height guessed where the data has none (a copy; the buildings that keep their height are shared). */
export function withGuessedHeights(list: Building[]): Building[] {
  return list.map(b => {
    const h = guessHeight(b);
    return h === b[5] ? b : [b[0], b[1], b[2], b[3], b[4], h];
  });
}

/** Answers whether a place is on a building, or close enough for a tree there to grow into it. */
export function builtOn(buildings: ArrayLike<number>[], margin = 5) {
  const size = 0.002, cells = new Map<string, ArrayLike<number>[]>();
  const key = (lat: number, lon: number) => `${Math.floor(lat / size)},${Math.floor(lon / (size * 2))}`;
  for (const b of buildings) {
    // Listed in every square its footprint can reach, including those between the corners of a big roof.
    const reach = Math.hypot(b[2], b[3]) / 2 + margin, dLat = reach / 111320, dLon = dLat / Math.cos((b[0] * Math.PI) / 180);
    const y0 = Math.floor((b[0] - dLat) / size), y1 = Math.floor((b[0] + dLat) / size);
    const x0 = Math.floor((b[1] - dLon) / (size * 2)), x1 = Math.floor((b[1] + dLon) / (size * 2));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const k = `${y},${x}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k)!.push(b);
      }
    }
  }
  return (lat: number, lon: number) => (cells.get(key(lat, lon)) ?? []).some(b => {
    const at = b[0], on = b[1], width = b[2], depth = b[3], angle = b[4];
    const east = (lon - on) * 111320 * Math.cos((at * Math.PI) / 180), north = (lat - at) * 111320;
    const a = (angle * Math.PI) / 180;
    return Math.abs(east * Math.cos(a) + north * Math.sin(a)) < width / 2 + margin
      && Math.abs(north * Math.cos(a) - east * Math.sin(a)) < depth / 2 + margin;
  });
}

/** Houses get pitched roofs; large buildings stay flat. */
const pitched = ([, , width, depth, , height]: Building) => width * depth < 260 && height <= 7;
/** About one house in four has its roof sloping at the ends too. */
const hipped = ([, , width, depth, angle]: Building) => (Math.floor(width * 3 + depth * 7 + angle)) % 4 === 0;
/** A mid-sized commercial building: a shop, office, workshop or hall of 250 to 4500 square metres, up to 12 m, at least 8 m across. */
const commercial = (b: Building) => !pitched(b) && b[2] * b[3] >= 250 && b[2] * b[3] < 4500 && b[5] <= 12 && Math.min(b[2], b[3]) >= 8;
/** A number from 0 to 1 for the building, from its own size, turn and place (so that equal boxes in different places differ). */
const pick = (b: Building) => fract(Math.sin(b[2] * 12.9898 + b[3] * 78.233 + b[4] * 37.719 + b[0] * 1289.898 + b[1] * 782.33) * 43758.5453);

export type RoofKind = 'gable' | 'hip' | 'shallow' | 'lowhip' | 'flat';
/**
 * The shape of a building's roof: a steep gable or hip on a house; on a mid-sized commercial building a low gable ('shallow', about a
 * quarter), a low hip ('lowhip', about one in six) or, for the rest, flat with a parapet; flat on everything else.
 */
export function roofKind(b: Building): RoofKind {
  if (pitched(b)) return hipped(b) ? 'hip' : 'gable';
  if (!commercial(b)) return 'flat';
  const r = pick(b);
  return r < 0.26 ? 'shallow' : r < 0.42 ? 'lowhip' : 'flat';
}
/** Which roof mesh a kind uses: 0 none, 1 the gable, 2 the hip. */
const meshOf = (k: RoofKind) => (k === 'gable' || k === 'shallow' ? 1 : k === 'hip' || k === 'lowhip' ? 2 : 0);
/** How high a roof of this kind rises over a box of this narrower side (metres): steep on a house, gentle on a commercial building. */
export function roofRise(kind: RoofKind, span: number): number {
  return kind === 'gable' || kind === 'hip' ? span * 0.35 : kind === 'flat' ? 0 : Math.min(span * 0.14, 4);
}

/** A small, stable number from 0 to 1 for a building and a purpose, so that its details are the same every time. */
export const luck = (b: Building, salt: number) => fract(Math.sin(b[0] * 1289.898 + b[1] * 782.33 + salt * 37.719) * 43758.5453);

/**
 * Tall buildings step in: the lower part is the full box, then a narrower shaft rises to the top and a plant room sits on it.
 * `low` is the share of the height the full footprint rises to, `foot` the shaft's share of the width and depth.
 * Null for anything under 36 m or narrower than 16 m, which stays one box.
 */
export function towerTier(b: Building): { low: number; foot: number } | null {
  if (b[5] < 36 || Math.min(b[2], b[3]) < 16) return null;
  return { low: 0.5 + 0.2 * luck(b, 1), foot: 0.7 + 0.12 * luck(b, 2) };
}

/** An entrance canopy over a door, on offices and shops: where along the front (metres from its middle), or null. */
export function canopyOf(b: Building): number | null {
  const [, , width, depth, , height] = b;
  if (pitched(b) || width * depth < 250 || width * depth > 3000 || height < 4.5 || width < 9) return null;
  return luck(b, 3) < 0.4 ? (luck(b, 4) - 0.5) * (width - 7) : null;
}

/** A chimney on a house's roof: where along the ridge (metres from the middle) and its look, or null. */
export function chimneyOf(b: Building): { at: number; brick: boolean } | null {
  if (!pitched(b) || luck(b, 5) > 0.45) return null;
  return { at: (luck(b, 6) - 0.5) * 0.5 * Math.max(b[2], b[3]), brick: luck(b, 7) < 0.6 };
}

/** Draws buildings as plain boxes, a neighbourhood at a time. */
/** The colour of a roof read from the aerial picture; null where it shows none, undefined while there is no picture yet. */
export type RoofAt = (lat: number, lon: number, width: number, depth: number, angle: number) => Rgb | null | undefined;

/** What is needed to repaint the buildings of a cell when a picture of the ground under them arrives. */
interface Painting {
  list: Building[];
  boxes: THREE.InstancedMesh;
  roofColour: THREE.InstancedBufferAttribute;
  /** The narrower upper shafts of tall buildings, their roof colours, and each building's shaft (-1 for none). */
  shafts?: THREE.InstancedMesh;
  shaftRoof?: THREE.InstancedBufferAttribute;
  shaftOf: Int32Array;
  tops: THREE.InstancedMesh;
  hipTops: THREE.InstancedMesh;
  /** Which roof mesh each building has, and its place in it: 0 none, 1 gable, 2 hip. */
  kind: Uint8Array;
  slot: Int32Array;
  /** Whether the building has had its colour from the picture, or the picture was looked at and gave none. */
  done: Uint8Array;
}

export function createBuildings(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null, shadows: Shadows, roofAt: RoofAt = () => undefined, farHeightAt: (p: LatLon) => number | null = () => null) {
  const group = new THREE.Group();
  const cells = new Map<string, { centre: LatLon; list: Building[]; mesh?: THREE.Group; painting?: Painting; far?: THREE.InstancedMesh }>();
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  /** 0 by day, 1 at night. */
  const night = { value: 0 }, snowed = { value: 0 };
  const walls = new THREE.MeshLambertMaterial();
  // Windows are worked out from the size of each box, so they are the same size on every building.
  walls.onBeforeCompile = shader => {
    shader.uniforms.night = night;
    shader.uniforms.snowed = snowed;
    shader.vertexShader = 'attribute vec3 roofColour;\nattribute float shaft;\nvarying float vShaft;\nvarying vec3 vRoof;\nvarying vec3 vMetres;\nvarying vec3 vSide, vSize;\nvarying float vLot;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vRoof = roofColour;
      vShaft = shaft;
      vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vMetres = position * vSize;
      vSide = normal;
      vLot = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291);
    `);
    shader.fragmentShader = `
      float chance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float speckle(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(chance(i), chance(i + vec2(1, 0)), f.x), mix(chance(i + vec2(0, 1)), chance(i + vec2(1, 1)), f.x), f.y);
      }
    ` + MEMBRANE_GLSL + 'uniform float night, snowed;\nvarying float vShaft;\nvarying vec3 vRoof;\nfloat snowy;\nvarying vec3 vMetres;\nvarying vec3 vSide, vSize;\nvarying float vLot;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        snowy = 0.0;
        float along = abs(vSide.x) > 0.5 ? vMetres.z : vMetres.x;
        float wall = step(abs(vSide.y), 0.5);
        float area = vSize.x * vSize.z;
        // What a building is, guessed from its size: houses, shops and flats, towers, sheds. Each has its own windows.
        float kHouse = 0.0, kTower = 0.0, kShop = 0.0, wide = 0.0, ribbon = 0.0, curtain = 0.0;
        float shed = step(900.0, area) * step(vSize.y, 9.5);
        float bayW = 3.2, floorH = 3.0;
        #ifndef LITE
        kHouse = step(area, 260.0) * step(vSize.y, 8.0);
        kTower = (1.0 - kHouse) * max(step(22.0, vSize.y), vShaft);
        float rest = (1.0 - kHouse) * (1.0 - kTower) * (1.0 - shed);
        // Some of the rest are shops with glass along the pavement; some have strips of glass instead of single windows.
        kShop = rest * step(0.55, fract(vLot * 3.7)) * step(vSize.y, 13.0);
        wide = max(kTower, rest * step(0.62, fract(vLot * 5.3)));
        // Offices come in three faces: punched windows, ribbon glazing in bands (spandrels between the floors), and curtain wall.
        float office = rest * step(9.0, vSize.y) * (1.0 - kShop) + kTower;
        float style = floor(fract(vLot * 41.0) * 3.0);
        ribbon = min(office, 1.0) * step(0.5, style) * step(style, 1.5);
        curtain = min(office, 1.0) * step(1.5, style);
        wide = max(wide, max(ribbon, curtain));
        bayW = mix(mix(3.2 + 1.4 * fract(vLot * 7.0), 2.4 + 1.0 * fract(vLot * 7.0), kHouse), 1.9 + 0.5 * fract(vLot * 7.0), kTower);
        floorH = mix(mix(3.0 + 0.6 * fract(vLot * 11.0), 2.8, kHouse), 3.9, kTower);
        #endif
        vec2 cell = vec2(along / bayW, (vMetres.y - 0.4) / floorH);
        vec2 f = fract(cell);
        // Fade the pattern out where it would only shimmer.
        float fine = 1.0 - smoothstep(0.25, 0.8, max(fwidth(cell.x), fwidth(cell.y)));
        vec2 lo = mix(vec2(0.3, 0.32), vec2(0.05, mix(0.3, 0.16, kTower)), wide);
        vec2 hi = mix(vec2(0.72, 0.78), vec2(0.95, mix(0.72, 0.84, kTower)), wide);
        lo = mix(lo, vec2(0.0, 0.3), ribbon); hi = mix(hi, vec2(1.0, 0.8), ribbon);
        lo = mix(lo, vec2(0.03, 0.08), curtain); hi = mix(hi, vec2(0.97, 0.96), curtain);
        float pane = wall * step(lo.x, f.x) * step(f.x, hi.x) * step(lo.y, f.y) * step(f.y, hi.y) * step(0.0, cell.y);
        float front = 0.0;
        #ifndef LITE
        // A shop's ground floor is glass between piers, with a dark fascia above.
        front = kShop * wall * step(0.15, vMetres.y) * step(vMetres.y, 3.0) * step(0.06, f.x) * step(f.x, 0.94);
        pane = mix(pane, front, kShop * step(vMetres.y, 3.4));
        diffuseColor.rgb *= 1.0 - 0.4 * kShop * wall * step(3.0, vMetres.y) * step(vMetres.y, 3.7);
        // The parapet along the top of a flat-roofed building is a band of another shade.
        diffuseColor.rgb *= 1.0 - 0.16 * wall * (1.0 - kHouse) * step(vSize.y - 0.55, vMetres.y);
        // A house has one door at the foot of a wall.
        float faceLen = abs(vSide.x) > 0.5 ? vSize.z : vSize.x;
        float doorAt = (fract(vLot * 17.0) - 0.5) * max(0.0, faceLen - 3.0);
        float door = kHouse * wall * step(0.5, vSide.z) * step(vMetres.y, 2.1) * step(abs(along - doorAt), 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.14, 0.11), door);
        #endif
        float prob = 0.38;
        float lit = step(0.62, fract(sin(dot(floor(cell) + floor(vLot * 64.0 + 0.5) * 1.5, vec2(12.9898, 78.233))) * 43758.5453));
        #ifndef LITE
        // Offices light whole floors, houses single windows, sheds almost none; shops are lit on the ground floor.
        float rnd = fract(sin(dot(floor(cell) + floor(vLot * 64.0 + 0.5) * 1.5, vec2(12.9898, 78.233))) * 43758.5453);
        float row = fract(sin(dot(vec2(floor(cell.y), floor(vLot * 64.0 + 0.5)), vec2(39.3, 17.7))) * 43758.5453);
        prob = mix(mix(0.4, 0.55, kTower), 0.3, kHouse) * (1.0 - 0.9 * shed);
        lit = step(1.0 - prob, mix(rnd, row, 0.6 * wide));
        lit = max(lit, front * step(0.2, rnd));
        #endif
        // Large low buildings are sheds and warehouses: ribbed metal, a few doors and no rows of windows.
        pane *= 1.0 - shed;
        float ribs = 1.0 - smoothstep(0.2, 0.7, fwidth(along / 0.9));
        diffuseColor.rgb *= 1.0 - shed * wall * ribs * 0.12 * step(0.5, fract(along / 0.9));
        vec2 bay = vec2(fract(along / 14.0 + vLot), vMetres.y / min(vSize.y, 4.5));
        float door2 = shed * wall * step(0.3, bay.x) * step(bay.x, 0.62) * step(bay.y, 0.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55, door2);
        // Glass gives back the sky, more in some panes than others; a pale frame and sill run round it.
        float inner = step(lo.x + 0.03, f.x) * step(f.x, hi.x - 0.03) * step(lo.y + 0.04, f.y) * step(f.y, hi.y - 0.04) * step(0.02, abs(f.x - 0.51) + wide);
        float frame = pane * (1.0 - mix(inner, 1.0, front));
        vec3 skyGlass = mix(vec3(0.2, 0.3, 0.42), vec3(0.3, 0.44, 0.6), kTower);
        vec3 glass = mix(vec3(0.035, 0.05, 0.075), skyGlass, chance(floor(cell) + vLot * 40.0) * f.y);
        // Curtain wall is tinted blue or green glass, brighter by panes; a ribbon's band is one long strip of the same.
        glass = mix(glass, glass * vec3(0.7, 1.1, 1.0) + vec3(0.02, 0.05, 0.05), curtain);
        glass *= 1.0 - 0.35 * curtain * step(f.y, 0.3);
        // Curtain wall has a dark slate spandrel between floors instead of a painted wall.
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(0.3, 0.35, 0.4), 0.6), curtain * wall);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(glass, diffuseColor.rgb * 1.3, frame), pane * fine);
        diffuseColor.rgb *= 1.0 - 0.08 * (1.0 - fine) * wall;
        // Shade gathers where walls meet the ground.
        diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.0, 4.0, vMetres.y);
        // In winter the plough and the drifts leave a ragged bank of snow along the foot of the walls.
        float bank = 1.0 + 0.7 * speckle(vec2(along * 0.7, vLot * 30.0)) + 0.3 * speckle(vec2(along * 2.3, vLot * 11.0));
        float drift = (1.0 - smoothstep(bank - 0.25, bank + 0.1, vMetres.y)) * wall * snowed;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.87), drift * 0.95);
        // Flat roofs are gravel, tar or metal, whatever colour the walls are, and hold snow.
        // Where the aerial picture showed the roof (the colour attribute is not negative), it has that colour.
        vec3 roof = mix(vec3(0.1, 0.11, 0.12), vec3(0.42, 0.41, 0.38), fract(vLot * 7.0));
        #ifndef LITE
        // Without a picture of it, a flat roof is tar, gravel, white membrane, green metal or tan, a building at a time.
        float pick = floor(fract(vLot * 23.0) * 5.0);
        roof = pick < 1.0 ? vec3(0.1, 0.11, 0.12) : pick < 2.0 ? vec3(0.4, 0.39, 0.36) : pick < 3.0 ? vec3(0.64, 0.65, 0.62) : pick < 4.0 ? vec3(0.2, 0.28, 0.25) : vec3(0.46, 0.4, 0.32);
        #endif
        roof = mix(roof, vRoof, step(0.0, vRoof.r));
        // Gravel, a raised rim, and on the bigger roofs the boxes of heating plant with their shadows.
        vec2 q = vMetres.xz;
        // Fine gravel, and broad stains where water has stood.
        roof *= 1.0 + (speckle(q * 2.5) - 0.5) * 0.2 * (1.0 - smoothstep(0.3, 1.0, fwidth(q.x * 2.5)));
        roof *= 0.82 + 0.36 * speckle(q / 6.0 + vLot * 40.0);
        #ifndef LITE
        // Roofs of tall buildings are seen from far off and above, so what stands out has to be large. A big flat roof is sheets of
        // membrane with seams and soft stains (roofGlsl.ts), gentler the bigger it is; the hard-edged patches of new membrane
        // and old are for the smaller roofs only, so that a warehouse does not show a checker.
        float tallRoof = smoothstep(12.0, 18.0, vSize.y);
        float bigRoof = smoothstep(700.0, 2500.0, area);
        float big = (1.0 + 0.5 * tallRoof) * (0.7 + 0.6 * fract(vLot * 3.3));
        vec2 patchAt = q / (5.0 * big) + vLot * 50.0;
        float patchD = chance(floor(patchAt) + 0.5);
        roof *= 1.0 + (patchD - 0.5) * 0.6 * step(0.3, chance(floor(patchAt) + 9.7)) * (0.6 + 0.4 * tallRoof) * (1.0 - 0.9 * bigRoof);
        // A few patches are a different membrane altogether (lighter, greener or darker), not only a shade.
        float repair = step(0.8, chance(floor(patchAt) + 23.1)) * (1.0 - bigRoof);
        roof = mix(roof, mix(roof * vec3(0.7, 0.85, 0.8), vec3(0.62, 0.63, 0.6), step(0.5, chance(floor(patchAt) + 4.4))), repair * 0.7);
        roof = membrane(q, vLot, area, roof);
        roof *= 0.94 + 0.12 * (speckle(q / 14.0 + vLot * 23.0) - 0.5) * 2.0 * (0.5 + tallRoof);
        #endif
        float edge = min(vSize.x * 0.5 - abs(q.x), vSize.z * 0.5 - abs(q.y));
        #ifndef LITE
        // Rooftop plant: each building has its own spacing and share of boxes (one in five has none), and each box its own size, place, kind and shade.
        float spacing = (6.0 + 6.0 * fract(vLot * 13.0)) * (1.0 + 0.4 * tallRoof + 0.5 * bigRoof), dense = 0.55 + 0.35 * fract(vLot * 29.0);
        vec2 plot = floor(q / spacing), in_ = fract(q / spacing) * spacing;
        vec2 lot = plot + floor(vLot * 64.0 + 0.5) * 0.7;
        vec4 dice = vec4(chance(lot * 1.37 + 3.1), chance(lot * 2.11 + 7.7), chance(lot * 0.73 + 1.9), chance(lot * 1.91 + 5.3));
        // A few are long skylights or ducts instead of boxes.
        float strip = step(0.82, dice.z);
        vec2 from = (0.08 + 0.3 * dice.xy) * spacing, wideBox = (0.2 + 0.3 * dice.zw) * spacing;
        wideBox = mix(wideBox, vec2(spacing * 0.6, spacing * 0.12 + 0.5), strip);
        float there = step(1.0 - dense * 0.4 * (1.0 - 0.5 * bigRoof), chance(lot + 17.0)) * step(mix(300.0, 90.0, tallRoof), vSize.x * vSize.z) * step(2.0, edge) * step(0.2, fract(vLot * 19.0));
        vec2 inside = step(from, in_) * step(in_, from + wideBox);
        float unit = there * inside.x * inside.y;
        vec2 umbra = step(from + 0.5, in_) * step(in_, from + wideBox + 1.2);
        float shadowed = there * umbra.x * umbra.y * (1.0 - unit);
        roof = mix(roof, roof * 0.55, shadowed);
        // Ducts and air handlers run from dark grey to bright zinc; a few are rust or weathered green.
        vec3 plant = mix(vec3(0.24, 0.26, 0.28), vec3(0.66, 0.68, 0.7), dice.x * dice.x);
        plant = mix(plant, vec3(0.5, 0.31, 0.24), step(0.93, dice.w));
        plant = mix(plant, vec3(0.3, 0.42, 0.5), strip * 0.8);
        roof = mix(roof, plant, unit * (1.0 - 0.25 * bigRoof));
        #endif
        float rim = 1.0 - step(0.45, edge);
        roof = mix(roof, diffuseColor.rgb * 1.15, rim);
        roof *= 1.0 - 0.25 * step(0.45, edge) * (1.0 - smoothstep(0.45, 1.6, edge));
        vec3 white = mix(vec3(0.75, 0.78, 0.82), roof, 0.15);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(roof, white, snowed), step(0.5, vSide.y));
        // Snow is lit by the whole sky, not only by a low orange sun, so it stays white; see the emissive lift below.
        snowy = max(drift, snowed * step(0.5, vSide.y));
      `)
      .replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        // Houses and shops glow warm, offices and flats are as often cold white.
        vec3 lamp = mix(vec3(1.0, 0.72, 0.35), vec3(0.78, 0.86, 1.0), step(0.5, fract(vLot * 9.0)) * (1.0 - kHouse) * (1.0 - shed));
        totalEmissiveRadiance += lamp * night * mix(0.08 * (prob / 0.38) * step(abs(vSide.y), 0.5), pane * lit, fine);
        totalEmissiveRadiance += vec3(0.6, 0.64, 0.7) * 0.4 * snowy * (1.0 - night);
      `);
  };
  // A gable roof on a unit base, its ridge along x.
  const gable = new THREE.BufferGeometry().setFromPoints([
    [-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0], [-0.5, 0, 0.5], [0.5, 1, 0], [-0.5, 1, 0],
    [0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, 0], [0.5, 0, -0.5], [-0.5, 1, 0], [0.5, 1, 0],
    [0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, 0], [-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0],
  ].map(p => new THREE.Vector3(...(p as [number, number, number]))));
  gable.computeVertexNormals();
  // A hipped roof: the same, with the ends sloping too.
  const hip = new THREE.BufferGeometry().setFromPoints([
    [-0.5, 0, 0.5], [0.5, 0, 0.5], [0.25, 1, 0], [-0.5, 0, 0.5], [0.25, 1, 0], [-0.25, 1, 0],
    [0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.25, 1, 0], [0.5, 0, -0.5], [-0.25, 1, 0], [0.25, 1, 0],
    [0.5, 0, 0.5], [0.5, 0, -0.5], [0.25, 1, 0], [-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.25, 1, 0],
  ].map(p => new THREE.Vector3(...(p as [number, number, number]))));
  hip.computeVertexNormals();
  const roofing = new THREE.MeshLambertMaterial();
  // Snow lies on a pitched roof in patches, over whatever colour the shingles are.
  roofing.onBeforeCompile = shader => {
    shader.uniforms.snowed = snowed;
    shader.uniforms.night = night;
    shader.vertexShader = 'varying vec3 vMetres;\nvarying float vLot;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vMetres = position * vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vLot = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291);
    `);
    shader.fragmentShader = `
      float chance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float speckle(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(chance(i), chance(i + vec2(1, 0)), f.x), mix(chance(i + vec2(0, 1)), chance(i + vec2(1, 1)), f.x), f.y);
      }
    ` + 'uniform float snowed, night;\nfloat cover;\nvarying vec3 vMetres;\nvarying float vLot;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float drifts = speckle(vMetres.xz * 0.9 + vLot * 40.0) * 0.6 + speckle(vMetres.xz * 3.1) * 0.25;
      // A pitched roof under a winter sky is white nearly everywhere, with only a few bare patches.
      cover = smoothstep(0.1, 0.4, snowed * 1.15 - drifts * 0.5);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.87), cover);
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.6, 0.64, 0.7) * 0.4 * cover * (1.0 - night);
    `);
  };
  /** Canopies, chimneys and plant rooms. */
  const trim = new THREE.MeshLambertMaterial();
  const roofs = ['#6a4a43', '#454d55', '#545c4e', '#83878b', '#5b4b40', '#9a9d9e'].map(c => new THREE.Color(c));
  const colours = ['#b9b4a8', '#989ea3', '#a38b78', '#d6d3ca', '#7d8a94', '#8f6a60', '#c2b49a'].map(c => new THREE.Color(c));

  const paletteWall = (b: Building) => colours[(b[2] * 7 + b[3] * 3 + b[4]) % colours.length];
  const paletteRoof = (b: Building) => roofs[(b[2] + b[3] * 5 + b[4] * 3) % roofs.length];
  /** No two neighbours quite alike: each building's wall is a little lighter or darker than the palette colour. */
  const lightness = (b: Building) => 0.88 + 0.24 * fract(Math.sin(b[0] * 1289.898 + b[1] * 782.33) * 43758.5453);
  const tint = new THREE.Color(), base = new THREE.Color();
  const srgb = (c: Rgb) => tint.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

  /** Gives building `i` its colours: those read from the aerial picture if it has any, else the palette. */
  function paint(p: Painting, i: number, found: Rgb | null) {
    const b = p.list[i];
    let wallColour: THREE.Color;
    if (found) {
      p.roofColour.setXYZ(i, ...srgb(found).toArray() as [number, number, number]);
      const wall = base.copy(paletteWall(b)).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
      const mixed = wallTint([wall.r * 255, wall.g * 255, wall.b * 255], found);
      wallColour = srgb(mixed);
    } else {
      p.roofColour.setXYZ(i, -1, -1, -1);
      wallColour = tint.copy(paletteWall(b)).multiplyScalar(lightness(b));
    }
    p.boxes.setColorAt(i, wallColour);
    const shaft = p.shaftOf[i];
    if (shaft >= 0 && p.shafts && p.shaftRoof) {
      // The shaft is the same stone and glass a little lighter, with the same roof.
      p.shaftRoof.setXYZ(shaft, p.roofColour.getX(i), p.roofColour.getY(i), p.roofColour.getZ(i));
      p.shafts.setColorAt(shaft, wallColour.multiplyScalar(1.08));
    }
    if (p.kind[i]) {
      const mesh = p.kind[i] === 2 ? p.hipTops : p.tops;
      mesh.setColorAt(p.slot[i], found ? srgb(found) : paletteRoof(b));
    }
  }

  // Far massing: the bigger buildings of a distant neighbourhood as plain lit boxes in one instanced draw, hazed like the rest of the scene.
  const massNight = { value: 0 };
  const massing = new THREE.MeshLambertMaterial();
  massing.onBeforeCompile = shader => {
    shader.uniforms.snowed = snowed;
    shader.uniforms.night = massNight;
    shader.vertexShader = 'varying float vMass, vTop, vUp;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vMass = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291);
      vTop = position.y;
      vUp = normal.y;
    `);
    shader.fragmentShader = 'uniform float snowed, night;\nvarying float vMass, vTop, vUp;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        // No two far buildings alike: walls darker toward the ground and a little lighter or darker each, flat roofs of tar, gravel
        // and membrane in greys that vary, so that a far town is not one tone of paint.
        diffuseColor.rgb *= (0.84 + 0.3 * vMass) * mix(0.82, 1.04, vTop);
        vec3 roofGrey = vec3(0.05 + 0.3 * fract(vMass * 7.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, roofGrey * vec3(1.0, 1.0, 0.97), 0.7 * step(0.5, vUp));
        // Snow lies on the roofs, which is most of what is seen from far off and above.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.88, 0.9), snowed * 0.55);
      `)
      .replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        // A few lit windows and yard lamps: a far town is not black at night.
        totalEmissiveRadiance += vec3(1.0, 0.72, 0.38) * 0.11 * night;
      `);
  };
  function makeFar(list: Building[]): THREE.InstancedMesh | undefined {
    const chosen = farMassing(list);
    const matrices: THREE.Matrix4[] = [], colours: THREE.Color[] = [];
    const turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), size = new THREE.Vector3();
    for (const b of chosen) {
      const at = { lat: b[0], lon: b[1] };
      const ground = heightAt(at) ?? farHeightAt(at);
      if (ground === null) return undefined; // The elevation is still loading.
      turn.setFromAxisAngle(up, (b[4] * Math.PI) / 180);
      // Sunk a little, so that a coarse ground never leaves one floating.
      matrices.push(new THREE.Matrix4().compose(local(at).setY(ground - 3), turn, size.set(b[2], b[5] + 3, b[3]).clone()));
      colours.push(new THREE.Color().copy(paletteWall(b)).multiplyScalar(lightness(b)));
    }
    if (!matrices.length) return undefined;
    const mesh = new THREE.InstancedMesh(box, massing, matrices.length);
    matrices.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, colours[i]); });
    mesh.computeBoundingSphere();
    return mesh;
  }
  function dropFar(cell: { far?: THREE.InstancedMesh }) {
    if (!cell.far) return;
    group.remove(cell.far);
    cell.far.dispose();
    cell.far = undefined;
  }
  function make(list: Building[]): { group: THREE.Group; painting: Painting } | undefined {
    const ground: number[] = [];
    for (const [lat, lon] of list) {
      const h = heightAt({ lat, lon });
      if (h === null) return undefined; // Elevation still loading.
      ground.push(h);
    }
    const kinds = list.map(roofKind);
    const houses = kinds.filter(k => meshOf(k) === 1).length, hips = kinds.filter(k => meshOf(k) === 2).length;
    // Each cell has its own copy of the box, which carries the colour of every roof.
    const geometry = box.clone();
    const roofColour = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3).fill(-1), 3);
    geometry.setAttribute('roofColour', roofColour);
    const boxes = new THREE.InstancedMesh(geometry, walls, list.length), tops = new THREE.InstancedMesh(gable, roofing, houses), hipTops = new THREE.InstancedMesh(hip, roofing, hips);
    const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), size = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    // Towers step in, houses get chimneys and offices canopies; none of that on Low graphics.
    const fine = !walls.defines?.LITE;
    const tiers = fine ? list.map(towerTier) : list.map(() => null);
    const nShafts = tiers.filter(Boolean).length;
    const shaftGeometry = box.clone();
    const shaftRoof = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, nShafts) * 3).fill(-1), 3);
    shaftGeometry.setAttribute('roofColour', shaftRoof);
    shaftGeometry.setAttribute('shaft', new THREE.Float32BufferAttribute(new Float32Array(box.getAttribute('position').count).fill(1), 1));
    const shafts = nShafts ? new THREE.InstancedMesh(shaftGeometry, walls, nShafts) : undefined;
    const extras: { m: THREE.Matrix4; c: THREE.Color }[] = [];
    const painting: Painting = { list, boxes, roofColour, shafts, shaftRoof, shaftOf: new Int32Array(list.length).fill(-1), tops, hipTops, kind: new Uint8Array(list.length), slot: new Int32Array(list.length), done: new Uint8Array(list.length) };
    let roof = 0, hipRoof = 0, shaft = 0;
    const local3 = new THREE.Vector3();
    /** A box in the building's own frame: its middle (x along the width, z along the depth, y up from the ground) and its size; `tilt` turns it about its own x or z axis. */
    const piece = (at: THREE.Vector3, q: THREE.Quaternion, x: number, y: number, z: number, w: number, h: number, d: number, colour: string | THREE.Color, tilt?: { axis: 'x' | 'z'; angle: number }) => {
      local3.set(x, y, z).applyQuaternion(q).add(at);
      const turned = tilt ? q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(tilt.axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1), tilt.angle)) : q;
      extras.push({ m: new THREE.Matrix4().compose(local3.clone(), turned, new THREE.Vector3(w, h, d)), c: new THREE.Color(colour) });
    };
    list.forEach((b, i) => {
      const [lat, lon, width, depth, angle, height] = b;
      const at = local({ lat, lon }).setY(ground[i] - 0.5);
      // Anticlockwise from east is a positive turn about the up axis.
      turn.setFromAxisAngle(up, (angle * Math.PI) / 180);
      const tier = tiers[i], low = tier ? height * tier.low : height;
      boxes.setMatrixAt(i, matrix.compose(at, turn, size.set(width, low + 0.5, depth)));
      if (tier && shafts) {
        const top = at.clone().setY(ground[i] + low);
        shafts.setMatrixAt(shaft, matrix.compose(top, turn, size.set(width * tier.foot, height - low, depth * tier.foot)));
        painting.shaftOf[i] = shaft++;
        // A plant room on the roof, off centre.
        piece(at.clone().setY(ground[i] + height), turn, (luck(b, 8) - 0.5) * width * 0.25, 0, (luck(b, 9) - 0.5) * depth * 0.25, width * 0.32, 3 + 3 * luck(b, 10), depth * 0.3, '#8d9196');
      }
      // Pitched roofs (houses) and shallow ones (halls): one instanced mesh each, the ridge along the longer side.
      const across = width < depth, span = Math.min(width, depth), run = Math.max(width, depth);
      const kind = kinds[i], rise = roofRise(kind, span);
      if (kind !== 'flat') {
        const roofTurn = new THREE.Quaternion().setFromAxisAngle(up, ((angle + (across ? 90 : 0)) * Math.PI) / 180);
        const top = at.clone();
        top.y += height + 0.5;
        matrix.compose(top, roofTurn, size.set(run + 0.6, rise, span + 0.6));
        if (meshOf(kind) === 2) {
          hipTops.setMatrixAt(hipRoof, matrix);
          painting.kind[i] = 2;
          painting.slot[i] = hipRoof++;
        } else {
          tops.setMatrixAt(roof, matrix);
          painting.kind[i] = 1;
          painting.slot[i] = roof++;
        }
      }
      if (fine && !tier) {
        const canopy = canopyOf(b);
        if (canopy !== null) piece(at.clone().setY(ground[i] + 2.9), turn, canopy, 0, depth / 2 + 0.15, 4.4, 0.28, 2.6, luck(b, 11) < 0.5 ? '#3b4147' : '#a8aaa8');
        const base = ground[i] + height;
        /** A piece set by where along the ridge (`u`) and across it (`v`), whichever way the building's box lies. */
        const onRoof = (u: number, v: number, y: number, w: number, h: number, d: number, colour: string | THREE.Color, slope = 0) =>
          piece(at.clone().setY(base), turn, across ? v : u, y, across ? u : v, across ? d : w, h, across ? w : d, colour, slope ? { axis: across ? 'z' : 'x', angle: slope } : undefined);
        const chimney = chimneyOf(b);
        if (chimney) {
          // From inside the roof up past its ridge.
          const high = rise * 0.7 + 1.3;
          onRoof(chimney.at, 0, rise * 0.3 + high / 2, 0.7, high, 0.7, chimney.brick ? '#7a4a3f' : '#55595d');
        }
        if (pitched(b)) {
          const roofColour = paletteRoof(b);
          // Dormers: a small window box with its own little gable roof, on the slope facing the front, on longer houses.
          const dormers = luck(b, 12) < 0.4 && run >= 10 && span >= 7 ? (run >= 16 ? 2 : 1) : 0;
          for (let k = 0; k < dormers; k++) {
            const u = dormers === 1 ? (luck(b, 13) - 0.5) * run * 0.3 : (k ? 1 : -1) * run * 0.22;
            const v = span * 0.2, y = rise * (1 - 0.4) + 0.1;
            onRoof(u, v, y, 1.9, 1.5, 1.6, '#cfcac0');
            // The dormer's two roof slopes, and the dark window in its face.
            for (const side of [-1, 1]) onRoof(u, v + side * 0.5, y + 0.95, 2.3, 0.14, 1.1, roofColour, side * (across ? -0.6 : 0.6));
            onRoof(u, v + 0.82, y + 0.05, 1.0, 0.8, 0.08, '#2a3036');
          }
          // Plumbing vents: thin pipes with a cap, on the back slope near the ridge.
          const pipes = luck(b, 14) < 0.7 ? 1 + Math.floor(luck(b, 15) * 2.5) : 0;
          for (let k = 0; k < pipes; k++) {
            const u = (luck(b, 16 + k) - 0.5) * run * 0.7, v = -span * (0.12 + 0.1 * luck(b, 19 + k));
            const y = rise * (1 - Math.abs(v) / (span / 2));
            onRoof(u, v, y + 0.4, 0.2, 0.9, 0.2, '#30343a');
            onRoof(u, v, y + 0.92, 0.34, 0.08, 0.34, '#30343a');
          }
        } else if (luck(b, 22) < 0.55 && width * depth > 120) {
          // Halls and flat roofs: a few box ventilators and a round cowl or two.
          const n = 1 + Math.floor(luck(b, 23) * 3);
          for (let k = 0; k < n; k++) {
            const u = (luck(b, 24 + k) - 0.5) * run * 0.7, v = (luck(b, 28 + k) - 0.5) * span * 0.5;
            const y = kind !== 'flat' ? rise * (1 - Math.abs(v) / (span / 2)) : 0;
            if (luck(b, 32 + k) < 0.5) onRoof(u, v, y + 0.55, 0.8, 1.1, 0.8, '#b9bcbe');
            else {
              onRoof(u, v, y + 0.35, 0.25, 0.7, 0.25, '#7b7f84');
              onRoof(u, v, y + 0.85, 0.9, 0.4, 0.9, '#9fa3a7');
            }
          }
        }
      }
      const found = roofAt(lat, lon, width, depth, angle);
      painting.done[i] = found === undefined ? 0 : 1;
      paint(painting, i, found ?? null);
    });
    const group = new THREE.Group();
    for (const mesh of [boxes, ...(shafts ? [shafts] : []), ...(houses ? [tops] : []), ...(hips ? [hipTops] : [])]) {
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    group.add(shadows.of(boxes));
    if (shafts) group.add(shadows.of(shafts));
    if (extras.length) {
      const details = new THREE.InstancedMesh(box, trim, extras.length);
      extras.forEach((e, k) => { details.setMatrixAt(k, e.m); details.setColorAt(k, e.c); });
      details.computeBoundingSphere();
      group.add(details);
    }
    return { group, painting };
  }

  /** A close picture of the ground has arrived: buildings on it that have only the palette take their colours from it. */
  function repaint(south: number, north: number, west: number, east: number) {
    for (const cell of cells.values()) {
      const p = cell.painting;
      if (!p) continue;
      const lat = cell.centre.lat, lon = cell.centre.lon;
      if (lat + CELL_LAT / 2 < south || lat - CELL_LAT / 2 > north || lon + CELL_LON / 2 < west || lon - CELL_LON / 2 > east) continue;
      let changed = false;
      p.list.forEach((b, i) => {
        if (p.done[i] || b[0] < south || b[0] >= north || b[1] < west || b[1] >= east) return;
        const found = roofAt(b[0], b[1], b[2], b[3], b[4]);
        if (found === undefined) return;
        p.done[i] = 1;
        paint(p, i, found);
        changed = true;
      });
      if (!changed) continue;
      p.roofColour.needsUpdate = true;
      if (p.shaftRoof) p.shaftRoof.needsUpdate = true;
      if (p.shafts?.instanceColor) p.shafts.instanceColor.needsUpdate = true;
      if (p.boxes.instanceColor) p.boxes.instanceColor.needsUpdate = true;
      for (const m of [p.tops, p.hipTops]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  function clear() {
    for (const cell of cells.values()) {
      cell.mesh?.children.forEach(m => {
        (m as THREE.InstancedMesh).dispose();
        // The box of each cell is its own copy.
        if (m === cell.painting?.boxes || m === cell.painting?.shafts) (m as THREE.InstancedMesh).geometry.dispose();
      });
      cell.mesh = undefined;
      cell.painting = undefined;
      cell.far?.dispose();
      cell.far = undefined;
    }
    group.clear();
  }

  let waiting = 0;

  return {
    get waiting() { return waiting; },
    group,
    /** Lights the windows as it gets dark; snow covers the roofs. */
    setConditions(daylight: number, snow: number) {
      snowed.value = snow;
      night.value = massNight.value = Math.max(0, Math.min(1, (0.7 - daylight) * 2));
    },
    /** Call when the origin of the world moves. */
    clear,
    /** The Low tier keeps the plain window grid and roofs: no shop fronts, doors, rooftop plant or lit floors. */
    setLite(lite: boolean) {
      if (!!walls.defines?.LITE === lite) return;
      walls.defines = lite ? { LITE: '' } : {};
      walls.needsUpdate = true;
      // Towers, canopies and chimneys are built (or left out) with each neighbourhood: build them again.
      if (cells.size) clear();
    },
    /** Call when a picture of the ground arrives, with its bounds (degrees). */
    repaint,
    load(buildings: Building[]) {
      for (const b of buildings) {
        const y = Math.floor(b[0] / CELL_LAT), x = Math.floor(b[1] / CELL_LON), key = `${y},${x}`;
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = { centre: { lat: (y + 0.5) * CELL_LAT, lon: (x + 0.5) * CELL_LON }, list: [] }));
        cell.list.push(b);
      }
    },
    /** Call every frame. Builds at most one neighbourhood each time. */
    update(at: LatLon, show: boolean) {
      group.visible = show;
      if (!show) return;
      let built = false, builtFar = false;
      waiting = cells.size ? 0 : 1;
      for (const cell of cells.values()) {
        const away = Math.abs(cell.centre.lat - at.lat) < 0.3 ? distanceNm(cell.centre, at) : 99;
        const near = Math.abs(cell.centre.lat - at.lat) < 0.1 && away < SHOW_NM;
        // The ring beyond the detailed neighbourhoods, one cell a frame; let go again well past it.
        if (!near && away < FAR_NM && !cell.far && !builtFar && !walls.defines?.LITE) {
          cell.far = makeFar(cell.list);
          if (cell.far) {
            group.add(cell.far);
            builtFar = true;
          }
        }
        if (cell.far) {
          if ((near && cell.mesh) || away > FAR_KEEP_NM || walls.defines?.LITE) dropFar(cell);
        }
        if (near && !cell.mesh) waiting++;
        if (near && !cell.mesh && !built) {
          const made = make(cell.list);
          if (made) {
            cell.mesh = made.group;
            cell.painting = made.painting;
            group.add(cell.mesh);
            built = true;
          }
        }
        if (cell.mesh) cell.mesh.visible = near;
      }
    },
  };
}
