import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * The small fittings of the Cessna's cabin that its model leaves out or draws as plain slabs: seat belts with
 * buckles and anchors, the windscreen's pillars and header, map pockets, door pulls, sun visors, a dome light,
 * brake pads on the rudder pedals and the lettering beside the knobs. Everything is built from a few boxes and
 * ribbons, in the cockpit's own metres (x right, y up, -z forward), and shares a handful of materials.
 */
export interface CabinKit {
  /** A colour picture from models/tex, and a picture of numbers (a normal map). */
  texture(name: string): THREE.Texture;
  dataTexture(name: string): THREE.Texture;
  /** The first surface of the cabin a ray meets, in the cockpit group's own space. */
  cast(from: THREE.Vector3, to: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | undefined;
  /** What matte parts reflect: a dim room with bright windows. */
  probe: THREE.Texture;
  /** The Low tier leaves out normal maps. */
  low: boolean;
  /** Resolves when the cockpit fonts are in, so lettering can be drawn again with them. */
  fonts: Promise<unknown>;
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * A flat strip along a curve: `width` across, its face turned toward `face` (kept square to the curve), with texture coordinates
 * running 0 to 1 across and one unit every `repeat` metres along. Seen from both sides, so it needs no thickness.
 */
export function ribbon(curve: THREE.Curve<THREE.Vector3>, face: THREE.Vector3, width: number, segments = 24, repeat = 0.1, crown = 0): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  const length = curve.getLength();
  const tangent = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), n = new THREE.Vector3();
  // Across the strip: two edges, or with a crown five columns whose middle stands `crown` metres proud, so that the webbing is
  // rounded like a woven strap and shades smoothly across, not flat like a paper ribbon.
  const across = crown > 0 ? [-1, -0.5, 0, 0.5, 1] : [-1, 1], columns = across.length;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, p = curve.getPointAt(t);
    curve.getTangentAt(t, tangent);
    // The face direction, made square to the way the strip runs.
    up.copy(face).addScaledVector(tangent, -face.dot(tangent));
    if (up.lengthSq() < 1e-8) up.set(0, 1, 0).addScaledVector(tangent, -tangent.y);
    up.normalize();
    side.crossVectors(tangent, up).normalize();
    for (const s of across) {
      const lift = crown * (1 - s * s);
      position.push(p.x + (side.x * s * width) / 2 + up.x * lift, p.y + (side.y * s * width) / 2 + up.y * lift, p.z + (side.z * s * width) / 2 + up.z * lift);
      // The slope of the crown across the strip tips the shading toward the edges.
      n.copy(up).addScaledVector(side, crown > 0 ? (crown * 2 * s) / (width / 2) : 0).normalize();
      normal.push(n.x, n.y, n.z);
      uv.push((s + 1) / 2, (t * length) / repeat);
    }
    if (i < segments) {
      for (let c = 0; c < columns - 1; c++) {
        const a = i * columns + c, b = a + 1, d = a + columns, e = d + 1;
        index.push(a, b, d, b, e, d);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/** A box laid between two points, `across` wide in the direction nearest `face` and `thick` the other way. */
function beam(from: THREE.Vector3, to: THREE.Vector3, across: number, thick: number, material: THREE.Material, face = v3(0, 1, 0)) {
  const v = to.clone().sub(from), z = v.clone().normalize();
  const y = face.clone().addScaledVector(z, -face.dot(z));
  if (y.lengthSq() < 1e-8) y.set(0, 1, 0);
  y.normalize();
  const x = new THREE.Vector3().crossVectors(y, z).normalize();
  const mesh = new THREE.Mesh(tiledBox(across, thick, v.length()), material);
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.castShadow = false;
  return mesh;
}

/** A small picture drawn once, as a texture. */
function drawn(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d')!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/** Vinyl trim in the lining's colour: shared by the pillars, pockets and visors. */
function trimMaterial(kit: CabinKit, colour: string) {
  const m = new THREE.MeshStandardMaterial({ color: colour, map: kit.texture('cabin-vinyl.webp'), roughness: 0.62, metalness: 0, envMap: kit.probe, envMapIntensity: 0.3 });
  if (!kit.low) {
    m.normalMap = kit.dataTexture('cabin-vinyl-normal.webp');
    m.normalScale.setScalar(0.5);
  }
  return m;
}

/** A box whose texture coordinates are in metres over `texel` (one repeat of the grain picture), so that thin and long boxes show the same fine grain. */
function tiledBox(w: number, h: number, d: number, texel = 0.24) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.getAttribute('uv');
  const k = Math.max(w, h, d) / texel;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  return g;
}

/** An X-in-a-box stitch patch, drawn once. */
function stitchPatch() {
  return drawn(64, 64, g => {
    g.strokeStyle = 'rgba(214,208,190,0.95)';
    g.lineWidth = 3;
    g.setLineDash([5, 4]);
    g.strokeRect(8, 8, 48, 48);
    g.beginPath();
    g.moveTo(8, 8);
    g.lineTo(56, 56);
    g.moveTo(56, 8);
    g.lineTo(8, 56);
    g.stroke();
  });
}

/**
 * Lap belts and shoulder belts for both front seats (the pilot's is at x -0.23, the co-pilot's at 0.22). The webbing is a ribbon
 * along a curve that follows the seat: up the outer side of the cushion from its floor anchor, across the cushion to the buckle, and
 * the shoulder belt from the roof rail behind, over the seat-back and hanging down its front with its latch plate at the end.
 * The seat's own surfaces are found by casting rays, so the belts rest on the cloth instead of floating over it or sinking in.
 */
export function seatBelts(kit: CabinKit) {
  const g = new THREE.Group();
  const webbing = new THREE.MeshStandardMaterial({ color: '#3a3f4a', roughness: 0.92, metalness: 0, side: THREE.DoubleSide, envMap: kit.probe, envMapIntensity: 0.15 });
  webbing.map = kit.texture('cabin-webbing.webp');
  if (!kit.low) {
    webbing.normalMap = kit.dataTexture('cabin-webbing-normal.webp');
    webbing.normalScale.setScalar(0.8);
  }
  // Steel that reads as steel in a dim cabin: bright and only part metal, since what it could mirror is dark.
  const metal = new THREE.MeshStandardMaterial({ color: '#a9adb4', roughness: 0.38, metalness: 0.8, envMap: kit.probe, envMapIntensity: 0.75 });
  const dark = new THREE.MeshStandardMaterial({ color: '#1b1c20', roughness: 0.5, metalness: 0.3, envMap: kit.probe, envMapIntensity: 0.4 });
  const red = new THREE.MeshStandardMaterial({ color: '#b3231e', roughness: 0.45, metalness: 0, envMap: kit.probe, envMapIntensity: 0.3 });
  const stitching = new THREE.MeshBasicMaterial({ map: stitchPatch(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, color: '#9a9484' });

  const strap = (points: THREE.Vector3[], face: THREE.Vector3, width = 0.046, patches: number[] = [0.07]) => {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    const mesh = new THREE.Mesh(ribbon(curve, face, width, 36, 0.06, 0.0045), webbing);
    mesh.receiveShadow = true;
    g.add(mesh);
    // Box stitching where the webbing is sewn round its fitting (left out on Low).
    for (const t of kit.low ? [] : patches) {
      const at = curve.getPointAt(t), tangent = curve.getTangentAt(t);
      const patch = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.8, width * 0.8), stitching);
      const up = face.clone().addScaledVector(tangent, -face.dot(tangent)).normalize();
      const x = new THREE.Vector3().crossVectors(up, tangent).normalize();
      patch.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, tangent, up));
      patch.position.copy(at).addScaledVector(up, 0.0062); // on the crowned webbing's middle (4.5 mm proud)
      g.add(patch);
    }
    return curve;
  };

