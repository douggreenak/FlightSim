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

/** A radio beacon: a slim mast banded red and white beside its hut. */
function beaconModel() {
  const parts = [painted(new THREE.BoxGeometry(3, 2.6, 3).translate(4, 1.3, 0), '#c9c4b8')];
  for (let i = 0; i < 6; i++) parts.push(post(0.35, 3.5, 0, i * 3.5, 0, i % 2 ? '#f2f2ee' : '#c8301e'));
  return mergeGeometries(parts);
}

/** A localizer: a row of orange antennas across the runway's line, past its far end. */
function localizerModel() {
  const parts = [painted(new THREE.BoxGeometry(27, 0.8, 1.6).translate(0, 0.6, 0), '#8d8a86')];
  for (let i = 0; i < 14; i++) {
    const x = -11.7 + i * 1.8;
    parts.push(post(0.2, 3, x, 0, 0, '#e06010'), painted(new THREE.BoxGeometry(1.1, 0.7, 1.4).translate(x, 3, 0), '#f07018'));
  }
  return mergeGeometries(parts);
}

/** The glide slope: a mast with three antennas, one above another, and its hut. */
function glideModel() {
  const parts = [painted(new THREE.BoxGeometry(3.5, 2.6, 3).translate(3.5, 1.3, 0), '#c9c4b8'), post(0.2, 12, 0, 0, 0, '#c8301e')];
  for (const y of [4.5, 8, 11.4]) parts.push(painted(new THREE.BoxGeometry(2.6, 0.7, 0.25).translate(0, y, 0.3), '#f2f2ee'));
  return mergeGeometries(parts);
}

export interface Site extends LatLon {
  kind: string;
  /** Degrees true the model's front faces. */
  turn: number;
  /** Where its red light sits, if it has one. */
  lampM: number | null;
}

/** Everything on the ground that the radios listen to. */
export function sitesOf(navaids: Navaid[]): Site[] {
  return navaids.flatMap((n): Site[] => {
    const at = { lat: n.lat, lon: n.lon };
    if (n.type.startsWith('VOR')) return [{ ...at, kind: n.type, turn: 0, lampM: n.type === 'VORTAC' ? 15.5 : 14.3 }];
    if (n.type.startsWith('NDB')) return [{ ...at, kind: 'NDB', turn: 0, lampM: 21.5 }];
    if (!n.ils) return [];
    const glide = n.ils.glide;
    return [{ ...at, kind: 'LOC', turn: n.ils.course, lampM: null },
      ...(glide ? [{ lat: glide.lat, lon: glide.lon, kind: 'GS', turn: n.ils.course, lampM: null }] : [])];
  });
}

const model = (kind: string) =>
  kind === 'NDB' ? beaconModel() : kind === 'LOC' ? localizerModel() : kind === 'GS' ? glideModel() : stationModel(kind);

/** The radio stations themselves, standing where the FAA surveyed them. */
export function createNavSites(navaids: Navaid[], local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const models = new Map<string, THREE.BufferGeometry>();
  // The red light on the mast, which shows after dark: a point the same size however far off.
  const lamp = new THREE.PointsMaterial({ color: '#ff2a1a', size: 4, sizeAttenuation: false });
  const bulb = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  const sites = sitesOf(navaids).map(site => {
    if (!models.has(site.kind)) models.set(site.kind, model(site.kind));
    const own = new THREE.Group().add(new THREE.Mesh(models.get(site.kind)!, material));
    own.rotation.y = (-site.turn * Math.PI) / 180;
    const light = new THREE.Points(bulb, lamp);
    light.position.y = site.lampM ?? 0;
    own.add(light);
    own.visible = false;
    group.add(own);
    return { at: site, lit: site.lampM !== null, own, light, placed: false };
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
        const near = distanceNm(s.at, at) < SHOW_NM;
        if (near && !s.placed) {
          const h = heightAt(s.at);
          if (h !== null) {
            s.own.position.copy(local(s.at)).setY(h);
            s.placed = true;
          }
        }
        s.own.visible = near && s.placed;
        s.light.visible = night && s.lit;
      }
    },
  };
}
