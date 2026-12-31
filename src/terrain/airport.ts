import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Airport } from '../scene';
import { noiseField } from './noise';
import { lampLit, type Atmosphere } from '../atmosphere';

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

/** How far lamps carry through the haze, in metres: the scene's visibility, set each frame. */
export const lampReach = { value: 60000 };

/** How much of a lamp's light survives `far` metres of haze when visibility is `reach`: a smooth fall, never a cliff. */
export const lampHaze = (far: number, reach: number) => Math.exp(-((far / Math.max(reach, 1)) ** 2) * 3);

/**
 * Lamps keep their size close by and shrink to pin-points far off, so rows of them stay rows.
 * They also dim smoothly with distance as the visibility says, as the town lights do.
 */
export function dwindle<T extends THREE.PointsMaterial>(material: T, within = 700, least = 0.3): T {
  material.onBeforeCompile = shader => {
    shader.uniforms.reach = lampReach;
    shader.vertexShader = 'uniform float reach;\nvarying float vHaze;\n' + shader.vertexShader.replace('#include <fog_vertex>',
      `#include <fog_vertex>
 gl_PointSize *= clamp(${within.toFixed(1)} / -mvPosition.z, ${least.toFixed(2)}, 1.0);
 vHaze = exp(-pow(length(mvPosition.xyz) / max(reach, 1.0), 2.0) * 3.0);`);
    shader.fragmentShader = 'varying float vHaze;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n diffuseColor.a *= vHaze;');
  };
  material.customProgramCacheKey = () => `dwindle ${within} ${least}`;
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
  const stone = noiseField(size, 128, 9), stain = noiseField(size, 4, 23), grit = noiseField(size, 256, 71);
  let spark = 3;
  for (let i = 0; i < size * size; i++) {
    // Coarse patches, then aggregate, then the grain of the stones themselves.
    spark = (spark * 16807) % 2147483647;
    const v = 74 + (stone[i] - 0.5) * 26 + (stain[i] - 0.5) * 14 + (grit[i] - 0.5) * 22 + (spark / 2147483647 - 0.5) * 12;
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

function tiled(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  return t;
}

const weathering = new Map<number, { chips: Float32Array; grime: Float32Array }>();

/** The chips and grime that wear every runway marking alike: the lines and the numbers share them. */
function wear(size: number, i: number) {
  let fields = weathering.get(size);
  if (!fields) weathering.set(size, fields = { chips: noiseField(size, 96, 41), grime: noiseField(size, 8, 57) });
  return paintFade(fields.chips[i], fields.grime[i]);
}

/** How much of the paint's brightness is left where the noise says it has chipped or gone grimy. */
export const paintFade = (chip: number, grime: number) => (chip < 0.3 ? 0.55 : 1) * (1 - Math.max(0, grime - 0.45) * 0.45);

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
  const s = soft.getContext('2d')!;
  s.filter = 'blur(1.2px)';
  s.drawImage(c, 0, 0);
  const image = s.getImageData(0, 0, size, size);
  for (let i = 0; i < size * size; i++) {
    const worn = wear(size, i);
    image.data[i * 4] *= worn;
    image.data[i * 4 + 1] *= worn;
    image.data[i * 4 + 2] *= worn;
    // Where the paint has chipped through, the pavement shows.
    image.data[i * 4 + 3] *= worn < 0.6 ? 0.7 : 1;
  }
  s.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(soft);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** Black rubber laid down where wheels touch, fading at both ends. */
function rubber() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 512;
  const g = c.getContext('2d')!;
  let seed = 17;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 260; i++) {
    const side = i % 2 ? 40 : 88, x = side + (random() - 0.5) * 26, y = 60 + random() * 320, len = 30 + random() * 120;
    const streak = g.createLinearGradient(0, y, 0, y + len);
    streak.addColorStop(0, 'rgba(8,8,10,0)');
    streak.addColorStop(0.5, `rgba(8,8,10,${0.05 + random() * 0.1})`);
    streak.addColorStop(1, 'rgba(8,8,10,0)');
    g.fillStyle = streak;
    g.fillRect(x, y, 1 + random() * 3, len);
  }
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
      const p = point(m, side * (inner + (outer - inner) * f), 0.34 + height * h);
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
  const rough = gravel();
  const surfaces: { material: THREE.MeshBasicMaterial; colour: THREE.Color }[] = [];
  /** Little stub posts that the edge lamps sit on. */
  const stubs = new THREE.MeshLambertMaterial({ color: '#b9b9b0' });
  let papis: { at: THREE.Vector3; lamps: THREE.BufferAttribute }[] = [];
  let beacons: THREE.BufferAttribute[] = [];
  /** Ploughed snow along the runway edges, there only in winter. */
  let berms: THREE.Mesh[] = [];
  /** Snow lying on the pavement, there in proportion to how much has fallen. */
  let sheets: THREE.Mesh[] = [];
  const snowTexture = snowSheet();
  let brightness = 1, snow = 0;
  /** Lamps keep a fixed size on screen, so they can be picked out from miles away. */
  const lampMaterial = dwindle(new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, map: lamp, vertexColors: true, transparent: true, depthWrite: false }));
  const papiMaterial = new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, map: lamp, vertexColors: true, transparent: true, depthWrite: false });

  const lights = (points: THREE.Vector3[], colours: THREE.Color[], material: THREE.PointsMaterial) => {
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours.flatMap(c => [c.r, c.g, c.b]), 3));
    group.add(new THREE.Points(geometry, material));
    return geometry;
  };

  function clear() {
    for (const child of group.children) {
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      if (child instanceof THREE.Mesh && mesh.material !== stubs) {
        const material = mesh.material as THREE.MeshBasicMaterial;
        if (material.map !== tarmac && material.map !== painted && material.map !== rough && material.map !== snowTexture) material.map?.dispose();
        material.dispose();
      }
    }
    group.clear();
    surfaces.length = 0;
    papis = [];
    beacons = [];
    berms = [];
    sheets = [];
  }

  function shadeSurfaces() {
    surfaces.forEach(({ material, colour }) => {
      material.color.copy(colour).multiplyScalar(Math.max(brightness, 0.2));
      // Frost and packed snow pale the pavement, though not the paint.
      if (material.map === tarmac || material.map === rough) material.color.multiply(frosted(snow));
      // Paint is dulled by wet snow and salt, though not covered where the runway is kept clear.
      if (material.map === painted) material.color.multiplyScalar(1 - 0.22 * snow);
    });
    for (const sheet of sheets) {
      sheet.visible = snow > 0.05;
      (sheet.material as THREE.MeshBasicMaterial).opacity = Math.min(1, snow);
    }
    // By day only the PAPI shows from a distance; edge and approach lamps come on in poor light.
    lampMaterial.visible = brightness < 0.75;
    lampMaterial.size = brightness < 0.5 ? 6 : 4;
    lampMaterial.opacity = brightness < 0.5 ? 1 : 0.7;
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
          const surface = (shape: THREE.BufferGeometry, map: THREE.Texture | null, extra: THREE.MeshBasicMaterialParameters = {}) => {
            const material = lampLit(new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide, forceSinglePass: true, ...extra }), air);
            surfaces.push({ material, colour: material.color.clone() });
            group.add(new THREE.Mesh(shape, material));
          };
          const half = width / 2;
          const loose = isLoose(r.surface);
          if (!loose) {
            // Paved shoulders, then the runway itself with the texture repeating every 24 m.
            const shoulder = patches(point, 0.34);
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
          const paved = patches(point, 0.4);
          paved.add(-half, half, 0, length, [0, 0, width / 24, length / 24]);
          // Gravel and dirt strips are a plain, tan surface; grass ones take on green.
          surface(paved.geometry(), loose ? rough : tarmac, loose ? { color: r.surface === 'turf' ? new THREE.Color(0.95, 1.1, 0.6) : new THREE.Color(1.3, 1.2, 1.0) } : {});
          // Snow left on the pavement: a sheet over it, thin in the cleared middle, thick toward the edges.
          const sheet = patches(point, 0.415);
          sheet.add(-half, half, 0, length, [0, 0, 1, length / 60]);
          surface(sheet.geometry(), snowTexture, { transparent: true, depthWrite: false });
          sheets.push(group.children[group.children.length - 1] as THREE.Mesh);
          // Paint, numbers and rubber are for pavement.
          if (!loose) {
            const worn = patches(point, 0.43), stripes = patches(point, 0.46);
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
                const block = patches(point, 0.47);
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
            surface(worn.geometry(), rubber(), { transparent: true, depthWrite: false });
            surface(stripes.geometry(), painted);
          }
          if (r.ends[0].id.endsWith('W')) continue; // Float plane water lane.

          const points: THREE.Vector3[] = [], colours: THREE.Color[] = [];
          const add = (p: THREE.Vector3, colour: string) => { points.push(p); colours.push(new THREE.Color(colour)); };
          // Gravel strips have lamps only where the lists say they are lit.
          const lamped = !loose || !!r.lit, posts: THREE.Vector3[] = [];
          if (lamped) {
            for (let m = 0; m <= length; m += 60) for (const x of [-width / 2 - 2, width / 2 + 2]) {
              add(point(m, x, 0.8), m > length - 600 ? '#ffc040' : '#fff4d8');
              posts.push(point(m, x, 0.6));
            }
            for (let x = -width / 2; x <= width / 2; x += 3) {
              add(point(0, x, 0.8), '#30ff70');
              add(point(length, x, 0.8), '#ff3030');
            }
          }
          if (posts.length) {
            // A short stub under each lamp, to be seen by day.
            const fixtures = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.5, 0.3), stubs, posts.length);
            posts.forEach((p, k) => fixtures.setMatrixAt(k, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)));
            fixtures.computeBoundingSphere();
            group.add(fixtures);
          }
          if (width > 40 && !loose) {
            // Approach lights lead in to the threshold.
            for (let m = 30; m <= 720; m += 30) for (const x of [-3, 0, 3]) add(point(-m, x, 1.5), '#ffffff');
            for (let x = -15; x <= 15; x += 3) add(point(-300, x, 1.5), '#ffffff');
          }
          if (points.length) lights(points, colours, lampMaterial);

          if (width < 30 || loose) continue;
          for (const [from, dir] of [[0, 1], [length, -1]]) {
            const side = -dir * (width / 2 + 15);
            const boxes = [0, 1, 2, 3].map(i => point(from + dir * 300, side - dir * i * 9, 0.6));
            const white = new THREE.Color('#fff');
            const g = lights(boxes, [white, white, white, white], papiMaterial);
            papis.push({ at: boxes[0], lamps: g.getAttribute('color') as THREE.BufferAttribute });
          }
        }
      }
      shadeSurfaces();
      // A rotating beacon beside every field with a long runway, flashing white and green by turns.
      for (const ap of airports) {
        const long = ap.runways.find(r => r.widthFt * M_PER_FT > 40 && !isLoose(r.surface));
        if (!long || distanceNm(origin, long.ends[0]) > 40) continue;
        const [a, b] = long.ends.map(e => local(e).setY((e.elevFt ?? ap.elevFt) * M_PER_FT));
        const at = a.clone().lerp(b, 0.5).add(new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize().multiplyScalar(260)).setY(a.y + 22);
        beacons.push(lights([at], [new THREE.Color('#fff')], papiMaterial).getAttribute('color') as THREE.BufferAttribute);
      }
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
      // By night and dusk only, a flash each second or so.
      const beat = (performance.now() / 750) % 4, lit = brightness < 0.75 && beat % 1 < 0.25;
      for (const lamp of beacons) {
        lamp.setXYZ(0, lit ? (beat < 2 ? 1 : 0.1) : 0, lit ? 1 : 0, lit ? (beat < 2 ? 1 : 0.3) : 0);
        lamp.needsUpdate = true;
      }
      for (const { at, lamps } of papis) {
        const angle = (Math.atan2(eye.y - at.y, Math.hypot(eye.x - at.x, eye.z - at.z)) * 180) / Math.PI;
        const reds = papiReds(angle);
        // Lamps run outward from the runway; the red ones are nearest it.
        for (let i = 0; i < 4; i++) lamps.setXYZ(i, 1, i < reds ? 0.08 : 1, i < reds ? 0.05 : 0.95);
        lamps.needsUpdate = true;
      }
    },
  };
}
