import * as THREE from 'three';

const NAVY = '#01426a', TEAL = '#00a3ad', GREEN = '#a2c73b', WHITE = '#eef1f3';

const paint = (color: string) => new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });

export interface Model {
  group: THREE.Group;
  setGear: (down: boolean) => void;
  /** Camera distance behind and above in the outside view, metres. */
  chase: [number, number];
  /** Pilot's eye relative to the reference point: [forward, up] in metres. */
  eye: [number, number];
}

function cessna(): Model {
  const group = new THREE.Group(), white = paint(WHITE), trim = paint('#c0392b'), dark = paint('#333');
  const box = (x: number, y: number, z: number, at: [number, number, number], m = white, parent: THREE.Object3D = group) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x, y, z), m);
    mesh.position.set(...at);
    parent.add(mesh);
  };
  box(1.2, 1.4, 7, [0, 0, 0.5]); box(11, 0.15, 1.5, [0, 0.8, 0]); box(3.4, 0.1, 0.9, [0, 0.2, 3.6]); box(0.1, 1.5, 1, [0, 0.9, 3.6], trim);
  for (const x of [-1.1, 1.1]) box(0.25, 0.55, 0.55, [x, -1.05, 0.4], dark);
  box(0.2, 0.5, 0.5, [0, -1.05, -2], dark);
  return { group, setGear: () => {}, chase: [30, 8], eye: [0, 0.7] };
}

/** A canvas for the tail, painted in Alaska Airlines' navy, teal and green. */
function tailArt() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = NAVY; g.fillRect(0, 0, 256, 256);
  for (const [color, offset] of [[TEAL, 0], [GREEN, 34]] as const) {
    g.strokeStyle = color; g.lineWidth = 22;
    g.beginPath(); g.moveTo(0, 196 + offset); g.quadraticCurveTo(150, 190 + offset, 256, 90 + offset); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function titleArt() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = NAVY; g.font = 'italic bold 100px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('Alaska', 256, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A flat shape from [z, x] or [z, y] points, given a small thickness. */
function slab(points: [number, number][], thickness: number, material: THREE.Material) {
  const shape = new THREE.Shape(points.map(([a, b]) => new THREE.Vector2(a, b)));
  return new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false }), material);
}

/** Boeing 737 MAX 8, about 39.5 m long and 35.9 m in span. Nose points to -z. */
function max8(): Model {
  const group = new THREE.Group(), white = paint(WHITE), navy = paint(NAVY), grey = paint('#9aa3ab'), dark = paint('#2c2f33');
  const add = (mesh: THREE.Object3D, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  const tube = (front: number, back: number, length: number, material: THREE.Material, z: number, x = 0, y = 0) =>
    add(new THREE.Mesh(new THREE.CylinderGeometry(back, front, length, 24).rotateX(Math.PI / 2), material), x, y, z);

  tube(1.88, 1.88, 26, white, -2);
  tube(1.25, 1.88, 3, white, -16.5);
  tube(0.25, 1.25, 2.4, white, -19.2);
  tube(1.88, 0.45, 9, white, 15.5, 0, 0.25);
  for (const s of [-1, 1]) {
    // Wing: plan view as [along, out], rotated flat with a little dihedral.
    const wing = slab([[-4, 0], [5.5, 16.5], [7.3, 17], [4.5, 6], [3.5, 0]], 0.35, grey);
    wing.geometry.rotateY(-Math.PI / 2).rotateZ(-Math.PI / 2);
    wing.geometry.scale(s, 1, 1);
    add(wing, s * 1.4, -1, 0).rotation.z = s * 0.09;
    // Split "AT" winglet, up and down.
    for (const [dy, h] of [[1.3, 2.6], [-0.6, 1.2]]) add(new THREE.Mesh(new THREE.BoxGeometry(0.12, h, 1.2), navy), s * 18.3, 0.5 + dy, 7);
    const tailplane = slab([[11.5, 0], [17.5, 7], [19, 7], [16.5, 0]], 0.2, grey);
    tailplane.geometry.rotateY(-Math.PI / 2).rotateZ(-Math.PI / 2);
    tailplane.geometry.scale(s, 1, 1);
    add(tailplane, s * 0.8, 0.5, 0);
    // Large LEAP engines with their saw-toothed nozzles simplified to a taper.
    tube(1.15, 1.2, 2.6, navy, -3.4, s * 5.8, -2);
    tube(1.2, 0.7, 2.2, white, -1.1, s * 5.8, -2);
    tube(0.95, 0.95, 0.1, dark, -4.75, s * 5.8, -2);
  }

  // Fin as [along, up], with the livery painted across it.
  const art = tailArt();
  art.repeat.set(1 / 10, 1 / 7.6);
  art.offset.set(-10.5 / 10, -1.4 / 7.6);
  const fin = slab([[10.5, 1.4], [17, 9], [19.6, 9], [18.6, 1.4]], 0.3, new THREE.MeshLambertMaterial({ map: art, side: THREE.DoubleSide }));
  fin.geometry.rotateY(-Math.PI / 2);
  add(fin, 0.15, 0, 0);

  for (const s of [-1, 1]) {
    const title = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.25), new THREE.MeshBasicMaterial({ map: titleArt(), transparent: true }));
    add(title, s * 1.9, 0.35, -9).rotation.y = (s * Math.PI) / 2;
    add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.28, 17), dark), s * 1.89, 0.55, 3.5);
  }

  const gear = new THREE.Group();
  const leg = (x: number, z: number) => {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.6, 0.2), grey);
    strut.position.set(x, -2.3, z);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.8, 16).rotateZ(Math.PI / 2), dark);
    wheel.position.set(x, -3.1, z);
    gear.add(strut, wheel);
  };
  leg(0, -13); leg(-2.9, 1.8); leg(2.9, 1.8);
  group.add(gear);
  // The flight model's reference point is about 1.1 m above the ground, so lift the
  // drawing until the wheels (3.65 m below its own centre) touch there.
  const outer = new THREE.Group();
  group.position.y = 2.57;
  outer.add(group);
  return { group: outer, setGear: down => (gear.visible = down), chase: [75, 16], eye: [17, 3.4] };
}

export const createModels = () => ({ c172: cessna(), b738max: max8() });
