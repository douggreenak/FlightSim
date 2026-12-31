import * as THREE from 'three';
import { SHARP } from './ui/panel';
import { paintCdu } from './ui/cduDraw';
import { CDU_SCREEN, CDU_UNIT_X, cduKeyPlaces, keyName } from './ui/cduModel';
import type { CduScreen } from './ui/cdu';
import { SCREEN_H, SCREEN_W, STANDBY_H, STANDBY_W } from './ui/panel737';
import { pose, rig, type Step } from './rig';
import { cessnaValues, jetValues, type Motion } from './motion';
import { cloth, dress, type Facet, type Look } from './cabin';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type AircraftId = 'c172' | 'b738max';

export type { Motion };

interface MaterialInfo { map: string | null; color: [number, number, number]; opacity: number; glass: boolean; decal?: boolean; metal?: number; rough?: number; oneSide?: boolean }

const base = () => `${import.meta.env.BASE_URL}models/`;
const textures = new Map<string, THREE.Texture>();
const loader = new THREE.TextureLoader();
let clothGrain: THREE.Texture | undefined;

/** Lettering is seen at a slant and from afar, as thin strokes: it needs the full mipmap chain and the sharpest slanting filter the card has. */
function texture(name: string, lettering = false) {
  let t = textures.get(name);
  if (!t) {
    t = loader.load(`${base()}tex/${name}`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = lettering ? 16 : 8;
    textures.set(name, t);
  }
  return t;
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
    linerNoise.anisotropy = 8;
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
    made.anisotropy = 8;
    picture.onload = () => {
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const g = canvas.getContext('2d')!;
      g.drawImage(picture, 0, 0);
      paint(g, canvas.width);
      made.needsUpdate = true;
    };
    picture.src = `${base()}tex/${name}`;
    textures.set(key, t = made);
  }
  return t;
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

/** Loads a converted model and gives it materials that catch the sun and reflect the sky. */
async function load(name: string, envMap: THREE.Texture, paint: { roughness: number; env: number; solidGlass?: boolean; /** Dark glass that shows what lies behind it, this opaque. */ tinted?: number; glass?: string; albedo?: number; glow?: { on: string; map: string };
  /** Colours for surfaces the model left plain, by material number. */
  trim?: Record<number, string>;
  /** Repaints parts of plain materials, by material number, given the name of the node that holds them. */
  furnish?: Record<number, (facet: Facet, part: string) => Look | undefined>;
  /** Gives plain materials, by number, a cloth or carpet grain. */
  grain?: number[];
  /** Materials of cabin lining and walls, given a fine woven grain. */
  lined?: number[];
  /** Window glass, by material number, seen from inside: all but clear, so that nothing ghosts over what is beyond. */
  clear?: number[];
  /** Pictures to touch up, by file name. */
  retouch?: Record<string, (g: CanvasRenderingContext2D, size: number) => void>;
  /** Panels that are backlit after dark: the texture, and the one that shows how they look lit (or true for itself). */
  lit?: Record<string, string | true> }) {
  const [gltf, list] = await Promise.all([
    new GLTFLoader().loadAsync(`${base()}${name}.glb`),
    fetch(`${base()}${name}.json`).then(r => r.json()) as Promise<MaterialInfo[]>,
  ]);
  const glows: THREE.MeshStandardMaterial[] = [];
  const lit: THREE.MeshStandardMaterial[] = [];
  const materials = list.map((info, number) => {
    // Lettering is blended over the panel behind it; its thin strokes would not survive a cut-out.
    // Seen from outside, a windscreen with nothing modelled behind it must not be seen through.
    const solid = info.glass && !!paint.solidGlass, clear = !!paint.clear?.includes(number);
    const see = !solid && (info.glass || info.opacity < 1 || !!info.decal);
    // Glass and paint get a clear coat; the glass also catches light at grazing angles (below).
    const Standard = solid || (paint.albedo && !info.map && !info.glass) ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const m = new Standard({
      color: new THREE.Color().setRGB(...info.color, THREE.SRGBColorSpace),
      map: info.map ? (paint.retouch?.[info.map] ? retouched(info.map, paint.retouch[info.map]) : texture(info.map, !!info.decal)) : null,
      envMap,
      envMapIntensity: info.glass ? (clear ? 0.2 : 1) : paint.env,
      roughness: info.rough ?? (info.glass ? 0.05 : paint.roughness),
      metalness: info.metal ?? (info.glass ? (solid ? 0.35 : clear ? 0 : 0.6) : 0.05),
      side: info.oneSide ? THREE.FrontSide : THREE.DoubleSide,
      transparent: see,
      opacity: solid ? 1 : info.glass ? (clear ? 0.05 : paint.tinted ?? 0.16) : info.opacity,
      depthWrite: !see,
      polygonOffset: !!info.decal,
      polygonOffsetFactor: -2,
      // Cut-out parts of textures, without sorting trouble.
      alphaTest: info.map && !see ? 0.4 : info.decal ? 0.02 : 0,
    });
    // The Cessna's glass is painted green in its file: tinted windows are a dark blue grey.
    if ((solid || paint.tinted) && info.glass && paint.glass) m.color.set(paint.glass);
    if (solid) {
      const glass = m as THREE.MeshPhysicalMaterial;
      glass.clearcoat = 1;
      glass.clearcoatRoughness = 0.04;
      glass.envMapIntensity = 1.5;
      // Flat dark glass reads as a decal: lighten it toward the edges of each pane, where a real one reflects the sky.
      const fresnel = { value: 1 };
      m.userData.fresnel = fresnel;
      m.onBeforeCompile = shader => {
        shader.uniforms.fresnel = fresnel;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float fresnel;')
          .replace('#include <opaque_fragment>', `#include <opaque_fragment>
          float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
          gl_FragColor.rgb += fresnel * (0.05 + 0.4 * pow(rim, 3.0)) * vec3(0.55, 0.68, 0.8);`);
      };
    }
    // Pure white paint is blown out in full sun, and flat; a touch grey with a clear coat gives it depth.
    else if (paint.albedo && !info.map && !info.glass && info.color.every(c => c > 0.8)) {
      m.color.multiplyScalar(paint.albedo);
      const coat = m as THREE.MeshPhysicalMaterial;
      coat.clearcoat = 0.6;
      coat.clearcoatRoughness = 0.12;
    }
    const trim = paint.trim?.[number];
    if (trim) {
      m.color.set(trim);
      Object.assign(m, { roughness: 0.92, envMapIntensity: 0.15, metalness: 0 });
    }
    if (paint.grain?.includes(number)) m.map = clothGrain ??= cloth();
    m.name = String(number);
    if (paint.lined?.includes(number)) Object.assign(m, { bumpMap: liner(), bumpScale: 0.6 });
    // What shines of itself after dark, turned up by the caller as the light goes.
    if (paint.glow && info.map === paint.glow.on) {
      m.emissive.set('#ffffff');
      m.emissiveMap = texture(paint.glow.map);
      m.emissiveIntensity = 0;
      glows.push(m);
    }
    // Panel lettering and switches lit from behind: seen after dark by their own glow, not the flood lamps.
    const backlight = info.map && paint.lit?.[info.map];
    if (backlight) {
      m.emissive.set('#ffe2c0');
      m.emissiveMap = backlight === true ? m.map : texture(backlight);
      m.emissiveIntensity = 0;
      lit.push(m);
    }
    return m;
  });
  const parts = new Map<string, { node: THREE.Object3D; axis: THREE.Vector3; home: THREE.Vector3 }>();
  gltf.scene.traverse(o => {
    if (o instanceof THREE.Mesh) {
      const material = materials[Number((o.material as THREE.Material).name)];
      const number = Number((o.material as THREE.Material).name), rule = paint.furnish?.[number];
      if (rule) {
        let node: THREE.Object3D = o;
        while (node.parent && node.parent !== gltf.scene) node = node.parent;
        o.geometry = dress(o.geometry, f => rule(f, node.name));
      }
      // Cockpits carry their soft shade in the vertex colours.
      material.vertexColors = !!o.geometry.getAttribute('color');
      o.material = material;
      o.castShadow = !(o.material as THREE.Material).transparent;
      o.receiveShadow = true;
    }
  });
  for (const node of gltf.scene.children) {
    parts.set(node.name, { node, axis: new THREE.Vector3(...(node.userData.axis as [number, number, number])), home: node.position.clone() });
  }
  /** Turns a part about its hinge. */
  const turn = (part: string, angle: number) => {
    const p = parts.get(part);
    p?.node.quaternion.setFromAxisAngle(p.axis, angle);
  };
  const reflect = materials.map(m => m.envMapIntensity);
  /** The sky reflected in the paint goes out with the daylight. */
  const darken = (dark: number) => materials.forEach((m, i) => {
    m.envMapIntensity = reflect[i] * (1 - 0.85 * dark);
    if (m.userData.fresnel) m.userData.fresnel.value = 1 - 0.9 * dark;
  });
  /** Backlit panels come up as it gets dark. */
  const backlit = (dark: number) => { for (const m of lit) m.emissiveIntensity = 0.6 * dark; };
  return { group: gltf.scene, parts, turn, drive: rig(gltf.scene), glows, darken, backlit, materials, list };
}

type Loaded = Awaited<ReturnType<typeof load>>;

const halos: THREE.SpriteMaterial[] = [];
let haloPicture: THREE.CanvasTexture | undefined;
/** A soft round glare, the same size on screen however far off, so that lights show for miles. */
function halo(colour: string) {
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
  halos.push(material);
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(0.022);
  return sprite;
}
/** How dark it is, 0 to 1: glare shows far more at night. */
export function setLampGlare(dark: number) {
  for (const material of halos) material.opacity = 0.02 + 0.95 * dark;
  // By day a lamp is a tinted lens that takes the sun's shading; it glows of itself only as the light goes.
  for (const material of lenses) material.emissiveIntensity = 0.12 + 0.88 * dark;
}
const lenses: THREE.MeshStandardMaterial[] = [];

/** Red and green wingtips, a white tail light and a flashing beacon. */
function lamps(group: THREE.Group, tip: [number, number, number], tail: [number, number, number], top: [number, number, number], size: number) {
  const lamp = (colour: string, at: [number, number, number], r = size) => {
    const lens = new THREE.MeshStandardMaterial({ color: new THREE.Color(colour).multiplyScalar(0.5), emissive: colour, emissiveIntensity: 1, roughness: 0.25, metalness: 0 });
    lenses.push(lens);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), lens);
    mesh.position.set(...at);
    mesh.add(halo(colour));
    group.add(mesh);
    return mesh;
  };
  const red = lamp('#ff2020', [-tip[0], tip[1], tip[2]], size * 0.7);
  const green = lamp('#20ff50', tip, size * 0.7);
  // The tail lamp is a far smaller lens than those at the tips.
  const stern = lamp('#ffffff', tail, size * 0.5);
  const strobes = [-1, 1].map(side => lamp('#eef4ff', [side * tip[0], tip[1], tip[2] + size * 2.5], size * 1.6));
  return {
    stern,
    wingtips: [[red, strobes[0]], [green, strobes[1]]],
    /** A red beacon once a second or so, and a double white flash from each wingtip. */
    flash(beacon: THREE.Mesh) {
      const t = performance.now();
      beacon.visible = t % 1200 < 120;
      for (const s of strobes) s.visible = t % 1400 < 50 || (t % 1400 > 150 && t % 1400 < 200);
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

/** A small lit window showing figures, such as a radio frequency. */
function lcd(parent: THREE.Group, at: [number, number, number], width: number, height: number, colour: string) {
  const canvas = document.createElement('canvas');
  canvas.height = 64;
  canvas.width = Math.round((64 * width) / height);
  const g = canvas.getContext('2d')!;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const plane = face(new THREE.PlaneGeometry(width, height), map, at);
  parent.add(plane);
  let shown: string | undefined;
  return Object.assign((text: string) => {
    if (text === shown) return;
    shown = text;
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
  map.anisotropy = 8;
  const plane = face(new THREE.PlaneGeometry(width, height), map, [0, 0, 0]);
  parent.add(plane);
  let shown: string | undefined, last = 0;
  return Object.assign((page: string) => {
    if (page === shown) return;
    // Figures that creep (position, distance to go) are redrawn a few times a second, not every frame.
    const now = performance.now();
    if (shown && now - last < 200) return;
    last = now;
    shown = page;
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
  map.anisotropy = 8;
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
  /** Where the tyres touch the ground, as the aircraft stands: for the shadow's contact spots. */
  wheels: [number, number, number][];
  /** How wide the cockpit view is to begin with, as a share of the usual: the 737's displays are small. */
  lens: number;
  /** Displays that can be clicked to look closely at, where each is in the cockpit. */
  displays: { name: string; at: [number, number, number] }[];
  /** The 737's control display units: where each screen is and where each key of its keypad is (filled in once the model is loaded). */
  cdus: { screen: [number, number, number]; keys: { key: string; label: string; at: [number, number, number] }[] }[];
  /** Lamps that light the cockpit after dark: where, and how bright at full dark. */
  lamps: { at: [number, number, number]; power: number }[];
  animate(m: Motion, inside: boolean): void;
  /**
   * Call after the instrument canvas has been redrawn. `figures` fill the lit
   * windows: the Cessna's radios, or the 737's mode control panel.
   */
  instruments(panel: HTMLCanvasElement, figures: string[]): void;
  /** 0 by day to 1 at night: instruments turn down to their backlighting. */
  dim(dark: number): void;
  /** 0 in clear air to 1 deep in cloud: the paint reflects less of a sky that is itself murk. */
  murk(amount: number): void;
  ready: boolean;
}

// Where the Cessna's gauges sit, in the order they are drawn: [column, row, x, y].
const GAUGES: [number, number, number, number][] = [
  [0, 0, -0.312, 0.129], [1, 0, -0.222, 0.129], [2, 0, -0.132, 0.13], [3, 0, -0.041, 0.131], [4, 0, -0.041, -0.077],
  [0, 1, -0.311, 0.029], [1, 1, -0.222, 0.029], [2, 1, -0.132, 0.028], [3, 1, -0.041, 0.027], [4, 1, -0.132, -0.09],
  [0, 2, -0.312, -0.079],
];

const size = (f: Facet) => f.piece.max.clone().sub(f.piece.min);

/** The cabin's lining, seats and carpet, which the model leaves one plain grey. */
export function cabinLook(f: Facet): Look | undefined {
  const { centre: c, normal: n, piece } = f, big = size(f);
  if (piece.tris < 1000) {
    // Seats are broad; what is left is hardware.
    return Math.max(big.x, big.y, big.z) > 0.3 ? { colour: '#8c7f6c', flat: 0.3 } : { colour: '#2d2d30' };
  }
  // Floor carpet: one even shade and a level normal, or its triangle fans show as spikes.
  if (n.y > 0.4 && c.y < -0.45) return { colour: '#706a62', flat: 1, level: true };
  if (c.y < -0.6 || (c.z < -0.3 && c.y < -0.3)) return { colour: '#58534d', flat: 1 };
  return { colour: '#b4ad9f' };
}

/** Knobs, levers and switches in a Cessna's usual colours; large mouldings stay beige. */
export function hardwareLook(f: Facet, part: string): Look | undefined {
  const { centre: c } = f, big = size(f);
  if (part === 'anim13') return { colour: '#b02424' }; // Mixture: red.
  if (part === 'anim14') return { colour: '#1c1c1e' }; // Throttle: black.
  if (part === 'anim15') return { colour: '#34343a' }; // Trim wheel.
  if (Math.max(big.x, big.y, big.z) > 0.15) return { colour: '#b9b2a4' };
  // Cabin air and cabin heat, low on the right of the panel.
  if (part === 'body' && c.x > 0.25 && c.x < 0.32) return c.y > -0.225 ? { colour: '#3a69b5' } : c.y > -0.28 ? { colour: '#b02424' } : { colour: '#2d2d30' };
  return { colour: '#35353a' };
}

function cessna(envMap: THREE.Texture, onReady: () => void): Aircraft3D {
  const group = new THREE.Group(), cockpit = new THREE.Group();
  let outside: Loaded | undefined, inside: Loaded | undefined, spin = 0;
  let darkness = 0, murkiness = 0;
  const lights = lamps(group, [5.62, 0.53, 0.14], [0, 0.975, 6.09], [0, 1.12, 5.5], 0.045);
  const home = lights.stern.position.clone(), swung = new THREE.Matrix4();
  let rudder: Step[] = [];

  const panel = new THREE.CanvasTexture(document.createElement('canvas'));
  panel.colorSpace = THREE.SRGBColorSpace;
  panel.anisotropy = 8;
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
    faces.push(gauge.material);
    cockpit.add(gauge);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0425, 0.003, 8, 40), bezel);
    ring.position.set(x, y, -0.351);
    cockpit.add(ring);
  }

  // The two round recesses on the co-pilot's side of the panel, which the model leaves empty.
  for (const [x, radius, paint] of [[0.263, 0.029, suctionGauge], [0.363, 0.033, ventFace]] as const) {
    const filler = dial(radius, paint, [x, 0.0915, -0.3615]);
    faces.push(filler.material);
    cockpit.add(filler);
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
    lcd(cockpit, [-0.388, 0.087, -0.3672], 0.032, 0.0095, '#b8e6a0'),
    // The autopilot's window, listing what it is doing.
    lcd(cockpit, [0.108, -0.0915, -0.3485], 0.092, 0.017, '#ff7a30'),
  ];

  const aircraft: Aircraft3D = {
    group, cockpit, chase: [17, 4.2], eye: [-0.23, 0.295, 0.13], down: 0.265, lens: 1, displays: [], cdus: [],
    wheels: [[0, -1.37, -1.09], [-1.11, -1.33, 0.52], [1.11, -1.33, 0.52]],
    lamps: [{ at: [-0.23, 0.415, -0.07], power: 0.5 }], ready: false,
    animate(m, within) {
      spin += (m.rpm / 60) * Math.PI * 2 * m.dt;
      for (const { type, lamp } of markerLamps) lamp.visible = m.marker === type;
      lights.flash(lights.beacon);
      const model = within ? inside : outside;
      if (!model) return;
      const values = cessnaValues(m);
      model.drive(values, m.dt);
      // The Cessna's tail lamp is on the rudder, and swings with it.
      pose(swung, rudder, values);
      lights.stern.position.copy(home).applyMatrix4(swung);
      model.turn('propeller', spin % (Math.PI * 2));
      model.turn('disc', spin % (Math.PI * 2));
      // Blades blur into a disc once the engine is running.
      const fast = m.rpm > 450;
      const blades = model.parts.get('propeller'), disc = model.parts.get('disc');
      if (blades) blades.node.visible = !fast;
      if (disc) disc.node.visible = fast;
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
      for (const m of faces) m.color.setRGB(1 - 0.15 * dark, 1 - 0.28 * dark, 1 - 0.45 * dark);
      darkness = dark;
      outside?.darken(Math.max(dark, murkiness));
      inside?.darken(Math.max(dark, murkiness));
    },
    murk(amount) {
      if (amount === murkiness) return;
      murkiness = amount;
      outside?.darken(Math.max(darkness, amount));
      inside?.darken(Math.max(darkness, amount));
    },
  };

  void Promise.all([
    load('c172', envMap, { roughness: 0.3, env: 0.8, albedo: 0.9, tinted: 0.5, glass: '#27333d' }),
    // Grey-beige mouldings and dark hardware, where the model is bare white.
    load('c172-cockpit', envMap, {
      roughness: 0.75, env: 0.35, trim: { 2: '#7b766d', 11: '#ffffff', 12: '#ffffff', 15: '#7b766d', 23: '#8d877c' },
      furnish: { 11: hardwareLook, 12: cabinLook }, grain: [12], clear: [1, 16],
      retouch: { 'c172p-Models-Interior-Panel-Instruments-kap140-kap140.webp': kap140Face },
    }),
  ]).then(([a, b]) => {
    outside = a;
    inside = b;
    for (const model of [a, b]) model.darken(Math.max(darkness, murkiness));
    const moving = a.group.children.map(n => (n.userData.anim ?? []) as Step[]);
    rudder = moving.find(steps => steps.some(s => s.v === 'surface-positions/rudder-pos-norm')) ?? [];
    group.add(a.group, cabinSeenFromOutside(b), cessnaPilot());
    cockpit.add(b.group, headliner());
    // The spinning blades are only a faint blur.
    for (const model of [a, b]) {
      model.parts.get('disc')?.node.traverse(o => {
        if (!(o instanceof THREE.Mesh)) return;
        o.material = Object.assign((o.material as THREE.MeshStandardMaterial).clone(), { transparent: true, forceSinglePass: true, depthWrite: false, opacity: model === b ? 0.09 : 0.12, alphaTest: 0 });
        o.castShadow = false;
      });
    }
    aircraft.ready = true;
    onReady();
  });
  return aircraft;
}

/** A pilot in the left seat, low-poly, in a headset: what shows through the windscreen from outside. */
function cessnaPilot() {
  const g = new THREE.Group();
  const stuff = (color: string, roughness = 0.85) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
  const skin = stuff('#c8977a'), shirt = stuff('#e8e6df'), trousers = stuff('#2f3540'), dark = stuff('#16171a', 0.5), strap = stuff('#202126');
  const add = (mesh: THREE.Mesh, at: [number, number, number], scale?: [number, number, number]) => {
    mesh.position.set(...at);
    if (scale) mesh.scale.set(...scale);
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  };
  /** A rod between two points. */
  const limb = (from: [number, number, number], to: [number, number, number], radius: number, material: THREE.Material) => {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), v = b.clone().sub(a);
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, v.length(), 4, 8), material);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize());
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  };
  const x = -0.23;
  add(new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.3, 4, 12), shirt), [x, -0.02, 0.3], [1.15, 1, 0.62]);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.08, 10), skin), [x, 0.19, 0.25]);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), skin), [x, 0.275, 0.22], [0.92, 1.1, 1.02]);
  // Headset: a band over the crown, ear cups and a boom.
  const band = add(new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.008, 6, 20, Math.PI), dark), [x, 0.275, 0.22]);
  band.rotation.set(0, Math.PI / 2, 0);
  for (const side of [-1, 1]) add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 12).rotateZ(Math.PI / 2), dark), [x + side * 0.097, 0.265, 0.22]);
  limb([x - 0.1, 0.25, 0.15], [x - 0.06, 0.22, 0.07], 0.004, dark);
  // Sunglasses.
  add(new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.03, 0.01), dark), [x, 0.285, 0.12]);
  // Arms reaching the yoke, and legs to the rudder pedals.
  for (const side of [-1, 1]) {
    const shoulder: [number, number, number] = [x + side * 0.19, 0.08, 0.3], elbow: [number, number, number] = [x + side * 0.24, -0.12, 0.12], hand: [number, number, number] = [x + side * 0.12, -0.05, -0.28];
    limb(shoulder, elbow, 0.038, shirt);
    limb(elbow, hand, 0.032, shirt);
    add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), skin), hand);
    const hip: [number, number, number] = [x + side * 0.09, -0.34, 0.27], knee: [number, number, number] = [x + side * 0.1, -0.3, -0.18], foot: [number, number, number] = [x + side * 0.11, -0.6, -0.5];
    limb(hip, knee, 0.065, trousers);
    limb(knee, foot, 0.05, trousers);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.22), dark), [foot[0], foot[1] - 0.03, foot[2] - 0.05]);
  }
  // The shoulder belt, over the left shoulder and across to the right hip.
  limb([x - 0.14, 0.14, 0.2], [x + 0.14, -0.28, 0.17], 0.018, strap);
  g.userData.noShadow = true;
  return g;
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
    const number = inside.materials.indexOf(o.material as THREE.MeshStandardMaterial), info = inside.list[number];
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
  return cabin;
}

