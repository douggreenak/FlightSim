import * as THREE from 'three';
import { distanceNm, type LatLon } from '../nav/geo';
import type { Shadows } from './shadows';

/** [lat, lon, width m, depth m, angle anticlockwise from east, height m] from OpenStreetMap. */
export type Building = [number, number, number, number, number, number];

const CELL_LAT = 0.02, CELL_LON = 0.045, SHOW_NM = 5.5;

/** Answers whether a place is on a building, or close enough for a tree there to grow into it. */
export function builtOn(buildings: ArrayLike<number>[], margin = 5) {
  const size = 0.002, cells = new Map<string, ArrayLike<number>[]>();
  const key = (lat: number, lon: number) => `${Math.floor(lat / size)},${Math.floor(lon / (size * 2))}`;
  for (const b of buildings) {
    // Listed in every square its footprint can reach, including those between the corners of a big roof.
    const reach = Math.hypot(b[2], b[3]) / 2 + margin, dLat = reach / 111320, dLon = dLat / Math.cos((b[0] * Math.PI) / 180);
    const y0 = Math.floor((b[0] - dLat) / size), y1 = Math.floor((b[0] + dLat) / size);
    const x0 = Math.floor((b[1] - dLon) / (size * 2)), x1 = Math.floor((b[1] + dLon) / (size * 2));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const k = `${y},${x}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k)!.push(b);
      }
    }
  }
  return (lat: number, lon: number) => (cells.get(key(lat, lon)) ?? []).some(b => {
    const at = b[0], on = b[1], width = b[2], depth = b[3], angle = b[4];
    const east = (lon - on) * 111320 * Math.cos((at * Math.PI) / 180), north = (lat - at) * 111320;
    const a = (angle * Math.PI) / 180;
    return Math.abs(east * Math.cos(a) + north * Math.sin(a)) < width / 2 + margin
      && Math.abs(north * Math.cos(a) - east * Math.sin(a)) < depth / 2 + margin;
  });
}

/** Draws buildings as plain boxes, a neighbourhood at a time. */
export function createBuildings(local: (p: LatLon) => THREE.Vector3, heightAt: (p: LatLon) => number | null, shadows: Shadows) {
  const group = new THREE.Group();
  const cells = new Map<string, { centre: LatLon; list: Building[]; mesh?: THREE.Group }>();
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  /** 0 by day, 1 at night. */
  const night = { value: 0 }, snowed = { value: 0 };
  const walls = new THREE.MeshLambertMaterial();
  // Windows are worked out from the size of each box, so they are the same size on every building.
  walls.onBeforeCompile = shader => {
    shader.uniforms.night = night;
    shader.uniforms.snowed = snowed;
    shader.vertexShader = 'varying vec3 vMetres;\nvarying vec3 vSide, vSize;\nvarying float vLot;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vMetres = position * vSize;
      vSide = normal;
      vLot = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291);
    `);
    shader.fragmentShader = `
      float chance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float speckle(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(chance(i), chance(i + vec2(1, 0)), f.x), mix(chance(i + vec2(0, 1)), chance(i + vec2(1, 1)), f.x), f.y);
      }
    ` + 'uniform float night, snowed;\nfloat snowy;\nvarying vec3 vMetres;\nvarying vec3 vSide, vSize;\nvarying float vLot;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        snowy = 0.0;
        float along = abs(vSide.x) > 0.5 ? vMetres.z : vMetres.x;
        vec2 cell = vec2(along / 3.2, (vMetres.y - 0.4) / 3.0);
        vec2 f = fract(cell);
        // Fade the pattern out where it would only shimmer.
        float fine = 1.0 - smoothstep(0.25, 0.8, max(fwidth(cell.x), fwidth(cell.y)));
        float pane = step(abs(vSide.y), 0.5) * step(0.3, f.x) * step(f.x, 0.72) * step(0.32, f.y) * step(f.y, 0.78) * step(0.0, cell.y);
        float lit = step(0.62, fract(sin(dot(floor(cell) + floor(vLot * 64.0 + 0.5) * 1.5, vec2(12.9898, 78.233))) * 43758.5453));
        // Large low buildings are sheds and warehouses: ribbed metal, a few doors and no rows of windows.
        float shed = step(900.0, vSize.x * vSize.z) * step(vSize.y, 9.5);
        pane *= 1.0 - shed;
        float wall = step(abs(vSide.y), 0.5);
        float ribs = 1.0 - smoothstep(0.2, 0.7, fwidth(along / 0.9));
        diffuseColor.rgb *= 1.0 - shed * wall * ribs * 0.12 * step(0.5, fract(along / 0.9));
        vec2 bay = vec2(fract(along / 14.0 + vLot), vMetres.y / min(vSize.y, 4.5));
        float door = shed * wall * step(0.3, bay.x) * step(bay.x, 0.62) * step(bay.y, 0.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55, door);
        // Glass gives back the sky, more in some panes than others; a pale frame and sill run round it.
        float frame = pane * (1.0 - step(0.33, f.x) * step(f.x, 0.69) * step(0.36, f.y) * step(f.y, 0.75) * step(0.02, abs(f.x - 0.51)));
        vec3 glass = mix(vec3(0.035, 0.05, 0.075), vec3(0.2, 0.3, 0.42), chance(floor(cell) + vLot * 40.0) * f.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(glass, diffuseColor.rgb * 1.3, frame), pane * fine);
        diffuseColor.rgb *= 1.0 - 0.08 * (1.0 - fine) * wall;
        // Shade gathers where walls meet the ground.
        diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.0, 4.0, vMetres.y);
        // In winter the plough and the drifts leave a ragged bank of snow along the foot of the walls.
        float bank = 1.0 + 0.7 * speckle(vec2(along * 0.7, vLot * 30.0)) + 0.3 * speckle(vec2(along * 2.3, vLot * 11.0));
        float drift = (1.0 - smoothstep(bank - 0.25, bank + 0.1, vMetres.y)) * wall * snowed;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.87), drift * 0.95);
        // Flat roofs are gravel, tar or metal, whatever colour the walls are, and hold snow.
        vec3 roof = mix(vec3(0.1, 0.11, 0.12), vec3(0.42, 0.41, 0.38), fract(vLot * 7.0));
        // Gravel, a raised rim, and on the bigger roofs the boxes of heating plant with their shadows.
        vec2 q = vMetres.xz;
        // Fine gravel, and broad stains where water has stood.
        roof *= 1.0 + (speckle(q * 2.5) - 0.5) * 0.2 * (1.0 - smoothstep(0.3, 1.0, fwidth(q.x * 2.5)));
        roof *= 0.82 + 0.36 * speckle(q / 6.0 + vLot * 40.0);
        float edge = min(vSize.x * 0.5 - abs(q.x), vSize.z * 0.5 - abs(q.y));
        // Rooftop plant: each building has its own spacing and share of boxes, and each box its own size, place and shade.
        float spacing = 6.0 + 6.0 * fract(vLot * 13.0), dense = 0.55 + 0.35 * fract(vLot * 29.0);
        vec2 plot = floor(q / spacing), in_ = fract(q / spacing) * spacing;
        vec2 lot = plot + floor(vLot * 64.0 + 0.5) * 0.7;
        vec4 dice = vec4(chance(lot * 1.37 + 3.1), chance(lot * 2.11 + 7.7), chance(lot * 0.73 + 1.9), chance(lot * 1.91 + 5.3));
        vec2 from = (0.08 + 0.3 * dice.xy) * spacing, wide = (0.2 + 0.3 * dice.zw) * spacing;
        float there = step(1.0 - dense * 0.4, chance(lot + 17.0)) * step(300.0, vSize.x * vSize.z) * step(2.0, edge);
        vec2 inside = step(from, in_) * step(in_, from + wide);
        float unit = there * inside.x * inside.y;
        vec2 umbra = step(from + 0.5, in_) * step(in_, from + wide + 1.2);
        float shadowed = there * umbra.x * umbra.y * (1.0 - unit);
        roof = mix(roof, roof * 0.55, shadowed);
        roof = mix(roof, vec3(0.42, 0.44, 0.45) + 0.14 * dice.x + vec3(0.03, 0.0, -0.03) * (dice.w - 0.5), unit);
        float rim = 1.0 - step(0.45, edge);
        roof = mix(roof, diffuseColor.rgb * 1.15, rim);
        roof *= 1.0 - 0.25 * step(0.45, edge) * (1.0 - smoothstep(0.45, 1.6, edge));
        vec3 white = mix(vec3(0.75, 0.78, 0.82), roof, 0.15);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(roof, white, snowed), step(0.5, vSide.y));
        // Snow is lit by the whole sky, not only by a low orange sun, so it stays white; see the emissive lift below.
        snowy = max(drift, snowed * step(0.5, vSide.y));
      `)
      .replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(1.0, 0.72, 0.35) * night * mix(0.08 * step(abs(vSide.y), 0.5), pane * lit, fine);
        totalEmissiveRadiance += vec3(0.6, 0.64, 0.7) * 0.4 * snowy * (1.0 - night);
      `);
  };
  // A gable roof on a unit base, its ridge along x.
  const gable = new THREE.BufferGeometry().setFromPoints([
    [-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0], [-0.5, 0, 0.5], [0.5, 1, 0], [-0.5, 1, 0],
    [0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, 0], [0.5, 0, -0.5], [-0.5, 1, 0], [0.5, 1, 0],
    [0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, 0], [-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0],
  ].map(p => new THREE.Vector3(...(p as [number, number, number]))));
  gable.computeVertexNormals();
  // A hipped roof: the same, with the ends sloping too.
  const hip = new THREE.BufferGeometry().setFromPoints([
    [-0.5, 0, 0.5], [0.5, 0, 0.5], [0.25, 1, 0], [-0.5, 0, 0.5], [0.25, 1, 0], [-0.25, 1, 0],
    [0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.25, 1, 0], [0.5, 0, -0.5], [-0.25, 1, 0], [0.25, 1, 0],
    [0.5, 0, 0.5], [0.5, 0, -0.5], [0.25, 1, 0], [-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.25, 1, 0],
  ].map(p => new THREE.Vector3(...(p as [number, number, number]))));
  hip.computeVertexNormals();
  const roofing = new THREE.MeshLambertMaterial();
  // Snow lies on a pitched roof in patches, over whatever colour the shingles are.
  roofing.onBeforeCompile = shader => {
    shader.uniforms.snowed = snowed;
    shader.uniforms.night = night;
    shader.vertexShader = 'varying vec3 vMetres;\nvarying float vLot;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vMetres = position * vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vLot = fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.291);
    `);
    shader.fragmentShader = `
      float chance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float speckle(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(chance(i), chance(i + vec2(1, 0)), f.x), mix(chance(i + vec2(0, 1)), chance(i + vec2(1, 1)), f.x), f.y);
      }
    ` + 'uniform float snowed, night;\nfloat cover;\nvarying vec3 vMetres;\nvarying float vLot;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float drifts = speckle(vMetres.xz * 0.9 + vLot * 40.0) * 0.6 + speckle(vMetres.xz * 3.1) * 0.25;
      // A pitched roof under a winter sky is white nearly everywhere, with only a few bare patches.
      cover = smoothstep(0.1, 0.4, snowed * 1.15 - drifts * 0.5);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.87), cover);
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance += vec3(0.6, 0.64, 0.7) * 0.4 * cover * (1.0 - night);
    `);
  };
  const roofs = ['#6a4a43', '#454d55', '#545c4e', '#83878b', '#5b4b40', '#9a9d9e'].map(c => new THREE.Color(c));
  /** Houses get pitched roofs; large buildings stay flat. */
  const pitched = ([, , width, depth, , height]: Building) => width * depth < 260 && height <= 7;
  /** About one house in four has its roof sloping at the ends too. */
  const hipped = ([, , width, depth, angle]: Building) => (Math.floor(width * 3 + depth * 7 + angle)) % 4 === 0;
  const colours = ['#b9b4a8', '#989ea3', '#a38b78', '#d6d3ca', '#7d8a94', '#8f6a60', '#c2b49a'].map(c => new THREE.Color(c));

  function make(list: Building[]): THREE.Group | undefined {
    const ground: number[] = [];
    for (const [lat, lon] of list) {
      const h = heightAt({ lat, lon });
      if (h === null) return undefined; // Elevation still loading.
      ground.push(h);
    }
    const houses = list.filter(b => pitched(b) && !hipped(b)).length, hips = list.filter(b => pitched(b) && hipped(b)).length;
    const boxes = new THREE.InstancedMesh(box, walls, list.length), tops = new THREE.InstancedMesh(gable, roofing, houses), hipTops = new THREE.InstancedMesh(hip, roofing, hips);
    const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), size = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    let roof = 0, hipRoof = 0;
    list.forEach((b, i) => {
      const [lat, lon, width, depth, angle, height] = b;
      const at = local({ lat, lon }).setY(ground[i] - 0.5);
      // Anticlockwise from east is a positive turn about the up axis.
      turn.setFromAxisAngle(up, (angle * Math.PI) / 180);
      boxes.setMatrixAt(i, matrix.compose(at, turn, size.set(width, height + 0.5, depth)));
      boxes.setColorAt(i, colours[(width * 7 + depth * 3 + angle) % colours.length]);
      if (!pitched(b)) return;
      const across = width < depth;
      turn.setFromAxisAngle(up, ((angle + (across ? 90 : 0)) * Math.PI) / 180);
      at.y += height + 0.5;
      const span = Math.min(width, depth);
      matrix.compose(at, turn, size.set(Math.max(width, depth) + 0.6, span * 0.35, span + 0.6));
      const colour = roofs[(width + depth * 5 + angle * 3) % roofs.length];
      if (hipped(b)) {
        hipTops.setMatrixAt(hipRoof, matrix);
        hipTops.setColorAt(hipRoof++, colour);
      } else {
        tops.setMatrixAt(roof, matrix);
        tops.setColorAt(roof++, colour);
      }
    });
    const group = new THREE.Group();
    for (const mesh of [boxes, ...(houses ? [tops] : []), ...(hips ? [hipTops] : [])]) {
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    group.add(shadows.of(boxes));
    return group;
  }

  function clear() {
    for (const cell of cells.values()) {
      cell.mesh?.children.forEach(m => (m as THREE.InstancedMesh).dispose());
      cell.mesh = undefined;
    }
    group.clear();
  }

  let waiting = 0;

  return {
    get waiting() { return waiting; },
    group,
    /** Lights the windows as it gets dark; snow covers the roofs. */
    setConditions(daylight: number, snow: number) {
      snowed.value = snow;
      night.value = Math.max(0, Math.min(1, (0.7 - daylight) * 2));
    },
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
      waiting = cells.size ? 0 : 1;
      for (const cell of cells.values()) {
        const near = Math.abs(cell.centre.lat - at.lat) < 0.1 && distanceNm(cell.centre, at) < SHOW_NM;
        if (near && !cell.mesh) waiting++;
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
