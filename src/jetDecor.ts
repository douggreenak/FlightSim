import * as THREE from 'three';
import { neutralLit, shadeCabin } from './cabinShade';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ribbon } from './cessnaCabin';

/**
 * Things a 737's flight deck has on its walls and ceiling that the model leaves out: oxygen mask
 * stowage boxes, circuit breaker panels, reading lights and speakers. Each is a thin box or plate laid
 * on the lining wherever a ray from the pilot's side meets it, so it follows the model's own shapes.
 * The pictures are drawn here, small, so that nothing is downloaded.
 */
export type Cast = (from: THREE.Vector3, to: THREE.Vector3) => { point: THREE.Vector3; normal: THREE.Vector3 } | undefined;

const WEIGHT = '"B612", "Roboto Condensed", "Liberation Sans Narrow", Arial, sans-serif';

function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d')!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The oxygen mask stowage box: pale grey door over a green-lit mask, a test button and a label. */
export function oxygenBox() {
  return canvasTexture(256, 320, g => {
    g.fillStyle = '#4b4d4f'; g.fillRect(0, 0, 256, 320);
    g.fillStyle = '#9b9d9a'; g.beginPath(); g.roundRect(10, 10, 236, 300, 14); g.fill();
    g.fillStyle = '#7d7f7d'; g.beginPath(); g.roundRect(26, 28, 204, 176, 10); g.fill();
    // The door's hinge line and its latch.
    g.strokeStyle = '#5d5f5d'; g.lineWidth = 3; g.beginPath(); g.moveTo(26, 120); g.lineTo(230, 120); g.stroke();
    g.fillStyle = '#d6b21a'; g.beginPath(); g.roundRect(100, 64, 56, 26, 6); g.fill();
    g.fillStyle = '#2b2b2b'; g.font = `bold 15px ${WEIGHT}`; g.textAlign = 'center';
    g.fillText('PUSH', 128, 82);
    g.fillStyle = '#e8e6de'; g.font = `bold 20px ${WEIGHT}`;
    g.fillText('OXYGEN MASK', 128, 160);
    g.font = `15px ${WEIGHT}`;
    g.fillText('PULL DOOR OPEN', 128, 184);
    // The test and reset slide, with its green flow blinker.
    g.fillStyle = '#242628'; g.beginPath(); g.roundRect(34, 218, 188, 70, 8); g.fill();
    g.fillStyle = '#1f6f2c'; g.beginPath(); g.arc(68, 253, 14, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#d8d8d0'; g.font = `bold 13px ${WEIGHT}`; g.textAlign = 'left';
    g.fillText('NORMAL', 98, 245); g.fillText('100%', 98, 266);
    g.fillStyle = '#c8281e'; g.beginPath(); g.roundRect(170, 232, 38, 42, 5); g.fill();
    g.fillStyle = '#f1f1ea'; g.font = `bold 11px ${WEIGHT}`; g.textAlign = 'center';
    g.fillText('TEST', 189, 258);
  });
}

/** A panel of circuit breakers: rows of white caps in groups, with a label strip above each group. */
export function breakerPanel(lit = false) {
  return canvasTexture(256, 384, g => {
    g.fillStyle = lit ? '#000' : '#26282a'; g.fillRect(0, 0, 256, 384);
    if (!lit) { g.fillStyle = '#1a1b1d'; g.fillRect(6, 6, 244, 372); }
    const names = ['AUTO FLT', 'FUEL', 'HYD', 'ELEC', 'ENG 1', 'ENG 2', 'FIRE', 'AIR', 'COMM', 'NAV', 'ANTI-ICE', 'LIGHTS'];
    let seed = 5;
    const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let row = 0; row < 6; row++) {
      const y = 12 + row * 62;
      for (let half = 0; half < 2; half++) {
        const x0 = 10 + half * 122;
        g.fillStyle = lit ? '#9fb4d8' : '#d8d4c4'; g.font = `bold 10px ${WEIGHT}`; g.textAlign = 'left';
        g.fillText(names[row * 2 + half], x0, y + 9);
        g.fillStyle = lit ? '#5f7296' : '#64676a'; g.fillRect(x0, y + 13, 112, 1.5);
        for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) {
          const x = x0 + 2 + c * 18.5, yy = y + 20 + r * 13;
          const pulled = random() < 0.02;
          if (lit) continue;
          g.fillStyle = '#0a0a0b'; g.beginPath(); g.arc(x + 7, yy + 5, 6.4, 0, Math.PI * 2); g.fill();
          g.fillStyle = pulled ? '#f3f3ee' : random() < 0.12 ? '#d6b21a' : '#cfd0cc';
          g.beginPath(); g.arc(x + 7, yy + 5, pulled ? 5.4 : 4.4, 0, Math.PI * 2); g.fill();
        }
      }
    }
  });
}

