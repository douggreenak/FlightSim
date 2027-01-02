import * as THREE from 'three';

/** What the effects need to know about the aircraft, each frame. */
export interface Wake {
  position: THREE.Vector3;
  attitude: THREE.Quaternion;
  jet: boolean;
  altFt: number;
  onGround: boolean;
  groundKts: number;
  /** Reverser sleeves, 0 stowed to 1 open. */
  reverser: number;
  /** The air's temperature at the aircraft, degrees Celsius. */
  airC: number;
}

/** A wheel squeals and smokes when it meets the ground at speed, having been clear of it. */
export const touchedDown = (was: { onGround: boolean } | null, now: { onGround: boolean; groundKts: number }) =>
  !!was && !was.onGround && now.onGround && now.groundKts > 35;

/**
 * The air's temperature at a height, from the temperature at the field (439 ft): the standard 1.98 degrees
 * per thousand feet, up to the tropopause at 36,089 ft, and the same above it.
 */
export const airTempC = (fieldC: number, altFt: number) => fieldC - (1.98 * (Math.min(altFt, 36089) - 439)) / 1000;

/** Jet exhaust freezes into a trail where the air is colder than about -40 C: low in winter, only near 28,000 ft in summer. */
export const trails = (jet: boolean, airC: number) => jet && airC < -40;

/**
 * How lasting and how thick a trail is, 0 to 1: barely colder than the freezing threshold the trail is short and
 * thin and soon boils away; the colder the air (and the moister, which the sim does not know), the longer it stays and the wider it spreads.
 */
export const trailStrength = (airC: number) => Math.max(0, Math.min(1, (-40 - airC) / 16));

const PUFFS = 90, TRAIL_POINTS = 500, TRAIL_EVERY_M = 120;
/** How long a trail lasts in seconds, and how wide it grows (half width in metres), at a given strength. */
export const trailLife = (strength: number) => 14 + 226 * strength ** 1.5;
export const trailReach = (strength: number) => 3.5 + 11 * strength;

/** How many trail points a trail that has been forming all along would already hold behind an aircraft moving at `speed` m/s. */
export const seedCount = (strength: number, speed: number) =>
  speed < 30 ? 0 : Math.max(0, Math.min(TRAIL_POINTS - 2, Math.floor((trailLife(strength) * speed) / TRAIL_EVERY_M)));

function softPicture(across: boolean) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  // A round puff, or a band soft at both edges for a ribbon.
  const fill = across ? g.createLinearGradient(0, 0, 0, 64) : g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, alpha] of across ? [[0, 0], [0.5, 1], [1, 0]] : [[0, 0.9], [0.5, 0.45], [1, 0]]) fill.addColorStop(at, `rgba(255,255,255,${alpha})`);
  g.fillStyle = fill;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** A contrail's cross-section, soft at both edges, broken along its length by tiling clumps and gaps so that it looks wispy, not like a ribbon. */
