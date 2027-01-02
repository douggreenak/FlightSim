import * as THREE from 'three';
import { doubleFlash } from './terrain/lighting';
import { SHARP } from './ui/panel';
import { paintCdu } from './ui/cduDraw';
import { LENSES } from './ui/lampSpots';
import { FUEL_LEVERS, FUEL_SWITCHES } from './ui/overheadSwitches';
import { LAMP_LENSES } from './ui/lampMap';
import { LAMP_COLOUR, type LampName } from './sim/systems737';
import { CDU_SCREEN, CDU_UNIT_X, cduKeyPlaces, keyName, type KeypadTexture } from './ui/cduModel';
import { keypadSize, paintKeypad } from './ui/cduKeypad';
import type { CduScreen } from './ui/cdu';
import { SCREEN_H, SCREEN_W, STANDBY_H, STANDBY_W } from './ui/panel737';
import { pose, rig, type Step, type Values } from './rig';
import { addSpoilerWells } from './spoilerWells';
import { cessnaValues, jetValues, type Motion } from './motion';
import { cloth, dress, dropInside, dropSlivers, splitByKind, type Facet, type Look } from './cabin';
import { cabinFittings, floorShade, fuelFillers, fuelSelector, lettering as labelSheet, pedalFittings, seatBelts, seatDetails, trimPointer, trimWheelIndex, windscreenFrame, type CabinKit, type Label } from './cessnaCabin';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { fontEpoch, loadCockpitFonts } from './fonts';
import { createWindscreen, type WindscreenView } from './windscreen';
import { backlightAt, cabinLight, deck, dialExposure, GLOW_GATE, neutralLit, postLight, postLit, roomSeenFromOutside, shadeCabin, type Finish } from './cabinShade';
import { YOKE_PIVOT, liftDecal, windowSeals, yokeGeometry } from './deckParts';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildDecor, windowShades } from './jetDecor';
import { propAngle, propLook } from './sim/engineSpeed';
import { createFanBlurs } from './fanBlur';
import { createPropBlur } from './propBlur';
import { PLAYER_REGISTRATION, registrationMaterial, registrationPatches } from './registration';
import { capFor, fitSize, TEXTURE_CAP, textureBytes } from './textureBudget';
import { STAND_HEIGHT, bakeProxy, contactPatches, type ParkedProxy } from './terrain/parkedShadow';

export type AircraftId = 'c172' | 'b738max';

export type { Motion };

interface MaterialInfo { map: string | null; color: [number, number, number]; opacity: number; glass: boolean; decal?: boolean; metal?: number; rough?: number; oneSide?: boolean;
  /** A tangent-space normal map, a grime layer to tile over the paint, and a picture of how it glows after dark. */
  normal?: string; dirt?: boolean; glow?: string }

const base = () => `${import.meta.env.BASE_URL}models/`;
const textures = new Map<string, THREE.Texture>();
const imageLoader = new THREE.ImageLoader();
/** Where each file picture came from and its size on disk, to draw it again at another size (see `setTextureCap`). */
const sources = new Map<THREE.Texture, { url: string; width: number; height: number }>();
let textureCap = TEXTURE_CAP.high;

/**
 * Fills `t` from a file, drawn no larger than the tier's cap. A picture that fits is used as it is (the browser may
 * forget its pixels and decode it again, so it costs little memory off screen); a larger one is scaled by the
 * browser as it goes, and the full-size copy is let go.
 */
function fill(t: THREE.Texture, url: string) {
  // Only the newest request for a picture counts: the tier may change again while a file is still on its way.
  const ticket = (t.userData.ticket = ((t.userData.ticket as number | undefined) ?? 0) + 1);
  imageLoader.load(url, img => {
    if (t.userData.ticket !== ticket) return;
    const width = img.naturalWidth, height = img.naturalHeight, [w, h] = fitSize(width, height, capFor(url, textureCap));
    sources.set(t, { url, width, height });
    const current = t.image as { width: number; height: number } | undefined;
    const set = (image: TexImageSource, flipped: boolean) => {
      // A picture of another size needs a new GPU allocation.
      if (current) t.dispose();
      const old = t.image as unknown;
      t.image = image;
      if (old instanceof ImageBitmap && old !== image) old.close();
      t.flipY = !flipped;
      t.needsUpdate = true;
    };
    if (current && current.width === w && current.height === h) return;
    if (w === width && h === height) set(img, false);
    else {
      createImageBitmap(img, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high', imageOrientation: 'flipY', premultiplyAlpha: 'none' })
        .then(bitmap => { if (t.userData.ticket === ticket) set(bitmap, true); else bitmap.close(); }, () => { if (t.userData.ticket === ticket) set(img, false); });
    }
  });
}

/** The tier's picture size limit changed: pictures already loaded are drawn again at the new size (the files come from the browser's cache). */
export function setTextureCap(cap: number) {
  if (cap === textureCap) return;
  textureCap = cap;
  for (const [t, { url, width, height }] of sources) {
    const current = t.image as { width: number; height: number } | undefined, [w, h] = fitSize(width, height, capFor(url, cap));
    if (current && (current.width !== w || current.height !== h)) fill(t, url);
  }
}

/** How many pictures the aircraft hold in graphics memory, and roughly how much (8-bit colour with mipmaps), for the debug readout. */
export function textureUse(uploaded: (t: THREE.Texture) => boolean) {
  let count = 0, bytes = 0;
  const seen = new Set<THREE.Texture>();
  for (const t of textures.values()) {
    const image = t.image as { width?: number; height?: number } | undefined;
    if (seen.has(t) || !image?.width || !uploaded(t)) continue;
    seen.add(t);
    count++;
    bytes += textureBytes(image.width, image.height!);
  }
  return { count, megabytes: bytes / 2 ** 20 };
}

/**
 * Lets go of the graphics memory of an aircraft that is not on show: its pictures and its meshes. They go up again by
 * themselves the next time it is drawn, so swapping back costs a moment and nothing else. The sky reflections and
 * anything else drawn into by the renderer are left alone.
 */
export function releaseGpu(...roots: THREE.Object3D[]) {
  const done = new Set<unknown>();
  const free = (t: unknown) => {
    const tex = t as THREE.Texture | null | undefined;
    if (!tex?.isTexture || tex.isRenderTargetTexture || done.has(tex)) return;
    done.add(tex);
    tex.dispose();
  };
  for (const root of roots) root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!done.has(mesh.geometry)) { done.add(mesh.geometry); mesh.geometry.dispose(); }
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const value of Object.values(m)) free(value);
    }
  });
}
let clothGrain: THREE.Texture | undefined;
/** Low graphics leaves out the normal maps and the grime: a phone or an old laptop has no memory to spare for them. */
let lowDetail = (() => {
  try { return new URLSearchParams(location.search).get('quality') === 'low' || localStorage.getItem('quality') === 'low'; } catch { return false; }
})();
export const setLowDetail = (low: boolean) => { lowDetail = low; };
/** How much road dust and grime the Cessna's paint wears, 0 to 1. */
const grime = { value: 0.25 };

/** A picture that holds numbers, not colour (a normal map): read as they are. */
function dataTexture(name: string) {
  const key = `data:${name}`;
  let t = textures.get(key);
  if (!t) {
    t = new THREE.Texture();
    fill(t, `${base()}tex/${name}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 16;
    textures.set(key, t);
  }
  return t;
}

let blackPixel: THREE.DataTexture | undefined;
/**
 * One transparent black pixel: stands in for a picture that only matters after dark (a glow map, the lamps' glare). The material
 * is built with a picture in that slot, so nothing is compiled again when the real one arrives, but by day (most of the time)
 * the real picture, up to 5 MB of graphics memory at 1024 pixels and 21 MB at 2048, is never loaded.
 */
function nightPlaceholder() {
  if (!blackPixel) {
    blackPixel = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    blackPixel.colorSpace = THREE.SRGBColorSpace;
    blackPixel.needsUpdate = true;
  }
  return blackPixel;
}

/** Lettering is seen at a slant and from afar, as thin strokes: it needs the full mipmap chain and the sharpest slanting filter the card has. */
function texture(name: string, lettering = false) {
  let t = textures.get(name);
  if (!t) {
    t = new THREE.Texture();
    fill(t, `${base()}tex/${name}`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 16;
    textures.set(name, t);
  }
  return t;
}

/** A canvas drawn by `paint`. */
function canvasOf(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d')!);
  return c;
}

let linerNoise: THREE.CanvasTexture | undefined;
/** A fine, uneven weave for cabin lining, to break up the flat shading of plain plastic and fabric. */
function liner() {
  if (!linerNoise) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!, image = g.createImageData(128, 128);
    let seed = 7;
    const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      // Noise that tiles, with a faint cross-hatch of threads.
      const v = 128 + (random() - 0.5) * 120 + (x % 4 < 1 ? 22 : 0) + (y % 4 < 1 ? 22 : 0);
      image.data.set([v, v, v, 255], (y * 128 + x) * 4);
    }
    g.putImageData(image, 0, 0);
    linerNoise = new THREE.CanvasTexture(c);
    linerNoise.wrapS = linerNoise.wrapT = THREE.RepeatWrapping;
    linerNoise.repeat.set(6, 6);
    linerNoise.anisotropy = 16;
  }
  return linerNoise;
}

/** A texture touched up once it has loaded: `paint` draws over the picture, which fills the canvas. */
function retouched(name: string, paint: (g: CanvasRenderingContext2D, size: number) => void) {
  const key = `retouched:${name}`;
  let t = textures.get(key);
  if (!t) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const picture = new Image();
    const made = new THREE.CanvasTexture(canvas);
    made.colorSpace = THREE.SRGBColorSpace;
    made.wrapS = made.wrapT = THREE.RepeatWrapping;
    made.anisotropy = 16;
    picture.onload = () => {
      [canvas.width, canvas.height] = fitSize(picture.naturalWidth, picture.naturalHeight, capFor(name, textureCap));
      const g = canvas.getContext('2d')!;
      g.drawImage(picture, 0, 0, canvas.width, canvas.height);
      paint(g, canvas.width);
      // The texture may already have been drawn with the 2 pixel canvas it began as: a picture of another size needs a new GPU
      // allocation (as in `fill`), or the card keeps the 2 pixels and the part flickers between the unit and a black slab.
      made.dispose();
      made.needsUpdate = true;
    };
    picture.src = `${base()}tex/${name}`;
    textures.set(key, t = made);
  }
  return t;
}

/**
 * A picture drawn here instead of loaded (the 737 CDU's keypad: the model's own lettering is hairlines). It is drawn at once,
 * and again when the cockpit fonts arrive; at most 1024 pixels on its long side, which is sharp enough for a keypad a hand wide.
 */
function generated(name: string, which: KeypadTexture) {
  const key = `generated:${name}`;
  let t = textures.get(key);
  if (!t) {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = keypadSize(which, Math.min(textureCap, 1024));
    const g = canvas.getContext('2d')!;
    const made = new THREE.CanvasTexture(canvas);
    made.colorSpace = THREE.SRGBColorSpace;
    made.anisotropy = 16;
    const draw = () => { paintKeypad(g, which); made.needsUpdate = true; };
    draw();
    void loadCockpitFonts().then(draw);
    textures.set(key, t = made);
  }
  return t;
}

/**
 * The parts under `top` (which must not move relative to each other), each material's meshes welded into one,
 * in `top`'s own frame: every small mesh costs a draw call in the picture and again in the sun's shadow
 * picture. (The 737 flight deck's own model arrives as one mesh already; this is for the parts built here,
 * such as the first officer.) Returns how many meshes went into others.
 */
export function weld(top: THREE.Object3D): number {
  top.updateWorldMatrix(true, true);
  let saved = 0;
  {
    const inverse = top.matrixWorld.clone().invert();
    const groups = new Map<string, THREE.Mesh[]>();
    top.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(mesh.material) || mesh.children.length) return;
      const attributes = Object.keys(mesh.geometry.attributes).sort().join();
      const key = `${mesh.material.uuid}|${mesh.castShadow}|${mesh.receiveShadow}|${mesh.renderOrder}|${mesh.visible}|${attributes}|${mesh.geometry.index ? 'i' : 'n'}|${mesh.geometry.morphTargetsRelative}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(mesh);
    });
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const geometries = list.map(m => m.geometry.clone().applyMatrix4(inverse.clone().multiply(m.matrixWorld)));
      const merged = mergeGeometries(geometries);
      for (const g of geometries) g.dispose();
      if (!merged) continue;
      const first = list[0];
      const mesh = new THREE.Mesh(merged, first.material);
      mesh.name = first.name;
      mesh.castShadow = first.castShadow;
      mesh.receiveShadow = first.receiveShadow;
      mesh.renderOrder = first.renderOrder;
      mesh.visible = first.visible;
      for (const m of list) { m.parent?.remove(m); m.geometry.dispose(); }
      top.add(mesh);
      saved += list.length - 1;
    }
  }
  return saved;
}

/**
 * The autopilot's picture holds every glyph its display can show, which the real set picks
 * from; here the lit window is drawn over the unit, so the glyphs are painted out and only the
 * face plate, its lettering and buttons stay. Positions are in a texture 1024 pixels across.
 */
function kap140Face(g: CanvasRenderingContext2D, size: number) {
  const k = size / 1024;
  g.fillStyle = '#060505';
  for (const [x, y, w, h] of [[0, 0, 1024, 384], [680, 444, 344, 392], [0, 932, 1024, 92]]) g.fillRect(x * k, y * k, w * k, h * k);
}

