import * as THREE from 'three';
import { bearingTrue, distanceNm, type LatLon } from './nav/geo';

const M_PER_NM = 1852, M_PER_FT = 0.3048;

export interface Airport {
  id: string; name: string; elevFt: number;
  runways: { id: string; widthFt: number; ends: (LatLon & { id: string })[] }[];
}

export function createScene(canvas: HTMLCanvasElement, airports: Airport[]) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9cc3e6');
  scene.fog = new THREE.Fog('#9cc3e6', 5000, 60000);
  const camera = new THREE.PerspectiveCamera(70, 1, 1, 100000);

  // Flat ground with a 500 m grid, so speed and height can be judged. Terrain comes later.
  const tile = document.createElement('canvas');
  tile.width = tile.height = 128;
  const t = tile.getContext('2d')!;
  t.fillStyle = '#55684a'; t.fillRect(0, 0, 128, 128);
  t.fillStyle = '#4b5d42'; t.fillRect(0, 0, 64, 64); t.fillRect(64, 64, 64, 64);
  const texture = new THREE.CanvasTexture(tile);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const SIZE = 200000, PERIOD = 1000;
  texture.repeat.set(SIZE / PERIOD, SIZE / PERIOD);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), new THREE.MeshBasicMaterial({ map: texture }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  // World axes in metres: x east, y up, z south, relative to the origin.
  let origin: LatLon = { lat: 64.815, lon: -147.856 };
  let groundFt = 439;
  const local = (p: LatLon) => {
    const d = distanceNm(origin, p) * M_PER_NM, b = (bearingTrue(origin, p) * Math.PI) / 180;
    return new THREE.Vector3(d * Math.sin(b), 0, -d * Math.cos(b));
  };

  const runways = new THREE.Group();
  scene.add(runways);
  const paint = new THREE.MeshBasicMaterial({ color: '#3b3d40' });
  const stripe = new THREE.MeshBasicMaterial({ color: '#e8e8e8' });
  function strip(a: THREE.Vector3, b: THREE.Vector3, width: number, y: number, material: THREE.Material) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, a.distanceTo(b)).rotateX(-Math.PI / 2), material);
    mesh.position.copy(a).lerp(b, 0.5).setY(y);
    mesh.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
    runways.add(mesh);
  }

  function setOrigin(at: LatLon, elevFt: number) {
    origin = { lat: at.lat, lon: at.lon };
    groundFt = elevFt;
    runways.clear();
    for (const ap of airports) {
      if (distanceNm(origin, ap.runways[0].ends[0]) > 40) continue;
      for (const r of ap.runways) {
        const [a, b] = r.ends.map(local);
        strip(a, b, r.widthFt * M_PER_FT, 0.3, paint);
        const along = b.clone().sub(a).normalize();
        for (let d = 60; d < a.distanceTo(b) - 60; d += 60) {
          strip(a.clone().addScaledVector(along, d), a.clone().addScaledVector(along, d + 30), 0.9, 0.5, stripe);
        }
      }
    }
  }

  function render(p: LatLon & { altFt: number; pitch: number; roll: number; headingTrue: number }, chase: boolean) {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (canvas.width !== w || canvas.height !== h) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // Raise the horizon so the instrument panel does not cover it.
      camera.setViewOffset(w, h, 0, h * 0.18, w, h);
    }
    const pos = local(p).setY(Math.max(1.5, (p.altFt - groundFt) * M_PER_FT));
    const rad = Math.PI / 180;
    camera.position.copy(pos);
    camera.rotation.set(p.pitch * rad, -p.headingTrue * rad, -p.roll * rad, 'YXZ');
    if (chase) {
      const h2 = p.headingTrue * rad;
      camera.position.add(new THREE.Vector3(-30 * Math.sin(h2), 8, 30 * Math.cos(h2)));
      camera.lookAt(pos);
    } else camera.position.y += 0.4;
    plane.position.copy(pos);
    plane.rotation.copy(new THREE.Euler(p.pitch * rad, -p.headingTrue * rad, -p.roll * rad, 'YXZ'));
    plane.visible = chase;
    ground.position.set(Math.round(pos.x / PERIOD) * PERIOD, 0, Math.round(pos.z / PERIOD) * PERIOD);
    renderer.render(scene, camera);
  }

  // Simple stand-in for the outside view.
  const plane = new THREE.Group();
  const white = new THREE.MeshBasicMaterial({ color: '#eee' });
  const box = (x: number, y: number, z: number, at: [number, number, number]) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x, y, z), white);
    m.position.set(...at);
    plane.add(m);
  };
  box(1.2, 1.4, 7, [0, 0, 0.5]); box(11, 0.15, 1.5, [0, 0.8, 0]); box(3.4, 0.1, 0.9, [0, 0.2, 3.6]); box(0.1, 1.5, 1, [0, 0.9, 3.6]);
  scene.add(plane);

  return { setOrigin, render };
}
