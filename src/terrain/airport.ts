import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Airport } from '../scene';
import { noiseField } from './noise';
import { lampLit, type Atmosphere } from '../atmosphere';
import { PAVE } from './pavement';
import { pavementLit, type Reflecting } from '../wet';
import { remainingBoards, remainingBoardsBack } from './signage';
import { lampGeometry, lampMaterial, lampReach, nightFactor, type LampSpec } from './lamps';
import { approachLamps, centreStations, edgeStations, endLights, flashPhase, hasCentreline, LAMP_COLOURS, papiRedCount, thresholdXs, touchdownLamps, FIELD_LIGHTS, type LampColour } from './lighting';

const M_PER_FT = 0.3048;

/** How many of the four PAPI lights show red: two on the three degree path, more when low. */
export function papiReds(angleDeg: number): number {
  return [3.5, 3.17, 2.83, 2.5].filter(limit => angleDeg < limit).length;
}

/** A round soft glow for lamps. */
function glow() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const soft = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  soft.addColorStop(0, 'rgba(255,255,255,1)');
  soft.addColorStop(0.25, 'rgba(255,255,255,0.9)');
  soft.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = soft;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export { lampReach };

/**
 * How far a lamp carries for a given meteorological visibility. Visibility is read by day against dark objects; a lamp is its own
 * light, so at night it is seen well past it (about twice as far for runway lights). Capped so that clear air does not light the whole map.
 */
export const lampRange = (visibilityM: number) => Math.min(Math.max(visibilityM, 1) * 2.2, 90000);

/** How much of a lamp's light survives `far` metres of haze when visibility is `reach`: a smooth fall, never a cliff. */
export const lampHaze = (far: number, reach: number) => Math.exp(-((far / Math.max(reach, 1)) ** 2) * 3);

/**
 * Lamps keep their size close by and shrink to pin-points far off, so rows of them stay rows.
 * They dim smoothly with distance as the visibility says, as the town lights do. The scene's own fog is switched off for them,
 * so the haze dims a lamp once (not twice) and a brighter lamp, with a larger `power`, carries farther through it:
 * approach lights 1.5 times as far as edge lights, taxiway lamps less.
 */
export function dwindle<T extends THREE.PointsMaterial>(material: T, within = 700, least = 0.3, power = 1): T {
  material.fog = false;
  material.onBeforeCompile = shader => {
    shader.uniforms.reach = lampReach;
    shader.vertexShader = 'uniform float reach;\nvarying float vHaze;\n' + shader.vertexShader.replace('#include <fog_vertex>',
      `#include <fog_vertex>
 gl_PointSize *= clamp(${within.toFixed(1)} / -mvPosition.z, ${least.toFixed(2)}, 1.0);
 vHaze = exp(-pow(length(mvPosition.xyz) / max(reach * ${power.toFixed(2)}, 1.0), 2.0) * 3.0);`);
    shader.fragmentShader = 'varying float vHaze;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n diffuseColor.a *= vHaze;');
  };
  material.customProgramCacheKey = () => `dwindle ${within} ${least} ${power}`;
  return material;
}

const PAINT = '#e6e6e0';

/** Whether a runway is gravel, dirt or turf rather than pavement. */
export const isLoose = (surface?: string) => surface === 'gravel' || surface === 'turf';

/** A square of packed gravel and dirt, with the darker tracks that wheels wear in, repeating every 24 m. */
export function gravel() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const image = g.createImageData(size, size);
  const grit = noiseField(size, 128, 31), patch = noiseField(size, 6, 47), fine = noiseField(size, 32, 53);
  for (let i = 0; i < size * size; i++) {
    const v = 112 + (grit[i] - 0.5) * 46 + (patch[i] - 0.5) * 40 + (fine[i] - 0.5) * 18;
    image.data.set([v + 8, v + 2, v - 14, 255], i * 4);
  }
  g.putImageData(image, 0, 0);
  // A few larger stones.
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 220; i++) {
    const light = random() > 0.5;
    g.fillStyle = light ? 'rgba(206,196,176,0.55)' : 'rgba(58,52,44,0.45)';
    const x = random() * size, y = random() * size, r = 0.8 + random() * 1.6;
    for (const dx of [0, size, -size]) for (const dy of [0, size, -size]) { g.beginPath(); g.arc(x + dx, y + dy, r, 0, 7); g.fill(); }
  }
  return tiled(c);
}

/** A square of weathered asphalt that repeats without seams: 24 m of runway in 512 texels, so single stones show close up. */
export function asphalt() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const image = g.createImageData(size, size);
  // Aggregate, not boulders: the stone noise starts at 9 cm and the grit is single pixels (4.7 cm), with a soft stain under them.
  const stone = noiseField(size, 256, 9), stain = noiseField(size, 4, 23), grit = noiseField(size, 512, 71);
  let spark = 3;
  for (let i = 0; i < size * size; i++) {
    // Coarse patches, then aggregate, then the grain of the stones themselves.
    spark = (spark * 16807) % 2147483647;
    const v = 74 + (stone[i] - 0.5) * 20 + (stain[i] - 0.5) * 16 + (grit[i] - 0.5) * 14 + (spark / 2147483647 - 0.5) * 10;
    image.data.set([v, v + 1, v + 4, 255], i * 4);
  }
  g.putImageData(image, 0, 0);
  // Cracks sealed with tar wander across and along the pavement.
  let seed = 5;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.strokeStyle = 'rgba(16,17,20,0.4)';
  g.lineWidth = 1.5;
  for (const down of [false, false, true]) {
    const start = 40 + random() * (size - 80);
    let off = 0;
    g.beginPath();
    for (let i = 0; i <= size; i += 16) {
      // Come back to where it began, so the pattern repeats without a step.
      off = i >= size - 32 ? off * 0.4 : off + (random() - 0.5) * 10;
      if (down) g.lineTo(start + off, i);
      else g.lineTo(i, start + (i === size ? 0 : off));
    }
    g.stroke();
  }
  return tiled(c);
}