  /** A latch plate (with its slot) or a buckle (with a red button), lying along `direction` on a surface facing `up`. */
  const fitting = (kind: 'tongue' | 'buckle', at: THREE.Vector3, direction: THREE.Vector3, up: THREE.Vector3) => {
    const piece = new THREE.Group();
    // Rounded edges and a tilt on the steel, so that the fittings catch the light like cast and pressed metal, not like boxes.
    const soft = (w: number, h: number, d: number, radius: number) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, radius), metal);
    if (kind === 'tongue') {
      // A latch plate: a rounded steel tongue with its slot, and a turned-up grip where the webbing passes through.
      const plate = soft(0.044, 0.004, 0.068, 0.0018);
      const slot = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.0045, 0.008, 2, 0.0025), dark);
      slot.position.z = -0.01;
      const grip = soft(0.046, 0.0065, 0.013, 0.003);
      grip.position.z = 0.03;
      piece.add(plate, slot, grip);
    } else {
      // A steel buckle: a rounded body, a dark well with the red release button in it, and the steel bar the webbing loops round.
      const body = soft(0.038, 0.017, 0.06, 0.006);
      const well = new THREE.Mesh(new RoundedBoxGeometry(0.024, 0.004, 0.026, 2, 0.0018), dark);
      well.position.set(0, 0.0082, -0.008);
      const button = new THREE.Mesh(new RoundedBoxGeometry(0.018, 0.007, 0.018, 3, 0.003), red);
      button.position.set(0, 0.0105, -0.006);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.048, 12).rotateZ(Math.PI / 2), metal);
      bar.position.set(0, 0.0015, 0.036);
      piece.add(body, well, button, bar);
    }
    const z = direction.clone().addScaledVector(up, -direction.dot(up)).normalize();
    const x = new THREE.Vector3().crossVectors(up, z).normalize();
    piece.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up.clone().normalize(), z));
    piece.position.copy(at);
    piece.traverse(o => { (o as THREE.Mesh).castShadow = false; });
    g.add(piece);
  };

  /** A floor or frame anchor: a steel plate and a bolt head with the webbing looped through. */
  const anchor = (at: THREE.Vector3, normal: THREE.Vector3) => {
    if (kit.low) return;
    const plate = new THREE.Mesh(new RoundedBoxGeometry(0.04, 0.005, 0.032, 3, 0.0022), metal);
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, 0.006, 18), dark);
    bolt.position.y = 0.004;
    const part = new THREE.Group();
    part.add(plate, bolt);
    part.quaternion.setFromUnitVectors(v3(0, 1, 0), normal.clone().normalize());
    part.position.copy(at);
    g.add(part);
  };

  for (const cx of [-0.23, 0.22]) {
    const out = Math.sign(cx);
    // Where this seat's cushion top is, and where the front of its back is at a few heights.
    const top = kit.cast(v3(cx, 0.1, 0.12), v3(0, -1, 0))?.point.y ?? -0.385;
    const backZ = (y: number, side = 0.17) => (kit.cast(v3(cx + out * side, y, -0.05), v3(0, 0, 1))?.point.z ?? 0.27 + (y + 0.3) * 0.15) - 0.006;
    const lay = top + 0.004;
    // Lap belt, outer half: up the side of the cushion from its anchor and over its edge toward the buckle.
    const outer = [v3(cx + out * 0.225, top - 0.16, 0.33), v3(cx + out * 0.218, top - 0.04, 0.29), v3(cx + out * 0.19, lay + 0.003, 0.25), v3(cx + out * 0.11, lay, 0.19), v3(cx + out * 0.05, lay, 0.15)];
    const o = strap(outer, v3(out * 0.6, 1, 0.3), 0.046, [0.1]);
    anchor(outer[0].clone().add(v3(out * 0.004, -0.02, 0.0)), v3(out, 0, 0));
    // The latch plate rides on the end of that half.
    fitting('tongue', v3(cx + out * 0.035, lay + 0.0035, 0.135), o.getTangentAt(1), v3(0, 1, 0));
    // The inner half is shorter, ends in the buckle and lies the other way.
    const inner = [v3(cx - out * 0.225, top - 0.16, 0.33), v3(cx - out * 0.218, top - 0.04, 0.29), v3(cx - out * 0.19, lay + 0.003, 0.25), v3(cx - out * 0.1, lay, 0.185), v3(cx - out * 0.03, lay, 0.155)];
    const n = strap(inner, v3(-out * 0.6, 1, 0.3), 0.046, [0.1]);
    anchor(inner[0].clone().add(v3(-out * 0.004, -0.02, 0.0)), v3(-out, 0, 0));
    fitting('buckle', v3(cx - out * 0.005, lay + 0.011, 0.142), n.getTangentAt(1), v3(0, 1, 0));
    // Shoulder belt, stowed: from the roof rail behind the seat, down the back of the seat-back, ending in its latch plate. (Hung
    // in front of the seat it would cross the pilot's side window.)
    const wall = kit.cast(v3(cx + out * 0.2, 0.36, 0.52), v3(out, 0, 0))?.point.x ?? out * 0.5;
    const hang = [v3(wall - out * 0.012, 0.44, 0.5), v3(wall - out * 0.07, 0.28, 0.58), v3(cx + out * 0.17, 0.14, 0.585), v3(cx + out * 0.17, -0.02, 0.565), v3(cx + out * 0.17, -0.16, 0.56), v3(cx + out * 0.17, -0.2, 0.558)];
    strap(hang, v3(0, 0.1, 1), 0.05, [0.04, 0.9]);
    fitting('tongue', hang[5].clone().add(v3(0, -0.03, 0.004)), v3(0, -1, 0), v3(0, 0, 1));
    anchor(hang[0].clone().add(v3(out * 0.004, 0, -0.001)), v3(-out, 0, 0));
  }
  g.userData.noShadow = true;
  return g;
}


