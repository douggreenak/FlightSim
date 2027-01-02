/**
 * Where an airliner stands at a gate, from the end of its jet bridge and the heading of the stand.
 * Axes as in the scene: x east, z south. Heading is degrees true, the way the nose points.
 */

/** How far ahead of the model's origin the front left door is, metres. */
export const DOOR_AHEAD = 13;
/** From the aircraft's centre line to the middle of the bridge's cab: the fuselage's half width and half the cab's depth. */
export const CAB_ASIDE = 3.2;

export interface StandPose {
  nose: { x: number; z: number };
  /** Toward the aircraft's left. */
  left: { x: number; z: number };
  /** Where the model's origin goes. */
  origin: { x: number; z: number };
  /** Rotation about the vertical for a model whose nose points to -z at zero. */
  yaw: number;
}

export function standPose(cab: { x: number; z: number }, headingDeg: number): StandPose {
  const h = (headingDeg * Math.PI) / 180;
  const nose = { x: Math.sin(h), z: -Math.cos(h) };
  const left = { x: nose.z, z: -nose.x };
  return {
    nose, left,
    origin: { x: cab.x - nose.x * DOOR_AHEAD - left.x * CAB_ASIDE, z: cab.z - nose.z * DOOR_AHEAD - left.z * CAB_ASIDE },
    yaw: Math.atan2(-nose.x, -nose.z),
  };
}

/** A place in the aircraft's own frame, `ahead` along the nose and `right` of the centre line, in scene axes. */
export function fromStand(pose: StandPose, ahead: number, right: number) {
  return { x: pose.origin.x + pose.nose.x * ahead - pose.left.x * right, z: pose.origin.z + pose.nose.z * ahead - pose.left.z * right };
}

/** Where the model's origin lies, as latitude and longitude, when the end of the bridge is at `cab`. */
export function standLatLon(cab: { lat: number; lon: number }, headingDeg: number) {
  const pose = standPose({ x: 0, z: 0 }, headingDeg);
  // Scene axes: x east, z south.
  return { lat: cab.lat - pose.origin.z / 111320, lon: cab.lon + pose.origin.x / (111320 * Math.cos((cab.lat * Math.PI) / 180)) };
}

/**
 * The pavement of one stand, as an outline of latitude and longitude (the first point repeated at the end): from under the
 * end of the bridge to the taxilane in front, wide enough for the wings and the ground crew, and wide enough that the stands of a
 * concourse (45 to 55 m apart) overlap into one ramp. The map draws only scraps of
 * the airline ramps, and the ground showed through between them; these pads, side by side along a concourse, make the ramp.
 */
export function gatePad(bridge: [number, number][], headingDeg: number, behind = 36, ahead = 78, half = 44): [number, number][] {
  const cab = bridge[bridge.length - 1];
  // A pose with the bridge's end at the origin: scene axes, x east and z south.
  const pose = standPose({ x: 0, z: 0 }, headingDeg);
  const at = (along: number, right: number): [number, number] => {
    const p = fromStand(pose, along, right);
    return [Math.round((cab[0] - p.z / 111320) * 1e6) / 1e6, Math.round((cab[1] + p.x / (111320 * Math.cos((cab[0] * Math.PI) / 180))) * 1e6) / 1e6];
  };
  // Along the nose, measured from the model's origin (the door is DOOR_AHEAD ahead of it).
  const from = DOOR_AHEAD - behind, to = ahead;
  const ring = [at(from, -half), at(to, -half), at(to, half), at(from, half)];
  return [...ring, ring[0]];
}

/** The pavement of a stand the map gives only a point for (a number painted on the apron): a square of `half` metres a side round it. */
export function barePad(at: [number, number], half = 38): [number, number][] {
  const dLat = half / 111320, dLon = half / (111320 * Math.cos((at[0] * Math.PI) / 180));
  const ring: [number, number][] = [[at[0] - dLat, at[1] - dLon], [at[0] - dLat, at[1] + dLon], [at[0] + dLat, at[1] + dLon], [at[0] + dLat, at[1] - dLon]];
  return [...ring, ring[0]];
}

/** Whether `p` lies inside the ring `poly` (metres). */
function inside(poly: [number, number][], x: number, y: number): boolean {
  let in_ = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) in_ = !in_;
  }
  return in_;
}

/**
 * The gaps between pads that stand side by side, as outlines to be paved too: where a concourse bends, the pads of the stands
 * fan apart and leave wedges and notches of bare ground that no stand owns. A morphological closing on a grid: what lies within
 * `reach` metres of pavement on every side (so gaps up to twice `reach` wide are filled; the open edge of the ramp is not,
 * since pavement there lies on one side only). Rectangles of latitude and longitude (the first point repeated at the end), one per run of cells.
 */
