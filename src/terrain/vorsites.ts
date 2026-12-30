import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Navaid } from '../nav/vor';

/** How near to a station nothing grows, in metres. */
const CLEAR_M = 70;
const SHOW_NM = 20;

/** Whether a tree here would stand in a station's clearing. */
export const stationGround = (stations: LatLon[]) => (p: LatLon) =>
  stations.some(s => Math.abs(s.lat - p.lat) < 0.002 && distanceNm(s, p) * 1852 < CLEAR_M);

function painted(geometry: THREE.BufferGeometry, colour: string) {
  const c = new THREE.Color(colour), count = geometry.attributes.position.count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) colours.set([c.r, c.g, c.b], i * 3);
  return geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
}

const post = (radius: number, height: number, x: number, y: number, z: number, colour: string) =>
  painted(new THREE.CylinderGeometry(radius, radius, height, 8).translate(x, y + height / 2, z), colour);

/**
 * A VOR as it looks from the air: an equipment shelter under a wide round deck, with the
 * white antenna housing in the middle. A VORTAC carries the military's mast on top; a
 * VOR/DME a thinner one. Sizes in metres.
 */
export function stationModel(type: string) {
  const parts = [
    painted(new THREE.BoxGeometry(9, 4, 9).translate(0, 2, 0), '#c9c4b8'),
    painted(new THREE.CylinderGeometry(15, 15, 0.4, 32).translate(0, 4.4, 0), '#e8e8e4'),
    painted(new THREE.TorusGeometry(15, 0.25, 4, 32).rotateX(Math.PI / 2).translate(0, 4.7, 0), '#d2691e'),
    painted(new THREE.ConeGeometry(3.2, 6, 20).translate(0, 7.6, 0), '#ffffff'),
  ];
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    parts.push(post(0.25, 4.4, Math.sin(a) * 13, 0, Math.cos(a) * 13, '#8d8a86'));
  }
  if (type === 'VORTAC') parts.push(post(0.9, 5, 0, 9.5, 0, '#f2f2ee'), post(1, 0.6, 0, 14.5, 0, '#d2691e'));
  else parts.push(post(0.3, 4, 0, 10, 0, '#f2f2ee'));
  return mergeGeometries(parts);
}

/** The radio stations themselves, standing where the FAA surveyed them. */
export function createVorSites(stations: Navaid[], local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const models = new Map<string, THREE.BufferGeometry>();
  // The red light on the mast, which shows after dark.
  const lamp = new THREE.MeshBasicMaterial({ color: '#ff2a1a' });
  const sites = stations.map(station => {
    if (!models.has(station.type)) models.set(station.type, stationModel(station.type));
    const own = new THREE.Group().add(new THREE.Mesh(models.get(station.type)!, material));
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 6), lamp);
    light.position.y = station.type === 'VORTAC' ? 15.5 : 14.3;
    own.add(light);
    own.visible = false;
    group.add(own);
    return { station, own, light, placed: false };
  });
  return {
    group,
    /** The world has moved: place them again. */
    clear() {
      for (const s of sites) s.placed = s.own.visible = false;
    },
    update(at: LatLon, show: boolean, night: boolean) {
      group.visible = show;
      if (!show) return;
      for (const s of sites) {
        const near = distanceNm(s.station, at) < SHOW_NM;
        if (near && !s.placed) {
          const h = heightAt(s.station);
          if (h !== null) {
            s.own.position.copy(local(s.station)).setY(h);
            s.placed = true;
          }
        }
        s.own.visible = near && s.placed;
        s.light.visible = night;
      }
    },
  };
}