/** A rounded rectangle's outline in (depth, height), `height` tall and `depth` deep, its corners rounded to `radius`: the cross-section of a trim lip, with the outward normal of each point. */
export function headerProfile(height: number, depth: number, radius: number, cornerSteps = 5) {
  const points: { u: number; v: number; nu: number; nv: number }[] = [];
  const hu = depth / 2, hv = height / 2, r = Math.min(radius, hu, hv);
  // Counter-clockwise from the middle of the top edge; each corner a quarter circle about its own centre.
  const corners = [[hu - r, hv - r, 0], [-hu + r, hv - r, 1], [-hu + r, -hv + r, 2], [hu - r, -hv + r, 3]] as const;
  for (const [cu, cv, q] of corners) {
    for (let i = 0; i <= cornerSteps; i++) {
      const a = ((q + i / cornerSteps) * Math.PI) / 2;
      const nu = Math.cos(a), nv = Math.sin(a);
      points.push({ u: cu + r * nu, v: cv + r * nv, nu, nv });
    }
  }
  return points;
}

/**
 * Sweeps an outline (`headerProfile`: u toward the pilot, v up) along an arch running across the cabin from x -0.5 to 0.5, closed at the
 * ends. `drop` moves the outline's middle down from the arch and `back` toward the pilot. Normals are the outline's own, so it shades
 * as a moulded lip. Texture coordinates run in metres, 0.24 to a repeat, as on the other trim.
 */