/** Metres of the edge-wear picture: this far inside the runway's edge, then this far outside it (across), and the length it covers along the runway. */
export const EDGE_IN_M = 1, EDGE_OUT_M = 2.5, EDGE_ALONG_M = 16;

/**
 * Wear at the border of a runway, as RGBA bytes of a picture that repeats along the runway (it covers `EDGE_IN_M + EDGE_OUT_M` metres across,
 * the inner edge of the picture inside the runway, and `EDGE_ALONG_M` along). Inside the edge the asphalt is bleached and crumbling, with
 * raveled patches where the stones have come out, and a sealed crack runs along the edge; outside it is the shoulder, a ragged fringe of sand and
 * grit that thins out into the grass, with dark specks of weed in it. Patchy, so that some stretches are worn and others nearly clean.
 */
export function edgeWearBytes(size = 256): Uint8Array {
  const patch = noiseField(size, 4, 41), mid = noiseField(size, 32, 43), fine = noiseField(size, size, 47), crack = noiseField(size, 16, 49);
  const out = new Uint8Array(size * size * 4);
  const across = EDGE_IN_M + EDGE_OUT_M, clamp = (v: number) => Math.max(0, Math.min(1, v));
  const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, k = i * 4;
      // Metres from the edge: negative inside the runway, positive on the shoulder.
      const a = (x / size) * across - EDGE_IN_M;
      // How worn this stretch is: some clean, some bad.
      const wear = smooth(0.25, 0.75, patch[i]);
      let rgb = [84, 84, 86], alpha = 0;
      if (a < 0) {
        const t = -a / EDGE_IN_M;
        // Bleached, dry asphalt at the edge, where the sun, the salt and the mower's wheels take the oil out of it.
        alpha = (1 - t) ** 1.6 * (0.2 + 0.5 * wear) * (0.6 + 0.8 * fine[i]);
        rgb = [118, 116, 110];
        // Raveled: the stones have come out and left dark pits.
        const pit = smooth(0.66 - 0.1 * wear, 0.78, fine[i] * 0.6 + mid[i] * 0.4) * (1 - smooth(0.2, 0.75, t));
        if (pit > 0) { rgb = [rgb[0] - 70 * pit, rgb[1] - 70 * pit, rgb[2] - 68 * pit]; alpha = Math.max(alpha, 0.55 * pit * (0.4 + wear)); }
      } else {
        const s = a / EDGE_OUT_M;
        // Sand and grit thrown and washed out over the shoulder, ragged at its outer edge and thinner where the edge is clean.
        const reach = 0.2 + 0.6 * wear + (mid[i] - 0.5) * 1.1 + (fine[i] - 0.5) * 0.35;
        alpha = (1 - smooth(reach * 0.25, reach + 0.05, s)) * (0.3 + 0.55 * fine[i]) * (0.5 + 0.5 * wear);
        rgb = [116 - 20 * s, 108 - 16 * s, 94 - 10 * s];
        // Weed and grass poking through the grit, darker green specks, more of them farther out.
        const weed = smooth(0.7, 0.85, fine[i] * 0.55 + mid[i] * 0.45) * smooth(0.12, 0.5, s) * (1 - smooth(0.7, 1, s));
        if (weed > 0) { rgb = [rgb[0] * (1 - weed) + 58 * weed, rgb[1] * (1 - weed) + 78 * weed, rgb[2] * (1 - weed) + 38 * weed]; alpha = Math.max(alpha, 0.7 * weed); }
      }
      // The sealed crack along the edge, wandering a few centimetres, broken in places.
      const wander = (crack[i] - 0.5) * 0.12;
      const line = 1 - smooth(0.012, 0.04, Math.abs(a - 0.05 - wander)), broken = smooth(0.3, 0.5, mid[(i + size * 13) % (size * size)]);
      if (line * broken > 0) { const c = line * broken; rgb = [rgb[0] * (1 - c) + 26 * c, rgb[1] * (1 - c) + 27 * c, rgb[2] * (1 - c) + 30 * c]; alpha = Math.max(alpha, 0.6 * c); }
      out[k] = Math.round(rgb[0]); out[k + 1] = Math.round(rgb[1]); out[k + 2] = Math.round(rgb[2]); out[k + 3] = Math.round(255 * clamp(alpha));
    }
  }
  return out;
}

/** The edge-wear picture as a texture (repeating along the runway, a little more than three metres of it across). */
function edgeWear() {
  const t = new THREE.DataTexture(edgeWearBytes(), 256, 256);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  t.needsUpdate = true;
  return t;
}

function tiled(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  return t;
}

