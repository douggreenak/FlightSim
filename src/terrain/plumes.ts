import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';

/** Chimneys that stand out in the cold: name, place, and height of the stack in metres. */
const STACKS: { name: string; at: LatLon; height: number; size: number }[] = [
  { name: 'Aurora Energy, downtown Fairbanks', at: { lat: 64.8475, lon: -147.7353 }, height: 46, size: 1 },
  { name: 'UAF power plant', at: { lat: 64.8547, lon: -147.8223 }, height: 40, size: 0.8 },
  { name: 'North Pole refinery and power plant', at: { lat: 64.7355, lon: -147.349 }, height: 45, size: 0.9 },
  { name: 'Eielson heat and power plant', at: { lat: 64.6739, lon: -147.0779 }, height: 40, size: 0.8 },
  { name: 'Healy power plant', at: { lat: 63.8535, lon: -148.9515 }, height: 60, size: 1.1 },
];

const PUFFS = 70, LIFE_S = 45, SHOW_NM = 25;

/**
 * Where a puff of this age is, in metres east, up and south of its chimney.
 * It rises fast while warm, then drifts with the wind.
 */
export function puffAt(age: number, windFrom: number, windKts: number) {
  const to = ((windFrom + 180) * Math.PI) / 180, speed = windKts * 0.514;
  // Hot steam takes a few seconds to take up the wind's speed.
  const run = speed * (age - 4 * (1 - Math.exp(-age / 4)));
  return { x: Math.sin(to) * run, y: (110 / (1 + speed * 0.25)) * (1 - Math.exp(-age / 14)), z: -Math.cos(to) * run };
}

/** Steam rising from the power plants on cold days. */
export function createPlumes(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  let seed = 3;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // A lumpy cloud of soft blobs.
  for (let i = 0; i < 14; i++) {
    const x = 32 + (random() - 0.5) * 30, y = 32 + (random() - 0.5) * 30, r = 8 + random() * 10;
    const soft = g.createRadialGradient(x, y, 0, x, y, r);
    soft.addColorStop(0, 'rgba(255,255,255,0.5)');
    soft.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = soft;
    g.fillRect(0, 0, 64, 64);
  }
  const map = new THREE.CanvasTexture(c);

  const group = new THREE.Group();
  const stacks = STACKS.map(stack => {
    // All the puffs of one plume are one mesh of flat squares turned to the camera, so they cost one draw.
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(PUFFS * 12), 3).setUsage(THREE.DynamicDrawUsage);
    const colour = new THREE.BufferAttribute(new Float32Array(PUFFS * 16), 4).setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(PUFFS * 8), index: number[] = [];
    for (let i = 0; i < PUFFS; i++) {
      uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    geometry.setAttribute('position', position).setAttribute('color', colour).setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(index);
    const steam = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true, depthWrite: false }));
    steam.frustumCulled = false;
    const puffs = Array.from({ length: PUFFS }, () => ({ offset: random(), sway: (random() - 0.5) * 2, lift: (random() - 0.5) * 2, turn: random() * 6 }));
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.4, stack.height, 8).translate(0, stack.height / 2, 0),
      new THREE.MeshLambertMaterial({ color: '#8d8a86' }));
    const own = new THREE.Group().add(chimney, steam);
    own.visible = false;
    group.add(own);
    return { ...stack, own, puffs, position, colour, placed: false };
  });
  const right = new THREE.Vector3(), up = new THREE.Vector3(), across = new THREE.Vector3(), rise = new THREE.Vector3();
  let windFrom = 270, windKts = 0, brightness = 1;

  return {
    group,
    /** Surface wind, degrees true it blows from. */
    setWind(from: number, kts: number) {
      windFrom = from;
      windKts = kts;
    },
    setBrightness(value: number) {
      brightness = value;
    },
    /** The world has moved: place the chimneys again. */
    clear() {
      stacks.forEach(s => (s.placed = s.own.visible = false));
    },
    /** Call every frame. `cold` is how thick the steam is, 0 to 1. */
    update(at: LatLon, show: boolean, cold: number, facing: THREE.Quaternion) {
      group.visible = show;
      if (!show) return;
      const now = performance.now() / 1000;
      for (const stack of stacks) {
        const near = distanceNm(stack.at, at) < SHOW_NM;
        if (near && !stack.placed) {
          const h = heightAt(stack.at);
          if (h !== null) {
            stack.own.position.copy(local(stack.at)).setY(h);
            stack.placed = true;
          }
        }
        stack.own.visible = near && stack.placed;
        if (!stack.own.visible) continue;
        right.set(1, 0, 0).applyQuaternion(facing);
        up.set(0, 1, 0).applyQuaternion(facing);
        const light = Math.max(0.25, brightness);
        stack.puffs.forEach(({ offset, sway, lift, turn }, i) => {
          const share = (now / LIFE_S + offset) % 1, age = share * LIFE_S;
          const p = puffAt(age, windFrom, windKts), spread = (6 + age * 1.6) * stack.size;
          const x = p.x + sway * spread * 0.4, y = stack.height + p.y * stack.size + lift * spread * 0.25, z = p.z - sway * spread * 0.3;
          // Thick at the mouth, thinning as it spreads.
          const alpha = cold * 0.75 * Math.min(1, age / 1.5) * (1 - share) ** 1.3;
          const half = spread / 2, cos = Math.cos(turn) * half, sin = Math.sin(turn) * half;
          across.copy(right).multiplyScalar(cos).addScaledVector(up, sin);
          rise.copy(up).multiplyScalar(cos).addScaledVector(right, -sin);
          for (const [k, a, b] of [[0, -1, -1], [1, 1, -1], [2, 1, 1], [3, -1, 1]]) {
            stack.position.setXYZ(i * 4 + k, x + across.x * a + rise.x * b, y + across.y * a + rise.y * b, z + across.z * a + rise.z * b);
            stack.colour.setXYZW(i * 4 + k, light, light, light, alpha);
          }
        });
        stack.position.needsUpdate = stack.colour.needsUpdate = true;
      }
    },
  };
}