/** The cabin ceiling, which the Cessna's model lacks: a shallow arch from the windscreen aft. */
function headliner() {
  const width = 1.04, shape = new THREE.PlaneGeometry(width, 1.5, 16, 6).rotateX(Math.PI / 2);
  const at = shape.getAttribute('position');
  for (let i = 0; i < at.count; i++) at.setY(i, -0.1 * (2 * at.getX(i) / width) ** 2);
  shape.computeVertexNormals();
  const roof = new THREE.Mesh(shape, new THREE.MeshLambertMaterial({ color: '#8d877c', emissive: '#24221e', side: THREE.DoubleSide }));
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

/** An airliner standing at a gate: the same Alaska 737, wheels down and engines still. */
export async function parkedJet(envMap: THREE.Texture) {
  const model = await load('max', envMap, {
    roughness: 0.25, env: 0.9, solidGlass: true, glow: { on: 'max-Models-Liveries-9-ASA.webp', map: 'max-glow.webp' },
  });
  const still: Motion = { aileron: 0, elevator: 0, rudder: 0, flaps: 0, flapLever: 0, speedbrake: 0, groundSpoilers: 0, speedbrakeLever: 0,
    gearLever: 1, gear: 1, throttle: 0, mixture: 0, trim: 0, reverser: 0, flex: 0, rpm: 0, fuelLbs: 0, clock: 12, dt: 0 };
  model.drive(jetValues(still), 0);
  return {
    group: model.group,
    /** How far the model's wheels are below its origin, in metres. */
    height: 3.29,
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
  map.anisotropy = 8;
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

/** A limb or body part drawn as a tube between two points, in cockpit metres. */
function tube(from: [number, number, number], to: [number, number, number], radius: number, material: THREE.Material, radiusTo = radius) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), length = a.distanceTo(b);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTo, radius, length, 12), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

const ball = (at: [number, number, number], radius: number, material: THREE.Material, scale: [number, number, number] = [1, 1, 1]) => {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 12), material);
  mesh.position.set(...at);
  mesh.scale.set(...scale);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};