/** The numerals 1 to 9 for the distance-remaining boards, three by three, and a plain black square for their backs. */
function boardAtlas() {
  const w = 192, h = 128;
  const c = document.createElement('canvas');
  c.width = w * 3; c.height = h * 4;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0c0c0d';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#f4f4ee';
  g.strokeStyle = '#f4f4ee';
  g.lineWidth = 5;
  g.font = 'bold 104px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let n = 1; n <= 9; n++) {
    const x = ((n - 1) % 3) * w, y = Math.floor((n - 1) / 3) * h;
    g.strokeRect(x + 6, y + 6, w - 12, h - 12);
    g.fillText(String(n), x + w / 2, y + h / 2 + 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The corners' picture coordinates for board `n` (1 to 9; 0 is the black back), as left, bottom, right, top. */
export function boardCell(n: number): [number, number, number, number] {
  const col = n === 0 ? 0 : (n - 1) % 3, row = n === 0 ? 3 : Math.floor((n - 1) / 3);
  // The canvas has its first row at the top, the texture its first row at the bottom.
  return [col / 3, 1 - (row + 1) / 4, (col + 1) / 3, 1 - row / 4];
}

const weathering = new Map<number, { chips: Float32Array; grime: Float32Array; speck: Float32Array }>();

/** The chips and grime that wear every runway marking alike: the lines and the numbers share them. */
function wear(size: number, i: number) {
  let fields = weathering.get(size);
  if (!fields) weathering.set(size, fields = { chips: noiseField(size, 64, 41), grime: noiseField(size, 8, 57), speck: noiseField(size, 128, 43) });
  return paintFade(fields.chips[i] * 0.5 + fields.speck[i] * 0.5, fields.grime[i]);
}

/**
 * How much of the paint's brightness is left where the noise says it has chipped or gone grimy. Gentle and smooth (the
 * paint never drops below about 0.78 of white): hard, dark blotches read as mould from a few hundred metres, not as wear.
 */
export const paintFade = (chip: number, grime: number) => {
  const t = Math.max(0, Math.min(1, (0.4 - chip) / 0.16));
  return (1 - 0.14 * t * t * (3 - 2 * t)) * (1 - Math.max(0, grime - 0.45) * 0.22);
};

/** Runway paint: chalky, grimy and chipped, repeating every 12 m. */
function paintwork() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const image = g.createImageData(size, size);
  const [r, green, b] = [1, 3, 5].map(i => parseInt(PAINT.slice(i, i + 2), 16));
  for (let i = 0; i < size * size; i++) {
    const worn = wear(size, i);
    image.data.set([r * worn, green * worn, b * worn, 255], i * 4);
  }
  g.putImageData(image, 0, 0);
  return tiled(c);
}

/** A runway number or side letter, filling the canvas, worn like the lines beside it. */
function lettering(text: string) {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = PAINT;
  g.font = 'bold 500px "Arial Narrow", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const m = g.measureText(text);
  g.translate(256, 0);
  g.scale(Math.min(1.6, 500 / m.width), 512 / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
  g.fillText(text, 0, m.actualBoundingBoxAscent);
  g.setTransform(1, 0, 0, 1, 0, 0);
  // Soften the razor edge a touch, as rubber and weather do to real paint.
  const soft = document.createElement('canvas');
  soft.width = soft.height = size;
  const s = soft.getContext('2d', { willReadFrequently: true })!;
  s.filter = 'blur(1.2px)';
  s.drawImage(c, 0, 0);
  const image = s.getImageData(0, 0, size, size);
  for (let i = 0; i < size * size; i++) {
    const worn = wear(size, i);
    image.data[i * 4] *= worn;
    image.data[i * 4 + 1] *= worn;
    image.data[i * 4 + 2] *= worn;
    // Where the paint has chipped through, the pavement shows.
    image.data[i * 4 + 3] *= Math.min(1, 0.8 + (worn - 0.82) * 1.6);
  }
  s.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(soft);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/**
 * Black rubber laid down where wheels touch, a picture 16 m across by 490 m long: two bands either side of the centreline,
 * thin at both ends and densest in the middle (about 370 m in, where most aircraft touch down), made of many short smears along the roll that overlap and darken.
 * Where the paint crosses them they show through it a little, as they do on a real runway.
 */
export function rubberField(across = 128, along = 1024): Uint8ClampedArray {
  let seed = 17;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dark = new Float32Array(across * along);
  const mPerX = 16 / across, mPerY = 490 / along;
  for (let n = 0; n < 2600; n++) {
    // Along the zone, more in the middle than at the ends.
    const t = Math.min(1, Math.max(0, (random() + random() + random()) / 3 * 1.0 + (random() - 0.5) * 0.15));
    const track = random() < 0.5 ? -1 : 1;
    // Two groups of tyres a side (the main gear's bogie and the lighter aircraft's wheel), a couple of metres wide each.
    const centre = 8 + track * (random() < 0.6 ? 3.4 : 1.5), x = (centre + (random() - 0.5) * 2.6) / mPerX;
    const y = t * along, len = (3 + random() * 14) / mPerY, width = (0.08 + random() * 0.3) / mPerX;
    const strength = 0.05 + random() * 0.09;
    for (let j = 0; j < len; j++) {
      const v = Math.sin((j / len) * Math.PI) ** 0.5, yy = Math.round(y + j);
      if (yy < 0 || yy >= along) continue;
      for (let i = Math.floor(x - width); i <= Math.ceil(x + width); i++) {
        if (i < 0 || i >= across) continue;
        dark[yy * across + i] += strength * v * Math.max(0, 1 - Math.abs(i + 0.5 - x) / (width + 0.6));
      }
    }
  }
  // A broad soft wash under the streaks, where many touchdowns smear the surface.
  const out = new Uint8ClampedArray(across * along * 4);
  for (let j = 0; j < along; j++) {
    const along01 = j / along, zone = Math.sin(Math.min(1, along01 * 1.05) * Math.PI) ** 1.4;
    for (let i = 0; i < across; i++) {
      const x = (i + 0.5) * mPerX - 8, band = Math.exp(-(((Math.abs(x) - 2.6) / 2.4) ** 2));
      const k = j * across + i, a = Math.min(0.5, dark[k] * 1.0 + 0.05 * band * zone);
      out.set([10, 10, 12, Math.round(a * 255)], k * 4);
    }
  }
  return out;
}

/** The rubber picture as a texture. */
function rubber() {
  const across = 128, along = 1024;
  const c = document.createElement('canvas');
  c.width = across; c.height = along;
  const g = c.getContext('2d')!;
  const image = g.createImageData(across, along);
  image.data.set(rubberField(across, along));
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/**
 * How much snow lies at a place on a runway kept open through the winter: nearly none in the cleared
 * middle, thin and patchy where the plough has run, packed and deep toward the edges.
 * `across` is 0 on the centreline and 1 at the pavement edge; `noise` is 0 to 1.
 */
export function snowCover(across: number, noise: number): number {
  const e = Math.min(1, Math.abs(across));
  // The cleared middle: bare, with a few thin streaks left where the blade did not reach.
  const bare = Math.max(0, noise - 0.62) * 1.4;
  const swept = 0.3 + 0.5 * noise;
  const packed = 0.82 + 0.18 * noise;
  const t1 = Math.max(0, Math.min(1, (e - 0.42) / 0.22)), t2 = Math.max(0, Math.min(1, (e - 0.72) / 0.2));
  return bare + (swept - bare) * t1 * t1 * (3 - 2 * t1) + (packed - swept) * t2 * t2 * (3 - 2 * t2);
}

/** Snow left on the pavement across its width: white, with the alpha from snowCover. Repeats along the runway. */
function snowSheet() {
  const w = 128, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  const image = g.createImageData(w, h);
  // Long streaks along the runway: sample a square field stretched four to one.
  const field = noiseField(h, 32, 77), fine = noiseField(h, 64, 31);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const n = field[j * h + Math.floor(i / 4) * 2 % h] * 0.7 + fine[j * h + i] * 0.3;
      const a = snowCover((i + 0.5) / w * 2 - 1, n);
      const k = 238 + Math.round((fine[j * h + i] - 0.5) * 30);
      image.data.set([k - 6, k - 2, k + 4, Math.round(Math.min(1, a) * 255)], (j * w + i) * 4);
    }
  }
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  return t;
}

/** A ridge of ploughed snow along one side of the runway, rounded, lit on top and darker at the foot. */
function ridge(point: Place, from: number, to: number, side: number, inner: number, outer: number, height: number) {
  const profile: [number, number, number][] = [[0, 0, 0.72], [0.3, 0.55, 0.9], [0.5, 1, 1], [0.72, 0.6, 0.9], [1, 0, 0.7]];
  const positions: number[] = [], colours: number[] = [], index: number[] = [];
  for (const m of [from, to]) {
    for (const [f, h, shade] of profile) {
      const p = point(m, side * (inner + (outer - inner) * f), PAVE.berm + height * h);
      positions.push(p.x, p.y, p.z);
      colours.push(shade * 0.93, shade * 0.96, shade);
    }
  }
  const n = profile.length;
  for (let i = 0; i < n - 1; i++) index.push(i, i + 1, n + i, n + i, i + 1, n + i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  g.setIndex(index);
  return g;
}

/** A point m metres down the runway and x metres right of the centreline, lifted off it. */
type Place = (m: number, x: number, lift: number) => THREE.Vector3;

/** Flat rectangles on the runway, gathered into one shape. */
function patches(point: Place, lift: number) {
  const points: number[] = [], uvs: number[] = [], index: number[] = [];
  return {
    /** From along0 to along1 and across0 to across1; the picture reads upright flying down the runway. */
    add(across0: number, across1: number, along0: number, along1: number, uv = [0, 0, 1, 1]) {
      const k = points.length / 3;
      for (const p of [point(along0, across0, lift), point(along0, across1, lift), point(along1, across0, lift), point(along1, across1, lift)]) points.push(p.x, p.y, p.z);
      uvs.push(uv[0], uv[1], uv[2], uv[1], uv[0], uv[3], uv[2], uv[3]);
      index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    },
    geometry() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(index);
      return g;
    },
  };
}

/** Runways with markings, edge and approach lighting, and a PAPI at each end of the long ones. */
/** How much snow lightens pavement, and cools its colour. */
export const frosted = (snow: number) => new THREE.Color(1 + 1.3 * snow, 1 + 1.45 * snow, 1 + 1.75 * snow);

export function createAirports(local: (p: LatLon) => THREE.Vector3, airports: Airport[], tarmac: THREE.Texture, air: Atmosphere) {
  const group = new THREE.Group();
  const lamp = glow();
  const painted = paintwork();
  const marks = rubber();
  const edges = edgeWear();
  const rough = gravel();
  const surfaces: { material: THREE.MeshBasicMaterial; colour: THREE.Color; floor?: number }[] = [];
  const atlas = boardAtlas();
  /** Little stub posts that the edge lamps sit on. */
  const stubs = new THREE.MeshLambertMaterial({ color: '#b9b9b0' });
  /** The glass of each edge lamp: dull by day, bright when the lamp is on. */
  const lens = new THREE.MeshBasicMaterial({ color: '#8f8f88' });
  const stem = new THREE.CylinderGeometry(0.1, 0.16, 0.5, 8), head = new THREE.CylinderGeometry(0.17, 0.17, 0.12, 10), leg = new THREE.BoxGeometry(0.14, 0.7, 0.14);
  const rod = new THREE.CylinderGeometry(0.035, 0.05, 1.5, 6);
  let papis: { at: THREE.Vector3; lamps: THREE.BufferAttribute; glide: number; count: 2 | 4 }[] = [];
  /** Ploughed snow along the runway edges, there only in winter. */
  let berms: THREE.Mesh[] = [];
  /** Snow lying on the pavement, there in proportion to how much has fallen. */
  let sheets: THREE.Mesh[] = [];
  const snowTexture = snowSheet();
  let brightness = 1, snow = 0;
  /** Runway, approach and threshold lamps: points with a halo that add their light, brightest along the beam. */
  const lampMaterialSteady = lampMaterial({ size: 5.6, within: 700, least: 0.3, power: 1, additive: true });
  /** Flashers and strobes: bigger and brighter, and there by day as well. */
  /** Centreline and touchdown zone lamps set in the pavement: bigger and brighter far off than the edge lamps (they are seen end-on along a long row, from 1 to 3 NM out), and across a wider angle. */
  const lampMaterialInset = lampMaterial({ size: 6.4, within: 1800, least: 0.5, power: 1.3, additive: true });
  const strobeMaterial = lampMaterial({ size: 8, within: 2500, least: 0.55, power: 1.5, additive: true });
  /** The PAPI: drawn over the sky rather than added to it, so that its red stays red by day. */
  const papiMaterial = lampMaterial({ size: 6, within: 2500, least: 0.55, power: 1.5 });
  const colourOf = (name: LampColour) => new THREE.Color(LAMP_COLOURS[name]);

  const lights = (list: LampSpec[], material: THREE.ShaderMaterial, reflects?: Reflecting) => {
    const geometry = lampGeometry(list);
    const lamps = new THREE.Points(geometry, material);
    // Edge, threshold and approach lamps are mirrored in wet pavement (wet.ts): they stand this high over it.
    if (reflects) lamps.userData.reflects = reflects;
    group.add(lamps);
    return geometry;
  };

  function clear() {
    for (const child of group.children) {
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      if (child instanceof THREE.Mesh && mesh.material !== stubs && mesh.material !== lens) {
        const material = mesh.material as THREE.MeshBasicMaterial;
        if (material.map !== tarmac && material.map !== painted && material.map !== rough && material.map !== snowTexture && material.map !== atlas && material.map !== marks && material.map !== edges) material.map?.dispose();
        material.dispose();
      }
    }
    group.clear();
    surfaces.length = 0;
    papis = [];
    berms = [];
    sheets = [];
  }

  function shadeSurfaces() {
    surfaces.forEach(({ material, colour, floor }) => {
      material.color.copy(colour).multiplyScalar(Math.max(brightness, floor ?? 0.2));
      // Frost and packed snow pale the pavement, though not the paint.
      if (material.map === tarmac || material.map === rough) material.color.multiply(frosted(snow));
      // Paint is dulled by wet snow and salt, though not covered where the runway is kept clear.
      if (material.map === painted) material.color.multiplyScalar(1 - 0.22 * snow);
    });
    for (const sheet of sheets) {
      sheet.visible = snow > 0.05;
      (sheet.material as THREE.MeshBasicMaterial).opacity = Math.min(1, snow);
    }
    // By day only the PAPI and the flashers show from a distance; edge and approach lamps come on in poor light.
    // The steady lamps come up through the dusk on a ramp (no pop at a threshold): a bright sky or a dark cloud by day shows their halos as pale blobs.
    const night = brightness < 0.6, on = nightFactor(brightness, 0.75, 0.5);
    lampMaterialSteady.visible = on > 0.002;
    lampMaterialSteady.uniforms.size.value = 4.4 + 1.8 * nightFactor(brightness, 0.65, 0.5);
    lampMaterialSteady.uniforms.level.value = on;
    lampMaterialInset.visible = on > 0.002;
    lampMaterialInset.uniforms.size.value = 5.2 + 1.8 * nightFactor(brightness, 0.65, 0.5);
    lampMaterialInset.uniforms.level.value = on;
    strobeMaterial.uniforms.level.value = night ? 1 : 0.8;
    strobeMaterial.uniforms.size.value = night ? 8 : 6.5;
    // The lenses of the edge lamps glow once the lamps are on.
    lens.color.set(brightness < 0.75 ? '#ffffff' : '#8f8f88');
    if (brightness < 0.75) lens.color.multiplyScalar(2.4);
  }

  return {
    group,
    build(origin: LatLon) {
      clear();
      for (const ap of airports) {
        if (distanceNm(origin, ap.runways[0].ends[0]) > 40) continue;
        for (const r of ap.runways) {
          const [a, b] = r.ends.map(e => local(e).setY((e.elevFt ?? ap.elevFt) * M_PER_FT));
          const length = a.distanceTo(b), width = r.widthFt * M_PER_FT;
          const along = b.clone().sub(a).normalize();
          const right = new THREE.Vector3(-along.z, 0, along.x).normalize();
          /** A point m metres down the runway and x metres right of the centreline. */
          const point = (m: number, x: number, lift: number) => a.clone().addScaledVector(along, m).addScaledVector(right, x).setY(a.y + ((b.y - a.y) * m) / length + lift);

          const water = r.ends[0].id.endsWith('W'); // Float plane water lane.
          if (water) continue;
          const surface = (shape: THREE.BufferGeometry, map: THREE.Texture | null, extra: THREE.MeshBasicMaterialParameters = {}, floor?: number) => {
            const basic = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, forceSinglePass: true, ...extra });
            // Pavement and its paint take on rain and ice, snow glitters; boards, banks and gravel keep to the landing light (gravel only darkens).
            const material = map === snowTexture ? pavementLit(basic, air, 'snow') : map === rough ? pavementLit(basic, air, 'gravel')
              : map && map !== atlas ? pavementLit(basic, air, 'pave', map === tarmac) : lampLit(basic, air);
            surfaces.push({ material, colour: material.color.clone(), floor });
            group.add(new THREE.Mesh(shape, material));
          };
          const half = width / 2;
          const loose = isLoose(r.surface);
          if (!loose) {
            // Paved shoulders, then the runway itself with the texture repeating every 24 m.
            const shoulder = patches(point, PAVE.shoulder);
            shoulder.add(-half - 5, half + 5, -40, length + 40, [0, 0, (width + 10) / 24, (length + 80) / 24]);
            // Lighter and browner than the runway: the gravel edge.
            surface(shoulder.geometry(), tarmac, { color: new THREE.Color(2.3, 2.1, 1.75) });
          }
          // Ploughed snow heaped along both edges, there only in winter.
          for (const s of [-1, 1]) {
            surface(ridge(point, -40, length + 40, s, half + 3, half + 10, 0.8), null, { color: new THREE.Color('#eef2f7'), vertexColors: true });
            const bank = group.children[group.children.length - 1] as THREE.Mesh;
            bank.visible = snow > 0.9;
            berms.push(bank);
          }
          const paved = patches(point, PAVE.runway);
          paved.add(-half, half, 0, length, [0, 0, width / 24, length / 24]);
          // Gravel and dirt strips are a plain, tan surface; grass ones take on green.
          surface(paved.geometry(), loose ? rough : tarmac, loose ? { color: r.surface === 'turf' ? new THREE.Color(0.95, 1.1, 0.6) : new THREE.Color(1.3, 1.2, 1.0) } : {});
          // Wear at the border of a paved runway: bleached, crumbling asphalt and a sealed crack inside the edge, a ragged fringe of grit and weed outside it.
          if (!loose) {
            const wear = patches(point, PAVE.edge);
            for (const s of [-1, 1]) wear.add(s * (half - EDGE_IN_M), s * (half + EDGE_OUT_M), 0, length, [0, 0, 1, length / EDGE_ALONG_M]);
            surface(wear.geometry(), edges, { transparent: true, depthWrite: false });
          }
          // Snow left on the pavement: a sheet over it, thin in the cleared middle, thick toward the edges.
          const sheet = patches(point, PAVE.sheet);
          sheet.add(-half, half, 0, length, [0, 0, 1, length / 60]);
          surface(sheet.geometry(), snowTexture, { transparent: true, depthWrite: false });
          sheets.push(group.children[group.children.length - 1] as THREE.Mesh);
          // Paint, numbers and rubber are for pavement.
          if (!loose) {
            const worn = patches(point, PAVE.worn), stripes = patches(point, PAVE.paint);
            const paint = {
              add: (x0: number, x1: number, m0: number, m1: number) => stripes.add(x0, x1, m0, m1, [x0 / 12, m0 / 12, x1 / 12, m1 / 12]),
            };
            for (const s of [-1, 1]) paint.add(s * (half - 1.8), s * (half - 0.9), 0, length);
            for (let at = 120; at < length - 150; at += 61) paint.add(-0.45, 0.45, at, at + 36);
            r.ends.forEach((end, e) => {
              /** Measured from this end's threshold, mirrored for the far end. */
              const bar = (across: number, along: number, w: number, len: number) =>
                e ? paint.add(-across + w / 2, -across - w / 2, length - along, length - along - len)
                  : paint.add(across - w / 2, across + w / 2, along, along + len);
              for (let i = 1; i <= (width > 40 ? 6 : 4); i++) for (const s of [-1, 1]) bar(s * (i * 3.5 - 1), 6, 1.8, 45);
              const digits = end.id.replace(/[LRCW]$/, ''), side = end.id.slice(digits.length);
              const write = (text: string, along: number, wide: number, tall: number) => {
                const block = patches(point, PAVE.text);
                if (e) block.add(wide / 2, -wide / 2, length - along, length - along - tall);
                else block.add(-wide / 2, wide / 2, along, along + tall);
                const map = lettering(text);
                surface(block.geometry(), map, { transparent: true, depthWrite: false });
              };
              const tall = width > 30 ? 18 : 11, wide = Math.min(width * 0.5, tall * 0.9);
              if (side) write(side, 63, wide * 0.55, tall * 0.8);
              write(digits, side ? 63 + tall : 66, wide, tall);
              if (width < 30) return;
              for (const at of [150, 500, 650]) for (const s of [-1, 1]) for (const k of at === 150 ? [0, 1, 2] : [0, 1]) bar(s * (width * 0.16 + k * 2.6), at, 1.6, 22.5);
              for (const s of [-1, 1]) bar(s * width * 0.2, 300, 6, 45);
              if (e) worn.add(8, -8, length - 130, length - 620);
              else worn.add(-8, 8, 130, 620);
            });
            surface(worn.geometry(), marks, { transparent: true, depthWrite: false });
            surface(stripes.geometry(), painted);
          }
          if (r.ends[0].id.endsWith('W')) continue; // Float plane water lane.

          const steady: LampSpec[] = [], low: LampSpec[] = [], inset: LampSpec[] = [], lead: LampSpec[] = [], flashing: LampSpec[] = [], posts: { at: THREE.Vector3; colour: string }[] = [];
          const fore = along.clone();
          const listed = !!FIELD_LIGHTS[ap.id];
          // Gravel strips have lamps only where the lists say they are lit.
          const lamped = !loose || !!r.lit;
          if (lamped) {
            // Edge lamps every 200 ft, a little outside the pavement, white but yellow over the last 2000 ft that a pilot rolls down.
            // Each shines along the runway both ways (brightest along it, dimmer from the side) and shows the yellow only to the pilot it warns.
            for (const { m, from0, from1 } of edgeStations(length)) for (const x of [-width / 2 - 2, width / 2 + 2]) {
              steady.push({ at: point(m, x, 0.85), colour: colourOf(from1), colourBack: colourOf(from0), aim: fore, both: true, sharp: 2, floor: 0.5, gain: 1.9 });
              posts.push({ at: point(m, x, 0.3), colour: LAMP_COLOURS[from0 === 'yellow' ? 'yellow' : 'white'] });
            }
            // Threshold and end lamps across the runway: green to an approaching pilot, red to one rolling out past them.
            for (const x of thresholdXs(width)) {
              low.push({ at: point(0, x, 0.3), colour: colourOf('red'), colourBack: colourOf('green'), aim: fore, both: true, sharp: 1.5, floor: 0.2, gain: 1.15 });
              low.push({ at: point(length, x, 0.3), colour: colourOf('green'), colourBack: colourOf('red'), aim: fore, both: true, sharp: 1.5, floor: 0.2, gain: 1.15 });
            }
            // Centreline lamps: in the pavement, white, red toward the far end.
            if (!loose && hasCentreline(ap.id, r.id, r.widthFt)) {
              for (const { m, from0, from1 } of centreStations(length)) inset.push({ at: point(m, 0, 0.12), colour: colourOf(from1), colourBack: colourOf(from0), aim: fore, both: true, sharp: 4, floor: 0.14, gain: 1.15 });
            }
          }
          const stands: THREE.Matrix4[] = [];
          r.ends.forEach((end, e) => {
            const dir = e ? -1 : 1;
            /** Outward from this threshold, toward the pilot arriving. */
            const toPilot = fore.clone().multiplyScalar(-dir);
            /** A place `m` metres before this threshold (negative: past it) and x metres right of the runway's centreline as this pilot sees it. */
            const before = (m: number, x: number, lift: number) => e ? point(length + m, -x, lift) : point(-m, x, lift);
            const facts = listed ? endLights(ap.id, end.id) : undefined;
            if (loose || !lamped) return;
            // Touchdown zone lamps: white barrettes down both sides of the centreline.
            if (facts?.tdz) for (const l of touchdownLamps(length)) inset.push({ at: before(-l.m, l.x, 0.12), colour: colourOf('white'), aim: toPilot, sharp: 3, floor: 0.14, gain: 1.2 });
            // Approach lighting, as the lists give it for this end.
            if (facts?.approach) {
              for (const l of approachLamps(facts.approach)) {
                const at = before(l.m, l.x, 1.5);
                const base = before(l.m, l.x, 0);
                stands.push(new THREE.Matrix4().makeTranslation(base.x, base.y + 0.75, base.z));
                if (l.flash) {
                  const [i, n] = l.flash;
                  flashing.push({ at, colour: colourOf('white'), aim: toPilot, sharp: 0.7, floor: 0.3, gain: 3.2, pulse: [2, (flashPhase(i, n) / 2), 0.06] });
                } else lead.push({ at, colour: colourOf(l.colour), aim: toPilot, sharp: 1, floor: 0.22, gain: l.colour === 'white' ? 2.4 : 1.6 });
              }
            }
            if (width < 22) return;
            // The PAPI: four boxes 9 m apart, 15 m off the edge and 300 m in from the threshold. Unlisted fields with a wide runway get one on the left.
            const papi = facts?.papi ?? (listed ? undefined : { side: 'L' as const, deg: 3 });
            if (papi) {
              const count = papi.lamps ?? 4, sign = papi.side === 'L' ? -1 : 1;
              const boxes = Array.from({ length: count }, (_, i) => before(-300, sign * (half + 15 + i * 9), 0.7));
              const white = colourOf('white');
              const g = lights(boxes.map(at => ({ at, colour: white, aim: toPilot, sharp: 40, floor: 0, gain: 1.8 })), papiMaterial);
              papis.push({ at: boxes[0], lamps: g.getAttribute('color') as THREE.BufferAttribute, glide: papi.deg, count: count as 2 | 4 });
            }
            // The end identifier lights: a white strobe each side of the threshold, flashing together once a second.
            if (facts?.reil) for (const k of [-1, 1]) flashing.push({ at: before(3, k * (half + 10), 0.8), colour: colourOf('white'), aim: toPilot, sharp: 1.2, floor: 0.2, gain: 3.5, pulse: [1, 0, 0.09] });
          });
          if (stands.length) {
            const rods = new THREE.InstancedMesh(rod, stubs, stands.length);
            stands.forEach((m, k) => rods.setMatrixAt(k, m));
            rods.computeBoundingSphere();
            group.add(rods);
          }
          if (steady.length) lights(steady, lampMaterialSteady, { lift: 0.8 });
          if (low.length) lights(low, lampMaterialSteady, { lift: 0.2 });
          if (inset.length) lights(inset, lampMaterialInset, { lift: 0.2 });
          if (lead.length) lights(lead, lampMaterialSteady, { lift: 1.5, gain: 0.5 });
          if (flashing.length) lights(flashing, strobeMaterial);
          if (posts.length) {
            // A short stem under each edge lamp and its lens, to be seen by day.
            const stems = new THREE.InstancedMesh(stem, stubs, posts.length), lenses = new THREE.InstancedMesh(head, lens, posts.length);
            posts.forEach(({ at, colour }, k) => {
              stems.setMatrixAt(k, new THREE.Matrix4().makeTranslation(at.x, at.y + 0.3, at.z));
              lenses.setMatrixAt(k, new THREE.Matrix4().makeTranslation(at.x, at.y + 0.62, at.z));
              lenses.setColorAt(k, new THREE.Color(colour));
            });
            stems.computeBoundingSphere();
            lenses.computeBoundingSphere();
            group.add(stems, lenses);
          }
          if (!loose && length > 1200) {
            // Distance-remaining boards beside the runway: for each direction, on the left of the pilot, black with a white numeral.
            const legs: THREE.Matrix4[] = [], pos: number[] = [], uvs: number[] = [], index: number[] = [];
            const board = (m: number, n: number, reverse: boolean) => {
              const x = (reverse ? 1 : -1) * (half + 14), wide = 1.1, low = 1.0, high = 2.5;
              // Seen from behind the board, reading left to right along the runway's right.
              const s = reverse ? -1 : 1, cell = boardCell(n), back = boardCell(0);
              const corners = [[-s * wide, low], [s * wide, low], [-s * wide, high], [s * wide, high]].map(([dx, up]) => point(m, x + dx, up));
              const k = pos.length / 3;
              for (const c of corners) pos.push(c.x, c.y, c.z);
              // The face looks back along the roll, so the numeral reads from the cockpit.
              uvs.push(cell[0], cell[1], cell[2], cell[1], cell[0], cell[3], cell[2], cell[3]);
              index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
              legs.push(new THREE.Matrix4().makeTranslation(...point(m, x, 0.65).toArray()));
              // The back: plain black, turned the other way.
              const j = pos.length / 3;
              for (const c of [corners[1], corners[0], corners[3], corners[2]]) pos.push(c.x, c.y, c.z);
              uvs.push(back[0] + 0.01, back[1] + 0.01, back[0] + 0.02, back[1] + 0.01, back[0] + 0.01, back[1] + 0.02, back[0] + 0.02, back[1] + 0.02);
              index.push(j, j + 1, j + 2, j + 2, j + 1, j + 3);
            };
            for (const { m, n } of remainingBoards(length)) board(m, n, false);
            for (const { m, n } of remainingBoardsBack(length)) board(m, n, true);
            if (index.length) {
              const g = new THREE.BufferGeometry();
              g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
              g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
              g.setIndex(index);
              // Seen from the front only, so that the numeral never shows back to front.
              // Lit from inside (or retro-reflective under the landing light): the numeral stays bright after dark.
              surface(g, atlas, { side: THREE.FrontSide }, 1.1);
              const legMesh = new THREE.InstancedMesh(leg, stubs, legs.length);
              legs.forEach((m, k) => legMesh.setMatrixAt(k, m));
              legMesh.computeBoundingSphere();
              group.add(legMesh);
            }
          }
        }
      }
      shadeSurfaces();
      // A rotating beacon beside every field with a long runway, flashing white and green by turns (about 26 flashes a minute in all).
      const beacons: LampSpec[] = [];
      for (const ap of airports) {
        const long = ap.runways.find(r => r.widthFt * M_PER_FT > 40 && !isLoose(r.surface));
        if (!long || distanceNm(origin, long.ends[0]) > 40) continue;
        const [a, b] = long.ends.map(e => local(e).setY((e.elevFt ?? ap.elevFt) * M_PER_FT));
        const at = a.clone().lerp(b, 0.5).add(new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize().multiplyScalar(260)).setY(a.y + 22);
        beacons.push({ at, colour: colourOf('white'), gain: 3, pulse: [0.45, 0, 0.3] }, { at: at.clone(), colour: new THREE.Color('#40ff70'), gain: 3, pulse: [0.45, 1.1, 0.3] });
      }
      if (beacons.length) lights(beacons, lampMaterialSteady);
    },
    setSnow(value: number) {
      snow = value;
      for (const bank of berms) bank.visible = snow > 0.9;
      shadeSurfaces();
    },
    setBrightness(value: number) {
      brightness = value;
      shadeSurfaces();
    },
    /** Colours the PAPI lamps for where the eye is. */
    update(eye: THREE.Vector3) {
      for (const { at, lamps, glide, count } of papis) {
        const angle = (Math.atan2(eye.y - at.y, Math.hypot(eye.x - at.x, eye.z - at.z)) * 180) / Math.PI;
        const reds = papiRedCount(angle, glide, count);
        // Lamps run outward from the runway; the red ones are nearest it.
        for (let i = 0; i < count; i++) lamps.setXYZ(i, i < reds ? 1 : 1, i < reds ? 0.05 : 0.93, i < reds ? 0.02 : 0.85);
        lamps.needsUpdate = true;
      }
    },
  };
}