export function sweepArch(arch: (x: number) => THREE.Vector3, profile: { u: number; v: number; nu: number; nv: number }[], steps: number, drop: number, back: number): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  const n = profile.length;
  let run = 0;
  for (let i = 0; i <= steps; i++) {
    const x = -0.5 + i / steps, at = arch(x);
    for (let k = 0; k < n; k++) {
      const p = profile[k];
      position.push(at.x, at.y + drop + p.v, at.z + back + p.u);
      normal.push(0, p.nv, p.nu);
      uv.push(x / 0.24, (run + k) / 0.24 * 0.02);
    }
    if (i < steps) {
      for (let k = 0; k < n; k++) {
        const a = i * n + k, b = i * n + ((k + 1) % n), c = a + n, d = b + n;
        index.push(a, c, b, b, c, d);
      }
    }
  }
  // Caps at the two ends, fanned from the first point.
  for (const [i, flip] of [[0, false], [steps, true]] as const) {
    for (let k = 1; k < n - 1; k++) {
      const a = i * n, b = i * n + k, c = i * n + k + 1;
      if (flip) index.push(a, c, b); else index.push(a, b, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/**
 * The windscreen's frame, which the cockpit model lacks: an A-pillar each side leaning back from the glareshield to the roof,
 * and a header across the top, in the cabin's vinyl. Placed to follow the glass of the exterior model (its front pane runs from
 * y 0.19, z -0.62 up to y 0.53, z -0.18). They are what frames the forward view from the pilot's seat.
 */
export function windscreenFrame(kit: CabinKit) {
  const g = new THREE.Group();
  const trim = trimMaterial(kit, '#b7ab93');
  // The header's underside faces down, away from the sky's light: a little self-light (dimmed after dark by `userData.lit`) keeps it the headliner's colour, not a black bar.
  trim.emissive.set('#b7ab93');
  trim.emissiveMap = trim.map;
  trim.emissiveIntensity = 0.32;
  const seal = new THREE.MeshStandardMaterial({ color: '#16171a', roughness: 0.85, metalness: 0 });
  for (const side of [-1, 1]) {
    // The pillar leans back and in a little as it rises; its inner face is toward the pilot.
    const foot = v3(side * 0.505, 0.2, -0.6), head = v3(side * 0.498, 0.53, -0.19);
    const pillar = beam(foot.clone().add(v3(-side * 0.024, 0, 0.018)), head.clone().add(v3(-side * 0.024, 0, 0.018)), 0.058, 0.03, trim, v3(-side, 0, 0.55));
    // A thin dark rubber seal where the glass meets it.
    const rubber = beam(foot.clone().add(v3(-side * 0.0, 0, 0.002)), head.clone().add(v3(-side * 0.0, 0, 0.002)), 0.012, 0.014, seal, v3(-side, 0, 0.55));
    g.add(pillar, rubber);
  }
  // The header: a curved headliner trim from pillar top to pillar top, with thickness (a rounded lip, not a flat bar) and a lit lower edge.
  const arch = (x: number) => v3(x, 0.369 + 0.022 * (1 - (x / 0.5) ** 2), -0.19 + 0.012 * (x / 0.5) ** 2);
  const lip = headerProfile(0.088, 0.034, 0.013);
  const trimGeometry = sweepArch(arch, lip, 28, 0, 0.02);
  g.add(new THREE.Mesh(trimGeometry, trim));
  // The lower edge: a narrow strip along the bottom of the lip that catches the light from the windscreen by day and the lamp at night.
  const edge = new THREE.MeshStandardMaterial({ color: '#d9cfb8', emissive: '#ffe6c0', emissiveIntensity: 0.5, roughness: 0.6, metalness: 0, envMap: kit.probe, envMapIntensity: 0.2 });
  const strip = headerProfile(0.0075, 0.0055, 0.0025);
  g.add(new THREE.Mesh(sweepArch(arch, strip, 28, -0.0455, 0.02), edge));
  g.userData.noShadow = true;
  g.userData.lit = trim;
  g.userData.edge = edge;
  return g;
}

/**
 * Map pockets on the lower doors, a pull strap on each door, sun visors over the windscreen and a dome light.
 * The doors' own inner faces are found with rays, so each fitting sits on the panel.
 */
export function cabinFittings(kit: CabinKit) {
  const g = new THREE.Group();
  const vinyl = trimMaterial(kit, '#9a8a6f');
  const strapMaterial = trimMaterial(kit, '#2a2724');
  const metal = new THREE.MeshStandardMaterial({ color: '#a5a8ae', roughness: 0.35, metalness: 0.9, envMap: kit.probe, envMapIntensity: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: '#141416', roughness: 0.8, metalness: 0 });
  const lens = new THREE.MeshStandardMaterial({ color: '#d7d3c4', roughness: 0.4, metalness: 0, emissive: '#fff1d0', emissiveIntensity: 0 });

  for (const side of [-1, 1]) {
    /** The door panel's face at a height and a place along the cabin, and the way it faces. */
    const wall = (y: number, z: number) => kit.cast(v3(0, y, z), v3(side, 0, 0));
    // A map pocket under the arm rest: an open bag of vinyl on a stiff frame.
    const hit = wall(-0.455, 0.12);
    if (hit) {
      const pocket = new THREE.Group();
      const body = new THREE.Mesh(tiledBox(0.028, 0.115, 0.27), vinyl);
      body.position.set(-side * 0.014, 0, 0);
      const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.255, 0.02).rotateY(-side * Math.PI / 2), dark);
      mouth.position.set(-side * 0.0285, 0.0525, 0);
      const rim = new THREE.Mesh(tiledBox(0.032, 0.008, 0.276), strapMaterial);
      rim.position.set(-side * 0.0145, 0.0575, 0);
      pocket.add(body, mouth, rim);
      pocket.position.copy(hit.point);
      pocket.position.x = hit.point.x - side * 0.002;
      pocket.scale.x = -1;
      pocket.position.z = 0.12;
      g.add(pocket);
    }
    // A pull strap: a loop of black webbing on two screws, ahead of the door's own arm-rest slot.
    const pullAt = wall(-0.05, 0.1);
    if (pullAt) {
      const x = pullAt.point.x - side * 0.003, inward = -side;
      const loop = new THREE.CatmullRomCurve3([v3(x, -0.03, 0.02), v3(x + inward * 0.03, -0.035, 0.045), v3(x + inward * 0.032, -0.045, 0.1), v3(x + inward * 0.03, -0.05, 0.155), v3(x, -0.052, 0.18)], false, 'centripetal');
      const pull = new THREE.Mesh(ribbon(loop, v3(0, 1, 0), 0.028, 18, 0.05), strapMaterial);
      pull.material = new THREE.MeshStandardMaterial({ color: '#25232a', roughness: 0.85, side: THREE.DoubleSide });
      g.add(pull);
      for (const z of [0.02, 0.18]) {
        const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.004, 10).rotateZ(Math.PI / 2), metal);
        screw.position.set(x - inward * 0.0, z === 0.02 ? -0.03 : -0.052, z);
        g.add(screw);
      }
    }
  }

  // Sun visors: a padded vinyl panel on the header at each side, stitched round its edge, folded up against the roof.
  const stitch = drawn(128, 80, c => {
    c.fillStyle = 'rgba(0,0,0,0)';
    c.clearRect(0, 0, 128, 80);
    c.strokeStyle = 'rgba(30,26,20,0.75)';
    c.lineWidth = 2;
    c.setLineDash([6, 4]);
    c.strokeRect(8, 8, 112, 64);
  });
  const stitched = new THREE.MeshBasicMaterial({ map: stitch, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const side of [-1, 1]) {
    const visor = new THREE.Group();
    const pad = new THREE.Mesh(tiledBox(0.26, 0.012, 0.17), vinyl);
    const under = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.17).rotateX(Math.PI / 2), stitched);
    under.position.y = -0.0075;
    // The pivot rod along the header, and the clip at the other end.
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.12, 8).rotateZ(Math.PI / 2), metal);
    rod.position.set(-side * 0.04, 0.012, -0.1);
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.012, 0.022), dark);
    clip.position.set(side * 0.13, 0.012, 0.05);
    visor.add(pad, under, rod, clip);
    // The headliner sags toward its edges (see `headliner`): tilt the visor to lie on it.
    const x = side * 0.27;
    const roofY = 0.545 - 0.1 * ((2 * x) / 1.04) ** 2;
    visor.position.set(x, roofY - 0.012, -0.115);
    visor.rotation.z = side * -0.2;
    g.add(visor);
  }

  // The dome light over the middle of the cabin: an oval lens in a plastic bezel, dark unless switched on.
  const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.062, 0.008, 24), dark);
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.006, 24), lens);
  bezel.scale.z = lamp.scale.z = 1.5;
  bezel.position.set(0, 0.541, 0.66);
  lamp.position.set(0, 0.5375, 0.66);
  g.add(bezel, lamp);
  g.userData.noShadow = true;
  return { group: g, domeLight: lens };
}

