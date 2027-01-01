import * as THREE from 'three';

export function picture(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  paint(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Ribbed sheet metal, four metres of it, pale so that each building's paint tints it. */
export const corrugated = () => picture(128, 32, g => {
  for (let x = 0; x < 128; x += 8) {
    g.fillStyle = '#e8e8e8'; g.fillRect(x, 0, 5, 32);
    g.fillStyle = '#c4c4c4'; g.fillRect(x + 5, 0, 3, 32);
  }
});

/**
 * Mip levels of a picture that lose contrast as they shrink: each level is the one above it halved, then mixed `fade` of a step further towards the
 * picture's average colour. Thin bright frames and panes over a dark ground averaged the plain way still beat against the pixel grid at a distance, and
 * showed as crawling pixel dots on a long band of glass; a far band of glass is one even colour, as it is in life.
 */
export function softMips(base: HTMLCanvasElement, fade = 0.22): HTMLCanvasElement[] {
  const data = base.getContext('2d')!.getImageData(0, 0, base.width, base.height).data;
  const mean = [0, 0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 4; k++) mean[k] += data[i + k];
  const n = data.length / 4, colour = `rgb(${Math.round(mean[0] / n)},${Math.round(mean[1] / n)},${Math.round(mean[2] / n)})`;
  const levels = [base];
  for (let size = Math.max(base.width, base.height) >> 1, level = 1; size >= 1; size >>= 1, level++) {
    const c = document.createElement('canvas'), g = c.getContext('2d')!, prev = levels[levels.length - 1];
    c.width = Math.max(1, base.width >> level); c.height = Math.max(1, base.height >> level);
    g.imageSmoothingEnabled = true;
    g.drawImage(prev, 0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = colour;
    g.globalAlpha = Math.min(0.9, fade * level);
    g.fillRect(0, 0, c.width, c.height);
    levels.push(c);
  }
  return levels;
}

/** A bay of the terminal's glass, four metres wide, with its frames. */
export const glazing = (lit: boolean) => {
  const t = picture(128, 128, g => {
    g.fillStyle = lit ? '#000' : '#4a5052'; g.fillRect(0, 0, 128, 128);
    for (let x = 4; x < 128; x += 42) {
      const pane = g.createLinearGradient(0, 0, 0, 128);
      pane.addColorStop(0, lit ? '#ffca7a' : '#8fb0c8');
      pane.addColorStop(1, lit ? '#b87830' : '#27394a');
      g.fillStyle = pane; g.fillRect(x, 6, 36, 116);
    }
  });
  // Own mip levels that fade to the average, filtered trilinear and anisotropic: no pixel dots on a long band of glass seen from afar.
  t.mipmaps = softMips(t.image as HTMLCanvasElement);
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 16;
  return t;
};

export const lettering = (text: string, colour: string, back: string | null, width = 1024, height = 96) => picture(width, height, g => {
  if (back) { g.fillStyle = back; g.fillRect(0, 0, width, height); }
  g.fillStyle = colour;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = height * 0.7;
  do g.font = `bold ${size}px sans-serif`; while (g.measureText(text).width > width * 0.95 && (size -= 2) > 8);
  g.fillText(text, width / 2, height / 2);
}, false);

/** A repeatable 0 to 1 from a whole number. */
export const chance = (n: number) => Math.abs(Math.sin(n * 127.1 + 31.7) * 43758.5453) % 1;

export type Corner = THREE.Vector3;

/** Flat faces gathered by material, so that the whole airport is a handful of draws. */
export function gatherer() {
  const faces = new Map<THREE.Material, { p: number[]; uv: number[] }>();
  return {
    /** Corners in order round the face, with the picture's coordinates for each. */
    face(material: THREE.Material, corners: Corner[], uvs: [number, number][]) {
      let f = faces.get(material);
      if (!f) faces.set(material, (f = { p: [], uv: [] }));
      for (let i = 1; i + 1 < corners.length; i++) {
        for (const k of [0, i, i + 1]) {
          f.p.push(corners[k].x, corners[k].y, corners[k].z);
          f.uv.push(...uvs[k]);
        }
      }
    },
    meshes() {
      return [...faces].map(([material, f]) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(f.p, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(f.uv, 2));
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, material);
        mesh.castShadow = mesh.receiveShadow = true;
        return mesh;
      });
    },
  };
}

export type Gather = ReturnType<typeof gatherer>;

/** An upright rectangle from a to b, from height y0 to y1, its picture repeating every `tile` metres. */
export const wall = (out: Gather, m: THREE.Material, a: Corner, b: Corner, y0: number, y1: number, tile = 4, tall = y1 - y0) => {
  const run = Math.hypot(b.x - a.x, b.z - a.z) / tile;
  out.face(m, [a.clone().setY(y0), b.clone().setY(y0), b.clone().setY(y1), a.clone().setY(y1)], [[0, 0], [run, 0], [run, (y1 - y0) / tall], [0, (y1 - y0) / tall]]);
};
/** A box standing on its base, turned so that its width runs along `along`. */
export const block = (out: Gather, m: THREE.Material, centre: Corner, along: Corner, width: number, depth: number, height: number) => {
  const u = along.clone().setY(0).normalize().multiplyScalar(width / 2), v = new THREE.Vector3(-u.z, 0, u.x).normalize().multiplyScalar(depth / 2);
  const c = [centre.clone().sub(u).sub(v), centre.clone().add(u).sub(v), centre.clone().add(u).add(v), centre.clone().sub(u).add(v)];
  for (let i = 0; i < 4; i++) wall(out, m, c[i], c[(i + 1) % 4], centre.y, centre.y + height);
  out.face(m, c.map(p => p.clone().setY(centre.y + height)), [[0, 0], [1, 0], [1, 1], [0, 1]]);
};
export const sign = (out: Gather, m: THREE.Material, middle: Corner, facing: Corner, width: number, height: number) => {
  // Reads left to right for someone looking at the wall.
  const right = new THREE.Vector3(facing.z, 0, -facing.x).normalize().multiplyScalar(width / 2);
  const at = middle.clone().addScaledVector(facing, 0.25);
  const low = at.y - height / 2, high = at.y + height / 2;
  out.face(m, [at.clone().sub(right).setY(low), at.clone().add(right).setY(low), at.clone().add(right).setY(high), at.clone().sub(right).setY(high)], [[0, 0], [1, 0], [1, 1], [0, 1]]);
};
export function lid(out: Gather, m: THREE.Material, ring: Corner[], y: number) {
  const shape = ring.map(p => new THREE.Vector2(p.x, p.z));
  for (const t of THREE.ShapeUtils.triangulateShape(shape, [])) {
    const corners = t.map(i => ring[i].clone().setY(y));
    out.face(m, corners, corners.map(c => [c.x / 8, c.z / 8]));
  }
}


/**
 * A flat shape laid on the ground, following it: triangles cut down to about `step` metres, each corner at the
 * ground's height plus `lift` (`ground` gives null where the ground is not known; the shape's own height is used there).
 */
export function draped(out: Gather, m: THREE.Material, ring: Corner[], ground: (x: number, z: number) => number | null, lift: number, step = 10, tile = 8) {
  const shape = ring.map(p => new THREE.Vector2(p.x, p.z));
  const fallback = ring[0].y;
  const at = (x: number, z: number) => new THREE.Vector3(x, (ground(x, z) ?? fallback - lift) + lift, z);
  const cut = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, depth: number) => {
    const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    if (longest <= step || depth > 6) {
      const corners = [a, b, c].map(p => at(p.x, p.y));
      out.face(m, corners, corners.map(q => [q.x / tile, q.z / tile]));
      return;
    }
    // Split the longest side.
    const pts = [a, b, c];
    let k = 0;
    for (let i = 1; i < 3; i++) if (pts[i].distanceTo(pts[(i + 1) % 3]) > pts[k].distanceTo(pts[(k + 1) % 3])) k = i;
    const p = pts[k], q = pts[(k + 1) % 3], r = pts[(k + 2) % 3], mid = p.clone().lerp(q, 0.5);
    cut(p, mid, r, depth + 1);
    cut(mid, q, r, depth + 1);
  };
  for (const t of THREE.ShapeUtils.triangulateShape(shape, [])) cut(shape[t[0]], shape[t[1]], shape[t[2]], 0);
}