export function infillPads(pads: [number, number][][], reach = 40, cell = 5, least = 100): [number, number][][] {
  if (!pads.length) return [];
  const lat0 = pads[0][0][0], lon0 = pads[0][0][1], mLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const flat = pads.map(ring => ring.map(([lat, lon]): [number, number] => [(lon - lon0) * mLon, (lat - lat0) * 111320]));
  const xs = flat.flat().map(p => p[0]), ys = flat.flat().map(p => p[1]), margin = reach + 2 * cell;
  const x0 = Math.min(...xs) - margin, y0 = Math.min(...ys) - margin;
  const w = Math.ceil((Math.max(...xs) + margin - x0) / cell), h = Math.ceil((Math.max(...ys) + margin - y0) / cell);
  const covered = new Uint8Array(w * h);
  // Each pad only over the cells of its own bounding box.
  for (const poly of flat) {
    const px = poly.map(p => p[0]), py = poly.map(p => p[1]);
    const i0 = Math.max(0, Math.floor((Math.min(...px) - x0) / cell)), i1 = Math.min(w - 1, Math.ceil((Math.max(...px) - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(...py) - y0) / cell)), j1 = Math.min(h - 1, Math.ceil((Math.max(...py) - y0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (inside(poly, x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell)) covered[j * w + i] = 1;
  }
  const r = Math.max(1, Math.round(reach / cell)), disk: [number, number][] = [];
  for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) if (di * di + dj * dj <= r * r) disk.push([di, dj]);
  const sweep = (from: Uint8Array, all: boolean) => {
    const out = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let hit = all;
      for (const [di, dj] of disk) {
        const a = i + di, b = j + dj, on = a >= 0 && b >= 0 && a < w && b < h && from[b * w + a] === 1;
        if (all ? !on : on) { hit = !all; break; }
      }
      out[j * w + i] = hit ? 1 : 0;
    }
    return out;
  };
  const closed = sweep(sweep(covered, false), true);
  // What the closing added, as runs along x; runs of the same span in the next row join up.
  const rects: { i0: number; i1: number; j0: number; j1: number }[] = [];
  let open: typeof rects = [];
  for (let j = 0; j < h; j++) {
    const row: typeof rects = [];
    for (let i = 0; i < w; i++) {
      if (closed[j * w + i] !== 1 || covered[j * w + i] === 1) continue;
      let e = i;
      while (e + 1 < w && closed[j * w + e + 1] === 1 && covered[j * w + e + 1] !== 1) e++;
      const above = open.find(o => o.i0 === i && o.i1 === e);
      if (above) { above.j1 = j; row.push(above); } else { const rect = { i0: i, i1: e, j0: j, j1: j }; rects.push(rect); row.push(rect); }
      i = e;
    }
    open = row;
  }
  // A little overlap into what is paved already, so that no crack lies between the rectangle and its neighbour.
  const grow = cell * 0.5;
  // Specks along the outer edge (a notch at a rounded corner) are not worth a piece of pavement of their own.
  return rects.filter(r => (r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1) * cell * cell >= least).map(({ i0, i1, j0, j1 }) => {
    const [west, east, south, north] = [x0 + i0 * cell - grow, x0 + (i1 + 1) * cell + grow, y0 + j0 * cell - grow, y0 + (j1 + 1) * cell + grow];
    const at = (x: number, y: number): [number, number] => [Math.round((lat0 + y / 111320) * 1e6) / 1e6, Math.round((lon0 + x / mLon) * 1e6) / 1e6];
    const ring = [at(west, south), at(west, north), at(east, north), at(east, south)];
    return [...ring, ring[0]];
  });
}

/** What a link's `gate=` names: the stand of a gate at Fairbanks (`gate=4`) or Anchorage (`gate=ANC:B-5`), nose toward the terminal, as a flight's start. */
export function gateStart(spec: string | null, data: Record<string, unknown> | null | undefined): { lat: number; lon: number; headingTrue: number; groundElevFt: number } | null {
  if (!spec || !data) return null;
  const [code, ref] = spec.includes(':') ? [spec.split(':')[0].toUpperCase(), spec.split(':').slice(1).join(':')] : ['FAI', spec];
  const field = data[code] as { gates?: { ref: string; bridge: [number, number][]; head: number }[] } | undefined;
  const gate = field?.gates?.find(g => g.ref.toLowerCase() === ref.trim().toLowerCase());
  if (!gate || !gate.bridge.length) return null;
  const last = gate.bridge[gate.bridge.length - 1];
  return { ...standLatLon({ lat: last[0], lon: last[1] }, gate.head), headingTrue: gate.head, groundElevFt: code === 'ANC' ? 128 : 439 };
}
