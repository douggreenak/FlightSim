import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';

/** [lat, lon, width m, depth m, angle anticlockwise from east, height m] from OpenStreetMap. */
export type Building = [number, number, number, number, number, number];

const CELL_LAT = 0.02, CELL_LON = 0.045, SHOW_NM = 3.5;

/** Draws buildings as plain boxes, a neighbourhood at a time. */
export function createBuildings(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null) {
  const group = new THREE.Group();
  const cells = new Map<string, { centre: LatLon; list: Building[]; mesh?: THREE.InstancedMesh }>();
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const walls = new THREE.MeshLambertMaterial();
  const colours = ['#b9b2a5', '#8d949b', '#a7765c', '#d4d0c6', '#6f7f8c', '#9c4f43'].map(c => new THREE.Color(c));

  function make(list: Building[]): THREE.InstancedMesh | undefined {
    const ground: number[] = [];
    for (const [lat, lon] of list) {
      const h = heightAt({ lat, lon });
      if (h === null) return undefined; // Elevation still loading.
      ground.push(h);
    }
    const mesh = new THREE.InstancedMesh(box, walls, list.length);
    const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), size = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    list.forEach(([lat, lon, width, depth, angle, height], i) => {
      const at = local({ lat, lon }).setY(ground[i] - 0.5);
      // Anticlockwise from east is a positive turn about the up axis.
      turn.setFromAxisAngle(up, (angle * Math.PI) / 180);
      mesh.setMatrixAt(i, matrix.compose(at, turn, size.set(width, height + 0.5, depth)));
      mesh.setColorAt(i, colours[(width * 7 + depth * 3 + angle) % colours.length]);
    });
    mesh.computeBoundingSphere();
    return mesh;
  }

  function clear() {
    for (const cell of cells.values()) {
      cell.mesh?.dispose();
      cell.mesh = undefined;
    }
    group.clear();
  }

  return {
    group,
    /** Call when the origin of the world moves. */
    clear,
    load(buildings: Building[]) {
      for (const b of buildings) {
        const y = Math.floor(b[0] / CELL_LAT), x = Math.floor(b[1] / CELL_LON), key = `${y},${x}`;
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = { centre: { lat: (y + 0.5) * CELL_LAT, lon: (x + 0.5) * CELL_LON }, list: [] }));
        cell.list.push(b);
      }
    },
    /** Call every frame. Builds at most one neighbourhood each time. */
    update(at: LatLon, show: boolean) {
      group.visible = show;
      if (!show) return;
      let built = false;
      for (const cell of cells.values()) {
        const near = Math.abs(cell.centre.lat - at.lat) < 0.1 && distanceNm(cell.centre, at) < SHOW_NM;
        if (near && !cell.mesh && !built) {
          cell.mesh = make(cell.list);
          if (cell.mesh) {
            group.add(cell.mesh);
            built = true;
          }
        }
        if (cell.mesh) cell.mesh.visible = near;
      }
    },
  };
}