/**
 * Brake pads on the rudder pedals' toe plates, with the master-cylinder rods behind them, as children of the pedal parts so
 * that they slide with the rudder. `parts` holds the two pedal nodes (`anim31`, `anim32`); each carries two pedals.
 */
export function pedalFittings(kit: CabinKit, pedals: THREE.Object3D[]) {
  const rubber = new THREE.MeshStandardMaterial({ color: '#17171a', roughness: 0.9, metalness: 0, envMapIntensity: 0 });
  const steel = new THREE.MeshStandardMaterial({ color: '#7d8087', roughness: 0.4, metalness: 0.9, envMap: kit.probe, envMapIntensity: 0.6 });
  // Each pedal plate: its middle in x, as read from the model.
  const centres: Record<string, number[]> = { anim31: [-0.328, 0.152], anim32: [-0.153, 0.327] };
  for (const node of pedals) {
    for (const x of centres[node.name] ?? []) {
      // The plate's face, found by a ray from the pilot's side: the pad sits on it and leans with it.
      const hit = kit.cast(v3(x, -0.555, -0.46), v3(0, 0, -1));
      const normal = hit?.normal.clone() ?? v3(0, 0.25, 1);
      if (normal.z < 0) normal.negate();
      normal.normalize();
      const z = hit?.point.z ?? -0.52;
      // The rudder pedal's rubber: a flat black pad over the face of the plate, with fine ribs across it (one mesh, one draw call).
      const parts = [new THREE.BoxGeometry(0.104, 0.09, 0.007)];
      for (let i = -5; i <= 5; i++) parts.push(new THREE.BoxGeometry(0.098, 0.0032, 0.0042).translate(0, i * 0.0078, 0.0052));
      const pad = new THREE.Mesh(mergeGeometries(parts)!, rubber);
      pad.quaternion.setFromUnitVectors(v3(0, 0, 1), normal);
      pad.position.set(x, -0.567, z).addScaledVector(normal, 0.0045);
      node.add(pad);
      // The toe brake on top of it: a smaller rubber pad on a hinge bar along the plate's top edge, tilted back toward the pilot,
      // on two short arms. It moves with the rudder pedal it belongs to.
      const hingeY = -0.506, lean = 0.6;
      const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.0058, 0.0058, 0.11, 10).rotateZ(Math.PI / 2), steel);
      hinge.position.set(x, hingeY, z - 0.004);
      const brakeParts = [new THREE.BoxGeometry(0.096, 0.046, 0.009)];
      for (let i = -3; i <= 3; i++) brakeParts.push(new THREE.BoxGeometry(0.09, 0.0032, 0.004).translate(0, i * 0.0062, 0.0062));
      const brake = new THREE.Mesh(mergeGeometries(brakeParts)!, rubber);
      brake.rotation.x = -lean;
      brake.position.set(x, hingeY + 0.023 * Math.cos(lean) + 0.002, z - 0.004 - 0.023 * Math.sin(lean) + 0.004);
      node.add(hinge, brake);
      for (const dx of [-0.036, 0.036]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.02, 0.008), steel);
        arm.position.set(x + dx, hingeY + 0.006, z - 0.004);
        node.add(arm);
      }
      // The master cylinder's rod: from the plate's back, forward through the firewall.
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.16, 8).rotateX(Math.PI / 2), steel);
      rod.position.set(x, -0.585, -0.63);
      const clevis = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.018, 0.02), steel);
      clevis.position.set(x, -0.585, -0.575);
      node.add(rod, clevis);
    }
  }
}

/** One piece of lettering: its text, where on the panel it goes (its middle, in metres), its size, and the way it faces. */
export interface Label { text: string; at: [number, number, number]; width: number; height: number; facing?: 'front' | 'left' | 'top'; size?: number }

/**
 * Engraved lettering beside the knobs: all drawn on one small sheet and placed on flat planes (one mesh, one draw), redrawn when
 * the cockpit fonts arrive. Light grey on dark, like the placards of the real panel.
 */