/**
 * A pilot sitting at the given seat: x is the seat's side of the flight deck, the eye is at y 0.345 and z 0.02.
 * The pilot whose eye is the camera has no head, which would be in the way.
 */
function pilot(x: number, head: boolean) {
  const jacket = new THREE.MeshLambertMaterial({ color: '#1d2740' });
  const shirt = new THREE.MeshLambertMaterial({ color: '#e6e8ec' });
  const trousers = new THREE.MeshLambertMaterial({ color: '#171c28' });
  const skin = new THREE.MeshLambertMaterial({ color: '#c99a7c' });
  const hair = new THREE.MeshLambertMaterial({ color: '#2b2118' });
  const shoes = new THREE.MeshLambertMaterial({ color: '#0d0d0f' });
  const gold = new THREE.MeshLambertMaterial({ color: '#c9a227' });
  const group = new THREE.Group();
  const at = (dx: number) => x + dx;
  // Hips on the seat, thighs forward to the knees, shins down to the pedals.
  for (const side of [-1, 1] as const) {
    group.add(tube([at(side * 0.1), -0.4, 0.2], [at(side * 0.115), -0.37, -0.18], 0.062, trousers, 0.056));
    group.add(tube([at(side * 0.115), -0.37, -0.18], [at(side * 0.12), -0.8, -0.27], 0.054, trousers, 0.042));
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.26), shoes);
    foot.position.set(at(side * 0.12), -0.86, -0.34);
    foot.castShadow = foot.receiveShadow = true;
    group.add(foot);
  }
  group.add(ball([at(0), -0.4, 0.2], 0.14, trousers, [1.25, 0.6, 1.1]));
  // Torso, in a jacket, leaning a little back into the seat.
  const torso = tube([at(0), -0.35, 0.22], [at(0), 0.13, 0.2], 0.17, jacket, 0.2);
  torso.scale.set(1.15, 1, 0.8);
  group.add(torso);
  // Arms: upper arms down from the shoulders, forearms forward to the yoke grips.
  for (const side of [-1, 1] as const) {
    const shoulder: [number, number, number] = [at(side * 0.22), 0.1, 0.2];
    const elbow: [number, number, number] = [at(side * 0.27), -0.14, 0.12];
    const hand = new THREE.Vector3(at(side * 0.135), -0.09, -0.3);
    // The sleeve stops short of the hand, with a gold cuff stripe at its end.
    const along = (t: number) => new THREE.Vector3(...elbow).lerp(hand, t).toArray() as [number, number, number];
    group.add(ball(shoulder, 0.06, jacket));
    group.add(tube(shoulder, elbow, 0.05, jacket, 0.045));
    group.add(ball(elbow, 0.045, jacket));
    group.add(tube(elbow, along(0.88), 0.045, jacket, 0.038));
    group.add(tube(along(0.8), along(0.86), 0.041, gold, 0.041));
    group.add(ball(hand.toArray() as [number, number, number], 0.04, skin, [1, 0.9, 1.4]));
  }
  if (head) {
    group.add(tube([at(0), 0.13, 0.2], [at(0), 0.2, 0.16], 0.045, skin));
    group.add(ball([at(0), 0.3, 0.14], 0.092, skin, [0.92, 1.12, 1]));
    group.add(ball([at(0), 0.335, 0.165], 0.094, hair, [0.96, 0.9, 1]));
    // The collar and tie.
    group.add(tube([at(0), 0.13, 0.12], [at(0), -0.1, 0.07], 0.012, shirt, 0.045));
  }
  return group;
}