/** What one kind of surface in a cabin wears: pictures in models/tex, a finish, and a hook into its shader. */
interface Surface { map?: string; normal?: string; normalScale?: number; rough?: number; metal?: number; env?: number; shader?: (shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => void }

/** Loads a converted model and gives it materials that catch the sun and reflect the sky. */
/** Window glass is drawn at this order: after the cloud sheets, puffs and murk (1 to 3), so that cloud is seen through a pane and never over it. */
export const GLASS_ORDER = 5;

async function load(name: string, envMap: THREE.Texture, paint: { roughness: number; env: number; solidGlass?: boolean; /** Dark glass that shows what lies behind it, this opaque. */ tinted?: number; glass?: string; albedo?: number; glow?: { on: string; map: string };
  /** Colours for surfaces the model left plain, by material number. */
  trim?: Record<number, string>;
  /** Repaints parts of plain materials, by material number, given the name of the node that holds them. */
  furnish?: Record<number, (facet: Facet, part: string) => Look | undefined>;
  /** Materials, by number, that are plain matte rubber or plastic in this colour, whatever picture the model gave them. */
  matte?: Record<number, string>;
  /** Gives plain materials, by number, a cloth or carpet grain. */
  grain?: number[];
  /** How big one repeat of each kind of surface is, in metres, when `furnish` projects its pictures. */
  texels?: Record<string, number>;
  /** What each kind of surface that `furnish` names is made of, by material number: its own pictures, finish and shading. */
  surfaces?: Record<number, Record<string, Surface>>;
  /** Materials of cabin lining and walls, given a fine woven grain. */
  lined?: number[];
  /** A flight deck's own light and detail (see cabinShade.ts): which materials also get the stipple and mottling. */
  cabin?: { detail: number[] };
  /** The model bakes its shade with colour channels at zero on some corners: read each corner's shade as its strongest channel (see `dress`). */
  balanceShade?: boolean;
  /** Materials whose hairline triangles (long edges with no width, which draw as stray dotted lines) are taken out of the model's body. */
  slivers?: number[];
  /** A floor of the same surface laid a few millimetres under a fan of triangles, so that the hairline cracks where the fan's long triangles meet (T-junctions: they showed as black lines across the carpet) show carpet and not the dark behind. `corners` run round the floor, in the model's space. */
  underlay?: { number: number; kind: string; colour: string; corners: [number, number, number][] };
  /** Boxes (in the model's space), by material number, whose triangles are cut out of the model to be replaced by better parts. */
  cut?: Record<number, THREE.Box3[]>;
  /** Materials whose parts are too small to throw a shadow that is seen (switches, knobs, sockets): left out of the shadow picture, which saves drawing them twice. */
  noShadow?: number[];
  /** Parts whose picture matches this are out of the sun's shadow picture altogether (neither cast nor receive): the overhead sits under the roof, in its shade, and the shadow picture speckles on its small curved parts. */
  outOfSun?: RegExp;
  /** Window glass, by material number, seen from inside: all but clear, so that nothing ghosts over what is beyond. */
  clear?: number[];
  /** Pictures to touch up, by file name. */
  retouch?: Record<string, (g: CanvasRenderingContext2D, size: number) => void>;
  /** Pictures drawn in code in place of the model's own, by file name (see `generated`). */
  generate?: Record<string, KeypadTexture>;
  /** Panels that are backlit after dark: the texture, and the one that shows how they look lit (or true for itself). */
  lit?: Record<string, string | true>;
  /** The colour of that backlight (a cockpit's red post lighting, or the 737's warm white). */
  glowColour?: string;
  /** How much of the usual backlight a lit material keeps, by number (a cabin lining's baked glow picture covers the whole lining and would turn it mustard). */
  glowGain?: Record<number, number>;
  /** Holds the glow of a glow picture's dark pads to a fraction, so that only its markings are lit (see `GLOW_GATE`). */
  glowGate?: boolean;
  /** Metalness and roughness for a material, by what it wears or its number: knobs and bezels are metal, glareshields matte. */
  finish?: (info: MaterialInfo, number: number) => [metal: number, rough: number] | undefined;
  /** What matte parts reflect in place of the sky: a cockpit is a dim room with bright windows. */
  probe?: THREE.Texture;
  /** How much of their paint the cabin's surfaces keep (below 1 darkens): parts under the roof, and materials by number. Keeps white panels from clipping. */
  tone?: { roofed?: number; by?: Record<number, number> };
  /** Materials (by number) that get the baked-looking corner shade (cabinShade.ts): the lining and seats. */
  shade?: number[];
  /** Materials (by number) dressed as wall liner or leather seat (panel joints, quilting and stitching; see `Finish`). */
  looks?: Record<number, Finish>;
  /** Materials (by number) whose paint is capped at this brightness (0 to 1): the overhead's pale plates. */
  ceiling?: Record<number, number>;
  /** Decal geometry is lifted this far toward this eye (see `liftDecal`): the depth buffer is logarithmic, so polygon offsets do nothing. */
  decalLift?: { eye: THREE.Vector3; lift: number };
  /** Hairline triangles of a finer kind (a few millimetres long, a fraction of a millimetre wide) cut out of these materials: along the overhead's switch bases they drew as dotted white lines. */
  fineSlivers?: { numbers: number[]; minLength: number; maxWidth: number };
  /** Lettering (by picture name) that keeps this much of its own light by day. */
  dayGlow?: { pattern: RegExp; level: number };
  /** Materials (by number) pushed out along their own normals by `lift` metres (switch bases that lie in their panel's plane and flicker against it), after the decals. */
  inflate?: { numbers: number[]; lift: number };
  /** Materials (by number) whose normals are smoothed across creases under this angle (radians): low-poly walls and seats lit as faceted plastic. */
  smooth?: { numbers: number[]; angle: number };
  /** The control wheels (nodes anim0 and anim1, material 9) are rebuilt as smooth shapes, and the column (anim2) gets smooth normals; all stay a neutral dark in any light. */
  yoke?: boolean;
  /** Materials (by number) drawn in grey tones only: their picture's colour cast is taken out (the CDU bezels), so that a tint colour sets the whole look. */
  neutral?: number[];
  /** Parts (nodes whose name matches, of the material with this number) drawn in their own explicit dark colour: the thrust levers, which share a pale material with the panels. */
  black?: { material: number; nodes: RegExp; colour: string }[];
  /** Materials (by number) whose colour darkens by this fraction (0 to 1) as the light goes: pale plates that the lamps would otherwise show as white slabs at night. */
  nightDim?: Record<number, number>;
  /** Materials (by number) whose edges catch a little light of their own after dark: the yoke and the levers. */
  rim?: number[];
  /** The pilot's own seat: the triangles of this material that pass the test (by their middle) are a mesh of their own, so that the view from the seat can leave them out. */
  ownSeat?: { material: number; test: (x: number, y: number, z: number) => boolean };
  /** Material numbers of window glass, whose shapes are kept for the weather layer over the windscreen. */
  panes?: number[];
  /** Builds the wells, hinges and actuators under the 737's spoiler panels (only where the panels move). */
  wells?: boolean;
  /** Letters this registration on the fuselage (the livery picture has it painted out), as decals that a parked copy can change. */
  registration?: string }) {
  const [gltf, list] = await Promise.all([
    new GLTFLoader().loadAsync(`${base()}${name}.glb`),
    fetch(`${base()}${name}.json`).then(r => r.json()) as Promise<MaterialInfo[]>,
  ]);
  const glows: THREE.MeshStandardMaterial[] = [];
  const lit: THREE.MeshStandardMaterial[] = [];
  /** How strongly the rims of the levers and the yoke glow, 0 by day. */
  const rimGlow = { value: 0 };
  /** The glare pictures of the model's own lamps (the Cessna's `lights` decal, a yellow-green blob at the wing root when seen from above): drawn by night only. */
  const glare: THREE.MeshStandardMaterial[] = [];
  /** Pictures kept back until the light first goes (`lightUp`): the glow maps and the lamps' glare. */
  const later: (() => void)[] = [];
  const derived: THREE.MeshStandardMaterial[] = [];
  const lightUp = () => {
    if (!later.length) return;
    for (const fetch of later.splice(0)) fetch();
    // Copies made of a material (the cabin's kinds of surface) carried the stand-in with them.
    for (const d of derived) if (d.emissiveMap === blackPixel && d.userData.from) d.emissiveMap = (d.userData.from as THREE.MeshStandardMaterial).emissiveMap;
  };
  const materials = list.map((info, number) => {
    // Lettering is blended over the panel behind it; its thin strokes would not survive a cut-out.
    // Seen from outside, a windscreen with nothing modelled behind it must not be seen through.
    const solid = info.glass && !!paint.solidGlass, clear = !!paint.clear?.includes(number);
    const see = !solid && (info.glass || info.opacity < 1 || !!info.decal);
    // Glass and paint get a clear coat; the glass also catches light at grazing angles (below).
    // Painted skin (the pictures with a grime layer) gets a clear coat over its panel lines, too, unless the graphics are Low.
    const tintedGlass = info.glass && !solid && !clear && paint.tinted !== undefined;
    const lacquered = !!info.dirt && !lowDetail;
    const Standard = solid || tintedGlass || lacquered || (paint.albedo && !info.map && !info.glass) ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const m = new Standard({
      color: new THREE.Color().setRGB(...info.color, THREE.SRGBColorSpace),
      map: info.map ? (paint.generate?.[info.map] ? generated(info.map, paint.generate[info.map]) : paint.retouch?.[info.map] ? retouched(info.map, paint.retouch[info.map]) : info.decal && /lights/i.test(info.map) ? nightPlaceholder() : texture(info.map, !!info.decal)) : null,
      envMap: paint.probe && !info.glass ? paint.probe : envMap,
      envMapIntensity: info.glass ? (clear ? 0.2 : 1) : paint.env,
      roughness: info.rough ?? (info.glass ? 0.05 : paint.roughness),
      metalness: info.metal ?? (info.glass ? (solid ? 0.35 : clear ? 0 : 0.6) : 0.05),
      side: info.oneSide ? THREE.FrontSide : THREE.DoubleSide,
      transparent: see,
      opacity: solid ? 1 : info.glass ? (clear ? 0.05 : paint.tinted ?? 0.16) : info.opacity,
      depthWrite: !see,
      polygonOffset: !!info.decal,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      // Cut-out parts of textures, without sorting trouble.
      alphaTest: info.map && !see ? 0.4 : info.decal ? 0.02 : 0,
    });
    // The Cessna's glass is painted green in its file: tinted windows are a dark blue grey.
    if ((solid || paint.tinted) && info.glass && paint.glass) m.color.set(paint.glass);
    if (solid || tintedGlass) {
      const glass = m as THREE.MeshPhysicalMaterial;
      glass.clearcoat = 1;
      glass.clearcoatRoughness = 0.04;
      glass.envMapIntensity = solid ? 1.9 : 1.8;
      // A glossy pane: a sharp, strong reflection of the sky and the sun (a clear coat over a smooth surface).
      glass.roughness = 0.03;
      glass.specularIntensity = 1;
      // Flat dark glass reads as a decal: lighten it toward the edges of each pane, where a real one reflects the sky.
      // Glass that is see-through is also more opaque there, or the reflection would fade with the pane.
      const fresnel = { value: 1 };
      m.userData.fresnel = fresnel;
      m.onBeforeCompile = shader => {
        shader.uniforms.fresnel = fresnel;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float fresnel;')
          .replace('#include <opaque_fragment>', `#include <opaque_fragment>
          float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
          // A Fresnel rim: the sky in the glass grows toward the edge of each pane and at grazing angles, more than a flat tint would.
          gl_FragColor.rgb += fresnel * (0.07 + 0.62 * pow(rim, 2.6)) * vec3(0.58, 0.72, 0.86);
          ${tintedGlass ? 'gl_FragColor.a = mix(gl_FragColor.a, 1.0, fresnel * 0.85 * pow(rim, 2.6));' : ''}`);
      };
    }
    // Lacquer over the paint: a sharp, bright reflection of sun and sky on top of the panel lines under it.
    else if (lacquered) {
      const coat = m as THREE.MeshPhysicalMaterial;
      coat.clearcoat = 1;
      coat.clearcoatRoughness = 0.028;
    }
    // Pure white paint is blown out in full sun, and flat; a touch grey with a clear coat gives it depth.
    else if (paint.albedo && !info.map && !info.glass && info.color.every(c => c > 0.8)) {
      m.color.multiplyScalar(paint.albedo);
      const coat = m as THREE.MeshPhysicalMaterial;
      coat.clearcoat = 0.6;
      coat.clearcoatRoughness = 0.12;
    }
    const finish = info.glass || info.metal !== undefined ? undefined : paint.finish?.(info, number);
    if (finish) [m.metalness, m.roughness] = finish;
    if (info.normal && !lowDetail) {
      m.normalMap = dataTexture(info.normal);
      m.normalScale.setScalar(0.7);
    }
    if (info.dirt && !lowDetail) {
      // Weathering made in the shader from the position on the aircraft (so it needs no texture coordinates): panel seams with
      // rivets, shade where the surface turns down or near the ground, baked-look ambient occlusion where struts, wheel pants and
      // the wing root meet the skin, and a faint road-dust wear. The wear is a smooth, low-frequency mask streaked along the
      // airflow (no picture, so no hard-edged dither), it fades out with distance and keeps the wing top clean; the sooty
      // exhaust and oil streaks run along the belly behind the engine.
      m.color.multiplyScalar(0.92);
      m.userData.gloss = true;
      m.onBeforeCompile = shader => {
        shader.uniforms.dustAmount = grime;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vSkin;\nvarying vec3 vSkinN;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin = position;\nvSkinN = normal;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
          uniform float dustAmount;
          varying vec3 vSkin;
          varying vec3 vSkinN;
          float skinHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float skinNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(skinHash(i), skinHash(i + vec2(1, 0)), f.x), mix(skinHash(i + vec2(0, 1)), skinHash(i + vec2(1, 1)), f.x), f.y);
          }
          // Ambient occlusion around a contact point: 1 far away, less near it.
          float skinContact(vec3 p, vec3 at, vec3 size, float strength) {
            vec3 d = (p - at) / size;
            return 1.0 - strength * exp(-dot(d, d));
          }
          `)
          .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec3 sn = normalize(vSkinN), an = abs(sn);
            float reach = length(vViewPosition);
            float near = 1.0 - smoothstep(5.0, 16.0, reach);
            // Coordinates across the surface the part mostly faces: top and bottom by (x, z), sides by (z, y), ends by (x, y).
            vec2 uv2 = an.y >= an.x && an.y >= an.z ? vSkin.xz : an.x >= an.z ? vSkin.zy : vSkin.xy;
            vec2 cell = vec2(0.62, 0.43), g = uv2 / cell;
            vec2 d = abs(fract(g + 0.5) - 0.5) * cell;
            float fw = max(fwidth(uv2.x), fwidth(uv2.y));
            float seam = 1.0 - smoothstep(0.0006, 0.0006 + 1.2 * fw, min(d.x, d.y));
            // Rivets in a row a centimetre and a half either side of the long seams.
            float along = uv2.y, across = abs(d.x - 0.014);
            float rivet = 1.0 - smoothstep(0.0016, 0.0016 + 1.2 * fw, length(vec2((fract(along / 0.045) - 0.5) * 0.045, across)));
            diffuseColor.rgb *= 1.0 - near * (0.3 * seam + 0.24 * rivet);
            // Shade: surfaces that look down, and the lowest parts (wheel pants, strut roots) near the ground.
            float ao = mix(0.72, 1.0, smoothstep(-0.9, 0.35, sn.y)) * mix(0.8, 1.0, smoothstep(-1.36, -0.85, vSkin.y));
            // Contact shadow where the parts meet the skin (the model's own coordinates, metres; the nose is at -z, the ground at y -1.36):
            // the lift struts at the wing and at the fuselage, the wheel pants at their legs, the wing root at the cabin.
            vec3 q = vec3(abs(vSkin.x), vSkin.y, vSkin.z);
            vec3 strutLow = vec3(0.46, -0.76, -0.25), strutHigh = vec3(2.2, 0.4, 0.1);
            ao *= 1.0 - 0.32 * exp(-dot(q - strutLow, q - strutLow) / 0.05) - 0.32 * exp(-dot(q - strutHigh, q - strutHigh) / 0.06);
            ao *= skinContact(q, vec3(1.1, -0.95, 0.62), vec3(0.14, 0.1, 0.26), 0.35) * skinContact(q, vec3(0.5, -0.82, 0.62), vec3(0.18, 0.12, 0.26), 0.3);
            ao *= skinContact(q, vec3(0.0, -1.0, -1.0), vec3(0.14, 0.12, 0.22), 0.3);
            diffuseColor.rgb *= ao;
            // The wing top's picture carries broad blown-out white blotches (its baked highlight): the brightest whites are pulled in, so that the top reads as one painted white, not a mottle.
            diffuseColor.rgb *= 1.0 - 0.14 * smoothstep(0.78, 1.0, max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b)) * smoothstep(0.3, 0.7, sn.y);
            // Wear: broad, soft patches of road dust, streaked along the airflow (the long axis of the aircraft); more on the lower
            // surfaces and the leading edges, none on top of the wing; it fades out beyond a few metres and thins to nothing far away.
            float lateral = vSkin.x * 1.3 + vSkin.y * 1.3;
            float blotch = skinNoise(vec2(lateral * 1.7, vSkin.z * 0.35)) * 0.6 + skinNoise(vec2(lateral * 4.5 + 9.0, vSkin.z * 0.9)) * 0.4;
            float wear = smoothstep(0.4, 0.98, blotch);
            float facing = smoothstep(0.55, 0.92, sn.y);
            float worn = wear * mix(1.0, 0.12, facing) * mix(1.0, 1.5, 1.0 - smoothstep(-0.6, 0.2, sn.y)) * (1.0 - smoothstep(8.0, 24.0, reach));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.54, 0.5), clamp(worn * dustAmount * 0.8, 0.0, 0.15));
            // Exhaust soot along the belly behind the engine, a little to the right; oil under the cowl.
            float belly = 1.0 - smoothstep(-0.6, 0.0, sn.y);
            float streak = skinNoise(vec2(vSkin.x * 7.0, vSkin.z * 1.1)) * 0.6 + skinNoise(vec2(vSkin.x * 20.0, vSkin.z * 2.5)) * 0.4;
            float soot = belly * smoothstep(-1.15, -0.8, vSkin.z) * (1.0 - smoothstep(0.0, 1.4, vSkin.z)) * exp(-((vSkin.x - 0.16) / 0.3) * ((vSkin.x - 0.16) / 0.3));
            float oil = belly * smoothstep(-1.5, -1.0, vSkin.z) * (1.0 - smoothstep(-0.8, -0.5, vSkin.z)) * exp(-((vSkin.x + 0.05) / 0.25) * ((vSkin.x + 0.05) / 0.25));
            float fade = 1.0 - smoothstep(10.0, 28.0, reach);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.14, 0.12), clamp((soot * (0.35 + 0.65 * streak) * 0.5 + oil * streak * 0.3) * fade, 0.0, 0.6));
          }`);
      };
    }
    const trim = paint.trim?.[number];
    if (trim) {
      m.color.set(trim);
      Object.assign(m, { roughness: 0.92, envMapIntensity: 0.15, metalness: 0 });
    }
    // Matte moulded parts (the rudder pedals' rubber): no picture, no sheen and no reflection of the room.
    const matte = paint.matte?.[number];
    if (matte) {
      m.map = null;
      m.normalMap = null;
      m.color.set(matte);
      Object.assign(m, { roughness: 0.9, metalness: 0, envMapIntensity: 0 });
    }
    if (paint.grain?.includes(number)) m.map = clothGrain ??= cloth();
    m.name = String(number);
    if (paint.cabin && !info.glass && !info.decal && !see) {
      const roofed = !!paint.outOfSun?.test(info.map ?? '');
      // (A roofed part's picture is too small and too far to show the grain, which only sparkles.)
      shadeCabin(m, !lowDetail && !roofed && paint.cabin.detail.includes(number), roofed, paint.tone?.by?.[number] ?? (roofed ? paint.tone?.roofed : undefined) ?? 1, !!paint.shade?.includes(number), lowDetail ? '' : paint.looks?.[number] ?? '', paint.ceiling?.[number] ?? 0);
    }
    if (paint.lined?.includes(number)) Object.assign(m, { bumpMap: liner(), bumpScale: 0.6 });
    if (paint.neutral?.includes(number)) {
      const prior = m.onBeforeCompile, key = m.customProgramCacheKey;
      m.onBeforeCompile = (shader, renderer) => {
        prior.call(m, shader, renderer);
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
          diffuseColor.rgb = vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));`);
      };
      m.customProgramCacheKey = () => `${key.call(m)}grey`;
    }
    if (paint.rim?.includes(number)) {
      // The edges of the yoke and levers catch the panel light after dark: a soft rim of the backlight's colour, more where the surface turns away.
      const prior = m.onBeforeCompile, key = m.customProgramCacheKey;
      m.onBeforeCompile = (shader, renderer) => {
        prior.call(m, shader, renderer);
        shader.uniforms.rimGlow = rimGlow;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float rimGlow;')
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            totalEmissiveRadiance += vec3(0.7, 0.76, 0.88) * rimGlow * pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);`);
      };
      m.customProgramCacheKey = () => `${key.call(m)}rim`;
    }
    if (paint.yoke && number === 9) {
      // Black plastic, with no picture and no tint from the lamps (the dome lamp made it brown at night, a cold deck navy).
      m.map = null;
      m.vertexColors = true;
      Object.assign(m, { roughness: 0.5, metalness: 0.08, envMapIntensity: 0.3 });
      m.color.set('#ffffff');
      neutralLit(m);
    }
    // What shines of itself after dark, turned up by the caller as the light goes.
    if (paint.glow && info.map === paint.glow.on) {
      m.emissive.set('#ffffff');
      m.emissiveMap = nightPlaceholder();
      later.push(() => { m.emissiveMap = texture(paint.glow!.map); });
      m.emissiveIntensity = 0;
      glows.push(m);
    }
    if (info.decal && info.map && /lights/i.test(info.map)) {
      m.opacity = 0;
      glare.push(m);
      later.push(() => { m.map = texture(info.map!, true); });
    }
    // Panel lettering and switches lit from behind: seen after dark by their own glow, not the flood lamps.
    const backlight = info.glow ?? (info.map && paint.lit?.[info.map]);
    if (backlight) {
      m.emissive.set(paint.glowColour ?? '#ffe2c0');
      if (backlight === true) m.emissiveMap = m.map;
      else {
        m.emissiveMap = nightPlaceholder();
        later.push(() => { m.emissiveMap = texture(backlight); });
      }
      m.emissiveIntensity = 0;
      if (paint.glowGain?.[number] !== undefined) m.userData.glowGain = paint.glowGain[number];
      if (paint.glowGate) {
        const prior = m.onBeforeCompile, key = m.customProgramCacheKey;
        m.onBeforeCompile = (shader, renderer) => {
          prior.call(m, shader, renderer);
          shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', GLOW_GATE);
        };
        m.customProgramCacheKey = () => `${key.call(m)}gate`;
      }
      if (info.map && paint.dayGlow && paint.dayGlow.pattern.test(info.map)) m.userData.dayGlow = paint.dayGlow.level;
      lit.push(m);
    }
    return m;
  });
  const parts = new Map<string, { node: THREE.Object3D; axis: THREE.Vector3; home: THREE.Vector3 }>();
  const windows: THREE.BufferGeometry[] = [];
  /** One material for each kind of surface on a plain material that `furnish` projects pictures on. */
  const kindMaterial = new Map<string, THREE.MeshStandardMaterial>();
  const surface = (number: number, kind: string, vertexColors: boolean) => {
    const spec = paint.surfaces?.[number]?.[kind], base = materials[number];
    if (!spec) return base;
    const key = `${number}:${kind}`;
    let m = kindMaterial.get(key);
    if (!m) {
      m = base.clone();
      m.userData = { ...m.userData, from: base };
      m.vertexColors = vertexColors;
      if (spec.map) m.map = texture(spec.map);
      if (spec.normal && !lowDetail) {
        m.normalMap = dataTexture(spec.normal);
        m.normalScale.setScalar(spec.normalScale ?? 0.8);
      }
      if (spec.rough !== undefined) m.roughness = spec.rough;
      if (spec.metal !== undefined) m.metalness = spec.metal;
      if (spec.env !== undefined) m.envMapIntensity = spec.env;
      if (spec.shader) m.onBeforeCompile = spec.shader;
      kindMaterial.set(key, m);
      derived.push(m);
    }
    return m;
  };
  const extra: [THREE.Object3D, THREE.Mesh][] = [];
  const blackened = new Map<NonNullable<typeof paint.black>[number], THREE.MeshStandardMaterial>();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(o => {
    if (o instanceof THREE.Mesh) {
      if (paint.panes?.includes(Number((o.material as THREE.Material).name))) windows.push(o.geometry.clone().applyMatrix4(o.matrixWorld));
      const material = materials[Number((o.material as THREE.Material).name)];
      const number = Number((o.material as THREE.Material).name), rule = paint.furnish?.[number];
      // Window glass is drawn after the clouds and their murk (whose sheets and puffs come at orders 1 to 3), so that a cloud
      // behind a pane is seen through it and not painted over it, and none shows inside the cabin.
      if (list[number]?.glass && material?.transparent) o.renderOrder = GLASS_ORDER;
      let node: THREE.Object3D = o;
      while (node.parent && node.parent !== gltf.scene) node = node.parent;
      if (paint.slivers?.includes(number)) o.geometry = dropSlivers(o.geometry, 0.08, 0.0015);
      if (paint.fineSlivers?.numbers.includes(number)) o.geometry = dropSlivers(o.geometry, paint.fineSlivers.minLength, paint.fineSlivers.maxWidth);
      // The floor's fan of long triangles also has slivers a few millimetres wide, with baked-dark corners: each drew a black line
      // across the carpet. Out they go; the underlay shows through where they were.
      if (paint.underlay && number === paint.underlay.number) {
        o.geometry = dropSlivers(o.geometry, 0.25, 0.012, c => c.y < -0.6);
        // The shorter, wider strips on the floor (the sawtooth beside the pedestal) go too: the underlay shows through.
        o.geometry = dropSlivers(o.geometry, 0.04, 0.006, c => c.y < -0.6 && Math.abs(c.x) < 0.44 && c.z < 1.05);
      }
      if (paint.cut?.[number]) o.geometry = dropInside(o.geometry, paint.cut[number]);
      if (paint.decalLift && list[number]?.decal && !list[number]?.glass) o.geometry = liftDecal(o.geometry.clone().applyMatrix4(o.matrixWorld), paint.decalLift.eye, paint.decalLift.lift).applyMatrix4(o.matrixWorld.clone().invert());
      if (paint.inflate?.numbers.includes(number)) {
        const g = o.geometry.clone(), p = g.getAttribute('position'), n = g.getAttribute('normal');
        if (n) {
          for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * paint.inflate.lift, p.getY(i) + n.getY(i) * paint.inflate.lift, p.getZ(i) + n.getZ(i) * paint.inflate.lift);
          o.geometry = g;
        }
      }
      if (paint.smooth?.numbers.includes(number) && !lowDetail) o.geometry = toCreasedNormals(o.geometry, paint.smooth.angle);
      if (paint.yoke && number === 9) {
        if (/^anim[01]$/.test(node.name)) {
          // A smooth control wheel about its hub, for the model's faceted one.
          const hub = new THREE.Matrix4().makeTranslation(node.name === 'anim0' ? -YOKE_PIVOT.x : YOKE_PIVOT.x, YOKE_PIVOT.y, YOKE_PIVOT.z);
          o.geometry = yokeGeometry().applyMatrix4(hub);
        } else {
          // The column: the same tubes with smooth normals (its rings stay sharp).
          const g = toCreasedNormals(o.geometry, 0.9);
          g.deleteAttribute('uv');
          g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(0.05), 3));
          o.geometry = g;
        }
      }
      if (rule) {
        o.geometry = dress(o.geometry, f => rule(f, node.name), paint.texels, { balance: paint.balanceShade });
      }
      // Cockpits carry their soft shade in the vertex colours.
      const shaded = !!o.geometry.getAttribute('color');
      material.vertexColors = shaded;
      o.material = material;
      // Parts that share a pale material with panels but are black in a real flight deck (the thrust levers): their own copy, explicitly dark.
      const black = paint.black?.find(b => b.material === number && b.nodes.test(node.name));
      if (black) {
        let dark = blackened.get(black);
        if (!dark) {
          dark = material.clone();
          dark.onBeforeCompile = material.onBeforeCompile;
          const key = material.customProgramCacheKey;
          dark.customProgramCacheKey = () => `${key.call(material)}black`;
          dark.color.set(black.colour);
          Object.assign(dark, { roughness: 0.85, metalness: 0, envMapIntensity: 0.25 });
          neutralLit(dark);
          blackened.set(black, dark);
          derived.push(dark);
        }
        o.material = dark;
      }
      if (rule && paint.surfaces?.[number]) {
        // Seats, carpet and lining are one mesh in the model; each kind gets its own mesh and picture.
        const kinds = [...splitByKind(o.geometry)];
        kinds.forEach(([kind, geometry], i) => {
          const at = i === 0 ? o : new THREE.Mesh(geometry, surface(number, kind, shaded));
          at.userData.kind = kind;
          if (i === 0) {
            o.geometry = geometry;
            o.material = surface(number, kind, shaded);
          } else {
            at.name = o.name;
            // The carpet shades nothing below it, and must not shade the underlay that fills its cracks (which would draw as black dots).
            at.castShadow = kind !== 'carpet';
            at.receiveShadow = true;
            extra.push([o.parent!, at as THREE.Mesh]);
          }
        });
      }
      const roofed = !!paint.outOfSun?.test(list[number]?.map ?? '');
      o.castShadow = !(o.material as THREE.Material).transparent && !paint.noShadow?.includes(number) && !roofed && o.userData.kind !== 'carpet';
      o.receiveShadow = !roofed;
    }
  });
  if (paint.underlay) {
    // Two triangles and the attributes a dressed surface carries (its picture projected down, a flat colour, a level normal).
    const { number, kind, colour, corners } = paint.underlay, uvSize = paint.texels?.[kind] ?? 0.2;
    const position = corners.flat(), tint = new THREE.Color(colour).multiplyScalar(0.7), index = [0, 2, 1, 0, 3, 2];
    const floor = new THREE.BufferGeometry();
    floor.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    floor.setAttribute('normal', new THREE.Float32BufferAttribute(corners.flatMap(() => [0, 1, 0]), 3));
    floor.setAttribute('uv', new THREE.Float32BufferAttribute(corners.flatMap(([x, , z]) => [x / uvSize, z / uvSize]), 2));
    floor.setAttribute('color', new THREE.Float32BufferAttribute(corners.flatMap(() => [tint.r, tint.g, tint.b]), 3));
    floor.setAttribute('across', new THREE.Float32BufferAttribute(corners.map(() => 0), 1));
    floor.setIndex(index);
    const mesh = new THREE.Mesh(floor, surface(number, kind, true));
    mesh.name = 'underlay';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    const body = gltf.scene.children.find(n => n.name === 'body') ?? gltf.scene;
    body.add(mesh);
  }
  for (const [parent, mesh] of extra) parent.add(mesh);
  const ownSeat: THREE.Mesh[] = [];
  if (paint.ownSeat) {
    const { material, test } = paint.ownSeat;
    const found: THREE.Mesh[] = [];
    gltf.scene.traverse(o => { if (o instanceof THREE.Mesh && Number((o.material as THREE.Material).name) === material && o.geometry.index) found.push(o); });
    for (const o of found) {
      const [mine, rest] = splitTriangles(o.geometry, test, o.matrixWorld);
      if (!mine.length) continue;
      const seat = new THREE.Mesh(withIndex(o.geometry, mine), o.material);
      seat.name = `${o.name}-own-seat`;
      seat.castShadow = o.castShadow;
      seat.receiveShadow = o.receiveShadow;
      o.geometry = withIndex(o.geometry, rest);
      o.parent!.add(seat);
      ownSeat.push(seat);
    }
  }
  for (const node of gltf.scene.children) {
    parts.set(node.name, { node, axis: new THREE.Vector3(...(node.userData.axis as [number, number, number])), home: node.position.clone() });
  }
  /** Turns a part about its hinge. */
  const turn = (part: string, angle: number) => {
    const p = parts.get(part);
    p?.node.quaternion.setFromAxisAngle(p.axis, angle);
  };
  const reflect = new Map<THREE.MeshStandardMaterial, number>();
  /** The lining goes darker as the light goes: a flight deck at night is black, with the panels and a few lamps lit. */
  /** The sky reflected in the paint goes out with the daylight. */
  const darken = (dark: number) => {
    if (dark > 0.02) lightUp();
    [...materials, ...derived].forEach((m, i) => {
      if (i === 0) {
        lining(dark);
        // A lamp's glare picture shows only as the light goes: by day it is a pale blob on the wing.
        for (const g of glare) g.opacity = dark * dark * (3 - 2 * dark);
      }
      if (!reflect.has(m)) reflect.set(m, m.envMapIntensity);
      // Lacquered paint keeps more of its shine after dark: lamps and the moon still glint off it.
      m.envMapIntensity = reflect.get(m)! * (1 - (m.userData.gloss ? 0.65 : 0.85) * dark);
      if (m.userData.fresnel) m.userData.fresnel.value = 1 - 0.9 * dark;
    });
  };
  const lining = (dark: number) => {
    for (const n of paint.lined ?? []) { const m = materials[n]; m.userData.lining ??= m.color.clone(); m.color.copy(m.userData.lining).multiplyScalar(1 - 0.4 * dark); }
    for (const [n, by] of Object.entries(paint.nightDim ?? {})) { const m = materials[+n]; m.userData.lining ??= m.color.clone(); m.color.copy(m.userData.lining).multiplyScalar(1 - by * dark); }
  };
  /** Backlit panels come up as it gets dark. */
  const backlit = (dark: number, day = 0) => {
    if (dark > 0.02) lightUp();
    // Printed lettering that must read in full sun keeps a share of its own light by day (`dayGlow`), so that it stands clear of the plate behind it.
    for (const m of lit) m.emissiveIntensity = 0.6 * dark * ((m.userData.glowGain as number | undefined) ?? 1) + ((m.userData.dayGlow as number | undefined) ?? 0) * day;
    rimGlow.value = 0.08 * dark;
  };
  /** Turns what the probe reflects to follow the aircraft's heading: its windows stay where the real ones are. */
  let probeYaw = NaN;
  const yaw = (angle: number) => {
    if (!paint.probe || Math.abs(angle - probeYaw) < 0.02) return;
    probeYaw = angle;
    for (const m of [...materials, ...derived]) if (m.envMap === paint.probe) m.envMapRotation.y = angle;
  };
  /** Gives each paint its picture in this model: which of the model's pictures are `part` of a livery is named by `kind`. */
  const repaint = (kinds: Record<string, string>) => list.forEach((info, i) => {
    const part = info.map?.match(/Liveries-N6575E-(fuselage|wing|tail|prop)\.webp$/)?.[1];
    if (!part || !kinds[part]) return;
    const before = materials[i].map;
    materials[i].map = texture(kinds[part], !!info.decal);
    // A paint no longer worn gives its graphics memory back (about 70 MB for a Cessna livery); it goes up again if it is chosen again.
    if (before && before !== materials[i].map) before.dispose();
  });
  // The 737's spoiler panels lie in wells with hinges, ribs and actuators under them, which the model leaves out.
  const wells = paint.wells ? addSpoilerWells(gltf.scene, envMap, !lowDetail) : null;
  const drive = rig(gltf.scene);
  const lettering = paint.registration ? registrationDecals(gltf.scene, list, paint.registration) : null;
  return { group: gltf.scene, ownSeat, parts, turn, lettering, drive: wells ? (values: Values, dt: number) => { drive(values, dt); wells.update(values); } : drive, glows, darken, backlit, materials, list, windows, yaw, repaint };
}

