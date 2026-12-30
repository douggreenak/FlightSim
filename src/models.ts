import * as THREE from 'three';

const NAVY = '#01426a', TEAL = '#00a3ad', GREEN = '#a2c73b', WHITE = '#eef1f3';

const paint = (color: string) => new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });

export interface Model {
  group: THREE.Group;
  setGear: (down: boolean) => void;
  animate?: (surfaces: { aileron: number; elevator: number; rudder: number; flaps: number }) => void;
  /** Camera distance behind and above in the outside view, metres. */
  chase: [number, number];
  /** Pilot's eye relative to the reference point: [forward, up] in metres. */
  eye: [number, number];
}

/** A high-wing, strut-braced single in the shape of a Cessna 172. Nose points to -z. */
function cessna(): Model {
  const group = new THREE.Group(), white = paint(WHITE), trim = paint('#b8322a'), dark = paint('#2c2f33'),
    glass = new THREE.MeshLambertMaterial({ color: '#27435a', side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
  const add = <T extends THREE.Object3D>(mesh: T, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  /** A fuselage section between two stations, each [along, half width, bottom, top]. */
  type Station = [number, number, number, number];
  const section = (a: Station, b: Station, material = white) => {
    const corners = [a, b].flatMap(([z, w, lo, hi]) => [[-w, lo, z], [w, lo, z], [w * 0.85, hi, z], [-w * 0.85, hi, z]]);
    const faces = [[0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0], [0, 1, 2, 3], [4, 7, 6, 5]];
    const points = faces.flatMap(([p, q, r, t]) => [p, q, r, p, r, t].map(i => new THREE.Vector3(...(corners[i] as [number, number, number]))));
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    geometry.computeVertexNormals();
    add(new THREE.Mesh(geometry, material));
  };
  // Cowling, cabin and tail cone.
  section([-2.9, 0.3, -0.45, 0.2], [-2.3, 0.5, -0.65, 0.35]);
  section([-2.3, 0.5, -0.65, 0.35], [-1.2, 0.58, -0.72, 0.42]);
  section([-1.2, 0.58, -0.72, 0.42], [-0.5, 0.56, -0.72, 0.92], glass);
  section([-0.5, 0.56, -0.72, 0.2], [1.2, 0.54, -0.7, 0.2]);
  section([-0.5, 0.55, 0.2, 0.92], [1.2, 0.52, 0.2, 0.9], glass);
  section([1.2, 0.54, -0.7, 0.9], [2.2, 0.36, -0.4, 0.45]);
  section([2.2, 0.36, -0.4, 0.45], [5.2, 0.08, 0.05, 0.35]);
  /** A control surface hinged along its front edge. */
  const hinged = (span: number, chord: number, x: number, y: number, z: number, material = white) => {
    const hinge = add(new THREE.Group(), x, y, z), mesh = new THREE.Mesh(new THREE.BoxGeometry(span, 0.07, chord), material);
    mesh.position.z = chord / 2;
    hinge.add(mesh);
    return hinge;
  };
  const ailerons = [-1, 1].map(s => hinged(2.5, 0.35, s * 4, 1.04, 0.95, trim));
  const flaps = [-1, 1].map(s => hinged(2.1, 0.4, s * 1.65, 0.98, 1.05));
  const elevators = [-1, 1].map(s => hinged(1.55, 0.35, s * 0.9, 0.2, 5.25));
  const rudder = add(new THREE.Group(), 0, 0, 5.3);
  const rudderPanel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.45, 0.4), trim);
  rudderPanel.position.set(0, 1.05, 0.2);
  rudder.add(rudderPanel);
  for (const s of [-1, 1]) {
    // Wing: straight inner panel, tapered outer one.
    const wing = slab([[-0.6, 0], [-0.6, 2.6], [-0.3, 5.5], [0.8, 5.5], [1.05, 2.6], [1.05, 0]], 0.14, white);
    wing.geometry.rotateY(-Math.PI / 2).rotateZ(-Math.PI / 2);
    wing.geometry.scale(s, 1, 1);
    add(wing, 0, 0.92, 0).rotation.z = s * 0.03;
    add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 1.2), trim), s * 5.5, 1.08, 0.25);
    // Lift strut from the belly to mid-wing.
    add(new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.07, 0.14), white), s * 1.6, 0.14, 0).rotation.z = s * 0.66;
    const tailplane = slab([[4.3, 0], [4.6, 1.75], [5.2, 1.75], [5.3, 0]], 0.08, white);
    tailplane.geometry.rotateY(-Math.PI / 2).rotateZ(-Math.PI / 2);
    tailplane.geometry.scale(s, 1, 1);
    add(tailplane, 0, 0.2, 0);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 4.6), trim), s * 0.6, -0.15, -0.2);
    // Spring-steel main gear and wheels.
    add(new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.09, 0.2), white), s * 0.8, -0.85, 0.45).rotation.z = -s * 0.55;
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 16).rotateZ(Math.PI / 2), dark), s * 1.18, -1.13, 0.45);
  }
  const fin = slab([[3.5, 0.3], [4.8, 1.8], [5.35, 1.8], [5.3, 0.3]], 0.08, trim);
  fin.geometry.rotateY(-Math.PI / 2);
  add(fin, 0.04, 0, 0);
  add(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.1), dark), 0, -0.85, -2.1);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.13, 16).rotateZ(Math.PI / 2), dark), 0, -1.18, -2.1);
  add(new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.4, 16).rotateX(-Math.PI / 2), trim), 0, -0.12, -3.1);
  const prop = add(new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 0.04), dark), 0, -0.12, -2.98);
  return { group, setGear: () => {}, animate: c => {
    prop.rotation.z += 1.9;
    // Stick right raises the right aileron; stick back raises the elevator.
    ailerons.forEach((a, i) => (a.rotation.x = (i ? -1 : 1) * c.aileron * 0.35));
    elevators.forEach(e => (e.rotation.x = c.elevator * 0.4));
    rudder.rotation.y = c.rudder * 0.4;
    flaps.forEach(f => (f.rotation.x = c.flaps * 0.6));
  }, chase: [18, 4.5], eye: [0, 0.7] };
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
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const tooth = add(new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.55, 3), navy), s * 5.8 + Math.cos(a) * 1.02, -2 + Math.sin(a) * 1.02, -1.9);
      tooth.rotation.x = Math.PI / 2;
    }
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

  // Flight deck glass, cabin windows and doors.
  const glass = paint('#1d2c3c');
  for (const s of [-1, 1]) {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 0.1), glass), s * 0.42, 0.78, -17.5).rotation.set(-0.5, -s * 0.3, 0);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.4, 0.9), glass), s * 1.33, 0.7, -16.7).rotation.y = s * 0.2;
    for (let z = -12.5; z < 11; z += 0.75) add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.32, 0.24), glass), s * 1.885, 0.12, z);
    for (const z of [-13.8, 11.8]) add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 1.7, 0.85), grey), s * 1.882, -0.15, z);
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

/** Red and green wingtips, a white tail light and a flashing beacon. */
function lamps(model: Model, tip: [number, number, number], tail: [number, number, number], top: [number, number, number]): Model {
  const lamp = (colour: string, at: [number, number, number], size = 0.09) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), new THREE.MeshBasicMaterial({ color: colour }));
    mesh.position.set(...at);
    model.group.add(mesh);
    return mesh;
  };
  const size = tip[0] / 60;
  lamp('#ff2020', [-tip[0], tip[1], tip[2]], size);
  lamp('#20ff50', tip, size);
  lamp('#ffffff', tail, size);
  const beacon = lamp('#ff3018', top, size * 1.4);
  const moving = model.animate;
  model.animate = surfaces => {
    moving?.(surfaces);
    beacon.visible = performance.now() % 1200 < 120;
  };
  return model;
}

export const createModels = () => ({
  c172: lamps(cessna(), [5.6, 1.08, 0.2], [0, 0.35, 5.4], [0, 1.9, 5.1]),
  b738max: lamps(max8(), [18.3, 3.4, 7], [0, 2.9, 20], [0, 4.5, 0]),
});