/** The 737's panels that glow after dark: those with an 'on' picture use it, and the rest light up as they are. */
const BACKLIT: Record<string, string | true> = (() => {
  const co = 'max-Models-Cockpit-', ov = `${co}Overhead-`;
  const own = ['pedestal-aft', 'throttle-quad', 'fwd-pedestal-panel', 'mcp-base', 'MCP-buttons', 'EFIS-base', 'EFIS-button', 'MCWS', 'fuel-ind', 'trim',
    'Overhead-fuel-guage', 'Overhead-cabin-climb-guage', 'Overhead-bleed-guage', 'Overhead-cabin-alt-guage', 'Overhead-air-cond-guage', 'Overhead-pass-oxy-guage',
    'Overhead-fwd-overhead-lettering', 'Overhead-aft-overhead-lettering'];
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

/** The four large displays of the 737's panel, captain's flight display first. */
const DISPLAYS = ([
  ['Captain\'s flight display', -0.567, 0], ['Navigation display', -0.227, 1], ['Engine display', 0.208, 2], ['First officer\'s flight display', 0.548, 0],
] as const).map(([name, x, which]) => ({ name, which, at: [x, -0.069, -0.732] as [number, number, number] }));

/** The widest texture the graphics card takes, found once with a throwaway context. */
let widest: number | undefined;
function maxTextureSize(): number {
  if (widest !== undefined) return widest;
  try {
    const gl = document.createElement('canvas').getContext('webgl2') as WebGL2RenderingContext | null;
    widest = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) : 0;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    widest = 0;
  }
  return widest;
}

function jet(envMap: THREE.Texture, onReady: () => void): Aircraft3D {
  const group = new THREE.Group(), body = new THREE.Group(), cockpit = new THREE.Group();
  // The model's wheels are 3.29 m below its origin; the flight model's are 1.1 m.
  body.position.y = 2.19;
  group.add(body);
  let outside: Loaded | undefined, inside: Loaded | undefined;
  let darkness = 0, murkiness = 0;
  /** The master caution and fire warning lenses, drawn dark unless the master caution is on. */
  let lenses: ReturnType<typeof warningLenses> | undefined;
  let master = false;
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
  // Where each tip lamp sits on a wing at rest, and how that side of the wing bends.
  const tips = lights.wingtips.map(meshes => meshes.map(mesh => ({ mesh, home: mesh.position.clone() })));
  let bends: Step[][] = [];
  const bent = new THREE.Matrix4();

  // Flight and navigation displays for the captain, engines and a flight display to the right.
  const screens = [0, 1, 2].map(i => {
    const canvas = document.createElement('canvas');
    canvas.width = SCREEN_W * SHARP;
    canvas.height = SCREEN_H * SHARP;
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    return { from: i * SCREEN_W * SHARP, g: canvas.getContext('2d')!, map };
  });
  const glass = new THREE.PlaneGeometry(0.29, 0.222);
  const faces = (DISPLAYS.map(({ at, which }) => [at[0], which] as const)).map(([x, which]) => {
    const screen = face(glass, screens[which].map, [x, -0.069, -0.732]);
    cockpit.add(screen);
    return screen.material;
  });

  // The standby instrument between the displays and the autopilot, sampled from beyond the last display.
  const standbyCanvas = document.createElement('canvas');
  standbyCanvas.width = STANDBY_W * SHARP;
  standbyCanvas.height = STANDBY_H * SHARP;
  const standby = new THREE.CanvasTexture(standbyCanvas);
  standby.colorSpace = THREE.SRGBColorSpace;
  standby.anisotropy = 8;
  const small = face(new THREE.PlaneGeometry(0.059, 0.064), standby, [-0.01, 0.038, -0.7262]);
  cockpit.add(small);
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
      base.anisotropy = 8;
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
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.011, 24).rotateZ(Math.PI / 2).translate(0, 0, 0.034),
    new THREE.MeshLambertMaterial({ color: '#e8e8e4' }));
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.013, 16).rotateZ(Math.PI / 2).translate(0, 0, 0.034), metal);
  gearLever.add(arm, wheel, hub);
  cockpit.add(slot, gearLever);
  // The captain, seen only as arms and knees when looking down, and the first officer in the right seat.
  cockpit.add(pilot(-0.5, false), pilot(0.5, true));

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
  const units = CDU_UNIT_X.map(x => ({ x, show: cduScreen(cockpit, CDU_SCREEN.width, CDU_SCREEN.height) }));
  const slope = new THREE.Vector3(0, 0.022, -0.053).normalize();
  const faceUp = new THREE.Vector3(1, 0, 0).cross(slope);

  const aircraft: Aircraft3D = {
    group, cockpit, chase: [62, 13], eye: [-0.5, 0.345, 0.02], down: 0.23, lens: 0.85, ready: false,
    // Where the screens and keys of the pedestal's two units are (from the model's own drawing of them).
    cdus: CDU_UNIT_X.map(x => ({ screen: [x, -0.2565, CDU_SCREEN.z] as [number, number, number], keys: cduKeyPlaces(x).map(k => ({ ...k, label: keyName(k.key) })) })),
    wheels: [[0, -1.1, -14], [-2.85, -1.1, 1.5], [2.85, -1.1, 1.5]],
    displays: DISPLAYS.map(({ name, at }) => ({ name, at })),
    // One over the panel, and one low over the pedestal, where the throttles and trim wheels are.
    lamps: [{ at: [-0.5, 0.495, -0.18], power: 1 }, { at: [0, 0.05, -0.2], power: 0.8 }],
    animate(m, within) {
      lights.flash(lights.beacon);
      const model = within ? inside : outside;
      if (!model) return;
      if (!!m.master !== master) lenses?.show(master = !!m.master);
      // Down for gear down, as the wheels go.
      gearLever.position.y += (-0.07 + (m.gearLever > 0.5 ? -0.035 : 0.035) - gearLever.position.y) * Math.min(1, m.dt * 12 || 1);
      const values = jetValues(m);
      model.drive(values, m.dt);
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
      darkness = dark;
      shine();
      outside?.darken(Math.max(dark, murkiness));
      inside?.darken(Math.max(dark, murkiness));
      inside?.backlit(dark);
    },
    murk(amount) {
      if (amount === murkiness) return;
      murkiness = amount;
      outside?.darken(Math.max(darkness, amount));
      inside?.darken(Math.max(darkness, amount));
    },
  };

  void Promise.all([
    load('max', envMap, {
      roughness: 0.25, env: 0.9, solidGlass: true, glow: { on: 'max-Models-Liveries-9-ASA.webp', map: 'max-glow.webp' },
    }),
    // Boeing's flight deck brown-grey, for the plain lining.
    load('max-cockpit', envMap, { roughness: 0.75, env: 0.18, lined: [16, 20], lit: BACKLIT, trim: { 16: '#c9c4b4', 20: '#d4cfbf', 21: '#77746b', 26: '#5c5a54', 55: '#8f8b80' } }),
  ]).then(([a, b]) => {
    outside = a;
    inside = b;
    // The annunciators come lit in the model: leave only the dark, labelled panels, and light the master caution from the state.
    b.materials[4].visible = false;
    lenses = warningLenses(b.materials[7], base() + 'tex/max-Models-Cockpit-MCWS.webp');
    lenses.show(master);
    // The aileron is carried by every bending section, so it shows how the tip moves.
    bends = ['float[7]', 'float[8]'].map(name => {
      const aileron = a.group.children.find(n => (n.userData.anim as Step[] | undefined)?.some(s => s.v.endsWith(name)));
      return ((aileron?.userData.anim ?? []) as Step[]).filter(s => s.v.includes('wingflexer'));
    });
    shine();
    for (const model of [a, b]) model.darken(Math.max(darkness, murkiness));
    b.backlit(darkness);
    body.add(a.group);
    cockpit.add(b.group);
    // Sit the radio windows and display screens on the pedestal top, wherever the model has it.
    const solid: THREE.Mesh[] = [];
    b.group.traverse(o => { if (o instanceof THREE.Mesh && !(o.material as THREE.Material).transparent) solid.push(o); });
    const top = (x: number, z: number, from: number) => castLocal(cockpit, solid, new THREE.Vector3(x, from, z), new THREE.Vector3(0, -1, 0))?.point.y;
    for (const show of radios) {
      const y = top(show.plane.position.x, show.plane.position.z, -0.2);
      if (y !== undefined) show.plane.position.y = y + 0.0008;
    }
    for (const { x, show } of units) {
      const z = CDU_SCREEN.z, y = top(x, z, -0.1);
      show.plane.position.set(x, (y ?? -0.256) + 0.0014 * faceUp.y, z - 0.0014 * -faceUp.z);
      show.plane.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), slope, faceUp));
    }
    aircraft.ready = true;
    onReady();
  });
  return aircraft;
}

/** Each aircraft is fetched the first time it is flown. */
export function createAircraft(envMap: THREE.Texture, onReady: () => void) {
  const made: Partial<Record<AircraftId, Aircraft3D>> = {};
  return (id: AircraftId) => (made[id] ??= (id === 'c172' ? cessna : jet)(envMap, onReady));
}