type Loaded = Awaited<ReturnType<typeof load>>;

/** The triangles of an indexed geometry, as two index lists: those whose middle passes the test (in the geometry's own space), and the rest. */
export function splitTriangles(geometry: THREE.BufferGeometry, test: (x: number, y: number, z: number) => boolean, world?: THREE.Matrix4): [Uint32Array, Uint32Array] {
  const index = geometry.index!, at = geometry.getAttribute('position'), mine: number[] = [], rest: number[] = [];
  const v = new THREE.Vector3(), sum = new THREE.Vector3();
  for (let i = 0; i + 2 < index.count; i += 3) {
    sum.set(0, 0, 0);
    for (let k = 0; k < 3; k++) sum.add(v.fromBufferAttribute(at, index.getX(i + k)));
    sum.multiplyScalar(1 / 3);
    if (world) sum.applyMatrix4(world);
    const out = test(sum.x, sum.y, sum.z) ? mine : rest;
    out.push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
  }
  return [Uint32Array.from(mine), Uint32Array.from(rest)];
}
/**
 * The Cessna's propeller is one mesh, spinner and blades together. This splits the blades off as meshes of their own (children of
 * the same node, so they turn with it) and leaves the spinner and the roots of the blades, everything within `hub` metres of the
 * axis (the mesh's z), on the mesh itself. At speed only the blades give way to the blur; the spinner stays, where the blur's clear
 * hub is. Returns the blades, or none if the mesh has no such parts.
 */
export function bladesApart(node: THREE.Object3D, hub: number): THREE.Mesh[] {
  const blades: THREE.Mesh[] = [];
  node.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry.index || blades.some(b => b.parent === mesh)) return;
    const [near, far] = splitTriangles(mesh.geometry, (x, y) => Math.hypot(x, y) < hub);
    if (!near.length || !far.length) return;
    const blade = new THREE.Mesh(withIndex(mesh.geometry, far), mesh.material);
    blade.castShadow = mesh.castShadow;
    blade.receiveShadow = mesh.receiveShadow;
    blade.name = `${mesh.name}-blades`;
    mesh.geometry = withIndex(mesh.geometry, near);
    mesh.add(blade);
    blades.push(blade);
  });
  return blades;
}
/** A geometry that shares another's vertices but draws only the given triangles. */
function withIndex(from: THREE.BufferGeometry, list: Uint32Array): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of Object.keys(from.attributes)) g.setAttribute(name, from.getAttribute(name));
  g.setIndex(new THREE.BufferAttribute(list, 1));
  g.computeBoundingSphere();
  return g;
}

const halos: THREE.SpriteMaterial[] = [], postGlows: THREE.SpriteMaterial[] = [];
let haloPicture: THREE.CanvasTexture | undefined;
/** A soft round glare, the same size on screen however far off, so that lights show for miles. */
function halo(colour: string, post = false, closeUp = false) {
  if (!haloPicture) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!, soft = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    soft.addColorStop(0, 'rgba(255,255,255,1)');
    soft.addColorStop(0.2, 'rgba(255,255,255,0.6)');
    soft.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = soft;
    g.fillRect(0, 0, 64, 64);
    haloPicture = new THREE.CanvasTexture(c);
  }
  const material = new THREE.SpriteMaterial({ map: haloPicture, color: colour, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: false, transparent: true });
  (post ? postGlows : halos).push(material);
  const sprite = new THREE.Sprite(material);
  sprite.userData.base = post ? 0.07 : 0.022;
  sprite.scale.setScalar(sprite.userData.base);
  // The glare is the same size on screen at any distance (so that lights show for miles), but a lamp seen from a few metres is a small bright lens, not a broad glow.
  if (closeUp) {
    const at = new THREE.Vector3(), base = new THREE.Color(colour);
    sprite.onBeforeRender = (_renderer, _scene, camera) => {
      const k = haloNear(sprite.getWorldPosition(at).distanceTo(camera.position));
      sprite.scale.setScalar(sprite.userData.base * k);
      // Dimmer too: a white flare saturates to a flat disc (more so with the bloom) when it is bright and a few metres off.
      material.color.copy(base).multiplyScalar(k * k);
    };
  }
  return sprite;
}
/** How much of its size a lamp's glare keeps when the eye is `metres` from it: a third within 4 m, all of it from 60 m. */
export const haloNear = (metres: number) => 0.35 + 0.65 * Math.max(0, Math.min(1, (metres - 4) / 56));
let haloLightPicture: THREE.CanvasTexture | undefined;
/** A soft round fade to nothing, to stretch over a display as the light it spills. */
function haloLight() {
  if (!haloLightPicture) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!, soft = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    soft.addColorStop(0, 'rgba(255,255,255,0.9)');
    soft.addColorStop(0.55, 'rgba(255,255,255,0.35)');
    soft.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = soft;
    g.fillRect(0, 0, 64, 64);
    haloLightPicture = new THREE.CanvasTexture(c);
  }
  return haloLightPicture;
}
/** How dark it is, 0 to 1: glare shows far more at night. */
let lampDark = 0;
export function setLampGlare(dark: number) {
  lampDark = dark;
  for (const material of halos) material.opacity = 0.02 + 0.95 * dark;
  // The cockpit's post lamps are a faint red wash over each dial's top edge, not a dot: gone by day, gentle at night.
  for (const material of postGlows) material.opacity = 0.1 * dark * dark;
  // By day a lamp is a tinted lens that takes the sun's shading; it glows of itself only as the light goes.
  for (const material of lenses) material.emissiveIntensity = 0.12 + 0.88 * dark;
}
const lenses: THREE.MeshStandardMaterial[] = [];

