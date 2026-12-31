import * as THREE from 'three';
import { bearingTrue, distanceNm, type LatLon } from '../nav/geo';
import type { Airport } from '../scene';
import { dwindle } from './airport';

const M_PER_FT = 0.3048;
/** Turn radius, height of the circuit, and how far out the final turn is made, metres. */
const RADIUS = 650, HEIGHT = 300, FINAL = 1800, PAST = 900;
const SPEED = 38; // Metres a second, about 75 knots.
const SHOW_NM = 10;
/** The strobes are only worth showing this close: far off they are a stray dot beside a plane too small to see. */
const STROBE_NM = 3;

/**
 * A touch-and-go circuit round a runway, by the distance flown: x metres along the landing
 * direction from the threshold, y metres out to the pattern side, h metres above the runway.
 */
export function circuit(runwayM: number) {
  const straight = FINAL + runwayM + PAST, bend = Math.PI * RADIUS, total = 2 * (straight + bend);
  const downwind = straight + bend, climbFrom = FINAL + 600;
  const heights: [number, number][] = [
    [0, 112], [FINAL + 250, 0], [climbFrom, 0], [straight, 0.085 * (straight - climbFrom)], [downwind, HEIGHT],
    [downwind + straight - FINAL, HEIGHT], [downwind + straight, 200], [total, 112],
  ];
  return {
    total,
    at(distance: number) {
      const s = ((distance % total) + total) % total;
      let x: number, y: number, turned = 0; // How far into a bend, metres.
      if (s < straight) [x, y] = [s - FINAL, 0];
      else if (s < downwind) {
        turned = s - straight;
        const a = turned / RADIUS;
        [x, y] = [runwayM + PAST + RADIUS * Math.sin(a), RADIUS * (1 - Math.cos(a))];
      } else if (s < downwind + straight) [x, y] = [runwayM + PAST - (s - downwind), 2 * RADIUS];
      else {
        turned = s - downwind - straight;
        const a = turned / RADIUS;
        [x, y] = [-FINAL - RADIUS * Math.sin(a), RADIUS * (1 + Math.cos(a))];
      }
      const i = Math.max(1, heights.findIndex(k => k[0] >= s));
      const [s0, h0] = heights[i - 1], [s1, h1] = heights[i];
      return {
        x, y,
        h: h0 + ((h1 - h0) * (s - s0)) / (s1 - s0),
        climb: (h1 - h0) / (s1 - s0),
        /** 0 wings level to 1 fully banked, easing in and out of each bend. */
        bank: Math.max(0, Math.min(1, turned / 150, (bend - turned) / 150)),
      };
    },
  };
}

/** Other people's Cessnas flying touch-and-goes at Fairbanks, into the wind. */
/** Another aircraft, as the navigation display's traffic overlay shows it. */
export interface Traffic { lat: number; lon: number; altFt: number; climbFpm: number }

export function createPattern(local: (p: LatLon) => THREE.Vector3, airports: Airport[], wheelsBelow: number) {
  const group = new THREE.Group();
  const field = airports.find(a => a.id === 'FAI');
  const small = field?.runways.find(r => r.id === '02R/20L'), main = field?.runways.find(r => r.id === '02L/20R');
  const strobeShape = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0.4, 0], 3));
  // A soft round flash that shrinks with distance, rather than a hard square that stays four pixels wide.
  const flash = document.createElement('canvas');
  flash.width = flash.height = 32;
  const fg = flash.getContext('2d')!, glow = fg.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.3, 'rgba(255,255,255,0.7)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  fg.fillStyle = glow;
  fg.fillRect(0, 0, 32, 32);
  const strobe = new THREE.PointsMaterial({ color: '#ffffff', size: 5, sizeAttenuation: false, map: new THREE.CanvasTexture(flash), transparent: true, depthWrite: false });
  const planes = [0, 0.47].map(share => {
    const body = new THREE.Group(), light = new THREE.Points(strobeShape, dwindle(strobe.clone(), 600, 0.3));
    body.add(light);
    body.rotation.order = 'YXZ';
    group.add(body);
    return { body, light, share };
  });
  let windFrom = 38, loaded = false;
  /** Where the circuit aircraft are now, for the 737's traffic display: only while they are drawn. */
  const traffic: Traffic[] = [];

  return {
    group,
    traffic,
    setWind(from: number, kts: number) {
      windFrom = kts > 3 ? from : 38;
    },
    /** The parked model's pieces, once they have arrived. */
    dress(pieces: THREE.Mesh[]) {
      for (const { body } of planes) for (const piece of pieces) body.add(new THREE.Mesh(piece.geometry, piece.material));
      loaded = true;
    },
    update(at: LatLon, show: boolean) {
      traffic.length = 0;
      group.visible = show && loaded && !!small && !!main && distanceNm(at, small.ends[0]) < SHOW_NM;
      if (!group.visible) return;
      // Land on whichever end faces the wind, and keep the circuit away from the main runway.
      let [a, b] = small!.ends;
      if (Math.cos(((bearingTrue(a, b) - windFrom) * Math.PI) / 180) < 0) [a, b] = [b, a];
      const heading = (bearingTrue(a, b) * Math.PI) / 180;
      const start = local(a), length = start.distanceTo(local(b));
      const along = new THREE.Vector3(Math.sin(heading), 0, -Math.cos(heading));
      const left = new THREE.Vector3(-Math.cos(heading), 0, -Math.sin(heading));
      const side = local(main!.ends[0]).sub(start).dot(left) > 0 ? -1 : 1;
      const path = circuit(length), now = performance.now() / 1000;
      const ground = (a.elevFt ?? field!.elevFt) * M_PER_FT;
      const place = (p: { x: number; y: number }, out: THREE.Vector3) => out.copy(start).addScaledVector(along, p.x).addScaledVector(left, p.y * side);
      const ahead = new THREE.Vector3(), near = distanceNm(at, small!.ends[0]) < STROBE_NM;
      planes.forEach(({ body, light, share }, i) => {
        const s = now * SPEED + share * path.total, p = path.at(s);
        place(p, body.position);
        place(path.at(s + 5), ahead).sub(body.position);
        body.position.y = ground + p.h + wheelsBelow;
        // A little nose-up in the air, level when rolling.
        body.rotation.set(Math.atan(p.climb) + (p.h > 1 ? 0.04 : 0), Math.atan2(-ahead.x, -ahead.z), p.bank * side * 0.24);
        // Latitude and longitude from the metres offset from the runway end, near enough over a few kilometres.
        const east = body.position.x - start.x, south = body.position.z - start.z;
        traffic.push({ lat: a.lat - south / 111195, lon: a.lon + east / (111195 * Math.cos((a.lat * Math.PI) / 180)), altFt: (ground + p.h) / M_PER_FT, climbFpm: p.climb * SPEED * 196.85 });
        light.visible = near && (now * 1.2 + i * 0.4) % 1 < 0.08;
      });
    },
  };
}