function wispPicture() {
  const W = 256, H = 64, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!, image = g.createImageData(W, H);
  // Value noise on a lattice that wraps along the length.
  const cell = (x: number, y: number, period: number) => {
    const v = Math.sin(((x % period) + period) % period * 127.1 + y * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const noise = (x: number, y: number, period: number) => {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = cell(i, j, period), b = cell(i + 1, j, period), c2 = cell(i, j + 1, period), d = cell(i + 1, j + 1, period);
    return a + (b - a) * u + (c2 - a) * v + (a - b - c2 + d) * u * v;
  };
  for (let y = 0; y < H; y++) {
    const across = Math.abs(y / (H - 1) * 2 - 1);
    // A dense core with a soft skirt.
    const body = Math.exp(-across * across * 3.2) * (1 - across ** 3);
    for (let x = 0; x < W; x++) {
      const clump = noise(x / 32, y / 22, 8) * 0.55 + noise(x / 11, y / 9, 24) * 0.3 + noise(x / 4, y / 4, 64) * 0.15;
      // The skirt breaks up more than the core.
      const a = Math.max(0, Math.min(1, body * (0.45 + 1.1 * clump) + (clump - 0.5) * 0.25 * across));
      const o = (y * W + x) * 4;
      image.data.set([255, 255, 255, Math.round(255 * a)], o);
    }
  }
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Tyre smoke, snow thrown up on the runway, and the 737's contrails. */
export function createEffects() {
  const group = new THREE.Group(), map = softPicture(false);
  const puffs = Array.from({ length: PUFFS }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
    sprite.visible = false;
    group.add(sprite);
    return { sprite, age: 1, life: 1, velocity: new THREE.Vector3(), from: 1, to: 1, opacity: 0 };
  });
  let next = 0;
  function puff(at: THREE.Vector3, velocity: THREE.Vector3, life: number, from: number, to: number, opacity: number, shade: number) {
    const p = puffs[(next = (next + 1) % PUFFS)];
    Object.assign(p, { age: 0, life, from, to, opacity });
    p.velocity.copy(velocity);
    p.sprite.position.copy(at);
    p.sprite.material.color.setScalar(shade);
  }

  const ribbon = () => {
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 6), 3).setUsage(THREE.DynamicDrawUsage);
    const colour = new THREE.BufferAttribute(new Float32Array(TRAIL_POINTS * 8), 4).setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(TRAIL_POINTS * 4), index: number[] = [];
    for (let i = 0; i < TRAIL_POINTS; i++) uv.set([0, 0, 0, 1], i * 4);
    const uvAttribute = new THREE.BufferAttribute(uv, 2).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < TRAIL_POINTS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    geometry.setAttribute('position', position).setAttribute('color', colour).setAttribute('uv', uvAttribute);
    geometry.setIndex(index);
    const material = new THREE.MeshBasicMaterial({ map: wispPicture(), vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);
    return { mesh, position, colour, uv: uvAttribute, material, points: [] as { at: THREE.Vector3; born: number; id: number; strength: number }[], made: 0 };
  };
  const contrails = [ribbon(), ribbon()];

  let was: Wake | null = null, clock = 0, due = 0;
  const offset = new THREE.Vector3(), ahead = new THREE.Vector3(), along = new THREE.Vector3(), across = new THREE.Vector3();
  /** A point fixed to the aircraft, in the world. */
  const on = (w: Wake, x: number, y: number, z: number) => offset.set(x, y, z).applyQuaternion(w.attitude).add(w.position).clone();

  function clear() {
    was = null;
    for (const p of puffs) p.sprite.visible = false, (p.age = p.life);
    for (const trail of contrails) trail.points.length = 0, (trail.mesh.visible = false);
  }

  return {
    group,
    /** The world has moved, or a new flight has begun. */
    clear,
    /** Call every frame; `dt` is nought while paused. */
    update(w: Wake, dt: number, snow: boolean, daylight: number, eye: THREE.Vector3) {
      if (was && was.position.distanceTo(w.position) > 500) clear();
      clock += dt;
      const lit = Math.max(0.12, daylight);
      // Main wheels: half the track, height below the middle, and a little behind it.
      const [half, low, back] = w.jet ? [2.86, -1.05, 1.2] : [1.25, -1.3, 0.35];
      ahead.set(0, 0, -1).applyQuaternion(w.attitude).setY(0).normalize();
      const speed = w.groundKts * 0.514;
      if (dt > 0 && touchedDown(was, w)) {
        for (const side of [-half, half]) {
          for (let i = 0; i < (w.jet ? 9 : 3); i++) {
            const drift = ahead.clone().multiplyScalar(speed * (0.15 + 0.3 * Math.random())).add(new THREE.Vector3((Math.random() - 0.5) * 2, 0.5 + Math.random(), (Math.random() - 0.5) * 2));
            puff(on(w, side, low, back), drift, 1.2 + Math.random(), w.jet ? 1.2 : 0.4, w.jet ? 7 : 2.2, w.jet ? 0.6 : 0.4, 0.72 * lit);
          }
        }
      }
      // Snow thrown back off the wheels, and blown forward by the reversers.
      if (dt > 0 && w.onGround && snow && w.groundKts > 18) {
        due += dt * Math.min(24, w.groundKts / 3);
        for (; due >= 1; due--) {
          const side = Math.random() < 0.5 ? -half : half;
          const lift = new THREE.Vector3((Math.random() - 0.5) * 3, 0.6 + Math.random() * 1.6, (Math.random() - 0.5) * 3);
          puff(on(w, side, low, back + 0.6), ahead.clone().multiplyScalar(speed * 0.45).add(lift), 0.9 + Math.random() * 0.8, w.jet ? 0.9 : 0.35, w.jet ? 6 : 2, Math.min(0.55, w.groundKts / 90), lit);
          if (w.reverser > 0.5) puff(on(w, side * 1.7, low, back - 4), ahead.clone().multiplyScalar(speed * 1.1).add(lift.multiplyScalar(3)), 1.5, 2, 12, 0.5, lit);
        }
      }
      for (const p of puffs) {
        p.sprite.visible = p.age < p.life;
        if (!p.sprite.visible) continue;
        p.age += dt;
        const share = Math.min(1, p.age / p.life);
        p.velocity.multiplyScalar(Math.exp(-1.6 * dt));
        p.sprite.position.addScaledVector(p.velocity, dt);
        p.sprite.scale.setScalar(p.from + (p.to - p.from) * Math.sqrt(share));
        p.sprite.material.opacity = p.opacity * (1 - share);
      }

      const forming = trails(w.jet, w.airC), strength = trailStrength(w.airC);
      // A flight that begins (or resumes after a jump) at altitude in cold air has been flying there for a while: lay the trail it would already have
      // left, so that a paused start, a link or a challenge shows it at once instead of a clear sky behind the engines.
      // (A paused start may not have a ground speed yet; a jet in trail-forming air cannot be flying slower than about 200 knots, so that is the floor.)
      const seed = !was && forming && !w.onGround ? seedCount(strength, Math.max(speed, 100)) : 0;
      if (seed) {
        const pace = Math.max(speed, 100);
        contrails.forEach((trail, engine) => {
          const nozzle = on(w, engine ? 4.9 : -4.9, -0.2, 6);
          for (let k = seed; k >= 1; k--) {
            trail.points.push({ at: nozzle.clone().addScaledVector(ahead, -k * TRAIL_EVERY_M), born: clock - (k * TRAIL_EVERY_M) / pace, id: trail.made++, strength });
          }
        });
      }
      contrails.forEach((trail, engine) => {
        const nozzle = on(w, engine ? 4.9 : -4.9, -0.2, 6);
        const last = trail.points[trail.points.length - 1];
        if (forming && dt > 0 && (!last || last.at.distanceTo(nozzle) >= TRAIL_EVERY_M)) trail.points.push({ at: nozzle, born: clock, id: trail.made++, strength });
        while (trail.points.length && (clock - trail.points[0].born > trailLife(trail.points[0].strength) || trail.points.length > TRAIL_POINTS - 1)) trail.points.shift();
        // The newest end stays on the engine while the trail forms.
        const line = forming && trail.points.length ? [...trail.points, { at: nozzle, born: clock, id: trail.made, strength }] : trail.points;
        trail.mesh.visible = line.length > 1;
        if (!trail.mesh.visible) return;
        for (let i = 0; i < TRAIL_POINTS; i++) {
          const k = Math.min(i, line.length - 1), { at, born, id, strength: s } = line[k];
          const age = Math.min(1, (clock - born) / trailLife(s));
          along.subVectors(line[Math.min(k + 1, line.length - 1)].at, line[Math.max(k - 1, 0)].at);
          // A thin line at the engine that spreads, fast at first and then slowly, to a few metres either side: the colder, the wider.
          across.subVectors(at, eye).cross(along).normalize().multiplyScalar(0.45 + trailReach(s) * Math.pow(age, 0.55));
          trail.position.setXYZ(i * 2, at.x - across.x, at.y - across.y, at.z - across.z);
          trail.position.setXYZ(i * 2 + 1, at.x + across.x, at.y + across.y, at.z + across.z);
          // The picture is wrapped along the trail, fixed to its points, so that it does not slide as old ones drop off.
          const u = (id * TRAIL_EVERY_M) / 260;
          trail.uv.setXY(i * 2, u, 0);
          trail.uv.setXY(i * 2 + 1, u, 1);
          // Clear for the first part of a second behind the engine (the exhaust has not frozen yet), thin and fading to nothing at the end.
          const since = clock - born, formed = Math.min(1, Math.max(0, (since - 0.05) / 0.4));
          // And gone before it reaches the lens: a trail close to the camera would fill the screen.
          const near = Math.min(1, Math.max(0, (at.distanceTo(eye) - 12) / 60));
          const alpha = (0.3 + 0.3 * s) * (1 - age) ** 1.4 * formed * formed * (3 - 2 * formed) * near * near * (3 - 2 * near);
          trail.colour.setXYZW(i * 2, lit, lit, lit, alpha);
          trail.colour.setXYZW(i * 2 + 1, lit, lit, lit, alpha);
        }
        trail.position.needsUpdate = trail.colour.needsUpdate = trail.uv.needsUpdate = true;
      });
      was = { ...w, position: w.position.clone() };
    },
  };
}