export function lettering(kit: CabinKit, labels: Label[]) {
  const group = new THREE.Group();
  const cell = { w: 256, h: 40 };
  const canvas = document.createElement('canvas');
  canvas.width = cell.w * 2;
  canvas.height = cell.h * Math.ceil(labels.length / 2);
  const g = canvas.getContext('2d')!, map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  const draw = () => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#ece6d6';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    labels.forEach((label, i) => {
      g.font = `700 ${label.size ?? 26}px "B612", "DejaVu Sans", sans-serif`;
      g.fillText(label.text, (i % 2) * cell.w + cell.w / 2, Math.floor(i / 2) * cell.h + cell.h / 2, cell.w - 8);
    });
    map.needsUpdate = true;
  };
  draw();
  void kit.fonts.then(draw);
  const material = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, color: '#a8a392' });
  const position: number[] = [], uv: number[] = [], index: number[] = [];
  const rows = Math.ceil(labels.length / 2);
  labels.forEach((label, i) => {
    const [x, y, z] = label.at, w = label.width / 2, h = label.height / 2;
    const [a, b, c, d] = label.facing === 'left' ? [[x, y - h, z + w], [x, y - h, z - w], [x, y + h, z - w], [x, y + h, z + w]]
      : label.facing === 'top' ? [[x - w, y, z + h], [x + w, y, z + h], [x + w, y, z - h], [x - w, y, z - h]]
        : [[x - w, y - h, z], [x + w, y - h, z], [x + w, y + h, z], [x - w, y + h, z]];
    const u0 = (i % 2) / 2, u1 = u0 + 0.5, v1 = 1 - Math.floor(i / 2) / rows, v0 = v1 - 1 / rows;
    const k = position.length / 3;
    position.push(...a, ...b, ...c, ...d);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  });
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  shape.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  shape.setIndex(index);
  const mesh = new THREE.Mesh(shape, material);
  mesh.renderOrder = 1;
  group.add(mesh);
  group.userData.noShadow = true;
  return { group, material };
}

/**
 * The fuel selector, at the foot of the pedestal: a black lever on a steel hub, turned to BOTH, over the model's own detent plate (its four stop blocks and the engraved
 * BOTH, LEFT, RIGHT, OFF placard drawn over it). It stands in for the model's flat cross-shaped handle, which is cut out. The
 * plate's middle is at (0, -0.6305, -0.243).
 */
export function fuelSelector(kit: CabinKit, setting: 'both' | 'left' | 'right' | 'off' = 'both') {
  const g = new THREE.Group();
  const lever = new THREE.MeshStandardMaterial({ color: '#17171a', roughness: 0.42, metalness: 0.25, envMap: kit.probe, envMapIntensity: 0.5 });
  const steel = new THREE.MeshStandardMaterial({ color: '#9a9da3', roughness: 0.3, metalness: 0.95, envMap: kit.probe, envMapIntensity: 0.8 });
  const y = -0.6305, centre = v3(0, y, -0.243);
  g.position.copy(centre);
  // The lever: a tapered arm from the hub, with a raised finger grip at the tip, turned to point at the setting.
  const arm = new THREE.Group();
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.017, 0.013, 20), steel);
  hub.position.y = 0.0095;
  const screwHead = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.003, 10), lever);
  screwHead.position.y = 0.0175;
  const taper = new THREE.Shape();
  taper.moveTo(-0.011, 0);
  taper.lineTo(0.011, 0);
  taper.lineTo(0.0065, -0.052);
  taper.lineTo(-0.0065, -0.052);
  taper.closePath();
  const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(taper, { depth: 0.007, bevelEnabled: true, bevelSize: 0.0012, bevelThickness: 0.0012, bevelSegments: 1 }).rotateX(Math.PI / 2), lever);
  blade.position.y = 0.0135;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.012, 0.014), lever);
  grip.position.set(0, 0.015, -0.047);
  arm.add(blade, hub, screwHead, grip);
  // Forward (-z) is BOTH; a quarter turn to each side is LEFT and RIGHT, toward the pilot OFF.
  arm.rotation.y = { both: 0, right: -Math.PI / 2, off: Math.PI, left: Math.PI / 2 }[setting];
  g.add(arm);
  g.traverse(o => { (o as THREE.Mesh).castShadow = false; });
  g.userData.noShadow = true;
  return g;
}

/** A box with softly rounded edges and texture coordinates in metres over `texel`, for cushions. */
function cushion(w: number, h: number, d: number, radius: number, texel = 0.09) {
  const g = new RoundedBoxGeometry(w, h, d, 3, radius), uv = g.getAttribute('uv');
  const k = Math.max(w, h, d) / texel;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  return g;
}

/**
 * What the model's front seats lack: a padded headrest on top of each seat back, and two rolled bolsters up the
 * edges of each back, in the seats' own tweed. They follow the lean of the back, found by casting rays at it, so that they sit on it
 * wherever the model puts it.
 */
export function seatDetails(kit: CabinKit) {
  const g = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color: '#b9a57f', map: kit.texture('cabin-tweed.webp'), roughness: 0.95, metalness: 0, envMap: kit.probe, envMapIntensity: 0.12 });
  if (!kit.low) {
    cloth.normalMap = kit.dataTexture('cabin-tweed-normal.webp');
    cloth.normalScale.setScalar(1);
  }
  for (const cx of [-0.235, 0.22]) {
    // The front face of the seat back near its top, and the lean of the back from two heights.
    const high = kit.cast(v3(cx, 0.09, -0.05), v3(0, 0, 1)), low = kit.cast(v3(cx, -0.3, -0.05), v3(0, 0, 1));
    if (!high || !low) continue;
    const lean = Math.atan2(high.point.z - low.point.z, high.point.y - low.point.y);
    const up = v3(0, Math.cos(lean), Math.sin(lean)), toward = v3(0, Math.sin(lean), -Math.cos(lean));
    // `at(s, t)`: s up the back from the cast point on its face, t out of the face toward the pilot, at x.
    const at = (x: number, s: number, t = 0) => v3(x, high.point.y, high.point.z).addScaledVector(up, s).addScaledVector(toward, t);
    const orient = (o: THREE.Object3D) => o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(v3(1, 0, 0), up, toward.clone().negate()));
    // The headrest: a padded block with a slightly dished face, sitting on the back's top.
    const pad = new THREE.Mesh(cushion(0.2, 0.19, 0.07, 0.024), cloth);
    orient(pad);
    pad.position.copy(at(cx, 0.135, -0.03));
    g.add(pad);
    // (No steel posts: the model's seat back is a thin shell, and posts set into it stood out of its face as grey spikes. The pad sits on the top of the back.)
    // Bolsters: a rolled edge each side of the back, from the seat to the shoulders.
    for (const dx of [-0.145, 0.145]) {
      const roll = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.42, 4, 12), cloth);
      orient(roll);
      roll.position.copy(at(cx + dx, -0.3, 0.001));
      g.add(roll);
    }
  }
  g.traverse(o => { (o as THREE.Mesh).castShadow = false; });
  g.userData.noShadow = true;
  return g;
}