/** Red and green wingtips, a white tail light and a flashing beacon. */
function lamps(group: THREE.Group, tip: [number, number, number], tail: [number, number, number], top: [number, number, number], size: number) {
  const lamp = (colour: string, at: [number, number, number], r = size, closeUp = false) => {
    const lens = new THREE.MeshStandardMaterial({ color: new THREE.Color(colour).multiplyScalar(0.5), emissive: colour, emissiveIntensity: 1, roughness: 0.25, metalness: 0 });
    lenses.push(lens);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), lens);
    mesh.position.set(...at);
    // A lens seen from a few metres is a flat white disc (it saturates): it glows less the nearer the eye is.
    const eye = new THREE.Vector3();
    if (closeUp) mesh.onBeforeRender = (_renderer, _scene, camera) => {
      const k = haloNear(mesh.getWorldPosition(eye).distanceTo(camera.position));
      lens.emissiveIntensity = (0.12 + 0.88 * lampDark) * (0.2 + 0.8 * k);
      // (Takes hold from the next frame: the matrices of this one are made.) The lens is a small bead up close and its own size from 60 m.
      mesh.scale.setScalar(0.12 + 0.88 * k * k);
    };
    mesh.add(halo(colour, false, closeUp));
    group.add(mesh);
    return mesh;
  };
  const red = lamp('#ff2020', [-tip[0], tip[1], tip[2]], size * 0.7);
  const green = lamp('#20ff50', tip, size * 0.7);
  // The tail lamp is a far smaller lens than those at the tips.
  const stern = lamp('#ffffff', tail, size * 0.5, true);
  const strobes = [-1, 1].map(side => lamp('#eef4ff', [side * tip[0], tip[1], tip[2] + size * 2.5], size * 1.6));
  return {
    stern,
    wingtips: [[red, strobes[0]], [green, strobes[1]]],
    /**
     * A red beacon about fifty times a minute, and the white strobes (wingtips and tail) in a double flash about every 1.2 s, as
     * on a real airliner: each flash is a burst of glare a few times the size of the resting lamp, then nothing.
     */
    flash(beacon: THREE.Mesh) {
      const t = performance.now();
      const burst = (m: THREE.Mesh, on: boolean, size: number) => { const sprite = m.children[0] as THREE.Sprite | undefined; if (sprite) { sprite.userData.base = on ? size : 0.022; sprite.scale.setScalar(sprite.userData.base); } };
      const beat = t % 1200 < 140;
      beacon.visible = beat;
      burst(beacon, beat, 0.04);
      const on = doubleFlash(t, 1200);
      for (const s of strobes) { s.visible = on; burst(s, on, 0.06); }
      // The tail lamp stays on, and flares with the strobe that sits beside it.
      burst(stern, on, 0.045);
    },
    beacon: lamp('#ff3018', top, size * 1.3),
  };
}

/** A live instrument face: part of a canvas shown on a flat shape in the cockpit. */
function face(geometry: THREE.BufferGeometry, map: THREE.Texture | null, at: [number, number, number]) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, toneMapped: false }));
  mesh.position.set(...at);
  return mesh;
}

/**
 * What the matte parts of a cockpit reflect: a dim room (dark roof, floor and back) with the bright
 * strips of the windows all round the front and sides, as seen from the seat. It is drawn as the
 * aircraft's own, and turned with its heading.
 */
