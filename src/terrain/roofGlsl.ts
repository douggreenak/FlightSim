/**
 * Flat-roof membrane, shared by the town's boxes (`buildings.ts`) and the campus outlines (`campus.ts`).
 *
 * A big flat roof is not a grid of squares: it is sheets of membrane or metal rolled out side by side, each a shade of its own, in
 * bays that weather alike, with a thin dark seam between sheets and broad soft stains from standing water. Every part is smooth
 * (no hard-edged cells, so no checker), low in contrast, and fades toward its mean where a pixel covers a sheet, so that from
 * a few hundred metres up it is a plain tone and not shimmer.
 *
 * `membrane(q, lot, area, roof)` takes the place on the roof in metres (`q`), the building's number from 0 to 1 (`lot`), the
 * roof's area in square metres and the roof colour, and returns the colour.
 */
export const MEMBRANE_GLSL = `
float mChance(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mChance(i), mChance(i + vec2(1.0, 0.0)), f.x), mix(mChance(i + vec2(0.0, 1.0)), mChance(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 membrane(vec2 q, float lot, float area, vec3 roof) {
  // 0 on a small roof, 1 on a warehouse: the bigger the roof the gentler its contrast, because a big roof is seen from afar.
  float big = smoothstep(500.0, 2500.0, area);
  // Broad weathering: soft blotches at three scales, with no edges.
  float stain = mNoise(q / 3.5 + lot * 31.0) * 0.45 + mNoise(q / 11.0 + lot * 17.0) * 0.4 + mNoise(q / 29.0 + lot * 9.0) * 0.5;
  roof *= 1.0 + (stain - 0.675) * mix(0.42, 0.2, big);
  // Sheets rolled out across the roof, one way or the other by building.
  float sheetW = 1.0 + 0.83 * fract(lot * 5.0);
  float across = fract(lot * 13.0) > 0.5 ? q.x : q.y;
  float sheet = across / sheetW;
  float span = fwidth(sheet);
  float fade = 1.0 - smoothstep(0.3, 0.8, span);
  float idx = floor(sheet);
  // Each sheet a shade of its own, and bays of several sheets that have aged alike.
  float bay = floor(idx / (3.0 + floor(lot * 5.0)));
  roof *= 1.0 + ((mChance(vec2(idx, lot * 77.0)) - 0.5) * 0.08 + (mChance(vec2(bay, lot * 53.0)) - 0.5) * 0.14) * fade;
  // The seam: a thin dark line where two sheets meet, a little lighter where it is heat-welded.
  float edge = min(fract(sheet), 1.0 - fract(sheet)) * sheetW;
  float seam = (1.0 - smoothstep(0.02, 0.05 + span * sheetW, edge)) * fade;
  roof *= 1.0 - 0.07 * seam;
  // A fine grain that is gone by the time a pixel covers a few centimetres more than a gravel chip.
  roof *= 1.0 + (mNoise(q * 3.0) - 0.5) * 0.08 * (1.0 - smoothstep(0.4, 1.2, fwidth(q.x * 3.0)));
  return roof;
}
`;
