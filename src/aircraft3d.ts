import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type AircraftId = 'c172' | 'b738max';

/** Everything that moves on the drawn aircraft. */
export interface Motion {
  aileron: number; elevator: number; rudder: number; flaps: number; speedbrake: number;
  gear: number;
  /** Propeller RPM, or fan speed as N1 percent. */
  rpm: number;
  dt: number;
}

interface MaterialInfo { map: string | null; color: [number, number, number]; opacity: number; glass: boolean }

const base = () => `${import.meta.env.BASE_URL}models/`;
const textures = new Map<string, THREE.Texture>();
const loader = new THREE.TextureLoader();

function texture(name: string) {
  let t = textures.get(name);
  if (!t) {
    t = loader.load(`${base()}tex/${name}`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    textures.set(name, t);
  }
  return t;
}

/** Loads a converted model and gives it materials that catch the sun and reflect the sky. */
async function load(name: string, envMap: THREE.Texture, paint: { roughness: number; env: number }) {
  const [gltf, list] = await Promise.all([
    new GLTFLoader().loadAsync(`${base()}${name}.glb`),
    fetch(`${base()}${name}.json`).then(r => r.json()) as Promise<MaterialInfo[]>,
  ]);
  const materials = list.map(info => {
    const see = info.glass || info.opacity < 1;
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(...info.color, THREE.SRGBColorSpace),
      map: info.map ? texture(info.map) : null,
      envMap,
      envMapIntensity: info.glass ? 1 : paint.env,
      roughness: info.glass ? 0.05 : paint.roughness,
      metalness: info.glass ? 0.6 : 0.05,
      side: THREE.DoubleSide,
      transparent: see,
      opacity: info.glass ? 0.16 : info.opacity,
      depthWrite: !see,
      // Cut-out parts of textures, without sorting trouble.
      alphaTest: info.map && !see ? 0.4 : 0,
    });
    return m;
  });
  const parts = new Map<string, { node: THREE.Object3D; axis: THREE.Vector3; home: THREE.Vector3 }>();
  gltf.scene.traverse(o => {
    if (o instanceof THREE.Mesh) {
      o.material = materials[Number((o.material as THREE.Material).name)];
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
  return { group: gltf.scene, parts, turn };
}

type Loaded = Awaited<ReturnType<typeof load>>;

/** Red and green wingtips, a white tail light and a flashing beacon. */
function lamps(group: THREE.Group, tip: [number, number, number], tail: [number, number, number], top: [number, number, number], size: number) {
  const lamp = (colour: string, at: [number, number, number], r = size) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshBasicMaterial({ color: colour }));
    mesh.position.set(...at);
    group.add(mesh);
    return mesh;
  };
  lamp('#ff2020', [-tip[0], tip[1], tip[2]]);
  lamp('#20ff50', tip);
  lamp('#ffffff', tail);
  return lamp('#ff3018', top, size * 1.3);
}

/** A live instrument face: part of a canvas shown on a flat shape in the cockpit. */
function face(geometry: THREE.BufferGeometry, map: THREE.Texture, at: [number, number, number]) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, toneMapped: false }));
  mesh.position.set(...at);
  return mesh;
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
  animate(m: Motion, inside: boolean): void;
  /** Call after the instrument canvas has been redrawn. */
  instruments(panel: HTMLCanvasElement): void;
  /** 0 by day to 1 at night: instruments turn down to their backlighting. */
  dim(dark: number): void;
  ready: boolean;
}

// Where the Cessna's gauges sit, in the order they are drawn: [column, row, x, y].
const GAUGES: [number, number, number, number][] = [
  [0, 0, -0.312, 0.129], [1, 0, -0.222, 0.129], [2, 0, -0.132, 0.13], [3, 0, -0.041, 0.131], [4, 0, -0.041, -0.077],
  [0, 1, -0.311, 0.029], [1, 1, -0.222, 0.029], [2, 1, -0.132, 0.028], [3, 1, -0.041, 0.027], [4, 1, -0.132, -0.09],
  [0, 2, -0.312, -0.079],
];