function cabinProbe() {
  const w = 64, h = 32, data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Direction for this pixel, as the renderer's equirectangular lookup reads it (-z is ahead).
    const u = (x + 0.5) / w, lon = (u - 0.5) * Math.PI * 2, lat = ((y + 0.5) / h - 0.5) * Math.PI;
    const up = Math.sin(lat), dx = Math.cos(lon) * Math.cos(lat), dz = Math.sin(lon) * Math.cos(lat);
    // Windows: the front wide and high, the sides narrower; roof, floor and rear dark.
    const front = Math.max(0, -dz), side = Math.abs(dx) * 0.55, rear = Math.max(0, dz);
    const band = Math.max(0, 1 - Math.abs(up - 0.18) / 0.42);
    // A rear window and the sides behind the seat are what the glass over the dials mirrors.
    const behind = rear ** 3 * Math.max(0, 1 - Math.abs(up - 0.3) / 0.5);
    let v = 0.13 + 0.07 * Math.max(0, up) + band * (1.45 * front ** 1.5 + 0.7 * side ** 2) - 0.08 * rear + 1.1 * behind;
    if (up < -0.25) v = 0.05 + 0.05 * (up + 1);
    const i = (y * w + x) * 4;
    data.set([v * 0.92, v * 0.97, v * 1.05, 1], i);
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * The glass over a display or gauge: all that is seen of it is the room and the sun reflected in it, added
 * to the picture below. One material serves them all.
 */
function glassOver(env: THREE.Texture) {
  const material = new THREE.MeshPhysicalMaterial({
    color: '#000000', roughness: 0.05, metalness: 0, ior: 1.8, envMap: env, envMapIntensity: 1.6, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  return {
    material,
    /** A pane the size of a display, a hair in front of it. */
    over(shape: THREE.BufferGeometry, mesh: THREE.Object3D, lift = 0.0004) {
      const pane = new THREE.Mesh(shape, material);
      pane.position.copy(mesh.position);
      pane.position.z += lift;
      pane.quaternion.copy(mesh.quaternion);
      pane.renderOrder = 2;
      return pane;
    },
  };
}

/** A small lit window showing figures, such as a radio frequency. */
function lcd(parent: THREE.Group, at: [number, number, number], width: number, height: number, colour: string) {
  const canvas = document.createElement('canvas');
  canvas.height = 64;
  canvas.width = Math.round((64 * width) / height);
  const g = canvas.getContext('2d')!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  const plane = face(new THREE.PlaneGeometry(width, height), map, at);
  parent.add(plane);
  let shown: string | undefined, fonts = -1;
  return Object.assign((text: string) => {
    if (text === shown && fonts === fontEpoch()) return;
    shown = text;
    fonts = fontEpoch();
    g.fillStyle = '#060504';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = colour;
    g.font = 'bold 50px "B612 Mono", "DejaVu Sans Mono", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, canvas.width / 2, canvas.height / 2 + 3, canvas.width - 6);
    map.needsUpdate = true;
  }, { plane });
}

/** A control display unit's screen: the page it is sent as JSON (see ui/cduDraw.ts), drawn only when it changes. */
function cduScreen(parent: THREE.Group, width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 448;
  canvas.height = Math.round((448 * height) / width);
  const g = canvas.getContext('2d')!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  const plane = face(new THREE.PlaneGeometry(width, height), map, [0, 0, 0]);
  parent.add(plane);
  let shown: string | undefined, last = 0, fonts = -1;
  return Object.assign((page: string) => {
    if (page === shown && fonts === fontEpoch()) return;
    // Figures that creep (position, distance to go) are redrawn a few times a second, not every frame.
    const now = performance.now();
    if (shown && now - last < 200) return;
    last = now;
    shown = page;
    fonts = fontEpoch();
    if (page) paintCdu(g, canvas.width, canvas.height, JSON.parse(page) as CduScreen);
    else {
      g.fillStyle = '#040605';
      g.fillRect(0, 0, canvas.width, canvas.height);
    }
    map.needsUpdate = true;
  }, { plane });
}

/** A round instrument face drawn on a canvas: `paint` gets the context and the radius in pixels, with the origin at the centre. */
function dial(radius: number, paint: (g: CanvasRenderingContext2D, r: number) => void, at: [number, number, number]) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d')!;
  g.translate(128, 128);
  paint(g, 126);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  return face(new THREE.CircleGeometry(radius, 40), map, at);
}

/** The suction gauge: black, with white marks and a needle at the usual 5 inches. */
function suctionGauge(g: CanvasRenderingContext2D, r: number) {
  g.fillStyle = '#0b0b0c';
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = g.fillStyle = '#f2f0ea';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // 0 to 10 inches over 270 degrees, from lower left round the top to lower right.
  const angle = (v: number) => Math.PI * (0.75 + 1.5 * (v / 10));
  for (let v = 0; v <= 10; v += 1) {
    const major = v % 2 === 0, a = angle(v);
    g.lineWidth = major ? 7 : 4;
    g.beginPath();
    g.moveTo(Math.cos(a) * r * (major ? 0.72 : 0.78), Math.sin(a) * r * (major ? 0.72 : 0.78));
    g.lineTo(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9);
    g.stroke();
    if (major) {
      g.font = 'bold 30px Arial, sans-serif';
      g.fillText(String(v), Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55);
    }
  }
  // The green arc of the normal range, 4.5 to 5.5.
  g.strokeStyle = '#3fbf5a';
  g.lineWidth = 9;
  g.beginPath();
  g.arc(0, 0, r * 0.95, angle(4.5), angle(5.5));
  g.stroke();
  g.fillStyle = '#f2f0ea';
  g.font = 'bold 22px Arial, sans-serif';
  g.fillText('SUCTION', 0, r * 0.3);
  g.font = 'bold 16px Arial, sans-serif';
  g.fillText('IN. HG', 0, r * 0.45);
  g.strokeStyle = '#f2f0ea';
  g.lineWidth = 8;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(Math.cos(angle(5)) * r * 0.62, Math.sin(angle(5)) * r * 0.62);
  g.stroke();
  g.fillStyle = '#3a3a3c';
  g.beginPath();
  g.arc(0, 0, 11, 0, Math.PI * 2);
  g.fill();
}

/** A round louvred fresh-air vent: slats in a grey housing. */
function ventFace(g: CanvasRenderingContext2D, r: number) {
  g.fillStyle = '#2a2b2d';
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.beginPath();
  g.arc(0, 0, r * 0.84, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = '#050505';
  g.fillRect(-r, -r, 2 * r, 2 * r);
  for (let y = -r; y < r; y += 26) {
    const slat = g.createLinearGradient(0, y, 0, y + 20);
    slat.addColorStop(0, '#6b6d70');
    slat.addColorStop(1, '#2c2d2f');
    g.fillStyle = slat;
    g.fillRect(-r, y, 2 * r, 20);
  }
  g.restore();
  // The knob that turns the slats.
  g.fillStyle = '#17181a';
  g.beginPath();
  g.arc(0, 0, r * 0.2, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#6b6d70';
  g.lineWidth = 5;
  g.stroke();
}

export interface Aircraft3D {
  /** The outside of the aircraft, with its reference point at the origin. */
  group: THREE.Group;
  cockpit: THREE.Group;
  /** Camera distance behind and above in the outside view, metres. */
  chase: [number, number];
  /** The pilot's eye within the cockpit, and how far down it naturally looks. */
  eye: [number, number, number];
  down: number;
  /**
   * Metres the flight deck and the eye stand above the flight model's own reference point (its centre of gravity). The 737's
   * body is raised by this much so that its wheels meet the ground the flight model finds; the flight deck must rise with it.
   */
  lift: number;
  /** Where the tyres touch the ground, as the aircraft stands: for the shadow's contact spots. */
  wheels: [number, number, number][];
  /** Height in metres over the ground at which the contact shadow under the aircraft has faded out: more for a big aircraft. */
  contactReach?: number;
  /** How wide the cockpit view is to begin with, in degrees across on a 16:9 screen (see camera.ts). */
  fov: number;
  /** Displays that can be clicked to look closely at, where each is in the cockpit. */
  displays: { name: string; at: [number, number, number] }[];
  /** The 737's control display units: where each screen is and where each key of its keypad is (filled in once the model is loaded). */
  cdus: { screen: [number, number, number]; keys: { key: string; label: string; at: [number, number, number] }[] }[];
  /** The 737's pedestal radio windows, left column then right, each as active and standby, three rows: communication, navigation, ADF (where they are, once the model is loaded). */
  radioWindows?: () => [number, number, number][];
  /** Where the right wingtip's navigation and strobe lamps are (the left is the mirror image), and how strongly they light what is near (nightLights.ts). */
  nav: { tip: [number, number, number]; power: number };
  /** Lamps that light the cockpit after dark: where, and how bright at full dark. */
  lamps: { at: [number, number, number]; power: number; /** Its colour (the flood lights' cool white if left out). */ colour?: string; /** Can be switched off by the player (the Cessna's dome and map lights). */ switched?: boolean }[];
  /** Switches the lamps that can be switched (the Cessna's dome and map lights), and lights the dome's lens to match. */
  cabinLamps?(on: boolean): void;
  animate(m: Motion, inside: boolean): void;
  /**
   * The flight deck seen through the windows from outside: where the cockpit group stands in the body's own space, the camera
   * distance within which it is drawn, and a switch that tidies what belongs only to the view from the seat (the weather layer
   * over the windscreen, the pilots' view of the propeller) and keeps the moving parts of the deck driven.
   */
  deck: { at: [number, number, number]; reach: number; show(on: boolean): void };
  /**
   * Call after the instrument canvas has been redrawn. `figures` fill the lit
   * windows: the Cessna's radios, or the 737's mode control panel.
   */
  instruments(panel: HTMLCanvasElement, figures: string[]): void;
  /** 0 by day to 1 at night: instruments turn down to their backlighting. */
  dim(dark: number): void;
  /** 0 in clear air to 1 deep in cloud: the paint reflects less of a sky that is itself murk. */
  murk(amount: number): void;
  /** The weather on the windows (rain, snow, ice, dirt) and the sun's glare in them, once a frame. */
  windscreen(view: WindscreenView): void;
  /** The windscreen layer is left out on Low graphics. */
  setEffects(on: boolean): void;
  /** Paints the aircraft can wear, and a way to choose: the Cessna has several, the 737 its Alaska paint. */
  paints: Promise<{ id: string; name: string }[]>;
  setPaint(id: string): void;
  ready: boolean;
}

// Where the Cessna's gauges sit, in the order they are drawn: [column, row, x, y].
const GAUGES: [number, number, number, number][] = [
  [0, 0, -0.312, 0.129], [1, 0, -0.222, 0.129], [2, 0, -0.132, 0.13], [3, 0, -0.041, 0.131], [4, 0, -0.041, -0.077],
  [0, 1, -0.311, 0.029], [1, 1, -0.222, 0.029], [2, 1, -0.132, 0.028], [3, 1, -0.041, 0.027], [4, 1, -0.132, -0.09],
  [0, 2, -0.312, -0.079],
];

const size = (f: Facet) => f.piece.max.clone().sub(f.piece.min);

/** About the middle of the cabin, which every piece of its lining faces (in the model's metres). */
const CABIN_CENTRE: [number, number, number] = [0, -0.05, 0.3];

/** The cabin's lining, seats and carpet, which the model leaves one plain grey. Each kind of surface wears its own picture (`CABIN_SURFACES`). */
export function cabinLook(f: Facet): Look | undefined {
  const { centre: c, normal: n, piece } = f, big = size(f);
  if (piece.tris < 1000) {
    // Door sills and arm rests are long and thin and sit against the side walls: vinyl, darker than the lining.
    if (Math.min(big.x, big.y, big.z) < 0.1 && Math.abs(c.x) > 0.38 && Math.max(big.x, big.y, big.z) > 0.2) return { colour: '#8f7d65', kind: 'kick', faceIn: CABIN_CENTRE };
    // Seats are broad; what is left is hardware.
    return Math.max(big.x, big.y, big.z) > 0.3 ? { colour: '#c0aa86', flat: 0.3, kind: 'seat' } : { colour: '#2d2d30', kind: 'hard' };
  }
  // Floor carpet: one even shade and a level normal, or its triangle fans show as spikes. The long thin triangles of the creases where
  // the floor meets the firewall and walls hold normals of the corner they touch (they drew as black diagonal lines across the carpet):
  // a triangle lying flat at floor height is carpet whatever its vertex normals say.
  if ((n.y > 0.4 && c.y < -0.45) || (Math.abs(f.plane.y) > 0.95 && c.y < -0.6)) return { colour: '#dccaaa', flat: 1, level: true, kind: 'carpet' };
  if (c.y < -0.6 || (c.z < -0.3 && c.y < -0.3)) return { colour: '#bfa98b', flat: 1, kind: 'carpet' };
  // Below the door sill the lining is a carpeted kick panel; above it, fine-grained vinyl.
  if (Math.abs(c.x) > 0.38 && c.y < -0.21 && c.z < 1.2) return { colour: '#c4bba8', kind: 'kick', faceIn: CABIN_CENTRE };
  return { colour: '#c4bba8', kind: 'vinyl', faceIn: CABIN_CENTRE };
}

/** How big one repeat of each cabin surface's picture is, in metres. */
export const CABIN_TEXELS = { seat: 0.09, carpet: 0.16, vinyl: 0.24, kick: 0.3, hard: 0.2 };

/**
 * Ambient occlusion baked into the look of the cabin: where the floor meets the side walls and the firewall, under the seats, low on
 * the seats and pedestal, and under the roof, the light is shut out. It is a fixed function of the position in the model (the cabin does not
 * change), so it costs a few instructions and no picture. `kind` is the surface; `ao` multiplies the colour.
 */
const CABIN_AO = `
  float cabinAo(vec3 q, float seatKind, float carpetKind) {
    float ao = 1.0;
    float low = 1.0 - smoothstep(-0.70, -0.44, q.y);
    // The floor where it meets the side walls, and the footwell forward of the seats: deep in shade.
    float wallNear = smoothstep(0.34, 0.5, abs(q.x));
    ao *= 1.0 - 0.34 * wallNear * low;
    ao *= 1.0 - 0.3 * smoothstep(-0.05, -0.42, q.z) * (1.0 - smoothstep(-0.62, -0.3, q.y));
    // Under and between the front seats.
    float seatZ = smoothstep(-0.1, 0.0, q.z) * (1.0 - smoothstep(0.3, 0.4, q.z));
    float seatX = smoothstep(0.02, 0.06, abs(q.x)) * (1.0 - smoothstep(0.42, 0.47, abs(q.x)));
    ao *= 1.0 - 0.3 * carpetKind * seatZ * seatX;
    // Seat cushions and backs are shaded where they meet the floor and the wall, and the seat sides near the centre console.
    ao *= mix(1.0, mix(0.55, 1.0, smoothstep(-0.6, -0.38, q.y)), seatKind);
    // Under the roof and the window sills.
    ao *= 1.0 - 0.14 * smoothstep(0.3, 0.52, q.y);
    return ao;
  }`;

/** Adds `across` (where a corner lies over its piece's width) and the position in the model, for the cabin shaders below. */
function cabinVertex(vertex: string) {
  return vertex
    .replace('#include <common>', '#include <common>\nattribute float across;\nvarying float vAcross;\nvarying vec3 vLocal;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAcross = across;\nvLocal = position;');
}

/**
 * Seats: a cloth inset in pleated channels between two smooth bolsters, piped and stitched at the join. `across` runs -1 to 1
 * over the width of a seat piece, which is what the pleats and the inset follow.
 */
function seatShader(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = cabinVertex(shader.vertexShader);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying float vAcross;\nvarying vec3 vLocal;${CABIN_AO}`)
    .replace('#include <map_fragment>', `#include <map_fragment>
    diffuseColor.rgb *= cabinAo(vLocal, 1.0, 0.0);
    {
      float a = abs(vAcross);
      float inset = 1.0 - smoothstep(0.55, 0.59, a);
      float channel = 0.5 + 0.5 * cos(vAcross * 6.2831853 * 3.5);
      float seam = 1.0 - smoothstep(0.0, 0.02, abs(a - 0.57));
      float pipe = 1.0 - smoothstep(0.0, 0.012, abs(a - 0.6));
      diffuseColor.rgb *= mix(0.80, 1.0, smoothstep(0.55, 0.59, a));
      diffuseColor.rgb *= mix(1.0, 0.62 + 0.38 * pow(channel, 0.5), inset);
      diffuseColor.rgb *= 1.0 - 0.5 * seam;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.1, 0.085, 0.07), pipe * 0.6);
    }`);
}

/**
 * Walls and lining: vinyl above, and below the door sill a darker, carpet-covered kick panel with a pale piping at the seam,
 * where the real cabin changes material. Uses the position in the model, so only the side walls are touched.
 */
function wallShader(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = cabinVertex(shader.vertexShader);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying float vAcross;\nvarying vec3 vLocal;${CABIN_AO}`)
    .replace('#include <map_fragment>', `#include <map_fragment>
    diffuseColor.rgb *= cabinAo(vLocal, 0.0, 0.0);
    {
      float side = smoothstep(0.38, 0.42, abs(vLocal.x)) * (1.0 - smoothstep(0.8, 1.2, vLocal.z));
      float below = 1.0 - smoothstep(-0.215, -0.205, vLocal.y);
      float seam = 1.0 - smoothstep(0.0, 0.006, abs(vLocal.y + 0.21));
      diffuseColor.rgb *= 1.0 - side * below * 0.42;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.57, 0.48), side * seam * 0.7);
    }`);
}

/**
 * Floor carpet: shaded where the floor is shut in (`CABIN_AO`), and bound at its edge against the side walls with a narrow band of
 * darker vinyl binding, as a fitted carpet is.
 */
function carpetShader(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = cabinVertex(shader.vertexShader);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vLocal;${CABIN_AO}`)
    .replace('#include <map_fragment>', `#include <map_fragment>
    diffuseColor.rgb *= cabinAo(vLocal, 0.0, 1.0);
    {
      float x = abs(vLocal.x);
      float onFloor = 1.0 - smoothstep(-0.6, -0.52, vLocal.y);
      float band = smoothstep(0.452, 0.458, x) * onFloor;
      // (No stitch line along the binding: a millimetre-wide dashed line aliases into a dotted, jagged streak across the carpet at the low angle it is seen from.)
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.12, 0.085), band * 0.92);
    }`);
}

/** What each kind of cabin surface is made of: pictures made by tools/cabin_textures.py. */
const CABIN_SURFACES: Record<string, Surface> = {
  seat: { map: 'cabin-tweed.webp', normal: 'cabin-tweed-normal.webp', normalScale: 1, rough: 0.95, env: 0.12, shader: seatShader },
  carpet: { map: 'cabin-carpet.webp', normal: 'cabin-carpet-normal.webp', normalScale: 1.2, rough: 0.98, env: 0.06, shader: carpetShader },
  vinyl: { map: 'cabin-vinyl.webp', normal: 'cabin-vinyl-normal.webp', normalScale: 0.45, rough: 0.58, env: 0.3, shader: wallShader },
  kick: { map: 'cabin-kick.webp', normal: 'cabin-kick-normal.webp', normalScale: 0.7, rough: 0.7, env: 0.2, shader: wallShader },
  hard: { rough: 0.55, env: 0.3 },
};

/** What the Cessna's cabin is made of: vinyl and moulded plastic, with metal controls. */
function cessnaFinish(info: MaterialInfo): [number, number] | undefined {
  const map = info.map ?? '';
  if (/-interior\.webp$/.test(map)) return [0, 0.88];
  if (/-panel\.webp$/.test(map)) return [0, 0.6];
  if (/-panel-parts\.webp$/.test(map)) return [0.3, 0.5];
  if (/yoke|pedal|magneto/.test(map)) return [0.5, 0.42];
  if (/Instruments/.test(map)) return [0, 0.5];
  return undefined;
}

/** Knobs, levers and switches in a Cessna's usual colours; large mouldings stay beige. */
export function hardwareLook(f: Facet, part: string): Look | undefined {
  const { centre: c } = f, big = size(f);
  // Screw and rivet heads (thin discs of 1 to 3 cm: the door-frame fasteners, the panel's screws) are bright steel; in the dark grey of the other hardware they read as black holes in the lining.
  if (part === 'body' && f.piece.tris >= 80 && f.piece.tris <= 130 && Math.min(big.x, big.y, big.z) < 0.012 && Math.max(big.x, big.y, big.z) < 0.03) return { colour: '#cfd2d8', kind: 'screw' };
  if (part === 'anim13') return { colour: '#b02424' }; // Mixture: red.
  if (part === 'anim14') return { colour: '#1c1c1e' }; // Throttle: black.
  if (part === 'anim15') return { colour: '#34343a' }; // Trim wheel.
  // The heel panel beside the pilot's pedals: a carpeted kick panel like the rest of the lower wall, not bare plastic.
  if (part === 'body' && f.piece.max.x < -0.38 && big.y > 0.1 && big.z > 0.15) return { colour: '#8f7d65', kind: 'kick' };
  if (part === 'body') {
    const mid = f.piece.min.clone().add(f.piece.max).multiplyScalar(0.5);
    // Carb heat (yellow), left of the throttle, and the primer (black), at the pilot's far left, are pulls on shafts through the panel.
    if (Math.abs(mid.x + 0.085) < 0.015 && Math.abs(mid.y + 0.205) < 0.02 && big.z > 0.005) return { colour: '#d9a81c' };
    if (Math.abs(mid.x + 0.445) < 0.02 && Math.abs(mid.y + 0.245) < 0.02 && big.z > 0.05) return { colour: '#1b1b1d' };
  }
  if (Math.max(big.x, big.y, big.z) > 0.15) return { colour: '#b9b2a4' };
  // Cabin air and cabin heat, low on the right of the panel.
  if (part === 'body' && c.x > 0.25 && c.x < 0.32) return c.y > -0.225 ? { colour: '#3a69b5' } : c.y > -0.28 ? { colour: '#b02424' } : { colour: '#2d2d30' };
  return { colour: '#35353a' };
}

/** Lettering on the Cessna's lower panel and pedestal: a label under each knob the model's pictures leave bare (the lower panel face is at z -0.369, the pedestal's front face about -0.355; the cabin air and heat knobs already have a plate that says so). */
const CESSNA_LABELS: Label[] = [
  { text: 'CARB HEAT', at: [-0.085, -0.2425, -0.3665], width: 0.056, height: 0.009 },
  { text: 'THROTTLE', at: [0, -0.2425, -0.3665], width: 0.056, height: 0.009 },
  { text: 'MIXTURE', at: [0.09, -0.2425, -0.3665], width: 0.056, height: 0.009 },
  { text: 'PRIMER', at: [-0.446, -0.2765, -0.3565], width: 0.05, height: 0.009 },
  { text: 'ELEV TRIM', at: [-0.06, -0.318, -0.3555], width: 0.07, height: 0.011 },
  { text: 'TAKE-OFF', at: [-0.06, -0.334, -0.3545], width: 0.07, height: 0.011 },
];

/**
 * The registration of a 737, drawn sharp on the fuselage: cut from the body's own triangles where the livery picture had the
 * lettering (see `src/registration.ts`). `letter` changes the text of a copy; a cloned model shares the patches, so each clone
 * is given its own materials with `letter`.
 */
function registrationDecals(scene: THREE.Object3D, list: MaterialInfo[], first: string) {
  const meshes: THREE.Mesh[] = [];
  scene.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const patches = registrationPatches(meshes, scene, m => !m.userData.anim && !(m.parent?.userData.anim) && /Liveries-9-ASA/.test(list[Number((m.material as THREE.Material).name)]?.map ?? '') && !list[Number((m.material as THREE.Material).name)]?.decal);
  const group = new THREE.Group();
  group.name = 'registration';
  group.userData.noShadow = true;
  const marks: THREE.Mesh[] = [];
  for (const { geometry, box } of patches) {
    const mesh = new THREE.Mesh(geometry, registrationMaterial(first, box));
    mesh.userData.box = box;
    mesh.renderOrder = 2;
    marks.push(mesh);
    group.add(mesh);
  }
  scene.add(group);
  const letter = (root: THREE.Object3D, text: string) => root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.userData.box) mesh.material = registrationMaterial(text, mesh.userData.box);
  });
  return { group, letter, count: marks.length };
}

/** The Cessna's cabin lights: a dome light (a warm tungsten white) and a map light. */
const DOME_COLOUR = '#ffe2c4', MAP_COLOUR = '#ffd4a6';

function cessna(envMap: THREE.Texture, onReady: () => void): Aircraft3D {
  const group = new THREE.Group(), cockpit = new THREE.Group();
  let outside: Loaded | undefined, inside: Loaded | undefined, spin = 0;
  /** The propeller's blades as meshes of their own (the spinner stays drawn when they blur), by model. */
  const bladeMeshes = new Map<Loaded, THREE.Mesh[]>();
  /** How far from the axis the spinner reaches, metres: what is nearer stays when the blades blur. */
  const SPINNER_RADIUS = 0.15;
  /** The blur of the propeller at speed, seen from outside. */
  let blur: ReturnType<typeof createPropBlur> | undefined;
  /** The same blur, seen from the seat through the windscreen (the cockpit model's own disc is a faceted, ringed picture, and is left hidden). */
  let frameLit: THREE.MeshStandardMaterial | undefined, edgeLit: THREE.MeshStandardMaterial | undefined, linerLit: THREE.MeshStandardMaterial | undefined;
  let blurSeat: ReturnType<typeof createPropBlur> | undefined;
  let lampsOn = true, darkness = 0, murkiness = 0, lettering: ReturnType<typeof placards> | undefined, domeLight: THREE.MeshStandardMaterial | undefined;
  const lights = lamps(group, [5.62, 0.53, 0.14], [0, 0.975, 6.09], [0, 1.12, 5.5], 0.045);
  const home = lights.stern.position.clone(), swung = new THREE.Matrix4();
  const probe = cabinProbe(), glass = glassOver(probe), weatherOn = createWindscreen(), heading = new THREE.Euler();
  let paintId = 'N6575E', paintList: { id: string; name: string; fuselage: string; wing: string; tail: string; prop: string }[] = [];
  const paints = fetch(`${base()}liveries.json`).then(r => r.json()).then((list: typeof paintList) => {
    paintList = list;
    wear();
    return list.map(({ id, name }) => ({ id, name }));
  }).catch(() => []);
  /** Puts the chosen paint on every part of the Cessna that wears one. */
  function wear() {
    const entry = paintList.find(p => p.id === paintId);
    if (entry) for (const model of [outside, inside]) model?.repaint(entry);
  }
  let rudder: Step[] = [];
  /** The cockpit is drawn through the windows from outside: the dimmed copy of the cabin and the outside model's own cabin give way to it. */
  let deckSeen = false;
  const seenFromOutside = (on: boolean) => {
    if (on === deckSeen) return;
    deckSeen = on;
    for (const child of group.children) if (child.userData.cabinCopy) child.visible = !on;
    // The outside model's own cabin, panel and trim would draw over the real thing at the same place.
    for (const n of [4, 5, 6]) if (outside?.materials[n]) outside.materials[n].visible = !on;
    // The cockpit model carries its own copy of the skin (fuselage, wing, tail), at the very same place as the outside model's:
    // drawn together, the two flicker through each other (a hard-edged mottle). The outside paint is the one seen.
    inside?.list.forEach((info, i) => {
      if (!info.glass && !info.decal && info.map?.includes('Liveries')) inside!.materials[i].visible = !on;
    });
    // The propeller is turned and blurred on the outside model; the cockpit's copy is for the view from the seat.
    for (const name of ['propeller', 'disc']) {
      const node = inside?.parts.get(name)?.node;
      if (node) node.visible = !on && (name === 'propeller');
    }
    for (const part of seat) part.visible = !on;
    deckShadows(cockpit, on);
    if (on) weatherOn.group.visible = false;
  };
  /** What belongs to the view from the seat only. */
  const seat: THREE.Object3D[] = [];
  /** The dome light's lens glows with the lamp. */
  const lampLens = () => { if (domeLight) domeLight.emissiveIntensity = lampsOn ? 0.9 * darkness : 0; };
  /**
   * The headliner and the windscreen's trim: by day the roof cloth is translucent (the sky lights it through), so it keeps a self-light that
   * fades as the daylight goes; the header's lit lower edge catches the windscreen's light by day and the cabin lamp at night.
   */
  const ceilingLight = () => {
    if (frameLit) frameLit.emissiveIntensity = 0.32 * (1 - 0.9 * darkness);
    if (edgeLit) edgeLit.emissiveIntensity = 0.55 * (1 - 0.85 * darkness) + (lampsOn ? 0.3 * darkness : 0);
    if (linerLit) linerLit.emissiveIntensity = 1 - 0.93 * darkness;
  };

  const panel = new THREE.CanvasTexture(document.createElement('canvas'));
  panel.colorSpace = THREE.SRGBColorSpace;
  panel.anisotropy = 16;
  const faces: THREE.MeshBasicMaterial[] = [];
  const bezel = new THREE.MeshStandardMaterial({ color: '#151517', roughness: 0.5, metalness: 0.4 });
  for (const [column, row, x, y] of GAUGES) {
    const shape = new THREE.CircleGeometry(0.0415, 40);
    const uv = shape.getAttribute('uv');
    // Pick this gauge out of the panel drawing, whose dials are 160 pixels apart.
    for (let i = 0; i < uv.count; i++) {
      const px = 80 + column * 160 + (uv.getX(i) - 0.5) * 150, py = 80 + row * 160 - (uv.getY(i) - 0.5) * 150;
      uv.setXY(i, px / 800, 1 - py / 496);
    }
    const gauge = face(shape, panel, [x, y, -0.352]);
    faces.push(postLit(gauge.material));
    cockpit.add(gauge, glass.over(new THREE.CircleGeometry(0.0415, 32), gauge, 0.0006));
    // A post lamp over each dial: a small red glare, there only after dark (`setLampGlare` brings it up).
    const post = halo('#d8904e', true);
    post.position.set(x, y + 0.05, -0.343);
    cockpit.add(post);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0425, 0.003, 8, 40), bezel);
    ring.position.set(x, y, -0.351);
    cockpit.add(ring);
  }

  // The two round recesses on the co-pilot's side of the panel, which the model leaves empty.
  for (const [x, radius, paint] of [[0.263, 0.029, suctionGauge], [0.363, 0.033, ventFace]] as const) {
    const filler = dial(radius, paint, [x, 0.0915, -0.3615]);
    faces.push(postLit(filler.material, radius));
    cockpit.add(filler, glass.over(new THREE.CircleGeometry(radius, 24), filler, 0.0004));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.001, 0.0022, 8, 40), bezel);
    ring.position.set(x, 0.0915, -0.3598);
    cockpit.add(ring);
  }
  // The glove box door: a latch at the top and a finger pull.
  const latch = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.009, 0.003), bezel);
  latch.position.set(0.384, 0.006, -0.3585);
  const pull = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.005, 0.0015), new THREE.MeshBasicMaterial({ color: '#2c2a27' }));
  pull.position.set(0.384, -0.012, -0.3592);
  cockpit.add(latch, pull);

  // The marker lamps on the audio panel: white over the inner marker, blue outer, amber middle.
  const markerLamps = ([['IM', 0.049, '#ffffff'], ['OM', 0.0632, '#5aa8ff'], ['MM', 0.0785, '#ffb43a']] as const).map(([type, x, colour]) => {
    const lamp = face(new THREE.PlaneGeometry(0.0115, 0.0075), null, [x, 0.118, -0.3478]);
    lamp.material.color.set(colour);
    lamp.visible = false;
    cockpit.add(lamp);
    return { type, lamp };
  });

  // NAV/COM one and two, each in use and standby, then the ADF.
  const windows = [
    ...[0.1, 0.046].flatMap(y => [0.056, 0.0925, 0.13, 0.162].map(x => lcd(cockpit, [x, y, -0.3485], 0.031, 0.0095, '#ff7a30'))),
    ...[0.0695, 0.1135].map(x => lcd(cockpit, [x, -0.008, -0.3492], 0.031, 0.012, '#ff7a30')),
    // The DME, the transponder's code and the clock above the engine gauges.
    lcd(cockpit, [0.144, -0.048, -0.3532], 0.062, 0.0105, '#ff7a30'),
    lcd(cockpit, [0.137, -0.136, -0.348], 0.086, 0.0095, '#ff7a30'),
    // The chronometer's window sits in a domed bezel: a few millimetres forward of the model's glass, so that the bezel no longer cuts the digits off.
    lcd(cockpit, [-0.388, 0.087, -0.3612], 0.032, 0.0095, '#b8e6a0'),
    // The autopilot's window, listing what it is doing.
    lcd(cockpit, [0.108, -0.0915, -0.3485], 0.092, 0.017, '#ff7a30'),
  ];

  const aircraft: Aircraft3D = {
    group, cockpit, chase: [17, 4.2], eye: [-0.23, 0.272, 0.13], lift: 0,
    nav: { tip: [5.62, 0.53, 0.14], power: 1 },
    deck: { at: [0, 0, 0], get reach() { return lowDetail ? 7 : 12; }, show: seenFromOutside },
    // Wider (90 degrees across 16:9, about 59 top to bottom) and less tilted down than the 737's, so that both windscreen pillars and the header frame the forward view while the lowest row of gauges stays in the picture.
    down: 0.19, fov: 90, displays: [], cdus: [],
    wheels: [[0, -1.37, -1.09], [-1.11, -1.33, 0.52], [1.11, -1.33, 0.52]],
    // The dome light over the middle of the cabin and the map light over the pilot's shoulder: dim, warm, and the player's to switch.
    lamps: [{ at: [0, 0.5, 0.5], power: 0.2, colour: DOME_COLOUR, switched: true }, { at: [-0.3, 0.42, 0.12], power: 0.1, colour: MAP_COLOUR, switched: true }], ready: false,
    cabinLamps(on) {
      lampsOn = on;
      lampLens();
      ceilingLight();
    },
    animate(m, within) {
      spin = propAngle(spin, m.rpm, m.dt);
      for (const { type, lamp } of markerLamps) lamp.visible = m.marker === type;
      lights.flash(lights.beacon);
      const model = within ? inside : outside;
      if (!model) return;
      if (within || deckSeen) inside?.yaw(heading.setFromQuaternion(cockpit.quaternion, 'YXZ').y);
      const values = cessnaValues(m);
      model.drive(values, m.dt);
      if (deckSeen && !within) inside?.drive(values, m.dt);
      // The Cessna's tail lamp is on the rudder, and swings with it.
      pose(swung, rudder, values);
      lights.stern.position.copy(home).applyMatrix4(swung);
      // The Lycoming turns clockwise as the pilot sees it; the model's axis points at the pilot, so a positive turn is anticlockwise.
      model.turn('propeller', -spin);
      // Slow blades are drawn as blades; the faster they go, the more they blur into a disc.
      const look = propLook(m.held ? 0 : m.rpm);
      const blades = model.parts.get('propeller'), disc = model.parts.get('disc');
      if (blades) {
        const apart = bladeMeshes.get(model);
        if (apart?.length) for (const blade of apart) blade.visible = look.blades;
        else blades.node.visible = look.blades;
      }
      // The blur is the code-drawn disc (`src/propBlur.ts`) from outside and from the seat; the model's own discs stay hidden.
      if (disc) disc.node.visible = false;
      if (model === outside && blur) {
        blur.update(look.disc, Math.max(darkness, murkiness));
        blurSeat?.update(0, 0);
      } else {
        // From the seat the propeller is seen through, as in life: a fainter haze than from outside.
        blurSeat?.update(look.disc * 0.55, Math.max(darkness, murkiness));
      }
    },
    instruments(canvas, figures) {
      windows.forEach((show, i) => show(figures[i] ?? ''));
      if (panel.image !== canvas) {
        panel.dispose();
        panel.image = canvas;
      }
      panel.needsUpdate = true;
    },
    dim(dark) {
      // Backlit and warm, but easy to read.
      // Red post lighting: the dials are dimmer and warmer than by day, still easy to read.
      // The dial faces go near-black with only their markings and needles lit, as bright as the panel-light knob says (see `dialExposure`).
      const exposure = dialExposure(dark, deck.level);
      postLight.night.value = dark;
      for (const m of faces) m.color.setRGB(exposure * (1 - 0.22 * dark), exposure * (1 - 0.46 * dark), exposure * (1 - 0.64 * dark));
      darkness = dark;
      ceilingLight();
      lampLens();
      lettering?.material.color.setScalar(0.74 * (1 - 0.8 * dark));
      outside?.darken(Math.max(dark, murkiness));
      inside?.darken(Math.max(dark, murkiness));
      inside?.backlit(dark);
      glass.material.envMapIntensity = 1.6 * (1 - 0.9 * Math.max(dark, murkiness));
    },
    murk(amount) {
      if (amount === murkiness) return;
      murkiness = amount;
      outside?.darken(Math.max(darkness, amount));
      inside?.darken(Math.max(darkness, amount));
      glass.material.envMapIntensity = 1.6 * (1 - 0.9 * Math.max(darkness, amount));
    },
    windscreen: view => {
      weatherOn.update(view);
      if (deckSeen) weatherOn.group.visible = false;
    },
    setEffects: on => weatherOn.enable(on),
    paints,
    setPaint(id) {
      paintId = id;
      wear();
    },
  };

  void Promise.all([
    load('c172', envMap, { roughness: 0.28, env: 1.0, albedo: 0.9, tinted: 0.5, glass: '#27333d', panes: [9] }),
    // Grey-beige mouldings and dark hardware, where the model is bare white.
    load('c172-cockpit', envMap, {
      roughness: 0.75, env: 0.8, probe, finish: cessnaFinish, glowColour: '#ffa868', glowGain: { 3: 0.14 }, glowGate: true, trim: { 2: '#7b766d', 11: '#ffffff', 12: '#ffffff', 15: '#7b766d', 23: '#8d877c' },
      furnish: { 11: hardwareLook, 12: cabinLook }, texels: CABIN_TEXELS, surfaces: { 12: CABIN_SURFACES, 11: { '': { rough: 0.42, env: 0.5 }, kick: { ...CABIN_SURFACES.kick, shader: undefined }, screw: { rough: 0.3, metal: 0.55, env: 0.6 } } }, grain: [12], clear: [1, 16], slivers: [0, 3, 11, 12, 14, 33, 36], balanceShade: true, matte: { 36: '#1d1d20' },
      // The floor's fan of long triangles has hairline cracks at its T-junctions: a carpet underneath, a few millimetres down, fills them.
      underlay: { number: 12, kind: 'carpet', colour: '#dccaaa', corners: [[-0.44, -0.678, -0.6], [0.44, -0.678, -0.6], [0.44, -0.726, 1.05], [-0.44, -0.726, 1.05]] },
      // The fuel selector's cross-shaped handle, which is replaced by a real lever (`fuelSelector`).
      cut: { 11: [new THREE.Box3(new THREE.Vector3(-0.065, -0.63, -0.305), new THREE.Vector3(0.065, -0.616, -0.18))] },
      retouch: { 'c172p-Models-Interior-Panel-Instruments-kap140-kap140.webp': kap140Face },
    }),
  ]).then(([a, b]) => {
    outside = a;
    inside = b;
    blur = createPropBlur(a.group);
    blurSeat = createPropBlur(b.group);
    for (const model of [a, b]) model.darken(Math.max(darkness, murkiness));
    b.backlit(darkness);
    wear();
    for (const pane of a.windows) weatherOn.add(pane);
    cockpit.add(weatherOn.group);
    const moving = a.group.children.map(n => (n.userData.anim ?? []) as Step[]);
    rudder = moving.find(steps => steps.some(s => s.v === 'surface-positions/rudder-pos-norm')) ?? [];
    group.add(a.group, cabinSeenFromOutside(b));
    // A metal ring and cap at each fuel filler on the wing top (the model's recess reads as a hole).
    const skin: THREE.Object3D[] = [];
    a.group.traverse(o => { if ((o as THREE.Mesh).isMesh && !((o as THREE.Mesh).material as THREE.Material).transparent) skin.push(o); });
    a.group.add(fuelFillers((x, z) => {
      const hit = castLocal(a.group, skin, new THREE.Vector3(x, 1.2, z), new THREE.Vector3(0, -1, 0));
      return hit && hit.point.y > 0.3 ? hit.point.y : undefined;
    }, lowDetail));
    lettering = placards();
    lettering.material.color.setScalar(0.74 * (1 - 0.8 * darkness));
    // The headliner and the windscreen frame are made for the eye inside the cabin: from outside they would stand proud of the glass.
    const liner = headliner(probe);
    seat.push(liner);
    cockpit.add(b.group, liner);
    // Fittings the model lacks, placed by rays against the model's own surfaces.
    const solids: THREE.Object3D[] = [];
    b.group.traverse(o => { if ((o as THREE.Mesh).isMesh && !((o as THREE.Mesh).material as THREE.Material).transparent) solids.push(o); });
    const kit: CabinKit = {
      texture: name => texture(name), dataTexture, probe, low: lowDetail, fonts: loadCockpitFonts(),
      cast: (from, to) => castLocal(cockpit, solids, from, to),
    };
    cockpit.updateWorldMatrix(true, true);
    const fittings = cabinFittings(kit);
    domeLight = fittings.domeLight;
    lampLens();
    const frame = windscreenFrame(kit);
    frameLit = frame.userData.lit as THREE.MeshStandardMaterial;
    edgeLit = frame.userData.edge as THREE.MeshStandardMaterial;
    linerLit = liner.material as THREE.MeshStandardMaterial;
    ceilingLight();
    seat.push(frame);
    // The belts and the fittings (roof visors, dome light) are made for the eye inside the cabin: from outside their roof ends
    // would poke up through the wing and roof as dark ovals and straps.
    const belts = seatBelts(kit);
    const floor = floorShade(kit);
    seat.push(belts, fittings.group, floor);
    cockpit.add(floor, belts, frame, fittings.group, labelSheet(kit, CESSNA_LABELS).group, lettering.group);
    cockpit.add(fuelSelector(kit));
    cockpit.add(seatDetails(kit));
    const wheel = b.parts.get('anim15')?.node;
    if (wheel) trimWheelIndex(kit, wheel);
    const tab = b.parts.get('anim12')?.node;
    if (tab) trimPointer(kit, tab);
    pedalFittings(kit, ['anim31', 'anim32'].flatMap(n => { const node = b.parts.get(n)?.node; return node ? [node] : []; }));
    // The spinning blades are a translucent blur: clearly a disc, with the background seen through it (the outside model's own
    // disc stays hidden: the code-drawn one in `src/propBlur.ts` replaces it there).
    for (const model of [a, b]) {
      model.parts.get('disc')?.node.traverse(o => {
        if (!(o instanceof THREE.Mesh)) return;
        o.userData.discOpacity = model === b ? 0.5 : 0.6;
        o.material = Object.assign((o.material as THREE.MeshStandardMaterial).clone(), { transparent: true, forceSinglePass: true, depthWrite: false, opacity: o.userData.discOpacity, alphaTest: 0 });
        o.castShadow = false;
      });
    }
    // The spinner stays when the blades blur away: the blades are their own meshes.
    for (const model of [a, b]) {
      const prop = model.parts.get('propeller')?.node;
      if (prop) bladeMeshes.set(model, bladesApart(prop, SPINNER_RADIUS));
    }
    // Asked for from outside before the parts existed: set them up now.
    if (deckSeen) {
      deckSeen = false;
      seenFromOutside(true);
    }
    aircraft.ready = true;
    onReady();
  });
  return aircraft;
}

/**
 * A flight deck drawn through the windows from outside casts no shadows of its own: the fuselage shades it, and its few hundred
 * thousand triangles would otherwise be drawn again into the sun's shadow picture.
 */
function deckShadows(root: THREE.Object3D, seen: boolean) {
  root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (seen) {
      mesh.userData.castsShadow ??= mesh.castShadow;
      mesh.castShadow = false;
    } else if (mesh.userData.castsShadow !== undefined) {
      mesh.castShadow = mesh.userData.castsShadow;
    }
  });
}

/** The cabin as seen through the windows from outside: the interior's own parts, dimmed by the tinted glass. */
function cabinSeenFromOutside(inside: Loaded) {
  const cabin = new THREE.Group(), dim = new Map<THREE.Material, THREE.Material>();
  inside.group.updateMatrixWorld(true);
  inside.group.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    let at = o as THREE.Object3D, part = at.name;
    while (at.parent && at.parent !== inside.group) at = at.parent, part = at.name;
    if (part === 'propeller' || part === 'disc') return;
    const number = Number((o.material as THREE.Material).name), info = inside.list[number];
    // The skin, windows and decals are the outside model's own.
    if (!info || info.glass || info.decal || info.opacity < 1 || info.map?.includes('Liveries')) return;
    let material = dim.get(o.material as THREE.Material);
    if (!material) {
      material = (o.material as THREE.MeshStandardMaterial).clone();
      (material as THREE.MeshStandardMaterial).color.multiplyScalar(0.5);
      dim.set(o.material as THREE.Material, material);
    }
    const copy = new THREE.Mesh(o.geometry, material);
    copy.applyMatrix4(o.matrixWorld);
    cabin.add(copy);
  });
  cabin.userData.noShadow = true;
  cabin.userData.cabinCopy = true;
  return cabin;
}

/**
 * Engraved lettering on the pedestal: the fuel selector's four positions round its plate (the plate is a 0.077 m disc in the
 * model, at the foot of the pedestal). A picture on a flat disc just over it; redrawn when the cockpit fonts arrive.
 */
function placards() {
  const group = new THREE.Group(), canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d')!, map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  const draw = () => {
    g.clearRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(236,230,214,0.92)';
    g.strokeStyle = 'rgba(236,230,214,0.85)';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 28px "B612", "DejaVu Sans", sans-serif';
    // Forward is up on the picture: BOTH ahead, OFF toward the pilot, LEFT and RIGHT at the sides as seen from the seat.
    g.fillText('BOTH', 128, 24);
    g.fillText('OFF', 128, 232);
    g.save();
    g.translate(26, 128);
    g.rotate(-Math.PI / 2);
    g.fillText('LEFT', 0, 0);
    g.restore();
    g.save();
    g.translate(230, 128);
    g.rotate(Math.PI / 2);
    g.fillText('RIGHT', 0, 0);
    g.restore();
    // Index marks at the stops, and a thin ring.
    g.lineWidth = 3;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      g.beginPath();
      g.moveTo(128 + Math.sin(a) * 66, 128 - Math.cos(a) * 66);
      g.lineTo(128 + Math.sin(a) * 82, 128 - Math.cos(a) * 82);
      g.stroke();
    }
    g.lineWidth = 2;
    g.beginPath();
    g.arc(128, 128, 62, 0, Math.PI * 2);
    g.stroke();
    map.needsUpdate = true;
  };
  draw();
  void loadCockpitFonts().then(draw);
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, color: '#bdb6a4' });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16).rotateX(-Math.PI / 2), material);
  plate.position.set(0.001, -0.6315, -0.2425);
  plate.renderOrder = 1;
  group.add(plate);
  group.userData.noShadow = true;
  return { group, material };
}

/** The cabin ceiling, which the Cessna's model lacks: a shallow arch from the windscreen aft, in felt-lined cloth, darker toward the sides. */
function headliner(probe: THREE.Texture) {
  const width = 1.04, length = 1.5, shape = new THREE.PlaneGeometry(width, length, 16, 6).rotateX(Math.PI / 2);
  const at = shape.getAttribute('position'), uv = shape.getAttribute('uv'), shade = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    at.setY(i, -0.1 * (2 * at.getX(i) / width) ** 2);
    const edge = Math.abs(2 * at.getX(i) / width), fore = Math.max(0, 1 - (at.getZ(i) + length / 2) / 0.3);
    shade.fill(1 - 0.3 * edge ** 3 - 0.1 * fore, i * 3, i * 3 + 3);
    uv.setXY(i, uv.getX(i) * width / 0.3, uv.getY(i) * length / 0.3);
  }
  shape.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  shape.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    color: '#cbc4b4', emissive: '#4a463d', roughness: 0.95, metalness: 0, side: THREE.DoubleSide, vertexColors: true,
    map: texture('cabin-headliner.webp'), envMap: probe, envMapIntensity: 0.15,
  });
  if (!lowDetail) {
    material.normalMap = dataTexture('cabin-headliner-normal.webp');
    material.normalScale.setScalar(0.6);
  }
  const roof = new THREE.Mesh(shape, material);
  roof.position.set(0, 0.545, 0.52);
  roof.receiveShadow = true;
  return roof;
}

/**
 * Shoots a ray at meshes inside a group, with the origin and direction given in that group's own
 * space, and gives the first hit in that space too: the group may sit anywhere in the scene.
 */
function castLocal(into: THREE.Object3D, meshes: THREE.Object3D[], from: THREE.Vector3, to: THREE.Vector3) {
  into.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster(into.localToWorld(from.clone()), to.clone().transformDirection(into.matrixWorld));
  const hit = ray.intersectObjects(meshes, false)[0];
  if (!hit?.face) return undefined;
  const out = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).transformDirection(new THREE.Matrix4().copy(into.matrixWorld).invert());
  return { point: into.worldToLocal(hit.point.clone()), normal: out };
}

/** Where the 737's nose and main wheels touch, in the aircraft's own frame (the same as its flight model's, whose ground is 1.1 m below the reference point). */
const JET_WHEELS: [number, number, number][] = [[0, -1.1, -14], [-2.85, -1.1, 1.5], [2.85, -1.1, 1.5]];

/** An airliner standing at a gate: the same Alaska 737, wheels down and engines still. */
export async function parkedJet(envMap: THREE.Texture) {
  const model = await load('max', envMap, {
    roughness: 0.25, env: 0.9, solidGlass: true, glow: { on: 'max-Models-Liveries-9-ASA.webp', map: 'max-glow.webp' }, registration: PLAYER_REGISTRATION,
  });
  const still: Motion = { aileron: 0, elevator: 0, rudder: 0, flaps: 0, flapLever: 0, speedbrake: 0, groundSpoilers: 0, speedbrakeLever: 0,
    gearLever: 1, gear: 1, throttle: 0, mixture: 0, trim: 0, reverser: 0, flex: 0, rpm: 0, fuelLbs: 0, clock: 12, dt: 0 };
  model.drive(jetValues(still), 0);
  // The coarse silhouette to shadow, and the contact patches, measured once for every jet at every gate.
  const baked = bakeProxy(model.group);
  const proxy: ParkedProxy = { geometry: baked.geometry, patches: contactPatches(baked.box, JET_WHEELS, -STAND_HEIGHT + 0.12) };
  return {
    group: model.group,
    proxy,
    /** Letters a registration on a copy of the jet (`group.clone()` shares the decals' patches; this gives the copy its own text). */
    register(copy: THREE.Object3D, text: string) { model.lettering?.letter(copy, text); },
    /** How far the model's wheels are below its origin, in metres. */
    height: STAND_HEIGHT,
    night(dark: number) {
      for (const m of model.glows) m.emissiveIntensity = dark;
      model.darken(dark);
    },
  };
}
export type ParkedJet = Awaited<ReturnType<typeof parkedJet>>;

/**
 * The fire warning and master caution lenses share one picture, drawn bright. Draws it again with the
 * fire warning always dark and the master caution dark unless lit, and puts it on the material.
 */
function warningLenses(material: THREE.MeshStandardMaterial, url: string) {
  const canvas = document.createElement('canvas');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 16;
  const picture = new Image();
  let lit = false;
  const draw = () => {
    if (!picture.naturalWidth) return;
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const g = canvas.getContext('2d')!;
    g.drawImage(picture, 0, 0);
    // Lens squares, in picture pixels (the picture is 393 by 214).
    const sx = canvas.width / 393, sy = canvas.height / 214;
    g.fillStyle = 'rgba(8, 4, 3, 0.86)';
    g.fillRect(70 * sx, 48 * sy, 118 * sx, 107 * sy);
    if (!lit) g.fillRect(209 * sx, 48 * sy, 118 * sx, 107 * sy);
    map.needsUpdate = true;
  };
  picture.onload = draw;
  picture.src = url;
  material.map = map;
  material.emissive.set('#ffffff');
  material.emissiveMap = map;
  material.emissiveIntensity = 0;
  material.needsUpdate = true;
  return {
    show(on: boolean) {
      lit = on;
      // A lit lens glows a little of its own, even in the glare of day.
      material.emissiveIntensity = on ? 0.35 : 0;
      draw();
    },
  };
}

/** The 737's panels that glow after dark: those with an 'on' picture use it, and the rest light up as they are. */
const BACKLIT: Record<string, string | true> = (() => {
  const co = 'max-Models-Cockpit-', ov = `${co}Overhead-`;
  const own = ['pedestal-aft', 'throttle-quad', 'fwd-pedestal-panel', 'mcp-base', 'MCP-buttons', 'EFIS-base', 'EFIS-button', 'MCWS', 'fuel-ind', 'trim',
    'Overhead-fuel-guage', 'Overhead-cabin-climb-guage', 'Overhead-bleed-guage', 'Overhead-cabin-alt-guage', 'Overhead-air-cond-guage', 'Overhead-pass-oxy-guage',
    'Overhead-fwd-overhead-lettering', 'Overhead-aft-overhead-lettering', 'Overhead-fwd-overhead-marks', 'Overhead-fwd-overhead-marks2', 'FMC-GLARE-1', 'FMC-GLARE-2', 'FMC-GLARE-3'];
  return {
    [`${co}forwardpanel-state-off.webp`]: `${co}forwardpanel-state-on.webp`,
    [`${co}forwardpanel-state-on.webp`]: true,
    [`${ov}forwardpanel-state-off.webp`]: `${ov}forwardpanel-state-on.webp`,
    [`${ov}forwardpanel-state-on.webp`]: true,
    [`${ov}overhead-off-state.webp`]: `${ov}overhead-state-on2.webp`,
    [`${ov}aft-overhead-state-off.webp`]: `${ov}aft-overhead-state-on.webp`,
    ...Object.fromEntries(own.map(n => [`${co}${n}.webp`, true as const])),
  };
})();

/** The overhead's annunciator lenses: small glowing squares laid over the model's own dark lenses, lit by name. */
function lampLayer(parent: THREE.Group) {
  const COLOURS = { amber: '#ffa21a', blue: '#4aa8ff', red: '#ff3020' };
  const geometry = new THREE.PlaneGeometry(1, 1);
  const lensOf = new Map<number, LampName>();
  for (const [name, list] of Object.entries(LAMP_LENSES)) for (const i of list) lensOf.set(i, name as LampName);
  const lenses = LENSES.map((l, i) => {
    const name = lensOf.get(i), blue = !!l[11];
    // An amber lens is dark in the model and is lit by an additive square laid over it; a blue lens is always lit in the model, so it is covered with a dark square unless its lamp is on.
    const material = blue
      ? new THREE.MeshBasicMaterial({ color: '#04070d', side: THREE.DoubleSide, toneMapped: false })
      : new THREE.MeshBasicMaterial({ color: COLOURS[name ? LAMP_COLOUR[name] : 'amber'], transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    const n = new THREE.Vector3(l[3], l[4], l[5]), a = new THREE.Vector3(l[6], l[7], l[8]), b = new THREE.Vector3().crossVectors(n, a);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(a, b, n));
    mesh.scale.set(l[9] * (blue ? 1.05 : 0.8), l[10] * (blue ? 1.1 : 0.8), 1);
    mesh.position.set(l[0], l[1], l[2]).addScaledVector(n, blue ? 0.0015 : 0.006);
    mesh.renderOrder = 4;
    mesh.visible = blue;
    parent.add(mesh);
    return { mesh, material, name, blue };
  });
  // Green marks where the clickable switches are, shown only with every lamp lit (to check them by eye).
  const marks = [...FUEL_SWITCHES, ...FUEL_LEVERS].map(({ at }) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 6), new THREE.MeshBasicMaterial({ color: '#30ff50', depthTest: false, toneMapped: false }));
    mesh.position.set(...at);
    mesh.renderOrder = 6;
    mesh.visible = false;
    parent.add(mesh);
    return mesh;
  });
  let key = '';
  return {
    /** Lights the lamps by name (all of them with `all`), at brightness 0 to 1. */
    show(on: readonly LampName[], level: number, all = false) {
      const next = `${on.join(',')}|${level.toFixed(2)}|${all}`;
      if (next === key) return;
      key = next;
      for (const mark of marks) mark.visible = all;
      for (const { mesh, material, name, blue } of lenses) {
        const lit = all || (name !== undefined && on.includes(name));
        if (blue) mesh.visible = !lit;
        else {
          mesh.visible = lit;
          material.opacity = lit ? 0.85 * level : 0;
        }
      }
    },
  };
}

/** The four large displays of the 737's panel, captain's flight display first. */
const DISPLAYS = ([
  ['Captain\'s flight display', -0.567, 0], ['Navigation display', -0.227, 1], ['Engine display', 0.208, 2], ['First officer\'s flight display', 0.548, 0],
] as const).map(([name, x, which]) => ({ name, which, at: [x, -0.069, -0.732] as [number, number, number] }));

/** The widest texture the graphics card takes, found once with a throwaway context. */
let widest: number | undefined;
function maxTextureSize(): number {
  if (widest !== undefined) return widest;
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
    widest = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) : 0;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    widest = 0;
  }
  return widest;
}

/** What the 737's flight deck is made of: metal knobs, levers and guards, plastic buttons, matt lining and panels. */
function jetFinish(info: MaterialInfo, number: number): [number, number] | undefined {
  const map = info.map ?? '';
  if (/EFIS-knobs|start-knob|lever|rudder-trim-knob|parking-brake|FMC-Screw|brake-press|socket/.test(map)) return [0.7, 0.32];
  if (/Overhead-switch|guard-switch/.test(map)) return [0.45, 0.4];
  if (/yoke/.test(map)) return [0.35, 0.5];
  if (/mcp-button|MCP-buttons|EFIS-button|FMC-Annunicator|MCWS/.test(map)) return [0, 0.45];
  if (/-body|shell-tex|texture1|texture2|texture3|texture6/.test(map) || number === 21) return [0, 0.85];
  if (number === 26) return [0, 0.7];
  if (/ECAM/.test(map)) return [0, 0.35];
  return [0.03, 0.65];
}

/** How far the 737's drawn body (and so its flight deck) is raised over the flight model's reference point: the model's wheels are 3.29 m below its origin, the flight model's 1.1 m. */
export const BODY_LIFT_M = 2.19;
/** Where the flight deck model (centred on the first officer's eye) lies in the drawn body's space: its windscreen matches the outside model's glass. */
const DECK_AT: [number, number, number] = [0, 0.8, -15.6];
/** Where the 737 model's wheels touch, metres below its own origin. */
export const JET_MODEL_WHEELS_M = 3.29;

function jet(envMap: THREE.Texture, onReady: () => void): Aircraft3D {
  const group = new THREE.Group(), body = new THREE.Group(), cockpit = new THREE.Group();
  // The model's wheels are 3.29 m below its origin; the flight model's are 1.1 m.
  body.position.y = BODY_LIFT_M;
  group.add(body);
  let outside: Loaded | undefined, inside: Loaded | undefined;
  let darkness = 0, murkiness = 0;
  /** The master caution and fire warning lenses, drawn dark unless the master caution is on. */
  let lenses: ReturnType<typeof warningLenses> | undefined;
  let master = false;
  /** The panels' backlighting follows the electrics: dark with no power. */
  let powered = true;
  let decor: ReturnType<typeof buildDecor> | undefined;
  /** The thrust reversers' levers on the two thrust levers, and the parking brake lever's picture. */
  const reverseLevers: THREE.Object3D[] = [];
  let parked: boolean | undefined;
  /** The flight deck is drawn through the windows from outside. */
  let deckSeen = false;
  /** The landing gear legs, wheels and links of the outside model: not drawn while they are folded inside. */
  let gearParts: THREE.Object3D[] = [];
  /** The blur over each fan at power. */
  let fans: ReturnType<typeof createFanBlurs> | undefined;
  /** How brightly the panels' own lettering glows: with the dark, the electrics and the dimmer. */
  const glowLevel = () => (powered ? darkness * backlightAt(deck.level) : 0);
  /** The skylight that fills the flight deck: less under cloud and gone at night. */
  const skylight = () => {
    cabinLight.ambient.value = 0.95 * (1 - 0.94 * darkness) * (1 - 0.45 * murkiness);
    // The overhead is under the roof: the sun reaches it only dimly, through the side windows; the flood lights at night in full.
    cabinLight.roof.value = 0.3 + 0.7 * darkness;
  };
  /** Seen from outside the flight deck is a shaded room behind tinted glass: dimmer by day and more so by night, its own lamps not. */
  const roomSeen = () => {
    const room = roomSeenFromOutside(deckSeen, darkness);
    cabinLight.outsideFill.value = room.fill;
    cabinLight.outsideDirect.value = room.direct;
  };
  /** Cabin windows and logo lamps. */
  const shine = () => { for (const m of outside?.glows ?? []) m.emissiveIntensity = darkness; };
  // The dome over the Wi-Fi aerial, on the roof behind the wing: the model lacks it.
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: '#e9ecef', roughness: 0.3, envMap, envMapIntensity: 0.9 }));
  dome.scale.set(0.62, 0.34, 1.45);
  dome.position.set(0, 2.28, 5.7);
  dome.castShadow = dome.receiveShadow = true;
  body.add(dome);
  const lights = lamps(body, [17.2, 0.9, 5.25], [0, 1.74, 21.28], [0, 2.2, 0], 0.075);
  const probe = cabinProbe(), reflect = glassOver(probe), weatherOn = createWindscreen(), heading = new THREE.Euler();
  /** A faint light spilled over the bezel by each display after dark. */
  const spill: THREE.MeshBasicMaterial[] = [];
  // Where each tip lamp sits on a wing at rest, and how that side of the wing bends.
  const tips = lights.wingtips.map(meshes => meshes.map(mesh => ({ mesh, home: mesh.position.clone() })));
  let bends: Step[][] = [];
  const bent = new THREE.Matrix4();

  /** The light a display throws on its surround: a soft pane just in front, which shows only in the dark. */
  const glow = (screen: THREE.Mesh, w: number, h: number) => {
    const material = new THREE.MeshBasicMaterial({ map: haloLight(), color: '#6f9cff', blending: THREE.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    spill.push(material);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.7, h * 1.9), material);
    pane.position.copy(screen.position);
    pane.position.z += 0.0008;
    pane.renderOrder = 3;
    return pane;
  };
  // Flight and navigation displays for the captain, engines and a flight display to the right.
  const screens = [0, 1, 2].map(i => {
    const canvas = document.createElement('canvas');
    canvas.width = SCREEN_W * SHARP;
    canvas.height = SCREEN_H * SHARP;
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 16;
    return { from: i * SCREEN_W * SHARP, g: canvas.getContext('2d')!, map };
  });
  const glass = new THREE.PlaneGeometry(0.29, 0.222);
  const faces = (DISPLAYS.map(({ at, which }) => [at[0], which] as const)).map(([x, which]) => {
    const screen = face(glass, screens[which].map, [x, -0.069, -0.732]);
    cockpit.add(screen, reflect.over(glass, screen), glow(screen, 0.29, 0.222));
    return screen.material;
  });

  // The standby instrument between the displays and the autopilot, sampled from beyond the last display.
  const standbyCanvas = document.createElement('canvas');
  standbyCanvas.width = STANDBY_W * SHARP;
  standbyCanvas.height = STANDBY_H * SHARP;
  const standby = new THREE.CanvasTexture(standbyCanvas);
  standby.colorSpace = THREE.SRGBColorSpace;
  standby.anisotropy = 16;
  const small = face(new THREE.PlaneGeometry(0.059, 0.064), standby, [-0.01, 0.038, -0.7262]);
  cockpit.add(small, reflect.over(new THREE.PlaneGeometry(0.059, 0.064), small), glow(small, 0.059, 0.064));
  faces.push(small.material);
  // Where each texture is, in the order of `screens`, then the standby instrument: [material, which part of the panel canvas].
  const shown = [...DISPLAYS.map(({ which }) => which), 3];
  /**
   * The displays are drawn side by side on one canvas (the flat panel's). When the graphics card allows a
   * texture that wide, the canvas is uploaded once and each screen picks its part by offset and repeat,
   * rather than being copied to a canvas of its own and uploaded four times. Otherwise (a card with a
   * small texture limit) the copies are kept.
   */
  let direct: { base: THREE.CanvasTexture; parts: THREE.CanvasTexture[]; width: number; height: number } | null = null;
  let directOk: boolean | undefined;
  const sharedPanel = (canvas: HTMLCanvasElement) => {
    directOk ??= maxTextureSize() >= canvas.width;
    if (!directOk) return null;
    if (direct && (direct.width !== canvas.width || direct.height !== canvas.height)) {
      direct.parts.forEach(p => p.dispose());
      direct.base.dispose();
      direct = null;
    }
    if (!direct) {
      const base = new THREE.CanvasTexture(canvas);
      base.colorSpace = THREE.SRGBColorSpace;
      base.anisotropy = 16;
      const place = (map: THREE.CanvasTexture, x: number, y: number, w: number, h: number) => {
        map.repeat.set(w / canvas.width, h / canvas.height);
        map.offset.set(x / canvas.width, 1 - (y + h) / canvas.height);
        return map;
      };
      const parts = [0, 1, 2].map(i => place(base.clone(), i * SCREEN_W * SHARP, 0, SCREEN_W * SHARP, SCREEN_H * SHARP));
      parts.push(place(base.clone(), 3 * SCREEN_W * SHARP, 0, STANDBY_W * SHARP, STANDBY_H * SHARP));
      faces.forEach((m, i) => { m.map = parts[shown[i]]; m.needsUpdate = true; });
      direct = { base, parts, width: canvas.width, height: canvas.height };
    }
    return direct;
  };

  // The model has no landing gear lever: a slot on the centre panel, and a lever ending in a wheel.
  const metal = new THREE.MeshLambertMaterial({ color: '#9aa0a8' });
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.11, 0.002), new THREE.MeshBasicMaterial({ color: '#0b0c0e' }));
  slot.position.set(0.381, -0.07, -0.727);
  const gearLever = new THREE.Group();
  gearLever.position.set(0.381, -0.07, -0.727);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.03, 10).rotateX(Math.PI / 2).translate(0, 0, 0.015), metal);
  // The lever's wheel is lit from within after dark, like the lamps above it.
  const wheelMaterial = new THREE.MeshLambertMaterial({ color: '#dcdcd6', emissive: new THREE.Color('#cfe0ff'), emissiveIntensity: 0 });
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.011, 24).rotateZ(Math.PI / 2).translate(0, 0, 0.034), wheelMaterial);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.013, 16).rotateZ(Math.PI / 2).translate(0, 0, 0.034), metal);
  gearLever.add(arm, wheel, hub);
  cockpit.add(slot, gearLever);
  // The lever's placard: UP and DN beside the slot, with OFF between (the gear is off when neither), lit a little after dark.
  const placard = new THREE.CanvasTexture(canvasOf(64, 128, g => {
    g.fillStyle = '#e9e9e2'; g.font = 'bold 24px "B612", "Roboto Condensed", Arial, sans-serif'; g.textAlign = 'left';
    g.fillText('UP', 6, 30); g.fillText('OFF', 6, 74); g.fillText('DN', 6, 118);
    g.fillRect(0, 42, 64, 2); g.fillRect(0, 86, 64, 2);
  }));
  placard.colorSpace = THREE.SRGBColorSpace;
  placard.anisotropy = 8;
  const placardMaterial = new THREE.MeshBasicMaterial({ map: placard, transparent: true, color: '#b9b9b2', toneMapped: false, depthWrite: false });
  const placardMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.06), placardMaterial);
  placardMesh.position.set(0.381 + 0.032, -0.07, -0.7266);
  placardMesh.renderOrder = 3;
  cockpit.add(placardMesh);
  // Above the lever, the three green lamps that say each leg is down and locked, and a red one for the gear in transit.
  const gearLamps = ([[0.381, 0.018], [0.371, 0.001], [0.391, 0.001], [0.381, 0.036]] as const).map(([x, y], i) => {
    const material = new THREE.MeshBasicMaterial({ color: i < 3 ? '#0b2a10' : '#2a0a08', toneMapped: false });
    const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.0052, 16), material);
    const bezel = new THREE.Mesh(new THREE.CircleGeometry(0.0072, 16), new THREE.MeshBasicMaterial({ color: '#0a0a0c' }));
    lamp.position.set(x, y, -0.7268);
    bezel.position.set(x, y, -0.7271);
    cockpit.add(bezel, lamp);
    return material;
  });
  // The mode control panel: course, speed, heading, altitude, vertical speed, course.
  const windows = ([[-0.243, 0.036], [-0.153, 0.064], [-0.059, 0.036], [0.037, 0.064], [0.118, 0.064], [0.249, 0.036]] as const)
    .map(([x, width]) => lcd(cockpit, [x, 0.181, -0.6165], width, 0.018, '#f4f1e4'));

  // The pedestal's radio panels: a left and a right column of communication, navigation and ADF radios,
  // each with an active and a standby window. Their places come from the panel's drawing (2048 pixels
  // square, laid over a patch of the pedestal top 0.5043 m across, starting at x -0.2596, z -0.1558).
  const pedestal = (px: number, py: number): [number, number] => [0.5043 * ((px * 1.06) / 2048) - 0.2596, -0.1558 + 0.5043 * ((py * 1.06) / 2048)];
  const radios = [0, 1].flatMap(column => [115, 385, 653].flatMap(py => [225, 500].map(px => {
    const [x, z] = pedestal(px + column * 1198, py);
    const show = lcd(cockpit, [x, -0.365, z], 0.036, 0.0115, '#ffd27a');
    show.plane.rotation.x = -Math.PI / 2;
    return show;
  })));
  // The two control display units on the front of the pedestal, tilted back towards the pilot.
  const overhead = lampLayer(cockpit);
  const units = CDU_UNIT_X.map(x => ({ x, show: cduScreen(cockpit, CDU_SCREEN.width, CDU_SCREEN.height) }));
  const slope = new THREE.Vector3(0, 0.022, -0.053).normalize();
  const faceUp = new THREE.Vector3(1, 0, 0).cross(slope);

  const aircraft: Aircraft3D = {
    // The eye sits between the captain's flight display and navigation display, a little further back than the seat's front, with a wide lens so that the whole glareshield and all four displays fit at 16:9.
    group, cockpit, chase: [62, 13], eye: [-0.36, 0.345, 0.1], lift: BODY_LIFT_M, nav: { tip: [17.2, 0.9 + BODY_LIFT_M, 5.25], power: 4 }, down: 0.34, fov: 98, ready: false,
    // The flight deck model is centred on the first officer's eye; its windows sit 15.6 m forward of the body's middle and 0.8 m up in the body model.
    deck: {
      at: DECK_AT, get reach() { return lowDetail ? 25 : 45; },
      show(on) {
        if (on === deckSeen) return;
        deckSeen = on;
        // The flight deck's own glass is the haze of the view from the seat; from outside the outside model's windows serve.
        if (inside?.materials[41]) inside.materials[41].visible = !on;
        // The captain's own seat is left out of the view from the seat (it is where the eye is), and drawn again when the deck is seen from outside.
        for (const seat of inside?.ownSeat ?? []) seat.visible = on;
        for (const belts of decor?.own ?? []) belts.visible = on;
        deckShadows(cockpit, on);
        if (on) weatherOn.group.visible = false;
        roomSeen();
      },
    },
    // Where the screens and keys of the pedestal's two units are (from the model's own drawing of them).
    cdus: CDU_UNIT_X.map(x => ({ screen: [x, -0.2565, CDU_SCREEN.z] as [number, number, number], keys: cduKeyPlaces(x).map(k => ({ ...k, label: keyName(k.key) })) })),
    wheels: [[0, -1.1, -14], [-2.85, -1.1, 1.5], [2.85, -1.1, 1.5]],
    contactReach: 5,
    displays: DISPLAYS.map(({ name, at }) => ({ name, at })),
    radioWindows: () => radios.map(show => show.plane.position.toArray() as [number, number, number]),
    // One over the panel, one low over the pedestal, where the throttles and trim wheels are, and a dim dome light in the roof behind the overhead (its light falls off with distance).
    lamps: [{ at: [-0.5, 0.495, -0.18], power: 1 }, { at: [0, 0.05, -0.2], power: 0.8 }, ...(lowDetail ? [] : [{ at: [0, 0.62, 0.6] as [number, number, number], power: 0.32, colour: '#ffe6c4' }])],
    animate(m, within) {
      lights.flash(lights.beacon);
      const model = within ? inside : outside;
      if (!model) return;
      if (within || deckSeen) inside?.yaw(heading.setFromQuaternion(cockpit.quaternion, 'YXZ').y);
      if (!!m.master !== master) lenses?.show(master = !!m.master);
      if ((m.powered !== false) !== powered) {
        powered = m.powered !== false;
        inside?.backlit(glowLevel(), 1 - darkness);
      }
      overhead.show(m.lamps ?? [], 1, !!m.lampsAll);
      for (const lever of reverseLevers) lever.rotation.x = -0.62 * Math.max(0, Math.min(1, m.reverser));
      if (!!m.parked !== parked && inside) {
        // The parking brake lever, when set, is red.
        parked = !!m.parked;
        inside.materials[30]?.color.set(parked ? '#e0493c' : '#ffffff');
      }
      // The gear lamps: green when it is down and locked, red while the legs are on the move.
      const down = m.gear > 0.99, moving = m.gear > 0.01 && m.gear < 0.99;
      for (let i = 0; i < 3; i++) gearLamps[i].color.set(down ? '#37ff55' : '#0b2a10');
      gearLamps[3].color.set(moving ? '#ff3a24' : '#2a0a08');
      // Down for gear down, as the wheels go.
      gearLever.position.y += (-0.07 + (m.gearLever > 0.5 ? -0.035 : 0.035) - gearLever.position.y) * Math.min(1, m.dt * 12 || 1);
      const values = jetValues(m);
      model.drive(values, m.dt);
      if (deckSeen && !within) inside?.drive(values, m.dt);
      if (!within) {
        const n1 = m.n1s ?? [m.rpm, m.rpm];
        fans?.update([n1[0] ?? m.rpm, n1[1] ?? n1[0] ?? m.rpm], m.dt, Math.max(darkness, murkiness));
      }
      // About a third of the outside model's triangles are the landing gear: with it up and the bay doors shut, none is seen.
      const folded = m.gear < 0.02;
      if (!within && gearParts.length && gearParts[0].visible === folded) for (const part of gearParts) part.visible = !folded;
      bends.forEach((steps, side) => {
        pose(bent, steps, values);
        for (const { mesh, home } of tips[side]) mesh.position.copy(home).applyMatrix4(bent);
      });
    },
    instruments(canvas, figures) {
      windows.forEach((show, i) => show(figures[i] ?? ''));
      radios.forEach((show, i) => show(figures[6 + i] ?? ''));
      units.forEach(({ show }, i) => show(figures[18 + i] ?? ''));
      const shared = canvas.width >= 3 * SCREEN_W * SHARP ? sharedPanel(canvas) : null;
      if (shared) {
        // One upload: the parts are views of the same canvas, and each is told that it is new.
        for (const part of shared.parts) part.needsUpdate = true;
        return;
      }
      for (const s of screens) {
        s.g.drawImage(canvas, s.from, 0, SCREEN_W * SHARP, SCREEN_H * SHARP, 0, 0, SCREEN_W * SHARP, SCREEN_H * SHARP);
        s.map.needsUpdate = true;
      }
      standbyCanvas.getContext('2d')!.drawImage(canvas, 3 * SCREEN_W * SHARP, 0, STANDBY_W * SHARP, STANDBY_H * SHARP, 0, 0, STANDBY_W * SHARP, STANDBY_H * SHARP);
      standby.needsUpdate = true;
    },
    dim(dark) {
      for (const m of faces) m.color.setScalar(1 - 0.12 * dark);
      wheelMaterial.emissiveIntensity = 0.5 * dark;
      placardMaterial.color.setScalar(0.72 + 0.28 * dark);
      for (const m of spill) m.opacity = 0.2 * dark;
      darkness = dark;
      roomSeen();
      shine();
      outside?.darken(Math.max(dark, murkiness));
      inside?.darken(Math.max(dark, murkiness));
      inside?.backlit(glowLevel(), 1 - darkness);
      decor?.night(dark);
      skylight();
      reflect.material.envMapIntensity = 1.6 * (1 - 0.9 * Math.max(dark, murkiness));
    },
    murk(amount) {
      if (amount === murkiness) return;
      murkiness = amount;
      skylight();
      outside?.darken(Math.max(darkness, amount));
      inside?.darken(Math.max(darkness, amount));
      reflect.material.envMapIntensity = 1.6 * (1 - 0.9 * Math.max(darkness, amount));
    },
    windscreen: view => {
      weatherOn.update(view);
      if (deckSeen) weatherOn.group.visible = false;
    },
    setEffects: on => weatherOn.enable(on),
    paints: Promise.resolve([{ id: 'ASA', name: 'Alaska Airlines' }]),
    setPaint() { /* one paint */ },
  };

  void Promise.all([
    load('max', envMap, {
      roughness: 0.25, env: 0.9, tinted: 0.66, glass: '#172028', glow: { on: 'max-Models-Liveries-9-ASA.webp', map: 'max-glow.webp' }, wells: true, registration: PLAYER_REGISTRATION,
    }),
    // Boeing's flight deck brown-grey, for the plain lining.
    load('max-cockpit', envMap, { roughness: 0.75, env: 0.7, probe, finish: jetFinish, panes: [41], lined: [16, 20], lit: BACKLIT, cabin: { detail: [0, 3, 8, 16, 20, 21, 23, 26, 40, 42, 43, 44, 45, 47] }, noShadow: [6, 18, 40, 44, 50, 51, 58], outOfSun: /Cockpit-Overhead-/, ownSeat: { material: 26, test: x => x < 0 }, shade: [20, 21, 26], neutral: [16], rim: [9, 29, 36, 37], tone: { roofed: 0.68, by: { 3: 0.8, 8: 0.8, 20: 0.72, 26: 0.85, 23: 0.66, 37: 0.8, 51: 0.7, 50: 0.8 } }, generate: Object.fromEntries(([1, 2, 3] as const).map(n => [`max-Models-Cockpit-FMC-GLARE-${n}.webp`, n])), trim: { 9: '#7a787d', 29: '#6a6a70', 16: '#8e9094', 20: '#b4b0a2', 21: '#84858a', 26: '#9b988c', 55: '#8f8b80' },
      black: [{ material: 23, nodes: /^anim[45]$/, colour: '#2a2a2d' }],
      fineSlivers: { numbers: [23, 29, 37, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 58, 59, 60], minLength: 0.01, maxWidth: 0.0006 },
      dayGlow: { pattern: /overhead-lettering|overhead-marks/, level: 0.5 }, inflate: { numbers: [44, 50, 51, 58, 59], lift: 0.0007 },
      smooth: { numbers: [20], angle: 0.75 },
      yoke: true, looks: { 20: 'liner', 26: 'seat' }, decalLift: { eye: new THREE.Vector3(-0.36, 0.345, 0.1), lift: 0.002 },
      ceiling: { 43: 0.3, 45: 0.3, 46: 0.3, 47: 0.3, 48: 0.3, 49: 0.3, 52: 0.3, 53: 0.3, 54: 0.3, 55: 0.3, 59: 0.3, 60: 0.3, 37: 0.22 },
      nightDim: { 44: 0.6, 45: 0.45, 47: 0.7, 51: 0.6, 58: 0.5 } }),
  ]).then(([a, b]) => {
    outside = a;
    inside = b;
    fans = createFanBlurs(a.group);
    gearParts = a.group.children.filter(n => (n.userData.anim as Step[] | undefined)?.some(step => step.v.startsWith('gear/gear[')));
    // The annunciators come lit in the model: leave only the dark, labelled panels, and light the master caution from the state.
    b.materials[4].visible = false;
    // The CDU's screws (3,552 triangles, a millimetre across each) are left out on Low.
    if (lowDetail) b.materials[18].visible = false;
    for (const seat of b.ownSeat) seat.visible = deckSeen;
    lenses = warningLenses(b.materials[7], base() + 'tex/max-Models-Cockpit-MCWS.webp');
    lenses.show(master);
    // The thrust reversers' levers: a paddle hinged on the front of each thrust lever's handle, lifted by the reverser's travel.
    const paddleMaterial = new THREE.MeshStandardMaterial({ color: '#3c3d42', roughness: 0.5, metalness: 0.15, envMap: probe, envMapIntensity: 0.3 });
    shadeCabin(paddleMaterial, false);
    neutralLit(paddleMaterial);
    for (const [i, name] of (lowDetail ? [] : ['anim4', 'anim5']).entries()) {
      const lever = b.group.children.find(n => n.name === name);
      if (!lever) continue;
      const hinge = new THREE.Group();
      hinge.position.set(i === 0 ? -0.04 : 0.02, -0.17, -0.3);
      const blade = new THREE.Mesh(new RoundedBoxGeometry(0.026, 0.005, 0.06, 2, 0.002), paddleMaterial);
      blade.position.set(0, 0.004, 0.032);
      const lip = new THREE.Mesh(new RoundedBoxGeometry(0.026, 0.011, 0.006, 2, 0.0025), paddleMaterial);
      lip.position.set(0, 0.006, 0.003);
      hinge.add(blade, lip);
      lever.add(hinge);
      reverseLevers.push(hinge);
    }
    // The aileron is carried by every bending section, so it shows how the tip moves.
    bends = ['float[7]', 'float[8]'].map(name => {
      const aileron = a.group.children.find(n => (n.userData.anim as Step[] | undefined)?.some(s => s.v.endsWith(name)));
      return ((aileron?.userData.anim ?? []) as Step[]).filter(s => s.v.includes('wingflexer'));
    });
    shine();
    for (const model of [a, b]) model.darken(Math.max(darkness, murkiness));
    b.backlit(glowLevel(), 1 - darkness);
    body.add(a.group);
    cockpit.add(b.group);
    for (const pane of b.windows) weatherOn.add(pane);
    // Roller shades part way down the side windows.
    const shades = windowShades(b.windows);
    if (shades) cockpit.add(shades);
    // Rubber seals round every window pane.
    const seals = windowSeals(b.windows);
    if (seals) {
      const rubber = new THREE.MeshStandardMaterial({ color: '#151618', roughness: 0.62, metalness: 0, envMap: probe, envMapIntensity: 0.3 });
      shadeCabin(rubber, false);
      neutralLit(rubber);
      const mesh = new THREE.Mesh(seals, rubber);
      mesh.name = 'window-seals';
      cockpit.add(mesh);
    }
    cockpit.add(weatherOn.group);
    // Sit the radio windows and display screens on the pedestal top, wherever the model has it.
    const solid: THREE.Mesh[] = [];
    b.group.traverse(o => { if (o instanceof THREE.Mesh && !(o.material as THREE.Material).transparent) solid.push(o); });
    const top = (x: number, z: number, from: number) => castLocal(cockpit, solid, new THREE.Vector3(x, from, z), new THREE.Vector3(0, -1, 0))?.point.y;
    decor = buildDecor((from, to) => castLocal(cockpit, solid, from, to), lowDetail);
    cockpit.add(decor.group);
    for (const belts of decor.own) belts.visible = deckSeen;
    decor.night(darkness);
    for (const show of radios) {
      const y = top(show.plane.position.x, show.plane.position.z, -0.2);
      if (y !== undefined) show.plane.position.y = y + 0.0008;
    }
    for (const { x, show } of units) {
      const z = CDU_SCREEN.z, y = top(x, z, -0.1);
      show.plane.position.set(x, (y ?? -0.256) + 0.0014 * faceUp.y, z - 0.0014 * -faceUp.z);
      show.plane.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), slope, faceUp));
    }
    if (deckSeen) {
      deckSeen = false;
      aircraft.deck.show(true);
    }
    aircraft.ready = true;
    onReady();
  });
  return aircraft;
}

/** Each aircraft is fetched the first time it is flown. */
export function createAircraft(envMap: THREE.Texture, onReady: () => void) {
  void loadCockpitFonts();
  const made: Partial<Record<AircraftId, Aircraft3D>> = {};
  return (id: AircraftId) => (made[id] ??= (id === 'c172' ? cessna : jet)(envMap, onReady));
}
