import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Airport } from '../scene';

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

/** Asphalt with its markings, drawn along the canvas from the first runway end to the second. */
function paintRunway(lengthM: number, widthM: number, names: [string, string]) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 4096;
  const g = c.getContext('2d')!;
  const sx = c.width / widthM, sy = c.height / lengthM;
  g.fillStyle = '#45474a';
  g.fillRect(0, 0, c.width, c.height);
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 5000; i++) {
    const v = 55 + random() * 30;
    g.fillStyle = `rgba(${v},${v},${v + 3},0.5)`;
    g.fillRect(random() * c.width, random() * c.height, 2 + random() * 8, 1 + random() * 5);
  }
  /** A rectangle in metres: across from the centreline, along from the threshold. */
  const mark = (across: number, along: number, w: number, len: number) =>
    g.fillRect(c.width / 2 + across * sx - (w * sx) / 2, c.height - (along + len) * sy, w * sx, len * sy);
  names.forEach((name, end) => {
    g.save();
    if (end) { g.translate(c.width, c.height); g.rotate(Math.PI); }
    g.fillStyle = '#e4e4e0';
    // Threshold bars, number, touchdown zone and aiming points.
    for (let i = 1; i <= 5; i++) for (const s of [-1, 1]) mark(s * i * widthM * 0.08, 6, widthM * 0.04, 30);
    const digits = name.replace(/[LRCW]$/, ''), side = name.slice(digits.length).replace('W', '');
    const write = (text: string, along: number, tall: number) => {
      g.save();
      g.translate(c.width / 2, c.height - along * sy);
      g.scale(sx, sy);
      g.font = `bold ${tall}px sans-serif`;
      g.textAlign = 'center';
      g.scale(Math.min(1, (widthM * 0.6) / g.measureText(text).width), 1);
      g.fillText(text, 0, 0);
      g.restore();
    };
    if (side) write(side, 58, 20);
    write(digits, side ? 84 : 66, 24);
    for (const at of [150, 450]) for (const s of [-1, 1]) for (const k of [0, 1]) mark(s * (widthM * 0.18 + k * 3), at, 2, 22);
    for (const s of [-1, 1]) mark(s * widthM * 0.2, 300, widthM * 0.1, 45);
    g.restore();
  });
  g.fillStyle = '#e4e4e0';
  for (let at = 110; at < lengthM - 140; at += 60) mark(0, at, 0.9, 30);
  for (const s of [-1, 1]) mark(s * (widthM / 2 - 1.5), 0, 0.9, lengthM);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Runways with markings, edge and approach lighting, and a PAPI at each end of the long ones. */
export function createAirports(local: (p: LatLon) => THREE.Vector3, airports: Airport[]) {
  const group = new THREE.Group();
  const lamp = glow();
  const surfaces: THREE.MeshBasicMaterial[] = [];
  let papis: { at: THREE.Vector3; lamps: THREE.BufferAttribute }[] = [];
  let brightness = 1;
  /** Lamps keep a fixed size on screen, so they can be picked out from miles away. */
  const lampMaterial = new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, map: lamp, vertexColors: true, transparent: true, depthWrite: false });
  const papiMaterial = new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, map: lamp, vertexColors: true, transparent: true, depthWrite: false });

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
      if (child instanceof THREE.Mesh) {
        const material = mesh.material as THREE.MeshBasicMaterial;
        material.map?.dispose();
        material.dispose();
      }
    }
    group.clear();
    surfaces.length = 0;
    papis = [];
  }

  function shadeSurfaces() {
    surfaces.forEach(m => m.color.setScalar(Math.max(brightness, 0.2)));
    lampMaterial.size = brightness < 0.5 ? 7 : 4;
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

          const geometry = new THREE.BufferGeometry().setFromPoints([point(0, -width / 2, 0.4), point(0, width / 2, 0.4), point(length, -width / 2, 0.4), point(length, width / 2, 0.4)]);
          geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
          geometry.setIndex([0, 1, 2, 2, 1, 3]);
          const material = new THREE.MeshBasicMaterial({ map: paintRunway(length, width, [r.ends[0].id, r.ends[1].id]),
            side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
          surfaces.push(material);
          group.add(new THREE.Mesh(geometry, material));
          if (r.ends[0].id.endsWith('W')) continue; // Float plane water lane.

          const points: THREE.Vector3[] = [], colours: THREE.Color[] = [];
          const add = (p: THREE.Vector3, colour: string) => { points.push(p); colours.push(new THREE.Color(colour)); };
          for (let m = 0; m <= length; m += 60) for (const x of [-width / 2 - 2, width / 2 + 2]) add(point(m, x, 0.8), m > length - 600 ? '#ffc040' : '#fff4d8');
          for (let x = -width / 2; x <= width / 2; x += 3) {
            add(point(0, x, 0.8), '#30ff70');
            add(point(length, x, 0.8), '#ff3030');
          }
          if (width > 40) {
            // Approach lights lead in to the threshold.
            for (let m = 30; m <= 720; m += 30) for (const x of [-3, 0, 3]) add(point(-m, x, 1.5), '#ffffff');
            for (let x = -15; x <= 15; x += 3) add(point(-300, x, 1.5), '#ffffff');
          }
          lights(points, colours, lampMaterial);

          if (width < 30) continue;
          for (const [from, dir] of [[0, 1], [length, -1]]) {
            const side = -dir * (width / 2 + 15);
            const boxes = [0, 1, 2, 3].map(i => point(from + dir * 300, side - dir * i * 9, 1.2));
            const white = new THREE.Color('#fff');
            const g = lights(boxes, [white, white, white, white], papiMaterial);
            papis.push({ at: boxes[0], lamps: g.getAttribute('color') as THREE.BufferAttribute });
          }
        }
      }
      shadeSurfaces();
    },
    setBrightness(value: number) {
      brightness = value;
      shadeSurfaces();
    },
    /** Colours the PAPI lamps for where the eye is. */
    update(eye: THREE.Vector3) {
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