function cessna(envMap: THREE.Texture, onReady: () => void): Aircraft3D {
  const group = new THREE.Group(), cockpit = new THREE.Group();
  let outside: Loaded | undefined, inside: Loaded | undefined, spin = 0;
  const beacon = lamps(group, [5.62, 0.53, 0.14], [0, 0.98, 6.1], [0, 1.12, 5.5], 0.045);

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

  const aircraft: Aircraft3D = {
    group, cockpit, chase: [17, 4.2], eye: [-0.23, 0.265, 0.13], down: 0.2, ready: false,
    animate(m, within) {
      spin += (m.rpm / 60) * Math.PI * 2 * m.dt;
      beacon.visible = performance.now() % 1200 < 120;
      const model = within ? inside : outside;
      if (!model) return;
      model.turn('aileronL', m.aileron * 0.35);
      model.turn('aileronR', -m.aileron * 0.35);
      model.turn('elevator', m.elevator * 0.4);
      model.turn('rudder', m.rudder * 0.4);
      model.turn('flaps', m.flaps * 0.55);
      model.turn('propeller', spin % (Math.PI * 2));
      model.turn('disc', spin % (Math.PI * 2));
      // Blades blur into a disc once the engine is running.
      const fast = m.rpm > 450;
      const blades = model.parts.get('propeller'), disc = model.parts.get('disc');
      if (blades) blades.node.visible = !fast;
      if (disc) disc.node.visible = fast;
      const yoke = model.parts.get('yoke');
      if (yoke) {
        yoke.node.position.set(yoke.home.x, yoke.home.y, yoke.home.z - m.elevator * 0.05);
        yoke.node.quaternion.identity();
      }
    },
    instruments(canvas) {
      if (panel.image !== canvas) {
        panel.dispose();
        panel.image = canvas;
      }
      panel.needsUpdate = true;
    },
    dim(dark) {
      for (const m of faces) m.color.setRGB(1 - 0.45 * dark, 1 - 0.55 * dark, 1 - 0.68 * dark);
    },
  };

  void Promise.all([
    load('c172', envMap, { roughness: 0.3, env: 0.8 }),
    load('c172-cockpit', envMap, { roughness: 0.75, env: 0.35 }),
  ]).then(([a, b]) => {
    outside = a;
    inside = b;
    group.add(a.group);
    cockpit.add(b.group);
    // The spinning blades are only a faint blur.
    for (const model of [a, b]) {
      model.parts.get('disc')?.node.traverse(o => {
        if (!(o instanceof THREE.Mesh)) return;
        o.material = Object.assign((o.material as THREE.MeshStandardMaterial).clone(), { transparent: true, depthWrite: false, opacity: 0.45, alphaTest: 0 });
        o.castShadow = false;
      });
    }
    aircraft.ready = true;
    onReady();
  });
  return aircraft;
}

function jet(envMap: THREE.Texture, onReady: () => void): Aircraft3D {
  const group = new THREE.Group(), body = new THREE.Group(), cockpit = new THREE.Group();
  // The model's wheels are 3.29 m below its origin; the flight model's are 1.1 m.
  body.position.y = 2.19;
  group.add(body);
  let outside: Loaded | undefined, inside: Loaded | undefined, spin = 0;
  const beacon = lamps(body, [17.2, 0.9, 5.25], [0, 1.74, 22.4], [0, 2.2, 0], 0.11);

  // Primary flight and navigation displays for both pilots, from the two halves of the drawing.
  const screens = [0, 320].map(from => {
    const canvas = document.createElement('canvas');
    canvas.width = 448;
    canvas.height = 344;
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    return { from, g: canvas.getContext('2d')!, map };
  });
  const glass = new THREE.PlaneGeometry(0.29, 0.222);
  const faces = ([[-0.57, 0], [-0.23, 1], [0.21, 1], [0.55, 0]] as const).map(([x, which]) => {
    const screen = face(glass, screens[which].map, [x, -0.07, -0.728]);
    cockpit.add(screen);
    return screen.material;
  });

  const aircraft: Aircraft3D = {
    group, cockpit, chase: [62, 13], eye: [-0.5, 0.345, 0.02], down: 0.23, ready: false,
    animate(m, within) {
      spin += (m.rpm / 100) * 40 * m.dt;
      beacon.visible = performance.now() % 1200 < 120;
      if (within) {
        for (const id of ['yokeL', 'yokeR']) {
          const yoke = inside?.parts.get(id);
          if (!yoke) continue;
          yoke.node.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -m.aileron * 0.9);
          yoke.node.position.z = yoke.home.z - m.elevator * 0.07;
        }
        return;
      }
      if (!outside) return;
      const { turn, parts } = outside;
      turn('aileronL', m.aileron * 0.35);
      turn('aileronR', -m.aileron * 0.35);
      turn('elevator', m.elevator * 0.4);
      turn('rudder', m.rudder * 0.4);
      for (const id of ['flapL1', 'flapL2', 'flapR1', 'flapR2']) {
        const flap = parts.get(id);
        if (!flap) continue;
        turn(id, m.flaps * 0.65);
        // Flaps slide back as they come down.
        flap.node.position.set(flap.home.x, flap.home.y - m.flaps * 0.15, flap.home.z + m.flaps * 0.45);
      }
      turn('spoilerL', -m.speedbrake * 0.7);
      turn('spoilerR', -m.speedbrake * 0.7);
      turn('fanL', spin % (Math.PI * 2));
      turn('fanR', spin % (Math.PI * 2));
      const gear = parts.get('gear');
      if (gear) gear.node.visible = m.gear > 0.5;
    },
    instruments(canvas) {
      for (const s of screens) {
        s.g.fillStyle = '#0b0b0b';
        s.g.fillRect(0, 0, 448, 344);
        s.g.drawImage(canvas, s.from, 0, 320, 344, 64, 0, 320, 344);
        s.map.needsUpdate = true;
      }
    },
    dim(dark) {
      for (const m of faces) m.color.setScalar(1 - 0.3 * dark);
    },
  };

  void Promise.all([
    load('max', envMap, { roughness: 0.25, env: 0.9 }),
    load('max-cockpit', envMap, { roughness: 0.7, env: 0.4 }),
  ]).then(([a, b]) => {
    outside = a;
    inside = b;
    body.add(a.group);
    cockpit.add(b.group);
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
