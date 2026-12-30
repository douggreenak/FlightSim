import * as THREE from 'three';

const CELL = 2600, REACH = 7;

/** A soft ragged puff, brighter on top. */
function puff() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 26; i++) {
    const x = 64 + (random() - 0.5) * 62, y = 70 + (random() - 0.5) * 40, r = 16 + random() * 20;
    const shade = Math.round(255 - (y - 45) * 1.1);
    const soft = g.createRadialGradient(x, y, 0, x, y, r);
    soft.addColorStop(0, `rgba(${shade},${shade},${shade + 6},0.75)`);
    soft.addColorStop(1, `rgba(${shade},${shade},${shade + 6},0)`);
    g.fillStyle = soft;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Fair-weather cumulus: heaps of puffs on a grid that travels with the aircraft. */
export function createCumulus() {
  const group = new THREE.Group();
  const material = new THREE.SpriteMaterial({ map: puff(), transparent: true, depthWrite: false, opacity: 0.92 });
  const heaps = new Map<string, THREE.Group>();
  let cover = 0;

  /** The same cloud is always in the same place. */
  function heap(i: number, j: number) {
    let seed = Math.abs((i * 73856093) ^ (j * 19349663)) % 2147483646 + 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 3; k++) random();
    const g = new THREE.Group();
    if (random() > cover) return g;
    const wide = 450 + random() * 700;
    g.position.set((i + random() * 0.6) * CELL, 0, (j + random() * 0.6) * CELL);
    for (let k = 0; k < 16; k++) {
      const sprite = new THREE.Sprite(material), out = Math.sqrt(random()), turn = random() * Math.PI * 2;
      const size = wide * (0.75 - out * 0.3);
      sprite.position.set(Math.cos(turn) * out * wide * 0.7, size * 0.22 + random() * wide * 0.3 * (1 - out), Math.sin(turn) * out * wide * 0.7);
      sprite.scale.set(size, size * 0.75, 1);
      g.add(sprite);
    }
    return g;
  }

  function clear() {
    group.clear();
    heaps.clear();
  }

  return {
    group,
    set(value: number) {
      if (value !== cover) clear();
      cover = value;
    },
    clear,
    update(at: THREE.Vector3, baseM: number, daylight: number) {
      group.visible = cover > 0;
      if (!group.visible) return;
      material.color.setScalar(Math.max(daylight, 0.1));
      const ci = Math.floor(at.x / CELL), cj = Math.floor(at.z / CELL), wanted = new Set<string>();
      for (let i = ci - REACH; i <= ci + REACH; i++) {
        for (let j = cj - REACH; j <= cj + REACH; j++) {
          const key = `${i},${j}`;
          wanted.add(key);
          let g = heaps.get(key);
          if (!g) {
            heaps.set(key, (g = heap(i, j)));
            group.add(g);
          }
          g.position.y = baseM;
        }
      }
      for (const [key, g] of heaps) {
        if (!wanted.has(key)) {
          group.remove(g);
          heaps.delete(key);
        }
      }
    },
  };
}