/** A ceiling panel over a pilot: lining with seams, a speaker, a dome light and two reading lights. `lit` draws only the lamps, for the night. */
export function ceilingPanel(lit: boolean) {
  return canvasTexture(512, 448, g => {
    g.fillStyle = lit ? '#000' : '#c2beb0'; g.fillRect(0, 0, 512, 448);
    if (!lit) {
      g.strokeStyle = '#8c8878'; g.lineWidth = 5; g.strokeRect(6, 6, 500, 436);
      g.strokeStyle = '#d6d2c4'; g.lineWidth = 2; g.strokeRect(12, 12, 488, 424);
      // The speaker.
      g.fillStyle = '#8f8b7e'; g.beginPath(); g.arc(110, 120, 70, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#3d3c38';
      for (let y = 70; y <= 170; y += 11) { const h = Math.sqrt(Math.max(0, 62 * 62 - (y - 120) ** 2)); g.fillRect(110 - h + 8, y, h * 2 - 16, 5); }
    }
    // The dome light and the two reading lights, with their housings.
    const lamp = (x: number, y: number, r: number, housing: string, lens: string) => {
      if (!lit) { g.fillStyle = housing; g.beginPath(); g.arc(x, y, r + 10, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = lens; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    };
    if (!lit) { g.fillStyle = '#6e6b60'; g.beginPath(); g.roundRect(250, 70, 200, 100, 16); g.fill(); }
    g.fillStyle = lit ? '#ffe6bf' : '#e9e5d6'; g.beginPath(); g.roundRect(262, 80, 176, 80, 12); g.fill();
    lamp(130, 330, 32, '#6e6b60', lit ? '#fff0d0' : '#d9d5c4');
    lamp(330, 330, 32, '#6e6b60', lit ? '#fff0d0' : '#d9d5c4');
  });
}

/** A speaker grille with a ring of slots. */
export function speakerGrille() {
  return canvasTexture(128, 128, g => {
    g.fillStyle = '#b8b4a6'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#8f8b7e'; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#3d3c38';
    for (let y = 22; y <= 106; y += 9) {
      const half = Math.sqrt(Math.max(0, 52 * 52 - (y - 64) ** 2));
      g.fillRect(64 - half + 6, y, half * 2 - 12, 4);
    }
  });
}

/** A stowage panel for the crash axe and the fire extinguisher: a grey door with a red label and a red handle. */
export function stowagePanel() {
  return canvasTexture(256, 320, g => {
    g.fillStyle = '#3f4143'; g.fillRect(0, 0, 256, 320);
    g.fillStyle = '#74777a'; g.beginPath(); g.roundRect(10, 10, 236, 300, 12); g.fill();
    g.fillStyle = '#5f6265'; g.beginPath(); g.roundRect(22, 22, 212, 276, 8); g.fill();
    // The extinguisher's bottle and handle in red behind a window, and the axe's head.
    g.fillStyle = '#1e2022'; g.beginPath(); g.roundRect(40, 40, 86, 150, 8); g.fill();
    g.fillStyle = '#c4281d'; g.beginPath(); g.roundRect(60, 70, 46, 100, 18); g.fill();
    g.fillRect(76, 52, 14, 22);
    g.fillStyle = '#1e2022'; g.beginPath(); g.roundRect(140, 40, 76, 150, 8); g.fill();
    g.fillStyle = '#c4281d'; g.fillRect(172, 56, 10, 118);
    g.beginPath(); g.moveTo(182, 60); g.lineTo(208, 72); g.lineTo(208, 104); g.lineTo(182, 96); g.closePath(); g.fill();
    g.fillStyle = '#e8e6de'; g.font = `bold 16px ${WEIGHT}`; g.textAlign = 'center';
    g.fillText('FIRE EXTINGUISHER', 128, 222);
    g.fillText('CRASH AXE', 128, 246);
    g.font = `12px ${WEIGHT}`;
    g.fillText('PULL TO OPEN', 128, 276);
  });
}

interface Item { cast: [number, number, number]; dir: [number, number, number]; size: [number, number]; depth: number; texture: THREE.Texture; mirror: boolean; glow?: THREE.Texture }

/**
 * A roller shade pulled a third of the way down each side window: the band of each side pane above `top - drop`, cut out of the pane's
 * own triangles and set a few millimetres in from the glass, so that it follows the pane's shape. Returns nothing if there are no side panes.
 * Thin (a few dozen triangles): the shade is a picture, not a mechanism.
 */
export function windowShades(panes: readonly THREE.BufferGeometry[], drop = 0.14, inset = 0.004): THREE.Mesh | null {
  const out: number[] = [];
  let top = -Infinity;
  const triangles: THREE.Vector3[][] = [];
  for (const g of panes) {
    const at = g.getAttribute('position'), index = g.index;
    const n = index ? index.count : at.count;
    for (let i = 0; i + 2 < n; i += 3) {
      const tri = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(at, index ? index.getX(i + k) : i + k));
      // Side windows only: their middle is well off the centre line.
      if (Math.abs((tri[0].x + tri[1].x + tri[2].x) / 3) < 0.7) continue;
      triangles.push(tri);
      for (const v of tri) top = Math.max(top, v.y);
    }
  }
  if (!triangles.length) return null;
  const line = top - drop;
  for (const tri of triangles) {
    // Clip the triangle to the part above the line (one plane of Sutherland-Hodgman), then fan it.
    const poly: THREE.Vector3[] = [];
    for (let k = 0; k < 3; k++) {
      const a = tri[k], b = tri[(k + 1) % 3], ina = a.y >= line, inb = b.y >= line;
      if (ina) poly.push(a);
      if (ina !== inb) poly.push(a.clone().lerp(b, (line - a.y) / (b.y - a.y)));
    }
    for (let k = 1; k + 1 < poly.length; k++) {
      for (const v of [poly[0], poly[k], poly[k + 1]]) out.push(v.x - Math.sign(v.x) * inset, v.y, v.z);
    }
  }
  if (!out.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: '#8a8679', roughness: 0.95, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.15 });
  shadeCabin(material, false);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'window-shades';
  return mesh;
}

/** `cheap`: the Low tier, which has no seat belts and no lamp pools (every extra mesh is a draw call in a fill-bound scene). */
export function buildDecor(cast: Cast, cheap = false) {
  const group = new THREE.Group();
  const lights: THREE.MeshStandardMaterial[] = [];
  /** Every fitting's own material: pale panels darken with the light (the flood lamps would show them as pale slabs), the lit lamps stay. */
  const plates: THREE.MeshStandardMaterial[] = [];
  const o2 = oxygenBox(), breakers = breakerPanel(), breakersGlow = breakerPanel(true), ceiling = ceilingPanel(false), ceilingGlow = ceilingPanel(true), grille = speakerGrille(), stowage = stowagePanel();
  const items: Item[] = [
    // Behind and beside each pilot: the oxygen mask boxes on the side walls, a circuit breaker panel on the back wall.
    { cast: [0.4, 0.0, 0.66], dir: [1, 0, 0], size: [0.15, 0.19], depth: 0.04, texture: o2, mirror: true },
    // The alcove behind the pedestal is 0.6 m wide and its roof comes down to about 0.55 m: the panels sit inside it, clear of its side walls and roof, not half in them.
    // Speakers above the mask boxes, and the stowage for the axe and extinguisher on the back wall beside the alcove.
    { cast: [0.4, 0.3, 0.66], dir: [1, 0, 0], size: [0.1, 0.1], depth: 0.012, texture: grille, mirror: true },
    { cast: [0.42, -0.05, 0.6], dir: [0, 0, 1], size: [0.14, 0.18], depth: 0.02, texture: stowage, mirror: false },
    { cast: [0.11, 0.25, 0.8], dir: [0, 0, 1], size: [0.18, 0.26], depth: 0.012, texture: breakers, mirror: false, glow: breakersGlow },
    { cast: [0.5, 0.3, 0.0], dir: [0, 1, 0], size: [0.36, 0.31], depth: 0.012, texture: ceiling, mirror: false, glow: ceilingGlow },
  ];
  const up = new THREE.Vector3(0, 1, 0);
  const place = (item: Item, side: number) => {
    const from = new THREE.Vector3(item.cast[0] * side, item.cast[1], item.cast[2]);
    const dir = new THREE.Vector3(item.dir[0] * (item.mirror ? side : 1), item.dir[1], item.dir[2]);
    const hit = cast(from, dir);
    if (!hit) return;
    const n = hit.normal.clone().normalize();
    if (n.dot(dir) > 0) n.negate();
    const right = Math.abs(n.y) > 0.7 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3().crossVectors(up, n).normalize();
    const top = new THREE.Vector3().crossVectors(n, right).normalize();
    const material = new THREE.MeshStandardMaterial({ map: item.texture, roughness: 0.7, metalness: 0, envMapIntensity: 0.2 });
    plates.push(material);
    if (item.glow) {
      Object.assign(material, { emissive: new THREE.Color('#ffffff'), emissiveMap: item.glow, emissiveIntensity: 0 });
      lights.push(material);
    }
    shadeCabin(material, false);
    const box = new THREE.Mesh(new THREE.BoxGeometry(item.size[0], item.size[1], item.depth), material);
    box.position.copy(hit.point).addScaledVector(n, item.depth / 2 - 0.002);
    box.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, top, n));
    box.receiveShadow = true;
    group.add(box);
  };
  for (const side of [-1, 1]) for (const item of items) place(item, side);
  // Each pilot's seat belts: a lap belt from either side of the cushion and two shoulder straps down the back, to a steel buckle. The captain's are kept apart (`own`), to go with his seat when the view is from it.
  const own: THREE.Object3D[] = [];
  const webbing = new THREE.MeshStandardMaterial({ color: '#30343c', roughness: 0.92, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.15 });
  const steel = new THREE.MeshStandardMaterial({ color: '#a9adb4', roughness: 0.4, metalness: 0.7, envMapIntensity: 0.5 });
  const button = new THREE.MeshStandardMaterial({ color: '#8f231d', roughness: 0.5, metalness: 0 });
  const belt = [webbing, steel, button].map(m => { shadeCabin(m, false); return { m, base: m.color.clone() }; });
  const backAt = (x: number, y: number) => {
    const hit = cast(new THREE.Vector3(x, y, -0.1), new THREE.Vector3(0, 0, 1));
    return hit && hit.point.clone().add(new THREE.Vector3(0, 0, -1).multiplyScalar(0.01));
  };
  const seatAt = (x: number, z: number) => {
    const hit = cast(new THREE.Vector3(x, 0, z), new THREE.Vector3(0, -1, 0));
    return hit && hit.point.clone().add(new THREE.Vector3(0, 0.008, 0));
  };
  for (const [cx, mine] of cheap ? [] : [[-0.475, true], [0.47, false]] as const) {
    const belts = new THREE.Group();
    const strap = (points: (THREE.Vector3 | undefined)[], face: THREE.Vector3) => {
      if (points.some(p => !p)) return;
      const curve = new THREE.CatmullRomCurve3(points as THREE.Vector3[], false, 'centripetal');
      belts.add(new THREE.Mesh(ribbon(curve, face, 0.05, 30, 0.06, 0.004), webbing));
    };
    const buckle = seatAt(cx, 0.08);
    if (!buckle) continue;
    for (const s of [-1, 1]) {
      strap([seatAt(cx + s * 0.22, 0.2), seatAt(cx + s * 0.14, 0.13), seatAt(cx + s * 0.07, 0.09), buckle.clone().add(new THREE.Vector3(s * 0.025, 0, 0))], new THREE.Vector3(0, 1, 0));
      strap([backAt(cx + s * 0.11, 0.3), backAt(cx + s * 0.1, 0.1), backAt(cx + s * 0.09, -0.15), backAt(cx + s * 0.07, -0.38), seatAt(cx + s * 0.04, 0.2), buckle.clone().add(new THREE.Vector3(s * 0.02, 0.004, -0.01))], new THREE.Vector3(0, 0.6, -1));
    }
    const body = new THREE.Mesh(new RoundedBoxGeometry(0.046, 0.016, 0.07, 3, 0.006), steel);
    body.position.copy(buckle).add(new THREE.Vector3(0, 0.008, -0.01));
    const push = new THREE.Mesh(new RoundedBoxGeometry(0.02, 0.006, 0.02, 2, 0.003), button);
    push.position.copy(body.position).add(new THREE.Vector3(0, 0.01, -0.005));
    belts.add(body, push);
    group.add(belts);
    if (mine) own.push(belts);
  }
  // After dark: a faint cool pool of a map light on each side wall behind the pilots, and the breaker panel's lettering lit (above).
  const pool = canvasTexture(128, 128, g => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.45, 'rgba(255,255,255,0.32)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });
  pool.colorSpace = THREE.NoColorSpace;
  const poolMaterial = new THREE.MeshBasicMaterial({ map: pool, color: '#9cb8ea', blending: THREE.AdditiveBlending, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
  for (const side of cheap ? [] : [-1, 1]) {
    const hit = cast(new THREE.Vector3(side * 0.3, 0.05, 0.4), new THREE.Vector3(side, 0, 0));
    if (!hit) continue;
    const n = hit.normal.clone().normalize();
    if (n.x * side > 0) n.negate();
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), poolMaterial);
    disc.position.copy(hit.point).addScaledVector(n, 0.004);
    disc.lookAt(disc.position.clone().add(n));
    disc.renderOrder = 3;
    group.add(disc);
  }
  // And a wider one on the rear bulkhead, over the breaker panels, where a crew member's map light would fall.
  if (!cheap) {
    const hit = cast(new THREE.Vector3(0.05, 0.1, 0.3), new THREE.Vector3(0, 0, 1));
    if (hit) {
      const disc = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.8), poolMaterial);
      disc.position.copy(hit.point).add(new THREE.Vector3(0, 0, -0.006));
      disc.rotation.y = Math.PI;
      disc.renderOrder = 3;
      group.add(disc);
    }
  }
  return { group, lights, own, night(dark: number) {
    for (const m of lights) m.emissiveIntensity = 0.22 * dark;
    for (const m of plates) m.color.setScalar(1 - 0.6 * dark);
    for (const { m, base } of belt) m.color.copy(base).multiplyScalar(1 - 0.35 * dark);
    poolMaterial.opacity = 0.22 * dark;
  } };
}