/**
 * The trim wheel, made to read as a wheel: the model's own is a thin (11 mm) ribbon of rim in a 19 mm slot of the pedestal, so that only
 * its edge shows from the seat. It gets a thicker rubber tyre with knurled ribs all round (they turn with it), a yellow take-off stripe and
 * five white marks at 60-degree steps, so that the turning wheel always shows some marks above the pedestal. With no trim the stripe is
 * on the part of the rim that shows above the pedestal's top (about 72 degrees round from the top toward the pilot), near the model's
 * trim indicator (see `trimPointer`). The wheel is the model's `anim15`: 0.0878 m in radius about (x -0.0425, y -0.447, z -0.406); the
 * pedestal's top is at y -0.43 and the panel's face at z -0.369, so the rear arc of the rim shows, from 25 to 80 degrees round.
 */
export function trimWheelIndex(kit: CabinKit, wheel: THREE.Object3D) {
  const radius = 0.0878, centre = v3(-0.0425, -0.447, -0.406), wide = 0.017;
  const rubber = new THREE.MeshStandardMaterial({ color: '#2b2b30', roughness: 0.7, metalness: 0, envMap: kit.probe, envMapIntensity: 0.25 });
  const stripe = new THREE.MeshStandardMaterial({ color: '#e0b21c', roughness: 0.55, metalness: 0, envMap: kit.probe, envMapIntensity: 0.3 });
  const pointer = new THREE.MeshStandardMaterial({ color: '#ece9df', roughness: 0.5, metalness: 0, envMap: kit.probe, envMapIntensity: 0.3 });
  // The tyre: a cylinder about the wheel's axis (x) a little wider than the model's rim, and a ring of ribs across it.
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(radius - 0.001, radius - 0.001, wide, kit.low ? 32 : 64).rotateZ(Math.PI / 2), rubber);
  tyre.position.copy(centre);
  wheel.add(tyre);
  if (!kit.low) {
    const ribs = [], count = 48;
    for (let k = 0; k < count; k++) {
      const angle = (k / count) * Math.PI * 2, rib = new THREE.BoxGeometry(wide, 0.0035, 0.0042);
      rib.rotateX(angle);
      rib.translate(0, Math.cos(angle) * (radius + 0.0004), Math.sin(angle) * (radius + 0.0004));
      ribs.push(rib);
    }
    const knurl = new THREE.Mesh(mergeGeometries(ribs)!, rubber);
    knurl.position.copy(centre);
    wheel.add(knurl);
  }
  // A mark on the rim: `angle` from straight up (0) toward the pilot (+z, a quarter turn), `w` across and `length` round the rim.
  const around = (angle: number, w: number, length: number, material: THREE.Material) => {
    const block = new THREE.Mesh(new THREE.BoxGeometry(w, 0.0036, length), material);
    block.position.set(centre.x, centre.y + (radius + 0.0012) * Math.cos(angle), centre.z + (radius + 0.0012) * Math.sin(angle));
    block.rotation.x = angle;
    wheel.add(block);
  };
  const neutral = 1.25;
  around(neutral, wide - 0.003, 0.02, stripe);
  for (const dx of [-wide / 2 + 0.001, wide / 2 - 0.001]) {
    const flank = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.0036, 0.02), stripe);
    flank.position.set(centre.x + dx, centre.y + (radius + 0.0012) * Math.cos(neutral), centre.z + (radius + 0.0012) * Math.sin(neutral));
    flank.rotation.x = neutral;
    wheel.add(flank);
  }
  for (let k = 1; k < 6; k++) around(neutral + (k * Math.PI) / 3, wide - 0.006, 0.008, pointer);
  wheel.userData.neutral = neutral;
  return wheel;
}

/**
 * The model's own trim indicator is a 8 mm by 4 mm tab on a short scale beside the wheel (x -0.067), turning about the wheel's centre with the
 * trim, and dark: all but invisible. This puts a larger white tab with an orange tip over it, as a child of the tab's node (`anim12`), so that
 * it moves with it.
 */
export function trimPointer(kit: CabinKit, tab: THREE.Object3D) {
  const white = new THREE.MeshStandardMaterial({ color: '#f1ecdf', roughness: 0.5, metalness: 0, envMap: kit.probe, envMapIntensity: 0.3 });
  const orange = new THREE.MeshStandardMaterial({ color: '#e2661c', roughness: 0.5, metalness: 0, envMap: kit.probe, envMapIntensity: 0.3 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.016, 0.0065, 0.0032, 1, 0.0008), white);
  body.position.set(-0.0668, -0.437, -0.3338);
  const tip = new THREE.Mesh(new THREE.BoxGeometry(0.0048, 0.0065, 0.0034), orange);
  tip.position.set(-0.0668 + 0.0056, -0.437, -0.3338);
  tab.add(body, tip);
  return tab;
}

