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