let blobPicture: THREE.Texture | undefined;
/** A soft round shadow, black with an alpha that falls smoothly from the middle to nothing at the rim (computed, so it needs no canvas). */
function blob() {
  if (blobPicture) return blobPicture;
  const n = 64, data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot((x + 0.5) / n * 2 - 1, (y + 0.5) / n * 2 - 1);
    // A Gaussian fall-off, taken to exactly nothing at the rim so that no ring shows.
    const a = Math.max(0, Math.exp(-r * r * 3.2) - Math.exp(-3.2)) / (1 - Math.exp(-3.2));
    data[(y * n + x) * 4 + 3] = Math.round((r >= 1 ? 0 : a) * 255);
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  blobPicture = t;
  return t;
}

/** Where the contact shadows lie: the middle and size on the floor (metres) and how dark at the middle. */
export const FLOOR_SHADES: { x: number; z: number; w: number; d: number; dark: number; /** Left out on Low. */ minor?: boolean }[] = [
  // Under each front seat: the cushion shuts out the light on every side.
  { x: -0.235, z: 0.3, w: 0.62, d: 0.92, dark: 0.55 },
  { x: 0.22, z: 0.3, w: 0.62, d: 0.92, dark: 0.55 },
  // The foot of the pedestal and the fuel selector's well.
  { x: 0.01, z: -0.27, w: 0.4, d: 0.52, dark: 0.5 },
  // Between the seats, under the console's aft end.
  { x: -0.01, z: 0.05, w: 0.22, d: 0.5, dark: 0.35, minor: true },
  // The footwells under the panel, and along the sills.
  { x: 0, z: -0.52, w: 1.0, d: 0.3, dark: 0.42 },
  { x: -0.5, z: 0.2, w: 0.2, d: 1.5, dark: 0.3, minor: true },
  { x: 0.5, z: 0.2, w: 0.2, d: 1.5, dark: 0.3, minor: true },
];

/**
 * Soft contact shadows on the carpet, which the model leaves evenly lit where a real cabin is dark under the seats and at the
 * foot of the pedestal: a few flat black blobs, each laid along the floor's slope (found by two rays). No lights, one texture.
 * They are made for the eye inside the cabin (not drawn from outside).
 */
export function floorShade(kit: CabinKit) {
  const g = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ map: blob(), color: '#000000', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false });
  // The carpet's height at a place: found by a ray down from just above it, else the plane that best fits the model's floor.
  const floorAt = (x: number, z: number) => kit.cast(v3(x, -0.6, z), v3(0, -1, 0))?.point.y ?? -0.68 - 0.0153 * z + 0.002 * x;
  for (const shade of FLOOR_SHADES) {
    if (kit.low && shade.minor) continue;
    const front = floorAt(shade.x, shade.z - shade.d / 2), back = floorAt(shade.x, shade.z + shade.d / 2), mid = floorAt(shade.x, shade.z);
    const slope = Math.atan2(back - front, shade.d);
    const m = material.clone();
    m.opacity = shade.dark;
    const blobMesh = new THREE.Mesh(new THREE.PlaneGeometry(shade.w, shade.d).rotateX(-Math.PI / 2), m);
    blobMesh.rotation.x = -slope;
    blobMesh.position.set(shade.x, Math.max(front, back, mid) + 0.006, shade.z);
    blobMesh.renderOrder = 1;
    g.add(blobMesh);
  }
  g.userData.noShadow = true;
  return g;
}

/** Where the fuel fillers are on the wing tops, across the aircraft (x) and fore and aft (z), in the outside model's metres. */
export const FUEL_FILLERS: [number, number][] = [[-0.8, 0.21], [0.8, 0.21]];

/**
 * A metal ring and cap at each fuel filler on the wing top, in place of the dark recess the model leaves (it reads as a hole): a
 * polished steel ring, a slightly dished cap a little lower with its flush lever, sitting at the height of the wing around it.
 * `surface(x, z)` gives the wing top's height there (or undefined where the wing cannot be found, when that filler is left out).
 */
export function fuelFillers(surface: (x: number, z: number) => number | undefined, low = false) {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: '#b4b7bd', roughness: 0.32, metalness: 0.85, envMapIntensity: 0.5 });
  const cap = new THREE.MeshStandardMaterial({ color: '#8d9097', roughness: 0.5, metalness: 0.7, envMapIntensity: 0.3 });
  const lever = new THREE.MeshStandardMaterial({ color: '#3a3b3f', roughness: 0.6, metalness: 0.4 });
  const sides = low ? 16 : 32;
  for (const [x, z] of FUEL_FILLERS) {
    // The wing's height round the filler, not at it (the model's recess is there): the mean of four places on the rim.
    const around = [[0.055, 0], [-0.055, 0], [0, 0.055], [0, -0.055]].map(([dx, dz]) => surface(x + dx, z + dz));
    if (around.some(y => y === undefined)) continue;
    const y = (around as number[]).reduce((a, b) => a + b, 0) / 4;
    const filler = new THREE.Group();
    filler.position.set(x, y, z);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.039, 0.0045, 8, sides).rotateX(Math.PI / 2), steel);
    const plug = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.037, 0.003, sides), cap);
    plug.position.y = 0.0005;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.0016, 0.009), lever);
    slot.position.y = 0.0032;
    filler.add(ring, plug, slot);
    filler.traverse(o => { (o as THREE.Mesh).castShadow = false; });
    g.add(filler);
  }
  g.userData.noShadow = true;
  return g;
}
