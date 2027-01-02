import * as THREE from 'three';
import { builtOn } from './buildings';
import { BEAM, type Atmosphere } from '../atmosphere';
import { AURORA_GLSL } from '../auroraShader';
import { SKY_VIEW_LOOKUP } from '../skyLut';
import type { LatLon } from '../nav/geo';
import { carriesRing, CELL_M, CELL_M_DENSE, gridFor, LOW_TREE_SCALE, RING_M } from './forest';
import { blend, CLASS_TINT, CURVE_KNOTS, DEFAULT_GAIN, DEFAULT_TINT, KNOT_COUNT, matchGain } from './match';
import { noiseTexture } from './noise';
import { landDetailTexture } from './landDetail';
import { relief } from './relief';
import { add as addCost, time } from '../work/meter';
import { latticeIndex, unpackSpots } from '../work/jobs';
import { finishFloor, sharedPool } from '../work/shared';
import { createGate } from '../work/gate';
import type { Spot } from './forest';
import type { Shadows } from './shadows';
import { createTreeKinds, crownReach, type Placed } from './trees';
import type { Shown, Stand } from './batches';
import { nearWater } from './grass';
import type { Lot, Road } from './roads';
import { createWater, maskReach, SHORE_RANGE_M, type Water } from './water';
import { SUN_SHADOW_GLSL, TERRAIN_LAYER } from './sunShadow';
import { WET_GLSL } from '../wet';
import { createElevation, download, imagery, type Dem } from './source';
import { GROUP, remoteVegetation, type Slice } from './vegetation';
import { within } from './polygons';
import { PAVED_SINK_M } from './pavement';
import { airMask, type AirZone } from './airZone';
import { roofColour, type Rgb } from './roofs';
import { children, demTile, DETAIL, type Detail, MAX_ZOOM, MOUNTAIN_SPAN_M, rootTiles, segmentsFor, tileDistanceM, tileKey, tilePoint, tileWidthM, tileXY, wantsSplit, type Tile } from './tiles';

const NEAR_TREES_M = 600;

/** The finest tile a tier draws; it carries the single trees, and the two levels above it the stands. */
const finestZoom = (d: { maxZoom: number }) => Math.min(MAX_ZOOM, d.maxZoom);
/** Width in metres of a tile of this zoom near Fairbanks. */
const widthAt = (z: number) => tileWidthM({ z, x: 0, y: Math.floor(4286 * 2 ** (z - 14)) });
/** How far single trees and the stands of cheap ones reach, in metres, for a tier. */
const treeReachOf = (d: Detail) => (d.canopy > 0 ? d.canopy : widthAt(finestZoom(d) - 1) * d.reach * 1.2);
const ringReachOf = (d: Detail) => Math.max(widthAt(finestZoom(d) - 3) * d.reach * 0.95, RING_M);
/** Whether the finest tiles plant single trees: the tiers with `scenery`, and Low, whose few cheap cones reach no further than `canopy` metres. */
const plantsTrees = (d: Detail) => d.scenery || d.canopy > 0;
/** Whether a tile wider than the finest one carries the canopy ring (every tier with scenery has one, out to `RING_M`). */
const isRingTile = (t: { z: number }, d: Detail) => d.scenery && t.z < finestZoom(d) && carriesRing(widthAt(t.z), d.reach);
/** Metres a grid square covers on the finest tiles: the tiers that draw many trees plant them as close as the painted crowns. */
const cellOf = (d: Detail) => (d.trees.near >= 12000 ? CELL_M_DENSE : CELL_M);

/** The trees of a tile, in one stand or (on wide finest tiles) one for each quarter, each with the tile it covers. */
interface Planted { stand: Stand; tile: Tile }
/** `span` is the metres between the lowest and highest ground in a built tile; mountain tiles are cut finer and split from further off. */
interface Node { span?: number; mesh?: THREE.Mesh; stands?: Planted[]; built?: number; loading?: boolean; failed?: number; used: number }

/** Streams textured terrain around the aircraft, finer when closer. */
export function createTerrain(local: (p: LatLon) => THREE.Vector3, flatten: (p: LatLon, m: number, spacingM?: number) => number, anisotropy: number, air: Atmosphere, shadows: Shadows,
  cutBack: (p: LatLon) => boolean = () => false, sunShadow: Record<string, { value: unknown }> = {}, origin?: () => LatLon) {
  const group = new THREE.Group();
  /** Workers for the heavy, pure parts of building a tile (work/jobs.ts); inline where there are none. */
  const pool = sharedPool();
  /** Tiles finish on the page a few a frame (work/gate.ts); a weak chip gets a smaller share of each frame. */
  const finishing = createGate({ floorMs: finishFloor, share: 0.25, maxWaitMs: 400 });
  const elevation = createElevation();
  const water = createWater();
  const dry = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  /** The shore field of a tile with no water: far outside it. */
  const noShore = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
  noShore.needsUpdate = true;
  dry.needsUpdate = true;
  const detailMap = noiseTexture();
  /** Grass, gravel, tundra and sand patterns that the ground shader lays over the pictures close to the ground, by land cover. */
  const landMap = landDetailTexture(Math.min(anisotropy, DETAIL.normal.aniso));
  /** Land cover and tree height; the ground shader reads a slice of it for each tile. */
  const vegetation = remoteVegetation(import.meta.env.BASE_URL, download);
  const noVeg = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  noVeg.needsUpdate = true;
  /** The slice of the data over a tile as a nearest-filtered texture, or null where there is none. */
  const vegTexture = (slice: Slice | null) => {
    if (!slice) return null;
    const texture = new THREE.DataTexture(slice.rgba, slice.size, slice.size);
    texture.magFilter = texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  };
  /** How much the dark ground in the distant pictures is brightened to meet the close ones; learned as tiles arrive. */
  const regionGains = new Map<string, { value: THREE.Vector3 }>();
  const REGION_ZOOM = 8;
  /** The leftover brightening for the ground a tile lies on, one for each 60 km or so, shared by its tiles and learned as close pictures arrive. */
  const gainFor = (t: Tile) => {
    const c = tilePoint(t, 0.5, 0.5), xy = tileXY(c, REGION_ZOOM), key = `${Math.floor(xy.x)},${Math.floor(xy.y)}`;
    let g = regionGains.get(key);
    if (!g) regionGains.set(key, (g = { value: new THREE.Vector3(...DEFAULT_GAIN) }));
    return g;
  };
  let built: (lat: number, lon: number) => boolean = () => false;
  let nodes = new Map<string, Node>();
  let frame = 0, pending = 0;
  /** Goes up when the map data changes, and tiles built before then are due to be redone. */
  let version = 0;
  let detail: Detail = DETAIL.normal;
  /** A number that changes when other tiles are on show, so that what is cast from them can be redone. */
  let shownHash = 0, shownBefore = 0, revision = 0;
  /** Metres within which every tile is one of the closest, and so has its trees. */
  const treeReach = { value: treeReachOf(DETAIL.normal) };
  /** Metres within which the wider tiles' stands of cheap trees thin out to nothing; beyond is only the picture. */
  const ringReach = { value: ringReachOf(DETAIL.normal) };
  /** Lights the imagery by the slope of the ground, whitens it in winter and sharpens it close up. */
  const dress = (mask: THREE.Texture, shore: THREE.Texture, coarse: boolean, coarseGain: { value: THREE.Vector3 }, planted = 0, lite = false, veg: THREE.Texture = noVeg, tileM = 1, meshM = 1, airMap: THREE.Texture = dry) => (shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => {
    const drawn = (mask.image as { width?: number } | null)?.width ?? 1, width = drawn > 1 ? drawn : 256;
    const reach = (metres: number) => maskReach(metres, tileM, width);
    Object.assign(shader.uniforms, air, sunShadow, { treeReach, ringReach, coarseGain, waterMask: { value: mask }, shoreMap: { value: shore }, vegMap: { value: veg }, airMap: { value: airMap }, tileM: { value: tileM }, meshM: { value: meshM }, detailMap: { value: detailMap }, landMap: { value: landMap }, coarse: { value: coarse ? 1 : 0 }, planted: { value: planted }, shallows: { value: reach(25).lod }, bankLod: { value: reach(14).lod }, softLod: { value: reach(5).lod }, shoreStep: { value: reach(4.5).step } });
    shader.vertexShader = 'varying vec3 vSlope;\nvarying vec3 vAt;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      vSlope = normal;
      vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;
    `);
    // The lite variant leaves out the finest layers of noise and most of the extra texture reads, for weak graphics chips.
    shader.fragmentShader = `
      #define ALPINE_HAZE
      ${lite ? '#define LITE\n#define NEXT_TAPS 4\n#define NEXT_NEAR 750.0\n#define BLUR3 blur3\n#define AROUND dot(blur3, vec3(0.299, 0.587, 0.114))' : '#define NEXT_TAPS 8\n#define NEXT_NEAR 450.0\n#define BLUR3 texture2D(map, vMapUv, 3.0).rgb\n#define AROUND dot(texture2D(map, vMapUv, 1.0).rgb, vec3(0.299, 0.587, 0.114))'}
      uniform float shallows, bankLod, softLod, shoreStep, snow, snowLine, autumn, daylight, dull, time, coarse, planted, treeReach, ringReach, cloudBase, cloudShade, tileM, meshM;
      uniform vec3 coarseGain;
      // The curve that takes the Sentinel pictures to the look of the USGS ones (see match.ts).
      const float CURVE[${KNOT_COUNT + 1}] = float[${KNOT_COUNT + 1}](${CURVE_KNOTS.map(k => k.toFixed(3)).join(', ')});
      // Keeps the colour of a Sentinel picture and takes its brightness to that of the USGS ones.
      vec3 satelliteCurve(vec3 c) {
        float l = dot(c, vec3(0.299, 0.587, 0.114)), u = sqrt(clamp(l, 0.0, 1.0)) * ${KNOT_COUNT}.0;
        int i = min(int(floor(u)), ${KNOT_COUNT - 1});
        return min(c * mix(CURVE[i], CURVE[i + 1], u - float(i)) / max(l, 0.0001), 1.0);
      }
      // What is left of the colour difference once the brightness is matched: by land cover class where the data says what the
      // ground is, otherwise the learned one for the region (set at the top of the picture's colour).
      const vec3 CLASS_TINT[${CLASS_TINT.length}] = vec3[${CLASS_TINT.length}](${CLASS_TINT.map(k => `vec3(${k.join(', ')})`).join(', ')});
      vec3 satTint = vec3(1.0);
      // A Sentinel colour as the USGS picture would show it: the curve, then what is left of the colour difference where it is dark.
      vec3 toUsgs(vec3 c) {
        vec3 m = satelliteCurve(c);
        m *= mix(vec3(1.0), satTint, 1.0 - smoothstep(0.35, 0.65, dot(m, vec3(0.299, 0.587, 0.114))));
        // Lifting the darks lifts their colour too; the mosaic's late-season tundra comes out too rusty.
        return mix(vec3(dot(m, vec3(0.299, 0.587, 0.114))), m, 0.86);
      }
      uniform vec2 wind;
      uniform vec3 moonDir, nightCast;
      uniform float moonLit, aurora, skyDetail;
      uniform vec3 auroraAt;
      uniform vec3 cloudArea;
      uniform sampler2D cloudMap;
      uniform vec3 sunDir, sunColor, horizon, zenith;
      uniform float lutOn, exposure, skyDull;
      uniform vec2 twilightBand;
      ${SKY_VIEW_LOOKUP}
      uniform sampler2D waterMask, shoreMap, detailMap, vegMap, landMap, airMap;
      varying vec3 vSlope, vAt;
      // The sky as the dome draws it in a direction (linear light), for water to mirror: the baked table as the sun lights it (and a faint
      // blue night once the sun is far down, where the table is only noise), greyed under cloud, with the Earth's shadow band after sunset.
      // The sun's own narrow glare is not here: the glitter below draws it. Nothing is sun-coloured once the sun is below the horizon.
      vec3 waterSky(vec3 d) {
        float up = clamp(d.y, 0.0, 1.0), near = max(dot(d, sunDir), 0.0);
        float above = smoothstep(-0.03, 0.08, sunDir.y);
        vec3 c;
        if (lutOn > 0.5) {
          float lit = smoothstep(-0.30, -0.18, sunDir.y);
          c = skyLookup(d, sunDir) * exposure * lit + vec3(0.0024, 0.0037, 0.0103) * (1.0 - lit);
          c = mix(c, mix(horizon, zenith, pow(up, 0.55)), skyDull);
          if (twilightBand.x > 0.0) {
            float angle = degrees(acos(clamp(dot(d, -sunDir), -1.0, 1.0))), radius = twilightBand.y;
            float inside = 1.0 - smoothstep(radius - 1.6, radius + 0.5, angle);
            float belt = smoothstep(radius - 0.6, radius + 1.8, angle) * (1.0 - smoothstep(radius + 1.8, radius + 9.0, angle));
            float low = 1.0 - smoothstep(0.12, 0.42, d.y);
            float away = smoothstep(0.2, 0.9, 0.5 - 0.5 * dot(normalize(d.xz + 1e-4), normalize(sunDir.xz + 1e-4)));
            float k = twilightBand.x * (1.0 - skyDull) * low * away;
            c *= mix(vec3(1.0), vec3(0.62, 0.7, 0.92), inside * k * 0.7);
            c = mix(c, c * vec3(1.4, 0.9, 0.98), belt * k * 0.6);
          }
          c += sunColor * (1.0 - skyDull) * above * (pow(near, 64.0) * 0.07 + pow(near, 12.0) * 0.016);
          // In twilight the mirror keeps the sky's brightness and a third of its colour, cooled: a lake is steel-blue glass under the glow, not
          // painted in the sunset's own orange and pink (the eye sees little colour in the dusk, as on the land).
          c = mix(c, dot(c, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.8, 0.92, 1.2), 0.65 * (1.0 - smoothstep(-0.08, 0.12, sunDir.y)));
        } else {
          c = mix(horizon, zenith, pow(up, 0.55)) + sunColor * (1.0 - dull) * above * pow(near, 8.0) * 0.12;
        }
        return c;
      }
      ${BEAM}
      uniform float wetFilm, wetPuddle, wetIce;
      ${WET_GLSL}
      ${AURORA_GLSL}
      ${SUN_SHADOW_GLSL}
      // Ridged noise for mountain faces: creases run along one level of the soft noise, so they join up like ridge lines.
      // The crease is rounded a little (no kink), or the lit and shaded sides of every crease read as a comb of fine dark lines.
      float ridgeNoise(vec2 p) { float d = 2.0 * texture2D(detailMap, p).r - 1.0; return 1.1 - sqrt(d * d + 0.012); }
      // Adds one size of ridges to a slope g and to a gully shade, stretched by lengthen down the fall line, as gullies run.
      // The noise tile is L metres across and its biggest features an eighth of that: it is that size which must stay a few
      // pixels wide, or the ridges alias into a fur. Left out where the mesh already carries ridges of that size (meshM).
      void ridgeLayer(float L, float steepness, float tone, float lengthen, vec2 down, float meshM, float pix, inout vec2 g, inout float gully) {
        float w = (1.0 - smoothstep(meshM * 1.5, meshM * 4.0, L * 0.125)) * smoothstep(pix * 4.0, pix * 10.0, L * 0.125);
        if (w <= 0.0) return;
        // Ridges come in patches of this size with smooth face between, each size in its own places, so there is no even comb.
        w *= 0.06 + 0.94 * smoothstep(0.5, 0.72, textureLod(detailMap, vAt.xz / (L * 1.9) + L * 0.0137, 3.0).r);
        vec2 across = vec2(-down.y, down.x);
        vec2 at = vAt.xz;
#ifndef LITE
        // The place the noise is read from is bent by a slower noise, so that the gullies wander and fork like cut ones
        // and no repeat of the texture shows as a regular pattern.
        at += (vec2(textureLod(detailMap, at / (L * 2.3), 4.5).r, textureLod(detailMap, at.yx / (L * 2.3) + 0.37, 4.5).r) - 0.5) * L * 0.9;
#endif
        vec2 p = vec2(dot(at, across) / L, dot(at, down) / (L * lengthen));
        float a = ridgeNoise(p), b = ridgeNoise(p + vec2(0.01, 0.0)), c = ridgeNoise(p + vec2(0.0, 0.01));
        g += (across * (b - a) + down * ((c - a) / lengthen)) * (24.0 * steepness * w);
        gully += (a - 0.5) * w * tone;
      }
      // All sizes for one fall-line direction.
      // The slope of the two big layers goes to gc as well: that is the slope for deciding where snow lies and rock shows,
      // while the finer ones only shade, so that no per-pixel noise cuts the snow line into dashes.
      void ridgeSet(vec2 down, float meshM, float pix, float weight, inout vec2 g, inout vec2 gc, inout float gully) {
        vec2 sg = vec2(0.0);
        float sy = 0.0;
        ridgeLayer(1400.0, 0.18, 0.9, 1.8, down, meshM, pix, sg, sy);
        ridgeLayer(620.0, 0.24, 0.9, 1.8, down, meshM, pix, sg, sy);
        ridgeLayer(210.0, 0.14, 0.6, 1.6, down, meshM, pix, sg, sy);
        gc += sg * (weight * 0.45);
#ifndef LITE
        ridgeLayer(72.0, 0.05, 0.3, 2.2, down, meshM, pix, sg, sy);
        ridgeLayer(25.0, 0.025, 0.15, 2.2, down, meshM, pix, sg, sy);
#endif
        g += sg * weight;
        gully += sy * weight;
      }
      // A hash of the cell a point lies in. Not the sine hash: its argument runs to millions once the ground is tens of
      // kilometres from the origin, where the sine loses its low bits and the hash falls into diagonal rows (the cross-hatch on far forest).
      float speck(vec2 p) {
        vec3 q = fract(vec3(floor(p).xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      // How much of the land cover round uv is glacier ice, as the bilinear blend of the four cells.
      float softIce(vec2 uv) {
        vec2 size = vec2(textureSize(vegMap, 0)), q = uv * size - 0.5, f = fract(q), o = (floor(q) + 0.5) / size;
        float ice = 0.0;
        for (int k = 0; k < 4; k++) {
          vec2 at = vec2(float(k % 2), float(k / 2));
          vec4 t = texture2D(vegMap, o + at / size);
          ice += mix(1.0 - f.x, f.x, at.x) * mix(1.0 - f.y, f.y, at.y) * step(abs(floor(t.r * 255.0 + 0.5) - 11.0), 0.5) * step(0.5, t.b);
        }
        return ice;
      }
      // The noise level at which a tile of t metres has about one texel to a pixel, seen from far metres.
      float noiseLod(float t, float far) { return clamp(log2(far * 0.4 / t), 0.0, 7.0); }
      // The land cover classes 2 to 11 as the bilinear blend of the four cells round uv (each cell counts where the data has something).
      void softCover(vec2 uv, out vec4 a, out vec4 b, out vec4 c) {
        vec2 size = vec2(textureSize(vegMap, 0)), q = uv * size - 0.5, f = fract(q), o = (floor(q) + 0.5) / size;
        a = b = c = vec4(0.0);
        for (int k = 0; k < 4; k++) {
          vec2 at = vec2(float(k % 2), float(k / 2));
          vec4 t = texture2D(vegMap, o + at / size);
          float w = mix(1.0 - f.x, f.x, at.x) * mix(1.0 - f.y, f.y, at.y) * step(0.5, t.b), cls = floor(t.r * 255.0 + 0.5);
          a += w * vec4(step(abs(cls - 2.0), 0.5), step(abs(cls - 3.0), 0.5), step(abs(cls - 4.0), 0.5), step(abs(cls - 5.0), 0.5));
          b += w * vec4(step(abs(cls - 6.0), 0.5), step(abs(cls - 7.0), 0.5), step(abs(cls - 8.0), 0.5), step(abs(cls - 9.0), 0.5));
          c += w * vec4(step(abs(cls - 10.0), 0.5), step(abs(cls - 11.0), 0.5), 0.0, 0.0);
        }
      }
      // A round crown or bush of radius r seen from above, at an offset from its centre: x is how much of the
      // pixel it covers, y how brightly the sun lights that part of the dome.
      // The last argument turns the light for this crown alone (radians): crowns are not all the same shape, and a sun that lights every one from
      // the same side made a sheet of bright and dark pairs all leaning one way, which read as brush strokes (#259, Delta forest).
      vec2 dome(vec2 offset, float r, float own) {
        float rr = length(offset) / r;
        float cover = 1.0 - smoothstep(0.82, 1.04, rr);
        vec3 n = normalize(vec3(offset.x / r, sqrt(max(1.0 - rr * rr, 0.0)) * 1.15 + 0.2, offset.y / r));
        vec3 sun = normalize(vec3(sunDir.x, max(sunDir.y, 0.15), sunDir.z));
        float c = cos(own), s = sin(own);
        sun.xz = vec2(c * sun.x - s * sun.z, s * sun.x + c * sun.z);
        // Part of the light is from the whole sky, the same from every side.
        return vec2(cover, mix(max(dot(n, sun), 0.0), 0.35 + 0.65 * n.y, 0.3));
      }
      float grain(vec2 p) {
        vec2 f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(speck(p), speck(p + vec2(1, 0)), u.x), mix(speck(p + vec2(0, 1)), speck(p + vec2(1, 1)), u.x), u.y);
      }
      // One lattice of crowns: x is the cover of the pixel, y how brightly the sun lights that part of the dome, z the
      // crown's own tone. Each has its own size (about half to one and a half times the average, kept inside its square so
      // that no crown is cut flat), a lumpy outline, and is left out with probability gap. The seed moves a class of forest
      // onto a lattice of its own.
      // The lattice is turned by an angle of its own for each seed and bent by a slow wander (up to about half a cell, with a
      // gradient under one so that it never folds), so that its rows run in no one direction and two of them never beat
      // together into a cross-hatch.
      vec3 crownLattice(vec2 p, float m, float seed, float gap) {
        float turn = 0.4 + seed * 0.737, ct = cos(turn), st = sin(turn);
        p = mat2(ct, -st, st, ct) * p;
        float bend = grain(p / (m * 5.3) + seed * 0.37) * 6.2832;
        p += m * 0.46 * vec2(cos(bend), sin(bend));
        vec2 cell = p / m, stem = floor(cell) + seed;
        vec2 spot = vec2(speck(stem), speck(stem + 17.0)) * 0.6 + 0.2;
        float room = min(min(spot.x, 1.0 - spot.x), min(spot.y, 1.0 - spot.y));
        float r = min(0.16 + 0.3 * speck(stem + 23.0) * speck(stem + 29.0) + 0.06 * speck(stem + 31.0), room * 0.96 + 0.02);
        // The outline wanders with a second, finer noise, so that crowns are not all discs.
        r *= 0.86 + 0.28 * grain(p / (m * 0.33) + seed);
        vec2 d = dome(fract(cell) - spot, r, (speck(stem + 61.0) - 0.5) * 2.6);
        return vec3(d.x * step(gap, speck(stem + 41.0)), d.y, 0.62 + 0.76 * speck(stem + 53.0));
      }
    ` + shader.fragmentShader.replace('#include <map_fragment>', `
      // The picture is laid on from straight above, so on a slope its texels are stretched downhill into streaks.
      // The slope of the drawn triangles counts as well as the smoothed one: far tiles are coarse and their faces steeper than their corners.
      float tilt = mix(normalize(vSlope).y, abs(normalize(cross(dFdx(vAt), dFdy(vAt))).y), 0.6);
      vec4 ground = texture2D(map, vMapUv, 2.6 * smoothstep(0.88, 0.5, tilt));
      // How bright the picture itself is here, before sharpening (which low down is strong and would make every field look rough to the test for one).
      float rawLight = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      vec4 veg0 = texture2D(vegMap, vMapUv);
      // Forest seen obliquely from low down: a texel of the picture (about 5 m) is magnified over several pixels, and stretched along the
      // line of sight by the slant, so its blotches of light and dark become streaks running away from the aircraft, like brush strokes
      // (#259, the Delta forest); sharpening made them harder. From about 150 m out the forest is taken from a round, softer footprint
      // instead (applied after the sharpening below) and the crowns painted over it carry the texture.
      float photoSmooth = 0.0, smoothLod = 1.2;
#ifndef LITE
      {
        float cls = floor(veg0.r * 255.0 + 0.5);
        float treed = mix(1.0 - smoothstep(0.1, 0.2, dot(ground.rgb, vec3(0.299, 0.587, 0.114))), step(1.5, cls) * step(cls, 8.5), step(0.5, veg0.b));
        vec2 gx = dFdx(vMapUv) * vec2(textureSize(map, 0)), gy = dFdy(vMapUv) * vec2(textureSize(map, 0));
        photoSmooth = treed * smoothstep(60.0, 260.0, length(vAt - cameraPosition));
        smoothLod = clamp(log2(max(max(length(gx), length(gy)), 1.0)) + 1.2, 1.2, 6.0);
      }
#endif
      // The map's mask of water, roads and town at this place, read once.
      vec3 maskHere = texture2D(waterMask, vMapUv).rgb;
      // Metres from the mapped shore, inland (water) positive (see shoreField in water.ts): smooth between the mask's pixels, which a blur of the mask is not.
      // Read here, once, for every tier: beside water the sand and the haze clean-up below go by it and not by the land cover's 100 m cells.
      float shoreAt = (texture2D(shoreMap, vMapUv).r - 0.5) * ${(2 * SHORE_RANGE_M).toFixed(1)};
      satTint = mix(coarseGain, CLASS_TINT[int(veg0.r * 255.0 + 0.5)] * vec3(${DEFAULT_TINT.join(', ')}), step(0.5, veg0.b));
#ifdef LITE
      vec3 blur3 = texture2D(map, vMapUv, 3.0).rgb;
#endif
      // The far pictures are soft and their shaded slopes have lost their edge; sharpen them with distance.
      float remote = coarse * smoothstep(4000.0, 20000.0, length(vAt - cameraPosition));
      ground.rgb = max(ground.rgb + (ground.rgb - texture2D(map, vMapUv, 2.0).rgb) * 1.1 * remote, 0.0);
      float light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      // The distant pictures come from another satellite and show forest much darker than the near ones.
      ground.rgb = mix(ground.rgb, toUsgs(ground.rgb), coarse);
      light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      // Pale, unsaturated, hundreds of metres across and low down in the distant (Sentinel) pictures is the satellite's cloud and haze
      // that the mosaic could not remove; ground there is dark. Put the ground back, keeping the picture's texture.
      if (coarse > 0.5) {
        vec3 wide = toUsgs(BLUR3);
        float wideLight = dot(wide, vec3(0.299, 0.587, 0.114)), mx = max(wide.r, max(wide.g, wide.b));
        float smear = smoothstep(0.27, 0.36, wideLight) * (1.0 - smoothstep(0.1, 0.22, (mx - min(wide.r, min(wide.g, wide.b))) / max(mx, 0.001)))
          * (1.0 - smoothstep(1500.0, 2100.0, vAt.y)) * (1.0 - snow);
        // Above the trees the ground it hides is olive-brown tundra, not forest; left as white it would be turned into a pale yellow plain.
        vec3 should = mix(vec3(0.12, 0.165, 0.1), vec3(0.19, 0.185, 0.125), smoothstep(650.0, 1100.0, vAt.y)) * clamp(light / max(wideLight, 0.02), 0.5, 1.8);
        ground.rgb = mix(ground.rgb, should, smear * 0.75);
        light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      }
#ifdef LITE
      // The closer pictures are mosaics of several flights too, and between them the brightness differs in broad bands, light
      // and a little hazy, some thirty metres or so wide (parallel pale stripes across forest and meadow). The lighter tiers have
      // no detail to hide them. Where the land cover says what grows, whatever is brighter over thirty metres than that
      // ought to be is taken back to it, keeping the picture's finer texture: a high-pass on the bright side only.
      {
        // The picture as seen over about thirty metres, whatever the size of its texels or how near the ground is.
        float group0 = floor(veg0.r * 255.0 + 0.5);
        float treed = step(1.5, group0) * step(group0, 6.5), brushy = step(6.5, group0) * step(group0, 9.5), farmed = step(12.5, group0) * step(group0, 13.5);
        // Developed ground (the 3D buildings, lots and runways are drawn over it) is mostly lawn and open field in the pictures
        // at this scale; not where the map has roads or lots.
        float lawn = step(11.5, group0) * step(group0, 12.5);
        float plants = step(0.5, veg0.b) * (treed + brushy + farmed + lawn);
        if (plants * (1.0 - coarse) * (1.0 - snow) > 0.5 && vAt.y < 1300.0) {
          // The picture as seen over about thirty metres, whatever the size of its texels or how near the ground is.
          vec3 thirty = textureLod(map, vMapUv, clamp(log2(30.0 * 256.0 / tileM), 0.0, 7.0)).rgb;
          // What each would show in these pictures (linear colour, as the ground is held here).
          vec3 ought = (treed * mix(vec3(0.02, 0.04, 0.02), vec3(0.03, 0.055, 0.022), smoothstep(2.5, 3.5, group0)) + brushy * vec3(0.04, 0.085, 0.035) + (farmed + lawn) * vec3(0.035, 0.09, 0.03)) * 1.3;
          float ofLight = dot(ought, vec3(0.299, 0.587, 0.114));
          float blurLight = dot(thirty, vec3(0.299, 0.587, 0.114)), blurMost = max(thirty.r, max(thirty.g, thirty.b));
          // Haze is lighter than the ground under it, and greyer.
          float lighter = smoothstep(0.0, 0.05, blurLight - ofLight * mix(1.4, 1.7, lawn) - 0.005);
          float greyer = smoothstep(0.75, 0.5, (blurMost - min(thirty.r, min(thirty.g, thirty.b))) / max(blurMost, 0.001)) * smoothstep(0.05, 0.1, blurLight);
          // Not where the map says there are roads, lots or town: pale there is pavement.
          float grassy = 1.0 - max(smoothstep(0.2, 0.5, maskHere.b), smoothstep(0.2, 0.5, maskHere.g));
          // Not by the water either: a bar of sand there is the picture's, and the cells of the land cover would cut its edge in stairs.
          float over = max(lighter, greyer) * grassy * (1.0 - smoothstep(900.0, 1300.0, vAt.y)) * smoothstep(12.0, 105.0, -shoreAt);
          ground.rgb = max(mix(ground.rgb, ground.rgb - thirty + ought, over * 0.5), 0.0);
          light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
        }
      }
#endif
#ifndef LITE
      // The pictures are soft; bring out the edges of fields, clearings and roads a little, more where the sharp ones are.
      {
        float closeBy = 1.0 - smoothstep(1500.0, 9000.0, length(vAt - cameraPosition));
        // Close up a texel covers many pixels, and a blur of the mip levels alone would be the same picture:
        // so the blur is taken a texel and a bit to each side, and no closer than the pixel's own footprint on the picture (found
        // from the screen derivatives of the picture's coordinates): otherwise, low and oblique, where a pixel covers a long strip of
        // texels, the sharpening is measured against a blur finer than the pixel and leaves a streak along the view direction.
        vec2 texelAt = vMapUv * vec2(textureSize(map, 0));
        float footprint = clamp(max(length(dFdx(texelAt)), length(dFdy(texelAt))), 1.0, 3.0);
        vec2 px = 1.3 * footprint / vec2(textureSize(map, 0));
        vec3 soft = (texture2D(map, vMapUv + px).rgb + texture2D(map, vMapUv - px).rgb + texture2D(map, vMapUv + vec2(px.x, -px.y)).rgb + texture2D(map, vMapUv + vec2(-px.x, px.y)).rgb) * 0.25;
        soft = mix(soft, texture2D(map, vMapUv, 1.2).rgb, 0.4);
        if (coarse > 0.5) soft = toUsgs(soft);
        // Low (under about 1500 ft above the ground) the near ground is looked at across a long stretch, so it is sharpened harder and further.
        float lowDown = 1.0 - smoothstep(300.0, 480.0, cameraPosition.y - vAt.y);
        float nearLow = lowDown * (1.0 - smoothstep(250.0, 1800.0, length(vAt - cameraPosition)));
        ground.rgb = max(ground.rgb + clamp((ground.rgb - soft) * (1.1 + 1.1 * nearLow) * closeBy * (1.0 - 0.35 * coarse), -0.12 - 0.07 * nearLow, 0.12 + 0.07 * nearLow), 0.0);
        light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
        if (photoSmooth > 0.0) {
          vec3 round = textureLod(map, vMapUv, smoothLod).rgb;
          if (coarse > 0.5) round = toUsgs(round);
          ground.rgb = mix(ground.rgb, round, 0.8 * photoSmooth);
          light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
        }
      }
#endif
      // Airport land (see airZone.ts): red inside pavement, green a shoulder round it, blue the land near it. The aerial pictures show the
      // grass there as beige, swirled and ragged (the pavement was cut out of them): its brightness is taken from a calmer reading of
      // the picture over a few metres (after the sharpening above, which would turn the change of colour into bias), and its colour is that of mown grass, unless the picture says it is something pale (gravel, a pad).
      vec4 airHere = texture2D(airMap, vMapUv);
      float airLand = max(airHere.b, airHere.r) * (1.0 - smoothstep(1500.0, 4000.0, length(vAt - cameraPosition))) * (1.0 - smoothstep(0.25, 0.6, maskHere.b)) * (1.0 - snow);
      if (airLand > 0.01) {
        float photoLum = dot(ground.rgb, vec3(0.299, 0.587, 0.114)), calmLum = dot(textureLod(map, vMapUv, 3.2).rgb, vec3(0.299, 0.587, 0.114));
        float lum = mix(photoLum, calmLum, 0.85);
        // Grass is never as bright as the glare the picture makes of dry stalks.
        lum = min(lum, 0.1 + 0.24 * max(lum - 0.1, 0.0));
        ground.rgb = mix(ground.rgb, lum * vec3(0.78, 1.16, 0.5), airLand * 0.8 * (1.0 - smoothstep(0.42, 0.62, photoLum)));
        light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      }
      // Under the buildings the pictures are a smear of roofs, shadows and parked cars. Make lots and lawns of
      // them, a lot at a time, keeping the picture's own brightness; dark woods and bright concrete stay as they are.
#ifdef LITE
      float townMask = 0.0;
#else
      // The town's edge is a soft shape, not the mask's pixels: read from a blurred level of the mask (a few metres) and noise-broken, so that its outline is not a stepped line.
      float townEdge = mix(maskHere.g, texture2D(waterMask, vMapUv, 2.6).g, 0.75) + (texture2D(detailMap, vAt.xz / 7.0).r - 0.5) * 0.18;
      float townMask = smoothstep(0.3, 0.7, townEdge) * (1.0 - smoothstep(2500.0, 7000.0, length(vAt - cameraPosition)));
      if (townMask > 0.0) {
        float avg = dot(texture2D(map, vMapUv, 2.5).rgb, vec3(0.299, 0.587, 0.114));
        vec2 wob = vAt.xz + (vec2(grain(vAt.xz / 31.0), grain(vAt.zx / 29.0)) - 0.5) * 12.0;
        // Lots are not all one size: each 72 m block is one big lot, or is split into two, three or four ways, its grid
        // shifted so that the lines of neighbouring blocks do not run on into one another.
        vec2 blockAt = floor(wob / 72.0);
        float split = speck(blockAt + 41.0);
        float cell = split < 0.22 ? 72.0 : split < 0.5 ? 36.0 : split < 0.78 ? 24.0 : 18.0;
        vec2 shift = vec2(speck(blockAt + 5.0), speck(blockAt + 9.0)) * cell;
        vec2 inCell = (wob + shift) / cell;
        vec2 lotAt = floor(inCell) + blockAt * 31.0;
        float kind = speck(lotAt + 3.0);
        float keep = smoothstep(0.05, 0.1, avg) * (1.0 - smoothstep(0.46, 0.62, avg));
        // The photo's brightness is kept; a lot only turns it a little lighter or darker, so cells do not stand out as squares.
        float scale = 0.7 + 1.3 * min(avg, 0.4);
        // Parking: dark asphalt, stalls painted across the middle of the lot, aisles either side.
        vec2 inLot = fract(inCell);
        float stalls = 1.0 - smoothstep(0.0, 0.06, min(fract(wob.x / 2.7), 1.0 - fract(wob.x / 2.7)));
        stalls *= step(0.2, inLot.y) * step(inLot.y, 0.8) * (1.0 - smoothstep(0.3, 0.9, fwidth(wob.x / 2.7))) * (1.0 - smoothstep(30.0, 250.0, length(vAt - cameraPosition)));
        // Every lot has its own tone: new black asphalt, grey old asphalt, or a patched mix with a lighter or darker repair.
        float age = speck(lotAt + 23.0);
        vec3 lot = mix(vec3(0.12, 0.125, 0.135), vec3(0.27, 0.265, 0.26), age) * (0.8 + 0.45 * grain(vAt.xz / 2.3)) * scale;
        lot *= 1.0 + (step(0.6, grain(vAt.xz / 7.0 + lotAt)) - 0.4) * 0.3 * age * (1.0 - smoothstep(200.0, 900.0, length(vAt - cameraPosition)));
        lot = mix(lot, vec3(0.55, 0.55, 0.52), stalls * 0.5);
        // Light concrete aprons and plazas, in slabs a few metres across.
        vec2 slab = wob / 4.2;
        float joints = (1.0 - smoothstep(0.02, 0.06, min(min(fract(slab.x), 1.0 - fract(slab.x)), min(fract(slab.y), 1.0 - fract(slab.y))))) * (1.0 - smoothstep(0.3, 0.9, fwidth(slab.x)));
        vec3 slabs = vec3(0.4, 0.39, 0.37) * (0.85 + 0.3 * speck(floor(slab) + lotAt)) * (0.8 + 0.3 * grain(vAt.xz / 3.0)) * (1.0 - 0.25 * joints);
        // Lawns, cut in stripes and speckled with clover and dry blades; some yards are dry grass or bare gravel.
        float mow = (fract(dot(wob, vec2(0.7, 0.45)) / 4.5) < 0.5 ? 1.0 : -1.0) * (1.0 - smoothstep(0.1, 0.4, fwidth(dot(wob, vec2(0.7, 0.45)) / 4.5)));
        // Lawns run from emerald to olive to parched, a lot at a time.
        vec3 greens = mix(mix(vec3(0.1, 0.18, 0.07), vec3(0.17, 0.2, 0.09), speck(lotAt + 29.0) * 2.0), vec3(0.24, 0.21, 0.1), smoothstep(0.5, 1.0, speck(lotAt + 31.0)) * 0.7);
        vec3 lawn = greens * (0.7 + 0.5 * grain(vAt.xz / 5.0) + 0.25 * grain(vAt.xz / 1.3)) * scale * (1.0 + 0.07 * mow);
        vec3 yard = mix(vec3(0.27, 0.25, 0.19), vec3(0.31, 0.3, 0.27), step(0.5, speck(lotAt + 11.0))) * (0.75 + 0.4 * grain(vAt.xz / 1.7) + 0.3 * grain(vAt.xz / 6.0)) * (0.7 + 0.8 * min(avg, 0.4));
        vec3 made = kind < 0.24 ? lot : kind < 0.3 ? slabs : kind < 0.62 ? lawn : yard;
        // Each lot is a little lighter or darker than its neighbours, so that no block reads as one wash.
        made *= 0.78 + 0.44 * speck(lotAt + 17.0);
        // Less saturated and not further from the photo's brightness than a lot's own paving or grass would be.
        float madeLight = dot(made, vec3(0.299, 0.587, 0.114));
        made = mix(vec3(madeLight), made, 0.88);
        made *= mix(1.0, clamp(avg / max(madeLight, 0.02), 0.6, 1.7), 0.35);
        // Fences and kerbs between the lots: a thin darker line, left out where it is too fine for the screen.
        vec2 toEdge = min(inLot, 1.0 - inLot) * cell;
        float fence = (1.0 - smoothstep(0.25, 0.6, min(toEdge.x, toEdge.y))) * (1.0 - smoothstep(0.3, 0.9, fwidth(wob.x / cell) * cell)) * 0.16;
        made *= 1.0 - fence;
        float chosen = step(kind, 0.84);
        // Half of the photo's own colour is kept: it holds the real shapes of the lots and lawns, only smeared.
        ground.rgb = mix(ground.rgb, made, townMask * chosen * keep * 0.62);
        light = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      }
#endif
      // Richer colour than the flat satellite pictures.
      // Snow and gravel are already bright; lift only the darker ground.
      vec3 rich = max(mix(vec3(light), ground.rgb, 1.06), 0.0) * mix(1.2, 0.92, smoothstep(0.3, 0.75, light));
      // Fine texture within a few hundred metres, where the picture runs out of detail.
      // Three sizes of noise: tussocks, bushes and the patchwork of the ground.
      float far = length(vAt - cameraPosition);
      // The noise is a square tile repeated across the ground; bending the place it is read from
      // keeps the repeats from showing as rows of the same clump.
#ifdef LITE
      vec2 bend = vec2(texture2D(detailMap, vAt.xz / 37.0, 4.5).r - 0.5) * vec2(1.0, -1.0);
#else
      // Not the tiling noise texture: read at eye level its repeat shows, and even its coarse mips carry fine swells that fold the
      // pattern over itself into whirlpools (a vortex of dark strokes a few metres across). Two octaves of hashed value noise instead,
      // never repeating, the second carried by the first (a domain warp), and the whole kept gentle: the slope of the bend, times
      // the largest push it is given (10 m, for the land pattern), stays under one, so nothing folds.
      vec2 bendA = vec2(grain(vAt.xz / 41.0 + 7.3), grain(vAt.zx / 41.0 + 2.1)) - 0.5;
      vec2 bend = bendA * 1.15 + (vec2(grain((vAt.xz + bendA * 30.0) / 17.0 + 5.0), grain((vAt.zx + bendA.yx * 30.0) / 17.0 + 1.0)) - 0.5) * 0.35;
#endif
      // The bending stays gentle (its slope under one) for the small noise: stronger folds the texture over
      // itself, which showed as marbled swirls on the grass close by.
      vec2 wander = vAt.xz + bend * 7.0;
      vec2 jostle = vAt.xz + bend * 2.5;
      float tuft = texture2D(detailMap, jostle / 9.0).r - 0.5;
#ifdef LITE
      float tuft2 = 0.0;
#else
      float tuft2 = texture2D(detailMap, vec2(jostle.y, jostle.x) / 3.1 + 0.17).r - 0.5;
#endif
      float clump = texture2D(detailMap, vec2(wander.y, wander.x) / 61.0).r - 0.5;
#ifndef LITE
      // A second, turned and differently sized copy, or the 61 m repeat of the picture shows as rows of the same clump on bare tundra.
      clump = (clump + texture2D(detailMap, vec2(wander.x - wander.y, wander.x + wander.y) * 0.7071 / 47.0 + 0.23).r - 0.5) * 0.8;
#endif
      float patchy = texture2D(detailMap, (vAt.xz + bend * 16.0) / 430.0).r - 0.5;
      float near = 1.0 - smoothstep(120.0, 700.0, far);
      float mid = 1.0 - smoothstep(900.0, 5000.0, far);
      // A hayfield's own colour is smoother than the meadow's tussocks: what the fields are drawn from is kept before the lumps go on.
      vec3 bareRich = rich;
      rich *= 1.0 + near * (tuft * 0.55 + tuft2 * 0.45) + mid * clump * 0.4 + patchy * 0.18;
      // Grass and brush differ in tint as well as brightness.
      rich *= mix(vec3(1.0), vec3(1.0 + clump * 0.12, 1.0, 1.0 - tuft * 0.15), near);
      // What grows here, and how tall, from land cover and canopy height data where the tile has any; elsewhere
      // the picture's own darkness stands in for it. The place the data is read from is wandered a little, so that
      // the 100 m cells it comes in do not show as squares.
      vec2 vwarp = (vec2(texture2D(detailMap, vAt.xz / 190.0).r, texture2D(detailMap, vAt.zx / 190.0 + 0.37).r) - 0.5) * 110.0
        + (vec2(texture2D(detailMap, vAt.xz / 43.0).r, texture2D(detailMap, vAt.zx / 43.0 + 0.71).r) - 0.5) * 30.0;
      // On the mountains the land cover is read through only the broad swells of the noise: its fine octaves, wandering the
      // place by a few metres at random, cut the edge of every patch of snow, ice and rock into pixel stairs.
      if (vAt.y > 800.0) {
        // Small swings only, and over long waves: a big swing over a short wave folds the edge over itself and leaves speckle.
        vec2 calm = (vec2(textureLod(detailMap, vAt.xz / 520.0, 4.0).r, textureLod(detailMap, vAt.zx / 520.0 + 0.37, 4.0).r) - 0.5) * 70.0;
        vwarp = mix(vwarp, calm, smoothstep(800.0, 1100.0, vAt.y));
      }
      // On a wide tile a cell of the data is a few hundred metres; the wander grows with it so that its edges are not squares.
      float texelM = tileM / float(textureSize(vegMap, 0).x);
      vwarp *= 1.0 + max(texelM - 140.0, 0.0) / 250.0;
      float coarseCells = smoothstep(140.0, 260.0, texelM);
      if (coarseCells > 0.0) {
        float cw = texelM * 1.7;
        vwarp += (vec2(textureLod(detailMap, vAt.xz / cw, 2.0).r, textureLod(detailMap, vAt.zx / (cw * 0.73) + 0.37, 2.0).r) - 0.5) * texelM * 1.5 * coarseCells;
      }
      vec4 vraw = texture2D(vegMap, vMapUv + vwarp / tileM);
      float vg = floor(vraw.r * 255.0 + 0.5), vh = vraw.g * 255.0;
      float gWhite = step(abs(vg - 2.0), 0.5), gBlack = step(abs(vg - 3.0), 0.5), gBirch = step(abs(vg - 4.0), 0.5), gPoplar = step(abs(vg - 5.0), 0.5);
      float gMixed = step(abs(vg - 6.0), 0.5), gShrub = step(abs(vg - 7.0), 0.5), gTundra = step(abs(vg - 8.0), 0.5), gFen = step(abs(vg - 9.0), 0.5);
      float gCrop = step(abs(vg - 13.0), 0.5), gIce = step(abs(vg - 11.0), 0.5);
      float gBarrenW = step(abs(vg - 10.0), 0.5), gDeveloped = step(abs(vg - 12.0), 0.5);
      // On the mountains the 100 m cells of the land cover, even wandered by noise, cut the snow, ice, rock and tundra into
      // blocks with stepped edges. There each class is read as the bilinear blend of its four cells and cut at a soft threshold,
      // so that its edge runs smooth and round, not along the cells' corners.
#ifdef LITE
      float mountainSoft = smoothstep(800.0, 1100.0, vAt.y) * step(0.5, vraw.b);
#else
      // Under snow the lowlands too: the forest's dark mass against the snow (above all by moonlight, when nothing else breaks it up) showed the land
      // cover's 100 m cells as blocks with stair-stepped outlines. The lighter tiers keep the cheap read.
      float mountainSoft = max(smoothstep(800.0, 1100.0, vAt.y), step(0.5, snow)) * step(0.5, vraw.b);
#endif
      if (mountainSoft > 0.0) {
        vec4 ca, cb, cc;
        softCover(vMapUv + vwarp / tileM, ca, cb, cc);
        // The edge wanders by a value added to the blend (no fold possible), over waves of a few tens of metres.
        float fuzz = (textureLod(detailMap, vAt.xz / 110.0 + 0.3, 4.5).r - 0.5) * 0.5 + (textureLod(detailMap, vAt.zx / 37.0 + 0.6, 5.0).r - 0.5) * 0.4;
        gWhite = mix(gWhite, smoothstep(0.3, 0.7, ca.x + fuzz), mountainSoft); gBlack = mix(gBlack, smoothstep(0.3, 0.7, ca.y + fuzz), mountainSoft);
        gBirch = mix(gBirch, smoothstep(0.3, 0.7, ca.z + fuzz), mountainSoft); gPoplar = mix(gPoplar, smoothstep(0.3, 0.7, ca.w + fuzz), mountainSoft);
        gMixed = mix(gMixed, smoothstep(0.3, 0.7, cb.x + fuzz), mountainSoft); gShrub = mix(gShrub, smoothstep(0.3, 0.7, cb.y + fuzz), mountainSoft);
        gTundra = mix(gTundra, smoothstep(0.3, 0.7, cb.z + fuzz), mountainSoft); gFen = mix(gFen, smoothstep(0.3, 0.7, cb.w + fuzz), mountainSoft);
        gBarrenW = mix(gBarrenW, smoothstep(0.3, 0.7, cc.x + fuzz), mountainSoft); gIce = mix(gIce, smoothstep(0.3, 0.7, cc.y + fuzz), mountainSoft);
        // A single 100 m cell of ice with none round it is a stray of the data (it comes out as a pale square or disc in the
        // rock): ice counts where the cells a cell and a half away on four sides hold some as well.
        vec2 iceCell = 1.5 / vec2(textureSize(vegMap, 0)), iceAt = vMapUv + vwarp / tileM;
        float iceAround = (cc.y + softIce(iceAt + vec2(iceCell.x, 0.0)) + softIce(iceAt - vec2(iceCell.x, 0.0)) + softIce(iceAt + vec2(0.0, iceCell.y)) + softIce(iceAt - vec2(0.0, iceCell.y))) / 5.0;
        gIce *= mix(1.0, smoothstep(0.26, 0.5, iceAround), mountainSoft);
      }
      float gBarren = gBarrenW;
      // Forest the data names on ground that the picture shows bright and open, above where the trees stop, is a patch of
      // stale or wrong data (it comes out as hard-edged orange rectangles in the tundra): it is tundra.
      float treeless = (gWhite + gBlack + gBirch + gPoplar + gMixed) * smoothstep(0.27, 0.4, light) * smoothstep(550.0, 850.0, vAt.y);
      gTundra = max(gTundra, treeless);
      gWhite *= 1.0 - treeless; gBlack *= 1.0 - treeless; gBirch *= 1.0 - treeless; gPoplar *= 1.0 - treeless; gMixed *= 1.0 - treeless;
      vh *= 1.0 - treeless * 0.7;
      // Nothing grows above about 2300 m in the Alaska Range, whatever the land cover's cells say (its forest, shrub and tundra cells on snowfields and
      // ice are errors that came out as grey-brown patches with hard outlines in the snow, #341, #318).
      {
        float noPlants = 1.0 - smoothstep(2000.0, 2600.0, vAt.y);
        gWhite *= noPlants; gBlack *= noPlants; gBirch *= noPlants; gPoplar *= noPlants; gMixed *= noPlants; gShrub *= noPlants; gTundra *= noPlants; gFen *= noPlants;
      }
      vec3 vmap = maskHere;
      // Roads and town lots keep the picture's reading; so does ground the data has nothing on.
      float vSure = step(0.5, vraw.b) * (1.0 - max(smoothstep(0.25, 0.6, vmap.b), smoothstep(0.25, 0.6, vmap.g)));
      // Ice: what the land cover calls glacier, and high ground that the picture shows bright around. Its floor is
      // clean ice or firn; the brown and orange in the pictures there is moraine and meltwater, not a thing to texture.
      float halo = dot(BLUR3, vec3(0.299, 0.587, 0.114));
      // The seasonal snow line of the high ranges: the height that the height-gated rules of snow, ice and rock below read is
      // moved by how far the line stands from where they were drawn for (1700 m, July), so that in June the snow
      // reaches lower and in August it is the same. Winter (snow = 1) is white already and keeps the old heights, and ground
      // below the hills is left out, so that nothing but mountains are moved.
      float hy = vAt.y + clamp((1700.0 - snowLine) * (1.0 - snow), -300.0, 1100.0) * smoothstep(450.0, 900.0, vAt.y);
      // Where the line wanders: a little with the aspect (the sun's side melts first) and with broad noise.
      float lineWander = (grain(vAt.xz / 900.0 + 3.1) - 0.5) * 380.0 + (grain(vAt.zx / 230.0) - 0.5) * 110.0
        + ((grain(vAt.xz / 41.0 + 2.0) - 0.5) * 260.0 + (grain(vAt.zx / 13.0) - 0.5) * 90.0) * (1.0 - smoothstep(1500.0, 6000.0, far));
      // 0 well below the line, 1 well above it, in the months when it is not winter everywhere.
      float aboveLine = (1.0 - snow) * step(200.0, snowLine) * smoothstep(-250.0, 800.0, vAt.y - snowLine + lineWander);
      float belowLine = (1.0 - snow) * step(200.0, snowLine) * (1.0 - smoothstep(-520.0, 120.0, vAt.y - snowLine + lineWander)) * smoothstep(450.0, 800.0, vAt.y);
      float glacial = max(gIce * vSure, smoothstep(1300.0, 1900.0, hy) * smoothstep(0.2, 0.38, halo));
      // Valley floors beside glacier ice (the land cover's cells are 100 m, and the picture there is the same moraine and melt stain).
      // The lite variant looks four ways, a little further out, so that the weak tiers do not show the stain as orange patches.
      {
        float next = 0.0;
        // Only where it counts (it is weighed by height from 700 m), and through the bilinear blend of the cells, or the
        // patches it makes are squares with stepped edges.
        if (vAt.y > 650.0) for (int k = 0; k < NEXT_TAPS; k++) {
          vec2 off = vec2(k % 4 < 2 ? (k % 2 == 0 ? 1.0 : -1.0) : 0.0, k % 4 < 2 ? 0.0 : (k % 2 == 0 ? 1.0 : -1.0)) * (k < 4 ? NEXT_NEAR : 1100.0) / tileM;
          next += softIce(vMapUv + vwarp / tileM + off);
        }
        // The mean of the taps, not the largest: the largest of shifted copies of a cell is a hard-edged square or disc of pale
        // patch, where a mean falls off with the distance to the ice and a lone cell of it counts for little.
        next = smoothstep(0.12, 0.5, next / float(NEXT_TAPS) * 2.0);
        glacial = max(glacial, next * vSure * smoothstep(700.0, 1300.0, hy) * 0.65);
      }
      // Tall spruce is a dense canopy; bog spruce and shrub are open and low.
      float vForest = min((gWhite + gBlack + gBirch + gPoplar + gMixed) * (0.6 + 0.4 * smoothstep(1.0, 6.0, vh)) + gShrub * 0.25, 1.0);
      float vLeaf = min(gBirch + gPoplar + gMixed * 0.7 + gShrub * 0.9 + gTundra * 0.8 + gFen * 0.85 + gCrop * 0.6, 1.0);
      // White spruce is dark blue-green and darker the taller it is; black spruce of the bogs is pale olive; birch and
      // aspen are bright yellow-green, the poplar and willow of the floodplains brighter still; tundra is tan.
      vec3 vTone = vec3(1.0);
      vTone = mix(vTone, vec3(0.78, 0.9, 0.82) * (1.0 - 0.1 * smoothstep(8.0, 18.0, vh)), gWhite);
      vTone = mix(vTone, vec3(1.18, 1.08, 0.78), gBlack);
      vTone = mix(vTone, vec3(1.2, 1.2, 0.72), gBirch);
      vTone = mix(vTone, vec3(1.1, 1.25, 0.78) * 1.05, gPoplar);
      vTone = mix(vTone, vec3(1.02, 1.08, 0.88), gMixed);
      vTone = mix(vTone, vec3(1.05, 1.03, 0.88), gShrub);
      vTone = mix(vTone, vec3(1.07, 1.04, 0.86), gTundra);
      vTone = mix(vTone, vec3(1.15, 1.18, 0.78), gFen);
      rich *= mix(vec3(1.0), vTone, vSure * 0.9 * (1.0 - snow));
      // Fens and bogs are patched with wet, dark moss.
      rich *= 1.0 - vSure * (gFen + gBlack * 0.5) * 0.14 * smoothstep(0.45, 0.8, grain(vAt.xz / 24.0) * 0.6 + grain(vAt.zx / 7.0) * 0.4) * (1.0 - snow);
      // Underfoot: clumps and single blades, each left out where it is too small for the screen
      // to draw, or it would sparkle.
#ifdef LITE
      vec2 step1 = (vAt.xz + bend * 2.5) / 1.3;
      float tussock = (grain(step1) - 0.5) * (1.0 - smoothstep(0.35, 0.9, length(fwidth(step1)))), blade = 0.0;
#else
      vec2 crimp = vec2(texture2D(detailMap, vAt.xz / 5.3, 2.5).r, texture2D(detailMap, vAt.zx / 4.1 + 0.6, 2.5).r) - 0.5;
      vec2 step1 = (vAt.xz + bend * 2.5) / 1.3, step2 = (vAt.zx + crimp.yx * 0.5) / 0.27;
      float tussock = (grain(step1) - 0.5) * (1.0 - smoothstep(0.35, 0.9, length(fwidth(step1))));
      float blade = (grain(step2) - 0.5) * (1.0 - smoothstep(0.35, 0.9, length(fwidth(step2))));
#endif
      float green = smoothstep(-0.01, 0.015, ground.g - max(ground.r, ground.b));
      // By night the eye makes out little of the grass's fine grain, and what the pattern leaves (its bent strokes) reads as swirls: the detail is calmed.
      float nightCalm = 1.0 - 0.85 * (1.0 - smoothstep(0.1, 0.45, daylight));
      rich *= 1.0 + (tussock * 0.34 + blade * 0.4) * (1.0 - snow * 0.8) * (1.0 - glacial) * nightCalm;
      // Dry straw among the green.
      rich *= mix(vec3(1.0), vec3(1.14, 1.05, 0.82), smoothstep(0.05, 0.4, tussock) * green * (1.0 - snow));
      vec3 mapped = maskHere;
      // Hayfields and crops. Where the land cover says cultivated, or the picture shows smooth, bright green, the ground
      // is fields: each of about 430 by 310 m (the way the farms of the Tanana and Delta valleys are laid out, square to
      // the compass) with its own crop or stubble, its own direction of rows, mown stripes or tillage, and a grass strip round it.
      float greenOnly = 0.0;
#ifdef LITE
      float crop = 0.0;
#else
      float lum1 = dot(texture2D(map, vMapUv, 1.0).rgb, vec3(0.299, 0.587, 0.114)), lum3 = dot(texture2D(map, vMapUv, 3.0).rgb, vec3(0.299, 0.587, 0.114));
      // Smooth over a few texels, not pixel by pixel: the noise of the picture's own compression made the test flicker over a field (the speckle that
      // left Delta hayfields with no rows).
      float evenness = max(1.0 - smoothstep(0.01, 0.035, abs(rawLight - dot(texture2D(map, vMapUv, 2.0).rgb, vec3(0.299, 0.587, 0.114)))), 0.9 * (1.0 - smoothstep(0.015, 0.05, abs(lum1 - lum3))));
      // Hazy, pale fields in the pictures are bluish grey-green (haze lifts the blue, so green is not above both of the others);
      // they count when greener than red by a margin and the picture is very smooth over a wide blur, which warm or neutral gravel,
      // sand and concrete are not.
      float excess = ground.g - max(ground.r, ground.b);
      float calmWide = 1.0 - smoothstep(0.014, 0.034, abs(rawLight - dot(texture2D(map, vMapUv, 3.0).rgb, vec3(0.299, 0.587, 0.114))));
      float greenish = max(smoothstep(0.004, 0.018, excess), 0.85 * smoothstep(0.02, 0.05, ground.g - ground.r) * calmWide * (1.0 - smoothstep(0.85, 0.95, light)));
      float crop = evenness * greenish * smoothstep(0.12, 0.2, light) * (1.0 - smoothstep(0.78, 0.92, light));
      // Hay and pasture that the picture shows as pale grey-green: smooth, middling bright, not warm (sand, dry gravel) and not blue,
      // flat ground, and not forest or bare ground where the data says what grows.
      float hayLook = evenness * calmWide * smoothstep(0.25, 0.35, light) * (1.0 - smoothstep(0.62, 0.74, light))
        * (1.0 - smoothstep(0.012, 0.03, ground.r - ground.g)) * (1.0 - smoothstep(0.03, 0.06, ground.b - ground.g))
        * smoothstep(0.97, 0.99, normalize(vSlope).y);
      // Where the data says forest (or grass or brush, at low height) but the picture shows bright, smooth, flat open ground (a canopy is dark and rough in the
      // pictures, 0.1 to 0.2 in brightness), the data is out of date or wrong (the Delta Junction farms): the picture decides.
      // (Grassland and brush the data names at low height are the same: hay is often mapped as grass. They need the brighter look, since fen and tundra are smooth too.)
      float staleData = min(vForest + gTundra + gShrub * 0.75 + gFen, 1.0) * (1.0 - smoothstep(420.0, 520.0, vAt.y));
      vSure *= 1.0 - vSure * staleData * max(hayLook, crop * 0.9) * mix(smoothstep(0.3, 0.4, light), smoothstep(0.2, 0.3, light), min(vForest, 1.0));
      float neutralCrop = hayLook * (1.0 - vSure * max(vForest, step(abs(vg - 10.0), 0.5)));
      // Where the land cover has data it decides: a hayfield guessed from the picture is only for ground with none (forest and brush
      // that the picture shows evenly lit are not fields, and they come out as orange rectangles).
      float notCrop = 1.0 - vSure;
      // Mown fields on university and institutional land are mapped as developed open space: where the land cover says so and the picture
      // shows smooth, middling ground with no buildings on it, they are fields too.
      float devField = neutralCrop * gDeveloped * vSure * (1.0 - smoothstep(0.02, 0.2, vmap.b));
      // The Delta and Tanana farms are mapped as grassland or shrub (their land cover is a few years old, or lumps hay with pasture), and
      // the bright, smooth sage-green of their fields in the picture is the only sign: a looser test than hayLook's, since the picture
      // there is blotched, and only on flat lowland the data calls grass or brush (never forest, and a forest clearing is not flat grass).
      float fieldLum = dot(ground.rgb, vec3(0.299, 0.587, 0.114));
      float grassField = min(gTundra + gShrub * 0.6, 1.0) * vSure * (1.0 - smoothstep(0.03, 0.08, abs(rawLight - dot(texture2D(map, vMapUv, 2.0).rgb, vec3(0.299, 0.587, 0.114)))))
        * (1.0 - smoothstep(0.04, 0.1, abs(rawLight - dot(texture2D(map, vMapUv, 3.0).rgb, vec3(0.299, 0.587, 0.114)))))
        * smoothstep(0.22, 0.3, fieldLum) * (1.0 - smoothstep(0.7, 0.8, fieldLum)) * smoothstep(0.0, 0.02, ground.g - ground.r) * smoothstep(0.97, 0.99, normalize(vSlope).y)
        * (1.0 - smoothstep(420.0, 520.0, vAt.y)) * (1.0 - photoSmooth);
      // (Such a field is only ever green hay or crop: the straw and tilled tints, on flats that are only grass in the data, painted whole
      // lowlands brown.)
      grassField *= 1.0 - smoothstep(4000.0, 8000.0, far);
      float other = max(max(max(crop * 0.8, neutralCrop * 0.95) * notCrop, gCrop * vSure), devField * 0.95);
      greenOnly = step(other, grassField * 0.6);
      crop = max(other, grassField * 0.6);
      crop *= (1.0 - mapped.g) * (1.0 - snow) * (1.0 - smoothstep(500.0, 700.0, vAt.y));
#endif
      if (crop > 0.0) {
        // The edges of the fields wander a little, as ploughed and fenced land does, instead of running as ruled lines.
        // (Coarse levels of the noise only: its fine octaves have steep slopes, and bent the rows into a wash.)
        vec2 farmAt = vAt.xz + (vec2(textureLod(detailMap, vAt.xz / 210.0, 3.5).r, textureLod(detailMap, vAt.zx / 175.0 + 0.2, 3.5).r) - 0.5) * 34.0
          + (vec2(textureLod(detailMap, vAt.xz / 47.0, 3.0).r, textureLod(detailMap, vAt.zx / 53.0 + 0.5, 3.0).r) - 0.5) * 7.0;
        vec2 fieldAt = farmAt / vec2(430.0, 310.0) + 0.37;
        vec2 fid = floor(fieldAt), fin = fract(fieldAt);
        float kind = speck(fid + 21.0) * mix(1.0, 0.4, greenOnly), across = step(0.5, speck(fid + 3.0));
        // The far half of some fields has another crop (a second tint), cut off along a wavering line.
        float second = step(0.62, speck(fid + 33.0)) * smoothstep(-0.03, 0.03, (across > 0.5 ? fin.x : fin.y) - (0.35 + 0.3 * speck(fid + 37.0)) + (grain(farmAt / 55.0) - 0.5) * 0.05);
        float kind2 = mix(kind, speck(fid + 51.0) * mix(1.0, 0.4, greenOnly), second);
        // Green crop or hay, ripe or cut straw, and tilled earth.
        vec3 tint = kind2 < 0.42 ? vec3(0.9, 1.22, 0.72) : kind2 < 0.72 ? vec3(1.3, 1.14, 0.66) : vec3(1.12, 0.94, 0.78);
        float spacing = (kind2 < 0.42 ? 3.0 : kind2 < 0.72 ? 6.0 : 1.6) + speck(fid + 9.0) * 2.0;
        // Rows run across or along the field, a little off square.
        float lean = (speck(fid + 61.0) - 0.5) * 0.12;
        vec2 along = across > 0.5 ? vec2(1.0, lean) : vec2(lean, 1.0);
        // Rows are drilled dead straight (the edges wander, the rows do not: a bent row steps where the noise under it is a
        // grid of texels), a little off square, and drawn as smooth waves that fade before they reach a pixel's width, so
        // that nothing steps or crawls.
        float rows = dot(vAt.xz, normalize(along)) / spacing + speck(fid + 13.0) * 40.0;
        float rowPx = fwidth(rows);
        float rowed = cos(6.2832 * rows) * (1.0 - smoothstep(0.18, 0.5, rowPx));
        // Tramlines: the sprayer's wheel tracks, a dark line every six rows, only in green crops.
        float tramD = abs(fract(rows / 6.0) - 0.5);
        float tram = smoothstep(0.4, 0.47, tramD) * (1.0 - smoothstep(0.1, 0.3, rowPx / 6.0)) * step(kind2, 0.42);
        // Mown fields show broad light and dark stripes, as the mower went up and down.
        float mowed = sin(6.2832 * rows / 3.0) * step(0.42, kind2) * step(kind2, 0.72) * (1.0 - smoothstep(0.08, 0.3, rowPx / 3.0));
        // Row by row the drill passes are too fine to see from a few hundred feet up, but the machine's swaths (about 12 rows
        // wide, some of them a shade different where it overlapped or skipped) still are, to a few kilometres.
        float swathAt = rows / 12.0;
        float swaths = (speck(vec2(floor(swathAt), fid.x * 7.0 + fid.y)) - 0.5) * (1.0 - smoothstep(0.15, 0.6, fwidth(swathAt)));
        float far0 = 1.0 - smoothstep(3000.0, 9000.0, far);
        // Passes: the bands a mower, baler or drill leaves, 10 to 25 m wide, lighter and darker by a few per cent: the rows that still show
        // from a few hundred feet up, when the single rows have faded into the pixel (across the rows, at the field's own spacing).
        float passW = 10.0 + 15.0 * speck(fid + 9.0);
        float passAt = dot(vAt.xz, vec2(-normalize(along).y, normalize(along).x)) / passW + speck(fid + 19.0) * 40.0;
        float lightPasses = sin(6.2832 * passAt) * (1.0 - smoothstep(0.15, 0.7, fwidth(passAt)));
        // Pale, hazy fields (where the picture is washed out) had one flat tone: each gets its own patches of thicker and thinner
        // crop, wetter and drier ground, broad and a few metres across, and a drift from green toward straw.
        float paleField = smoothstep(0.38, 0.62, light);
        float patchTone = (grain(farmAt / 41.0 + fid * 3.7) - 0.5) * 0.34 + (grain(farmAt / 9.5 + fid * 1.3) - 0.5) * 0.16 * (1.0 - smoothstep(60.0, 260.0, far));
        float lum = 1.0 + (speck(fid + 7.0) - 0.5) * 0.5 + (grain(farmAt / 70.0) - 0.5) * 0.3 * far0 + (grain(farmAt / 18.0) - 0.5) * 0.12 * far0 + patchTone * paleField * far0;
        tint *= mix(vec3(1.0), mix(vec3(0.93, 1.04, 0.86), vec3(1.08, 1.0, 0.85), grain(farmAt / 88.0 + fid)), 0.6 * paleField * far0);
        // The strip of grass and a track round each field, and on some sides a hedge or a fence line of shrubs.
        vec2 edgeM = min(fin, 1.0 - fin) * vec2(430.0, 310.0);
        float edgeD = min(edgeM.x, edgeM.y);
        float strip = 1.0 - smoothstep(2.0, 6.0, edgeD);
        float hedged = step(0.4, speck(fid + 71.0));
        float hedge = (1.0 - smoothstep(0.8, 2.6, abs(edgeD - 2.0))) * hedged * (1.0 - smoothstep(0.3, 0.9, fwidth(edgeD) / 2.0));
        // The boundary itself, a ditch or fence line and the headland track that the strip round each field lies beside,
        // drawn at least a pixel wide so that a field is bounded from any height. The rows' ends have a turning strip of their own.
        float pixM = max(length(fwidth(farmAt)), 0.05);
        float boundary = (1.0 - smoothstep(0.0, max(1.3, pixM * 1.4), abs(edgeD - 3.2))) * (1.0 - smoothstep(60.0, 140.0, pixM));
        float headland = 1.0 - smoothstep(10.0, 22.0, across > 0.5 ? edgeM.y : edgeM.x);
        // Pale, hazy fields in the pictures are darker and more saturated on the ground.
        float washed = smoothstep(0.42, 0.7, light);
        // Pale, hazy hayfields keep their rows: the row contrast is kept in step with the pale ground it sits on.
        float rowGain = 0.3 + 0.24 * washed;
        // The picture's own blotches (cream and green patches of a real hayfield, a few metres across) are flattened toward its blur,
        // so that the rows and swaths are what shows.
        // The picture's tillage lines (bent and kinked, and a few metres wide) would show through the drawn rows as terraces:
        // they are flattened toward a wider blur (about 75 m), so that the drawn rows are the only rows.
        vec3 flatter = clamp(texture2D(map, vMapUv, 4.0).rgb / max(ground.rgb, vec3(0.03)), 0.5, 2.0);
        vec3 base = mix(rich, bareRich, 0.7 * smoothstep(0.3, 0.8, crop)) * mix(vec3(1.0), flatter, 0.97 * smoothstep(0.3, 0.8, crop));
        vec3 field = base * tint * lum * (1.0 + rowed * rowGain + mowed * 0.22 + swaths * 0.6 - tram * 0.16 - headland * 0.07 + lightPasses * 0.15) * (1.0 - 0.4 * washed);
        field = mix(field, vec3(dot(field, vec3(0.299, 0.587, 0.114))) + (field - vec3(dot(field, vec3(0.299, 0.587, 0.114)))) * 1.5, washed * 0.6);
        field = mix(field, base * vec3(0.92, 1.05, 0.78), strip);
        field = mix(field, base * vec3(0.5, 0.68, 0.42), hedge * 0.75);
        field = mix(field, field * vec3(0.5, 0.52, 0.42), boundary * 0.7);
        // A field is a field or it is not: the half-way values the test gives where a field's picture is blotchy would paint it in patches.
        rich = mix(rich, field, smoothstep(0.08, 0.5, crop) * 0.85);
      }
      // High in the mountains nothing grows: what is bright or blue there is snow, ice and its shadows,
      // and none of the lowland colour corrections belong on it.
      float alpine = max(smoothstep(1400.0, 1900.0, hy) * smoothstep(0.16, 0.4, ground.b), glacial);
      float blue = rich.b;
      // Haze in the pictures leaves dry ground bluish; water is painted separately below.
      rich.b = min(rich.b, max(rich.r, rich.g));
      // And leaves teal: boreal forest from the air is a dark olive.
      rich.b = mix(min(rich.b, mix(rich.r, rich.g, 0.25)), rich.b, snow);
      rich.b = mix(rich.b, blue, alpine);
      // Bare gravel and concrete glare in the pictures, and in summer look like frost.
      float most = max(ground.r, max(ground.g, ground.b)), least = min(ground.r, min(ground.g, ground.b));
      // The edges of the bare patches are warped by noise (so they run like a shore, not along the picture's pixels).
      float paleWarp = clump * 0.12 + patchy * 0.16;
      float pale = smoothstep(0.16 + paleWarp, 0.45 + paleWarp, light) * (1.0 - smoothstep(0.15 + paleWarp, 0.4 + paleWarp, (most - least) / max(most, 0.001)));
      // Tundra, shrub and fen are not gravel, however pale the picture makes them (dry lichen and late-summer grass are cream in
      // the satellite's eyes); the higher the ground, the surer that is. But beside mapped water the picture decides where the sand is:
      // the land cover's cells are 100 m squares, and cutting a bar by them left its landward edge in stairs (worst on Low, whose tiles
      // are 2 km). The shore field is smooth between its pixels, so on the lite tiers the cut fades in over it; the full shader is as it was.
#ifdef LITE
      float byWater = 1.0 - smoothstep(12.0, 105.0, -shoreAt);
#else
      const float byWater = 0.0;
#endif
      pale *= 1.0 - vSure * min(gShrub + gTundra + gFen, 1.0) * (0.6 + 0.4 * smoothstep(250.0, 600.0, vAt.y)) * (1.0 - byWater);
      // A field is not gravel, however pale its crop or stubble shows in the picture.
      pale *= 1.0 - crop * 0.92;
      // Keep the picture's own cast (warm sand here, grey stone there) but not the satellite's saturation: dry tundra and
      // gravel are tan and grey, not yellow, so most of the colour is taken out of it again and the brightness taken off the glare.
      float glare = pale * (1.0 - snow) * (1.0 - alpine);
      vec3 hue = rich - vec3(dot(rich, vec3(0.299, 0.587, 0.114)));
      rich = (rich + hue * 0.45 * glare) * mix(vec3(1.0), vec3(0.76, 0.735, 0.69), glare);
      // Dry tundra and gravel flats are bright tan in the pictures; from the air they are a duller, greyer buff, with the
      // grey-green of lichen and dwarf shrubs in it. Take most of the colour out of the bright, warm, dry ground.
      float dryTan = smoothstep(0.2, 0.38, light) * smoothstep(0.18, 0.32, (most - least) / max(most, 0.001)) * smoothstep(0.0, 0.06, ground.r - ground.b) * (1.0 - green) * (1.0 - snow) * (1.0 - max(smoothstep(0.25, 0.6, mapped.b), smoothstep(0.25, 0.6, mapped.g)));
      // Dry tundra is also darker than the satellite's late-summer buff, and olive in it; gravel (pale) keeps its brightness.
      rich = mix(rich, mix(vec3(dot(rich, vec3(0.299, 0.587, 0.114))), rich, 0.25) * vec3(0.95, 0.98, 0.9) * mix(0.68, 1.0, pale) * (1.0 - 0.2 * smoothstep(0.45, 0.7, light)), dryTan);
      // Gravel bars and sandbars are not one flat colour: patches of finer sand and coarser stones, some wet-dark,
      // with stones scattered over them. The noise fades out with distance, where the picture says enough.
      float bare = pale * (1.0 - snow) * (1.0 - alpine);
      float seen = 1.0 - smoothstep(3000.0, 9000.0, far);
      // Each cell of about 700 m reads the noise at its own angle, so that its repeats do not line up into a hatch.
      vec2 barCell = floor(vAt.xz / 700.0);
      float barTurn = speck(barCell + 5.0) * 6.2832;
      mat2 barRot = mat2(cos(barTurn), sin(barTurn), -sin(barTurn), cos(barTurn));
      vec2 barAt = barRot * vAt.xz;
      // The angle changes at the cell's edge, and so would the texture's own derivatives, so the filter is told them from the unturned position (else a line of dots runs along each edge).
      vec2 barDx = dFdx(vAt.xz), barDy = dFdy(vAt.xz);
      float patchBar = textureGrad(detailMap, barAt.yx / 150.0, barDx.yx / 150.0, barDy.yx / 150.0).r - 0.5;
#ifdef LITE
      float coarseBar = 0.0, fineBar = 0.0, pebbles = 0.0;
#else
      float coarseBar = textureGrad(detailMap, (barAt + bend * 9.0) / 37.0, barDx / 37.0, barDy / 37.0).r - 0.5, fineBar = textureGrad(detailMap, (barAt.yx + bend * 3.0) / 7.0, barDx.yx / 7.0, barDy.yx / 7.0).r - 0.5;
      float pebbles = smoothstep(0.62, 0.8, grain(vAt.xz / 0.55)) * (1.0 - smoothstep(0.35, 0.9, length(fwidth(vAt.xz / 0.55))));
#endif
      rich *= 1.0 + bare * seen * (patchBar * 1.5 + coarseBar * 1.3 + fineBar * 0.8 * (1.0 - smoothstep(300.0, 1200.0, far)));
      // A wide bar is not all one dry sand: damp, darker, greyer patches where the water has lately left it (they keep the picture's own hue).
      rich *= mix(vec3(1.0), vec3(0.8, 0.82, 0.86), bare * seen * smoothstep(0.08, 0.3, patchBar + coarseBar * 0.5) * 0.55);
      // Sandy patches run warm, stony ones grey.
      rich *= mix(vec3(1.0), mix(vec3(0.93, 0.97, 1.03), vec3(1.07, 1.0, 0.86), smoothstep(-0.15, 0.15, patchBar)), bare * seen);
      rich *= 1.0 - 0.4 * pebbles * bare * (1.0 - smoothstep(60.0, 500.0, far));
      // Land-cover detail: the pictures run out of detail a few hundred metres up, and the ground shows as a smear of their
      // pixels. Small seamless patterns (grass blades, pebbles, lichen and moss; see landDetail.ts) are laid over it by what the
      // land cover says is there, falling back on the picture's own colour. Each stretch of ground has its own turn of the pattern.
      vec4 lcd = vec4(0.5);
      float landFade = 1.0 - smoothstep(250.0, 1300.0, far);
      if (landFade > 0.0) {
#ifdef LITE
        // The light tiers read the pattern once. Each 61 m square of ground has its own turn and place in it: the pattern is
        // like noise, so the change at a square's edge does not show, and bending the place it is read from would swirl it.
        vec2 sqi = floor(vAt.xz / 61.0);
        float turnA = speck(sqi + 5.0) * 6.2832;
        lcd = texture2D(landMap, mat2(cos(turnA), -sin(turnA), sin(turnA), cos(turnA)) * vAt.xz / 4.7 + speck(sqi + 9.0) * 7.0);
#else
        // Two reads of the pattern, at different turns and sizes, one turn chosen for each 53 m square of ground and
        // faded out toward the square's edges so that no seam shows; the mix keeps the pattern's contrast. A third, larger read gives clumps.
        vec2 sq = vAt.xz / 53.0, sqi = floor(sq), inSq = fract(sq);
        float turnA = speck(sqi + 5.0) * 6.2832, ca = cos(turnA), sa = sin(turnA);
        float inner = smoothstep(0.0, 0.3, min(min(inSq.x, 1.0 - inSq.x), min(inSq.y, 1.0 - inSq.y)));
        float wA = inner * (0.35 + 0.3 * smoothstep(0.3, 0.7, texture2D(detailMap, vAt.xz / 83.0, 2.0).r));
        vec2 pA = mat2(ca, -sa, sa, ca) * vAt.xz / 5.9 + speck(sqi + 9.0) * 7.0, pB = mat2(0.8, 0.6, -0.6, 0.8) * (vAt.xz + bend * 10.0) / 4.3;
        vec4 la = texture2D(landMap, pA), lb = texture2D(landMap, pB);
        lcd = (mix(lb, la, wA) - 0.5) / sqrt(wA * wA + (1.0 - wA) * (1.0 - wA)) + 0.5;
        vec4 lc = texture2D(landMap, mat2(0.28, -0.96, 0.96, 0.28) * vAt.xz / 23.0 + 0.4);
        lcd = mix(lcd, lcd + (lc - 0.5) * 0.9, 0.55);
#endif
      }
      {
        float notRoad = (1.0 - smoothstep(0.05, 0.25, mapped.b)) * (1.0 - smoothstep(0.25, 0.75, mapped.r)) * (1.0 - 0.5 * smoothstep(0.3, 0.7, mapped.g));
        float lit = landFade * notRoad * (1.0 - alpine) * (1.0 - 0.7 * crop) * nightCalm;
        float stony = clamp(bare * 0.9 + gBarrenW * vSure, 0.0, 1.0);
        float mossy = clamp(vSure * (gTundra * 0.8 + gShrub * 0.35 + gFen * 0.5 + vForest * 0.5) + (1.0 - vSure) * (1.0 - smoothstep(0.03, 0.2, light)) * 0.5, 0.0, 1.0);
        float grassy = clamp(max(green * (1.0 - stony), vSure * (gTundra * 0.55 + gShrub * 0.55 + gFen * 0.6 + gCrop + gDeveloped * 0.7))
          + 0.35 * (1.0 - mossy) * (1.0 - stony) * (1.0 - snow), 0.0, 1.0);
        // A finer read, blades and pebbles a few centimetres across, for the ground close under the wing.
#ifdef LITE
        float fineD = 0.0;
#else
        // Low flying sees the fine grain of the ground much further out than it does from high up.
        float nearFine = 1.0 - smoothstep(30.0, 260.0 + 420.0 * (1.0 - smoothstep(300.0, 480.0, cameraPosition.y - vAt.y)), far);
        vec4 lf = texture2D(landMap, mat2(0.6, -0.8, 0.8, 0.6) * vAt.xz / 1.9 + 0.7);
        float fineD = ((lf.r - 0.5) * grassy * (1.0 - mossy * 0.5) + (lf.g - 0.5) * stony + (lf.b - 0.5) * mossy * 0.6) * nearFine * 0.9;
#endif
        float d = (lcd.r - 0.5) * grassy * 1.25 * (1.0 - mossy * 0.5) + (lcd.g - 0.5) * stony * 1.1 + (lcd.b - 0.5) * mossy * 2.3 + fineD;
        // Added to the colour and not only multiplied into it, or dark forest floor and shade would show none of it.
        rich = max(rich * (1.0 + d * lit * (1.0 - snow * 0.7)) + d * lit * 0.12 * (1.0 - snow), 0.0);
        // Grass lit from above is yellower where the blades catch light, and sand and stones have their own warmth.
        rich *= 1.0 + vec3(0.1, 0.03, -0.1) * (lcd.r - 0.5) * grassy * lit * (1.0 - snow);
      }
      // Northern grass is more olive than the satellite pictures make it.
      rich *= mix(vec3(1.07, 1.0, 0.9), vec3(1.0), max(snow, alpine));
      // The strongest greens in the pictures are brighter than any forest looks from the air.
      float vivid = smoothstep(0.1, 0.45, (rich.g - max(rich.r, rich.b)) / max(rich.g, 0.001));
      rich = mix(rich, vec3(dot(rich, vec3(0.299, 0.587, 0.114))) * vec3(1.04, 1.0, 0.82), 0.3 * vivid * (1.0 - snow));
      // In autumn the birch, aspen and willow turn gold in stands; the black spruce stays dark.
      float leafy = smoothstep(0.0, 0.015, ground.g - max(ground.r, ground.b) * 0.92) * smoothstep(0.02, 0.09, light);
      // The data says which are the leaves that turn: birch, aspen, poplar, willow and tundra, and not the spruce.
      leafy = mix(leafy, vLeaf * smoothstep(0.02, 0.09, light), vSure);
      // Above the trees the tundra turns a quieter rust instead, and the grass everywhere warms.
      float tundra = smoothstep(750.0, 1100.0, vAt.y);
      tundra = mix(tundra, min(gTundra + gShrub * 0.5 + gFen * 0.3, 1.0), vSure);
      // Summer tundra above the trees is a dull olive-brown with grey lichen and stone in it; the pictures show it as saturated
      // yellow-green, which the sun then turns into a flat yellow plain. Take most of the colour out and darken it, by what the
      // land cover says grows there (the picture's own cast where there is no data), more the higher it is.
      float highUp = smoothstep(700.0, 1000.0, vAt.y);
      float highDry = (1.0 - snow) * (1.0 - alpine) * mix(highUp * smoothstep(0.1, 0.3, light), min(gShrub + gTundra + gBarren * 0.5 + gFen * 0.4, 1.0) * max(highUp, smoothstep(0.38, 0.6, light)), vSure);
      rich = mix(rich, mix(vec3(dot(rich, vec3(0.299, 0.587, 0.114))), rich, 0.4) * vec3(0.95, 0.97, 0.86) * mix(0.78, 1.0, pale), highDry * 0.8);
      // And it is not one flat colour: broad patches of lichen grey and darker olive where the dwarf shrub grows taller. Seen
      // from afar only (close to, the tufts and the domes do it); it covers the open country the data names as well as the dry ground above it.
      float openLand = (1.0 - snow) * (1.0 - alpine) * (1.0 - pale) * mix(highUp * smoothstep(0.1, 0.3, light), min(gShrub + gTundra + gFen, 1.0), vSure);
      float mottle = grain(vAt.xz / 900.0) * 0.4 + grain(vAt.zx / 260.0) * 0.35 + grain(vAt.xz / 70.0) * 0.25 - 0.5;
      float dwarf = smoothstep(0.5, 3.0, vh) * vSure;
      float farSee = smoothstep(800.0, 3000.0, far) * (1.0 - smoothstep(14000.0, 30000.0, far) * 0.6);
      rich *= 1.0 + openLand * farSee * (mottle * 2.0 - dwarf * 0.14);
      rich *= mix(vec3(1.0), vec3(0.9, 1.0, 0.82), openLand * farSee * smoothstep(0.0, 0.14, mottle) * 0.6);
      rich *= mix(vec3(1.0), vec3(0.92, 1.0, 0.86), openLand * farSee * dwarf * 0.7);
      // Barren ground in the data is rock and gravel: grey, not the cream the pictures make of it, and not as bright.
      float stony = gBarren * vSure * (1.0 - snow) * (1.0 - alpine) * (1.0 - max(smoothstep(0.25, 0.6, mapped.b), smoothstep(0.25, 0.6, mapped.g)));
      rich = mix(rich, vec3(dot(rich, vec3(0.299, 0.587, 0.114))) * vec3(0.9, 0.89, 0.86) * 0.82, stony * 0.65);
      // Dry tundra is never as bright as the glare in the pictures makes it.
      rich *= mix(1.0, min(1.0, 0.4 / max(dot(rich, vec3(0.299, 0.587, 0.114)), 0.001)), highDry * (1.0 - pale) * 0.85);
      // Only grass and leaves warm; spruce, roads and buildings keep their colour.
      vec3 inked = mapped;
      float built = max(smoothstep(0.25, 0.6, inked.b), smoothstep(0.25, 0.6, inked.g));
      // Low sun warms everything by itself (below), so the gold is held back then.
      float noon = mix(0.55, 1.0, smoothstep(0.05, 0.4, sunDir.y));
      // As the light drops below the sun's own (from about 2 degrees under the horizon to 9) the eye loses colour: the turned leaves go grey with the rest.
      float dusk = 1.0 - smoothstep(-0.16, -0.035, sunDir.y);
      noon *= 1.0 - 0.9 * dusk;
      rich *= mix(vec3(1.0), vec3(1.05, 0.98, 0.9), autumn * (1.0 - pale) * leafy * (1.0 - built) * noon);
      // Stands of birch and aspen, a few hundred metres across, between the spruce that stays dark.
      float stand = smoothstep(0.5, 0.72, grain(vAt.xz / 170.0) * 0.6 + grain(vAt.zx / 46.0) * 0.4);
      // The data's broadleaf weight sets how much of a stand has turned; the stands run late or early, so some are still half green.
      float turnedBy = mix(0.7, 1.0, smoothstep(0.25, 0.65, grain(vAt.xz / 95.0) * 0.6 + grain(vAt.zx / 29.0) * 0.4));
      stand = mix(stand, vLeaf * turnedBy * (0.85 + 0.15 * grain(vAt.zx / 46.0)), vSure);
      // Spruce country is not all dark in September: willow, dwarf birch and blueberry under the black spruce, a few aspen
      // and tamarack in the white, go yellow and red in patches.
      float under = (gBlack * 0.8 + gWhite * 0.35 + gFen * 0.45) * vSure * smoothstep(0.38, 0.62, grain(vAt.xz / 61.0) * 0.55 + grain(vAt.zx / 17.0) * 0.45) * smoothstep(0.02, 0.09, light);
      leafy = max(leafy, under);
      stand = max(stand, under * 1.2);
      // Some turn lemon, some gold, some copper.
      float hueAt = grain(vAt.xz / 57.0) * 0.7 + grain(vAt.zx / 13.0) * 0.3;
      vec3 gold = mix(mix(vec3(1.85, 1.5, 0.48), vec3(1.75, 1.28, 0.4), smoothstep(0.2, 0.5, hueAt)), vec3(1.8, 0.98, 0.36), smoothstep(0.62, 0.9, hueAt));
      vec3 turned = max(light, 0.045) * mix(gold, vec3(1.5, 1.0, 0.62), tundra);
      rich = mix(rich, turned, autumn * leafy * (1.0 - pale) * (1.0 - built) * stand * noon * (1.0 - 0.3 * tundra));
      // The picture is laid on the ground from straight above, so on a steep face it is stretched into
      // streaks. There, keep only its average colour and draw rock from noise projected side-on.
      vec3 face = normalize(vSlope);
      // The elevation data and the mesh are too coarse for ridges, gullies and buttresses, so on high ground more of
      // them are added to the lie of the slope, in sizes the mesh does not carry and the screen can still show. Lit and
      // shaded by the sun, they make rock, and snow stays on the flatter parts between them (below).
      float gully = 0.0;
      vec3 faceLit = face;
      float rocky = smoothstep(1000.0, 2000.0, vAt.y) * (0.12 + 0.88 * smoothstep(0.95, 0.72, face.y));
      // How much of this high ground is under snow (the seasonal line, winter everywhere): its broad faces keep their snow on steeper slopes and the added ridges lean on them less,
      // or the ridge noise cuts round grey blotches out of the snow where it happens to steepen the face (#341, #318).
      float snowed = max(snow, aboveLine) * smoothstep(1500.0, 2500.0, vAt.y);
      // The fall line turns round a mountain, and noise laid along a turning line shears into feathers. So the line
      // is held to one of eight directions, and the two nearest are blended.
      float turn = atan(face.z + 0.0001, face.x) * 1.2732395;
      float sector = floor(turn), between = smoothstep(0.3, 0.7, turn - sector);
      vec2 d0 = vec2(cos(sector * 0.7853982), sin(sector * 0.7853982)), d1 = vec2(cos(sector * 0.7853982 + 0.7853982), sin(sector * 0.7853982 + 0.7853982));
      if (rocky > 0.01) {
        float pix = far * 0.0016;
        vec2 slope = vec2(0.0), slopeBig = vec2(0.0);
#ifdef LITE
        ridgeSet(between < 0.5 ? d0 : d1, meshM, pix, 1.0, slope, slopeBig, gully);
#else
        if (between < 0.99) ridgeSet(d0, meshM, pix, 1.0 - between, slope, slopeBig, gully);
        if (between > 0.01) ridgeSet(d1, meshM, pix, between, slope, slopeBig, gully);
#endif
        faceLit = normalize(face + vec3(-slope.x, 0.0, -slope.y) * rocky);
        face = normalize(face + vec3(-slopeBig.x, 0.0, -slopeBig.y) * rocky * (1.0 - 0.45 * snowed));
        // Gullies come in swarms with smooth face between, not as an even comb.
        gully *= rocky * (0.5 + 0.5 * smoothstep(0.25, 0.7, texture2D(detailMap, vAt.xz / 310.0 + 0.13).r));
      }
      // The slope of the drawn triangles counts as well as the smoothed one: far tiles are coarse and their faces steeper than their corners.
      float flat0 = mix(face.y, abs(normalize(cross(dFdx(vAt), dFdy(vAt))).y), 0.6);
      // Forest keeps the picture on moderate slopes; bare ground goes over to rock sooner than it did.
      float cliff = smoothstep(0.9, 0.5, flat0) * (1.0 - 0.75 * vForest * vSure * smoothstep(0.6, 0.85, flat0));
      // Snow-covered high ground keeps its snow: the grey stone that the faceted mesh and the ridge noise would lay over it is
      // left to the faces steep enough for rock (rockFace, below), so that the snow has no grey blotches with hard outlines (#341, #318).
      cliff *= 1.0 - 0.9 * max(snow, aboveLine) * smoothstep(700.0, 1300.0, vAt.y) * smoothstep(0.38, 0.58, face.y);
      if (cliff > 0.0) {
        vec3 average = BLUR3;
        float mean = dot(average, vec3(0.299, 0.587, 0.114));
        vec3 sides = pow(abs(face), vec3(4.0));
        sides /= sides.x + sides.y + sides.z + 0.0001;
        vec2 xy = vec2(vAt.x, vAt.y * 1.6), zy = vec2(vAt.z, vAt.y * 1.6);
        // Strata and boulders, as the three sizes of noise on the flat ground; the finest fades with distance.
        float rockNear = 1.0 - smoothstep(300.0, 2500.0, far);
#ifdef LITE
        float crags = mix(texture2D(detailMap, (sides.x > sides.z ? zy : xy) / 53.0).r, texture2D(detailMap, vAt.xz / 41.0).r, sides.y);
#else
        float crags = sides.z * (texture2D(detailMap, xy / 53.0).r * 0.55 + texture2D(detailMap, xy / 11.0).r * 0.3 * rockNear + texture2D(detailMap, xy / 2.7).r * 0.15 * rockNear)
          + sides.x * (texture2D(detailMap, zy / 53.0).r * 0.55 + texture2D(detailMap, zy / 11.0).r * 0.3 * rockNear + texture2D(detailMap, zy / 2.7).r * 0.15 * rockNear)
          + sides.y * (texture2D(detailMap, vAt.xz / 41.0).r * 0.7 + texture2D(detailMap, vAt.xz / 9.0).r * 0.3 * rockNear);
#endif
        vec3 stone = mix(average, vec3(mean) * vec3(1.12, 1.0, 0.9), 0.4) * 1.15 + vec3(0.012);
        stone *= 0.45 + 1.1 * crags;
        rich = mix(rich, stone, cliff * 0.92);
#ifndef LITE
        // The rock's own relief for the light: the same side-on noise, as a slope, so that crags catch and lose the sun
        // by their shape; it fades out where a crag is less than a few pixels across.
        float bumpy = cliff * (1.0 - smoothstep(600.0, 3000.0, far));
        if (bumpy > 0.0) {
          vec2 uA = xy / 53.0, uB = zy / 53.0;
          float hA = texture2D(detailMap, uA).r, hB = texture2D(detailMap, uB).r;
          vec2 gA = vec2(texture2D(detailMap, uA + vec2(0.012, 0.0)).r - hA, texture2D(detailMap, uA + vec2(0.0, 0.012)).r - hA);
          vec2 gB = vec2(texture2D(detailMap, uB + vec2(0.012, 0.0)).r - hB, texture2D(detailMap, uB + vec2(0.0, 0.012)).r - hB);
          vec3 bump = sides.z * vec3(gA.x, gA.y * 0.6, 0.0) + sides.x * vec3(0.0, gB.y * 0.6, gB.x);
          faceLit = normalize(faceLit - bump * (10.0 * bumpy));
        }
#endif
      }
      // Slope-aware imagery: on a leaning hillside the top-down picture is stretched downhill, and its features read as smears.
      // Its brightness there is drawn part of the way back to its average over the neighbourhood, and the rest is covered with
      // side-on noise (projected along each axis as on the cliffs) whose grain is the same in every direction.
      float leaned = smoothstep(0.1, 0.45, 1.0 - tilt) * (1.0 - smoothstep(9000.0, 30000.0, far));
      float stretched = leaned * (1.0 - vSure * gIce);
      // The broad faces of the high range (tone and ribs) also want it on the gentler slopes of the great summits.
      float leanedHigh = max(leaned, smoothstep(0.03, 0.16, 1.0 - tilt) * (1.0 - smoothstep(9000.0, 30000.0, far)));
      if (leanedHigh > 0.0) {
        rich *= mix(1.0, clamp(halo / max(light, 0.02), 0.65, 1.5), stretched * 0.5);
        vec3 tp = pow(abs(normalize(vSlope)), vec3(3.0));
        tp /= tp.x + tp.y + tp.z + 0.0001;
        vec2 txy = vec2(vAt.x, vAt.y * 1.4), tzy = vec2(vAt.z, vAt.y * 1.4);
        float tl0 = noiseLod(29.0, far), tl2 = noiseLod(280.0, far);
#ifdef LITE
        // The lighter tiers read one size of each.
        float tri = tp.z * textureLod(detailMap, txy / 29.0, tl0).r + tp.x * textureLod(detailMap, tzy / 29.0, tl0).r + tp.y * textureLod(detailMap, vAt.xz / 29.0, tl0).r;
        rich *= 1.0 + (tri - 0.5) * 0.55 * stretched * (1.0 - smoothstep(3000.0, 14000.0, far) * 0.7);
        float mottle3 = tp.z * textureLod(detailMap, txy / 280.0, tl2).r + tp.x * textureLod(detailMap, tzy / 280.0, tl2).r + tp.y * textureLod(detailMap, vAt.xz / 280.0, tl2).r;
#else
        float tl1 = noiseLod(9.0, far), tl3 = noiseLod(95.0, far);
        float tri = tp.z * (textureLod(detailMap, txy / 29.0, tl0).r * 0.6 + textureLod(detailMap, txy / 9.0, tl1).r * 0.4)
          + tp.x * (textureLod(detailMap, tzy / 29.0, tl0).r * 0.6 + textureLod(detailMap, tzy / 9.0, tl1).r * 0.4)
          + tp.y * (textureLod(detailMap, vAt.xz / 29.0, tl0).r * 0.6 + textureLod(detailMap, vAt.xz / 9.0, tl1).r * 0.4);
        rich *= 1.0 + (tri - 0.5) * 0.55 * stretched * (1.0 - smoothstep(3000.0, 14000.0, far) * 0.7);
        // Fine side-on stone on the leaning ground within a couple of kilometres (Normal and High): the picture there is stretched down the slope
        // and reads as a smear, so the land-cover tile's pebbles are projected along the three axes (each by how much the slope faces it) at
        // 6 m, at the mip where a texel is about a pixel, and laid over it. Forest keeps the picture; snow covers it.
        float stoneNear = 1.0 - smoothstep(500.0, 2400.0, far);
        if (stoneNear > 0.0) {
          float sl = noiseLod(6.0, far);
          vec2 sxy = vec2(vAt.x, vAt.y * 1.25) / 6.0, szy = vec2(vAt.z, vAt.y * 1.25) / 6.0 + 0.37, sxz = vAt.xz / 6.0 + 0.71;
          vec4 st = tp.z * textureLod(landMap, sxy, sl) + tp.x * textureLod(landMap, szy, sl) + tp.y * textureLod(landMap, sxz, sl);
          rich *= 1.0 + (st.g - 0.5) * 1.1 * stretched * stoneNear * (1.0 - 0.8 * vForest * vSure) * (1.0 - snow);
          rich *= 1.0 + (st.b - 0.5) * 0.5 * stretched * stoneNear * (1.0 - 0.8 * vForest * vSure) * (1.0 - snow);
        }
        // Broad mottle on the big faces of the high range (ledges, wind-scoured and sheltered snow), seen from far.
        float mottle3 = tp.z * (textureLod(detailMap, txy / 280.0, tl2).r * 0.6 + textureLod(detailMap, txy / 95.0, tl3).r * 0.4)
          + tp.x * (textureLod(detailMap, tzy / 280.0, tl2).r * 0.6 + textureLod(detailMap, tzy / 95.0, tl3).r * 0.4)
          + tp.y * (textureLod(detailMap, vAt.xz / 280.0, tl2).r * 0.6 + textureLod(detailMap, vAt.xz / 95.0, tl3).r * 0.4);
#endif
        float high3 = leanedHigh * smoothstep(900.0, 1700.0, hy);
        rich *= 1.0 + (mottle3 - 0.5) * 0.6 * high3;
        // The big faces are also tilted a little by the same broad noise, as ribs and hollows, so that the sun and the shade
        // catch them: a smooth summit slope then has light and dark sides, not one even tone. The gradient of the noise read
        // a few metres apart, as a height of some tens of metres.
        if (high3 > 0.0) {
          // One broad noise read at a level where its features are 150 m or more across: the slope it gives is about its height
          // over that (90 m over 150 m at most, about a quarter once the noise's own swing is counted), and finer noise would
          // give slopes of a whole face at once (leopard spots of sun and shade).
          vec2 q0 = vAt.xz / 650.0;
          float e = 0.02, n0 = textureLod(detailMap, q0, 5.5).r;
          vec2 rib = vec2(textureLod(detailMap, q0 + vec2(e, 0.0), 5.5).r - n0, textureLod(detailMap, q0 + vec2(0.0, e), 5.5).r - n0) / e * (90.0 / 650.0);
          faceLit = normalize(faceLit + vec3(-rib.x, 0.0, -rib.y) * high3);
#ifndef LITE
          // A second, finer swell (ribs and hollows some 70 to 100 m across) as a normal map on the great faces, for the seen
          // distance only: beyond it the ribs would be under a pixel and shimmer.
          float nearRib = 1.0 - smoothstep(2500.0, 9000.0, far);
          if (nearRib > 0.0) {
            vec2 q1 = vAt.xz / 260.0 + 0.19;
            float e1 = 0.03, m0 = textureLod(detailMap, q1, 4.5).r;
            vec2 rib2 = vec2(textureLod(detailMap, q1 + vec2(e1, 0.0), 4.5).r - m0, textureLod(detailMap, q1 + vec2(0.0, e1), 4.5).r - m0) / e1 * (26.0 / 260.0);
            faceLit = normalize(faceLit + vec3(-rib2.x, 0.0, -rib2.y) * high3 * nearRib);
          }
#endif
        }
      }
      // Gullies and scree on every hillside that leans: the noise is fine across the slope and long down it, using
      // height as the way down, so that it runs with the fall of the ground instead of being stretched with the picture.
      float leaning = smoothstep(0.1, 0.4, 1.0 - tilt) * (1.0 - smoothstep(4000.0, 12000.0, far)) * (1.0 - snow * 0.7);
      if (leaning > 0.0) {
        // Gullies a few tens of metres across, wider the higher the ground, wandering like cut ones and never finer than
        // a few pixels (which is what made a fur of dashes); deeper on the faces turned from the sun, where the snow stays.
        float gullyW = mix(10.0, 36.0, smoothstep(900.0, 3500.0, vAt.y));
        float seenW = smoothstep(far * 0.0024, far * 0.007, gullyW);
        if (seenW > 0.0) {
          vec2 bent = (vec2(textureLod(detailMap, vAt.xz / (gullyW * 3.7), 4.5).r, textureLod(detailMap, vAt.zx / (gullyW * 3.7) + 0.37, 4.5).r) - 0.5) * gullyW * 0.9;
          vec2 at = vAt.xz + bent;
          vec2 g0 = vec2(dot(at, vec2(-d0.y, d0.x)), dot(at, d0)) / (gullyW * 8.0);
          g0.y /= 5.0;
          float runnels = texture2D(detailMap, g0).r * 0.6 + texture2D(detailMap, g0 * vec2(2.7, 1.9) + 0.31).r * 0.4;
#ifndef LITE
          vec2 g1 = vec2(dot(at, vec2(-d1.y, d1.x)), dot(at, d1)) / (gullyW * 8.0);
          g1.y /= 5.0;
          runnels = mix(runnels, texture2D(detailMap, g1).r * 0.6 + texture2D(detailMap, g1 * vec2(2.7, 1.9) + 0.31).r * 0.4, between);
#endif
          float shy = 1.0 - smoothstep(-0.3, 0.7, dot(normalize(vSlope.xz + vec2(0.0001)), normalize(sunDir.xz + vec2(0.0001))));
          rich *= 1.0 + leaning * seenW * (runnels - 0.5) * 0.32 * (0.75 + 0.5 * shy) * (0.12 + 0.88 * smoothstep(0.38, 0.62, texture2D(detailMap, vAt.zx / 270.0 + 0.55).r));
        }
      }
      // Snow keeps the shape of what lies under it, and slides off steep rock.
      vec3 white = vec3(min(0.44 + light * 1.9, 0.66) + light * 0.08) * vec3(0.94, 0.98, 1.04);
      // High snow and ice is as bright as the sun makes it but must not clip, or the shape of the summit is lost in glare.
      white *= mix(1.0, 0.88, smoothstep(1300.0, 2400.0, hy));
      float steep = 1.0 - smoothstep(0.62, 0.82, face.y);
      // Spring and autumn leave it in drifts, with bare ground between.
      float drifts = grain(vAt.xz / 170.0) * 0.65 + grain(vAt.zx / 43.0) * 0.35;
      // Where the snow thins, it goes from the steep and sunlit ground first and stays on the flat and the hollows: the lie of the
      // ground (not only round noise blobs) decides which patches are left.
      drifts = drifts * 0.55 + smoothstep(0.45, 0.95, flat0) * 0.3 + (grain(vAt.xz / 23.0 + 4.0) - 0.5) * 0.12 + 0.08;
      // Above the seasonal line the snow that is left lies in drifts, thicker the higher; below it nothing is left (below).
      float cover = max(snow, aboveLine);
      // High up it is névé and firn, not drifts: above about 2000 m the drifts' holes (where the snow would have blown off in patches) close up quickly,
      // or the big faces of Denali come out leopard-spotted with the picture's grey showing through (#341, #318).
      cover = mix(cover, 1.0 - pow(1.0 - cover, 3.0), smoothstep(1800.0, 2300.0, vAt.y));
      float lying = mix(smoothstep(0.82 - cover, 1.18 - cover, drifts), 1.0, step(0.99, cover)) * step(0.001, cover);
      // Snow holds on slopes up to about 60 degrees and slides off the steeper ones; the edge of that is wandered by noise, not drawn along one contour.
      float shedWander = (grain(vAt.xz / 95.0 + 5.0) - 0.5) * 0.14 + (grain(vAt.zx / 27.0) - 0.5) * 0.06;
      float steepSnow = 1.0 - smoothstep(0.46 - 0.1 * snowed + shedWander, 0.74 - 0.1 * snowed + shedWander, face.y);
      rich = mix(rich, white, lying * 0.95 * (1.0 - mix(0.7, 0.4, snowed) * steepSnow));
      // Crust in the snow, close to. (The detail picture's alpha holds parallel sand ripples, which on snow were a corrugated stripe pattern (#snow-forest-winter): the soft blotch channel is used instead.)
      rich *= 1.0 + (lcd.b - 0.5) * lying * landFade * (1.0 - steep) * 0.55 * (1.0 - 0.95 * vForest * vSure);
#ifndef LITE
      // A soft surface: the drifts' ridges are lit as relief, brighter on the side facing the sun and shaded on the lee (two reads of the drift pattern, a hand's
      // breadth apart along the sun), faded out with distance as the ridges get finer than a pixel. Only where there is snow (a uniform test).
      if (snow > 0.2) {
        vec2 sunAlong = normalize(sunDir.xz + vec2(0.0001, 0.0));
        mat2 turnS = mat2(0.8, 0.6, -0.6, 0.8);
        vec2 qS = turnS * vAt.xz / 4.3 + 0.17;
        float h0 = texture2D(landMap, qS).b, h1 = texture2D(landMap, qS + turnS * sunAlong * 0.14 / 4.3).b;
        float sunny = (1.0 - dull) * smoothstep(0.0, 0.15, sunDir.y);
        rich *= 1.0 + clamp((h1 - h0) * 1.6, -0.3, 0.3) * lying * (1.0 - steep) * (1.0 - smoothstep(25.0, 260.0, far)) * mix(0.4, 1.0, sunny) * (1.0 - 0.7 * vForest * vSure);
      }
#endif
      // Shadows on snow come out a flat bright blue in the pictures; they are greyer than that.
      float bluish = smoothstep(0.02, 0.14, ground.b - ground.r);
      rich = mix(rich, dot(rich, vec3(0.299, 0.587, 0.114)) * vec3(0.93, 0.99, 1.1), alpine * bluish * 0.65);
      // Near the great summits some of the pictures have a brown cast; all but the dark rock there is snow.
      rich = mix(rich, white, 0.85 * smoothstep(2600.0, 3500.0, vAt.y) * smoothstep(0.14, 0.32, light));
      // Glaciers further down come out brown or teal; anything that bright up there is ice, unless the land cover says it is
      // shrub, tundra, fen or forest (the plateaus of the Alaska Range are tan in summer, and are not ice).
      float iceLikely = mix(1.0, min(gIce + gBarren * 0.6, 1.0), vSure * (1.0 - smoothstep(1900.0, 2500.0, vAt.y)));
      rich = mix(rich, white * 0.9, 0.75 * smoothstep(1500.0, 2200.0, hy) * smoothstep(0.2, 0.4, light) * iceLikely);
      // The stains on the snow, brown from moraine and teal from meltwater, are the satellite's, stretched over
      // steep faces. Where the ground around is bright and high, they are snow and ice; rock is dark and steep.
      float stained = smoothstep(0.1, 0.3, (most - least) / max(most, 0.001));
      float cleaned = iceLikely * smoothstep(1500.0, 2300.0, hy) * smoothstep(0.24, 0.44, halo) * (1.0 - (1.0 - smoothstep(0.1, 0.2, light)) * steep);
      vec3 neutral = mix(vec3(dot(rich, vec3(0.299, 0.587, 0.114))) * vec3(0.96, 0.99, 1.04), white, 0.4);
      rich = mix(rich, neutral, max(cleaned, glacial * 0.9) * (0.3 + 0.65 * stained));
      rich = mix(rich, vec3(dot(rich, vec3(0.299, 0.587, 0.114))) * vec3(0.96, 0.99, 1.04), glacial * stained * 0.85);
      // The land cover says where there is ice: the brown of moraine and the teal of meltwater in the picture are laid over it,
      // and ice is a dirty white that is blue in the cracks.
      float iceHere = gIce * vSure * (1.0 - snow);
      // Glacier surface that the land cover does not call ice (its edge is a polygon of 100 m cells) and that snow does not cover: the picture's
      // moraine brown and shadow grey would show through as a flat patch with a hard outline. It is drawn as dirty ice instead, from the
      // picture's soft blur, with a noise-broken weight, brighter toward the side that the sun reaches.
      {
        float showing = glacial * (1.0 - iceHere) * (1.0 - snow) * (1.0 - lying) * (1.0 - belowLine * 0.5) * smoothstep(1100.0, 1500.0, vAt.y);
        if (showing > 0.0) {
          float dirtyLum = mix(dot(rich, vec3(0.299, 0.587, 0.114)), halo, 0.65);
          float sunwardI = dot(normalize(face.xz + vec2(0.0001)), normalize(sunDir.xz + vec2(0.0001))) * smoothstep(0.0, 0.3, sunDir.y);
          vec3 dirty = vec3(dirtyLum * 1.2 + 0.16 + 0.05 * sunwardI) * vec3(0.95, 0.985, 1.05);
          float broken = 0.5 + 0.5 * smoothstep(0.3, 0.7, grain(vAt.xz / 180.0 + 3.0) * 0.6 + grain(vAt.zx / 47.0) * 0.4);
          rich = mix(rich, min(dirty, vec3(0.8, 0.82, 0.86)), showing * 0.8 * broken);
        }
      }
      {
        float iceLight = dot(rich, vec3(0.299, 0.587, 0.114));
        vec3 icy = vec3(iceLight * 1.1 + 0.07) * vec3(0.94, 0.985, 1.06);
        rich = mix(rich, min(icy, vec3(0.8, 0.82, 0.86)), iceHere * (0.55 + 0.35 * stained));
      }
      // Below the seasonal snow line the mountains are bare: dark rock and moraine where the picture shows pale snow, stains of
      // meltwater on the flats, and the green of the valley bottoms and the forefields of the glaciers. Glacier ice stays.
      // Above the line the snow that is left lies in drifts (lying); where it does not, in the band up to about 800 m over the line, the ground
      // is bare as well, and is drawn with the same moraine and rock, so that the picture's pale snow-stained ground is not left showing
      // through as flat grey patches with hard outlines (#341).
      float exposed = (1.0 - snow) * step(200.0, snowLine) * aboveLine * (1.0 - lying) * smoothstep(450.0, 800.0, vAt.y);
      float bareAmt = max(belowLine, exposed);
      if (bareAmt > 0.0) {
        float lum = dot(rich, vec3(0.299, 0.587, 0.114));
        // What counts as pale snow is judged partly on the picture's soft blur and with a wandering threshold, so that the edge of the bare
        // patch is feathered and broken by noise and does not follow the picture's texels.
        float lumWide = dot(BLUR3, vec3(0.299, 0.587, 0.114));
        float lumJudged = mix(lum, lumWide, 0.55), edgeWander = (grain(vAt.xz / 55.0 + 2.0) - 0.5) * 0.14 + (grain(vAt.zx / 17.0) - 0.5) * 0.06;
        float paleSnow = smoothstep(0.26 + edgeWander, 0.52 + edgeWander, lumJudged) * (1.0 - smoothstep(0.16, 0.34, (max(rich.r, max(rich.g, rich.b)) - min(rich.r, min(rich.g, rich.b))) / max(lum, 0.001)));
        float ice = gIce * vSure * (1.0 - 0.5 * (1.0 - smoothstep(-700.0, -200.0, vAt.y - snowLine)));
        float melt = bareAmt * paleSnow * (1.0 - ice * 0.9);
        // Rock and moraine: grey-brown boulders and scree, darker on the faces, blocks by the same side-on noise as the cliffs.
#ifdef LITE
        float blocksB = 0.5, dirt = 0.5;
#else
        float blocksB = textureLod(detailMap, vAt.xz / 47.0, noiseLod(47.0, far)).r * 0.55 + textureLod(detailMap, vAt.xz / 13.0, noiseLod(13.0, far)).r * 0.45;
        float dirt = textureLod(detailMap, vAt.xz / 260.0 + 0.4, 3.0).r;
#endif
        vec3 moraine = mix(vec3(0.27, 0.245, 0.215), vec3(0.2, 0.2, 0.205), smoothstep(0.35, 0.7, dirt)) * (0.75 + 0.5 * blocksB);
        moraine *= mix(1.0, 0.7, steep);
        // Tinted by aspect: the face the sun reaches is warmer and browner, the shaded one cooler and bluer.
        float sunwardB = dot(normalize(face.xz + vec2(0.0001)), normalize(sunDir.xz + vec2(0.0001))) * smoothstep(0.0, 0.3, sunDir.y);
        moraine *= mix(vec3(0.9, 0.96, 1.08), vec3(1.12, 1.04, 0.9), 0.5 + 0.5 * sunwardB);
        rich = mix(rich, moraine + vec3(0.02) * lum, clamp(melt * 0.9, 0.0, 0.92) * (0.35 + 0.65 * smoothstep(0.25, 0.7, grain(vAt.xz / 120.0 + 6.0) * 0.6 + grain(vAt.zx / 33.0) * 0.4)));
        // Meltwater: dark green-grey stains and small ponds on the level ground just below the line.
        float levelB = smoothstep(0.86, 0.97, face.y);
#ifdef LITE
        float pond = 0.0;
#else
        float pond = smoothstep(0.66, 0.8, grain(vAt.xz / 70.0 + 9.0) * 0.6 + grain(vAt.zx / 19.0) * 0.4) * levelB * belowLine * (1.0 - smoothstep(-420.0, -80.0, vAt.y - snowLine)) * (1.0 - ice);
#endif
        rich = mix(rich, vec3(0.08, 0.16, 0.17) * (0.7 + 0.5 * light) + vec3(0.02, 0.05, 0.05), pond * 0.6);
        // Valley bottoms and gentle slopes a good way below the line go green and olive (tundra, dwarf shrubs, willow).
        float lowRange = 1.0 - smoothstep(-1000.0, -450.0, vAt.y - snowLine);
        float tundraB = mix(0.5, clamp(gTundra + gShrub + gFen * 0.8 + gBarren * 0.3, 0.0, 1.0), vSure);
        float greenB = belowLine * lowRange * tundraB * smoothstep(0.78, 0.95, face.y) * (1.0 - ice) * (0.55 + 0.45 * grain(vAt.xz / 140.0));
        rich = mix(rich, mix(vec3(0.2, 0.26, 0.11), vec3(0.3, 0.3, 0.14), grain(vAt.zx / 31.0)) * (0.8 + 0.6 * light), greenB * 0.55);
      }
#ifndef LITE
      // Crevasses: thin cracks across the flow of the ice, in blue shade, on the glaciers near enough to see them.
      float crevNear = glacial * smoothstep(0.7, 0.9, normalize(vSlope).y) * 0.6 * (1.0 - smoothstep(1500.0, 7000.0, far));
      if (crevNear > 0.0) {
        vec2 fall = normalize(vSlope).xz;
        float flowing = smoothstep(0.03, 0.22, length(fall));
        vec2 flow = flowing > 0.0 ? normalize(fall + vec2(0.0001)) : vec2(0.8, 0.6);
        vec2 bendC = (vec2(textureLod(detailMap, vAt.xz / 83.0, 4.5).r, textureLod(detailMap, vAt.zx / 83.0 + 0.4, 4.5).r) - 0.5) * 1.1;
        vec2 q = vec2(dot(vAt.xz, vec2(-flow.y, flow.x)) / 104.0, dot(vAt.xz, flow) / 720.0) + bendC / 8.0;
        float n = texture2D(detailMap, q).r * 0.65 + texture2D(detailMap, q * vec2(2.3, 1.9) + 0.2).r * 0.35;
        float wide = max(0.05, fwidth(n) * 1.5);
        float crack = (1.0 - smoothstep(0.0, wide, abs(n - 0.5))) * (0.05 / wide);
        rich *= mix(vec3(1.0), vec3(0.66, 0.8, 1.0), crevNear * crack * (0.25 + 0.75 * flowing) * 0.8);
      }
#endif
#ifndef LITE
      // Seracs: where the ice and the snow above it lie on a moderate slope (the benches of the mesh), the surface is broken
      // into blocks some tens of metres across, each its own brightness, with a blue shadow in the cracks between rows.
      {
        float ny = normalize(vSlope).y;
        float iceSnow = max(glacial, lying * smoothstep(2000.0, 2800.0, hy));
        float serac = iceSnow * smoothstep(0.5, 0.68, ny) * (1.0 - smoothstep(0.84, 0.94, ny)) * (1.0 - smoothstep(1500.0, 6000.0, far));
        if (serac > 0.0) {
          vec2 fl = normalize(normalize(vSlope).xz + vec2(0.0001));
          vec2 bendS = (vec2(textureLod(detailMap, vAt.xz / 61.0, 4.5).r, textureLod(detailMap, vAt.zx / 61.0 + 0.4, 4.5).r) - 0.5) * 0.9;
          vec2 q = vec2(dot(vAt.xz, vec2(-fl.y, fl.x)) / 44.0, dot(vAt.xz, fl) / 26.0) + bendS;
          vec2 cellS = floor(q), fS = fract(q), wS = fwidth(q);
          float aa = max(wS.x, wS.y);
          float here = smoothstep(0.35, 0.62, speck(cellS + 7.0) + (grain(vAt.xz / 260.0) - 0.5) * 0.6);
          float gapS = (1.0 - smoothstep(0.0, 0.06 + aa * 1.2, fS.y)) * 0.9 + (1.0 - smoothstep(0.0, 0.05 + aa * 1.2, min(fS.x, 1.0 - fS.x))) * 0.55;
          float k = serac * here * (1.0 - smoothstep(0.3, 0.7, aa));
          rich *= 1.0 + k * ((speck(cellS) - 0.5) * 0.36 - gapS * 0.22);
          rich = mix(rich, rich * vec3(0.74, 0.85, 1.0), k * gapS * 0.55);
        }
      }
#endif
      // Faces too steep for snow show dark rock, banded where the strata run.
#ifdef LITE
      float strata = grain(vec2((vAt.x + vAt.z) / 38.0, vAt.y / 7.0));
#else
      float strata = grain(vec2((vAt.x + vAt.z) / 38.0, vAt.y / 7.0)) * 0.6 + grain(vec2((vAt.x - vAt.z) / 11.0, vAt.y / 2.3)) * 0.4;
#endif
      float faces = smoothstep(1300.0, 2200.0, hy) * smoothstep(0.45, 0.95, steep) * (0.55 + 0.45 * strata);
      rich = mix(rich, vec3(0.2, 0.19, 0.19) * (0.7 + 0.6 * strata) + light * 0.25, faces * 0.5 * (1.0 - 0.5 * snow) * smoothstep(0.1, 0.3, halo));
      // Bright high ground is snow and ice, whatever cream or tan cast the picture has; it keeps its brightness but not its colour.
      {
        float creamy = smoothstep(900.0, 1500.0, hy) * smoothstep(0.34, 0.55, dot(rich, vec3(0.299, 0.587, 0.114)));
        rich = mix(rich, vec3(dot(rich, vec3(0.299, 0.587, 0.114))) * vec3(0.95, 0.985, 1.04), creamy * 0.75 * (1.0 - smoothstep(0.55, 0.85, gShrub + gTundra * 0.5)));
      }
      // Rock faces by slope and aspect: snow does not lie on faces above about 60 degrees (and lies less on those the sun
      // reaches), so there the ground is dark rock in outcrops, its edge wandering with a low-frequency noise and cut softly.
      float rockFace = 0.0;
      {
        float highRock = smoothstep(1100.0, 1900.0, hy);
        if (highRock > 0.0) {
          vec2 aspect = normalize(face.xz + vec2(0.0001, 0.0)), toSun = normalize(sunDir.xz + vec2(0.0001, 0.0));
          float sunward = dot(aspect, toSun) * smoothstep(0.0, 0.3, sunDir.y);
          float wander = textureLod(detailMap, vAt.xz / 520.0 + 0.21, 2.0).r * 0.65 + textureLod(detailMap, vAt.zx / 150.0 + 0.6, 2.5).r * 0.35;
          // cos 60 degrees is 0.5: rock starts near it, sooner on the sunny side and later on the shaded one.
          float limit = 0.5 - 0.1 * snowed + 0.06 * sunward - (wander - 0.5) * 0.28;
          // Read mostly off the smoothed slope: the lit normal carries the ribs and bumps, which are light and shade and must not also
          // choose where the rock is (on a snow dome they cut grey blotches with hard outlines, #341). The edge is wide and noise-broken.
          float rockY = mix(face.y, faceLit.y, 0.12);
          rockFace = smoothstep(limit + 0.14 + (wander - 0.5) * 0.1, limit - 0.1, rockY) * highRock;
          // Side-on noise, as on the cliffs: layered, broken ledges and blocks, not a woven or diagonal pattern.
          vec3 sd = pow(abs(face), vec3(4.0));
          sd /= sd.x + sd.y + sd.z + 0.0001;
          vec2 rxy = vec2(vAt.x, vAt.y * 1.7), rzy = vec2(vAt.z, vAt.y * 1.7);
          float rl0 = noiseLod(160.0, far), rl1 = noiseLod(47.0, far), rl2 = noiseLod(13.0, far);
          float blocks = sd.z * (textureLod(detailMap, rxy / 160.0, rl0).r * 0.5 + textureLod(detailMap, rxy / 47.0, rl1).r * 0.4 + textureLod(detailMap, rxy / 13.0, rl2).r * 0.1)
            + sd.x * (textureLod(detailMap, rzy / 160.0, rl0).r * 0.5 + textureLod(detailMap, rzy / 47.0, rl1).r * 0.4 + textureLod(detailMap, rzy / 13.0, rl2).r * 0.1)
            + sd.y * (textureLod(detailMap, vAt.xz / 120.0, rl0).r * 0.6 + textureLod(detailMap, vAt.xz / 31.0, rl1).r * 0.4);
          vec3 outcrop = vec3(0.08, 0.077, 0.075) * (0.55 + 0.6 * strata) * (0.5 + 1.0 * smoothstep(0.3, 0.7, blocks));
          outcrop = mix(outcrop, vec3(0.24, 0.22, 0.2) * (0.6 + blocks * 0.6), 0.2 * smoothstep(0.3, 0.5, halo));
          // Bands of different rock a few tens of metres thick (dark schist, pale granite, rust-stained and weathered layers) run
          // across the great faces, tilted and wandering; they are what keeps a big face from one flat grey even from far off.
          float bandAt = vAt.y / 95.0 + (grain(vAt.xz / 330.0 + 1.7) - 0.5) * 3.6 + (grain(vAt.zx / 96.0 + 7.0) - 0.5) * 1.5 + (vAt.x * 0.37 + vAt.z * 0.21) / 700.0;
          float band = grain(vec2(bandAt, floor(bandAt * 0.5) * 3.7));
          float bandB = grain(vec2(bandAt * 2.3 + 5.0, grain(vAt.xz / 140.0) * 4.0));
          vec3 rockTone = mix(mix(vec3(0.82, 0.9, 1.0), vec3(1.0), smoothstep(0.25, 0.5, band)), vec3(1.32, 1.07, 0.8), smoothstep(0.6, 0.88, band));
          outcrop *= rockTone * (0.6 + 0.9 * bandB);
          outcrop += vec3(0.04, 0.038, 0.036) * smoothstep(0.55, 0.9, bandB) * (1.0 - smoothstep(0.4, 0.6, band));
          rich = mix(rich, outcrop, rockFace * 0.85);
        }
      }
      // Gullies between the added ridges are darker, on snow as grey couloirs and on rock as shadow.
      rich *= 1.0 + gully * 0.14 * (1.0 - 0.6 * snow);
      // Forest still reads dark through snow, out past where the trees are planted one by one.
      float woods = mix(1.0 - smoothstep(0.03, 0.13, light), vForest, vSure) * (1.0 - steep);
      // A dot for each tree, its size and place its own, blurring into an even shade far away.
      // Crowns are smaller and closer in low bog spruce than in tall white spruce.
      float crownM = mix(13.0, clamp(7.0 + vh * 0.4, 8.0, 14.0), vSure);
      // The crowns are laid on the slope rather than on the plan, or on a hillside they stretch into ovals downhill.
      // (Flat ground is left alone: the stretch is about the scene's origin, so a slope of a degree or two, which varies in direction
      // from one pixel to the next, swung the lattice by tens of metres and smeared the crowns into diagonal brush strokes: #259.)
      float lie = (1.0 / clamp(face.y, 0.6, 1.0) - 1.0) * smoothstep(0.02, 0.08, 1.0 / clamp(face.y, 0.6, 1.0) - 1.0);
      vec2 crownDown = normalize(face.xz + vec2(0.0001));
      vec2 onSlope = vAt.xz + crownDown * dot(vAt.xz, crownDown) * lie;
      // Each class of forest has a lattice of its own, so that none shows a seam or a grid where two meet.
      float seed = gBlack * 101.0 + gBirch * 211.0 + gPoplar * 307.0 + gMixed * 401.0 + gShrub * 503.0 + gTundra * 601.0 + gFen * 709.0;
      // Low canopy is open, with gaps; tall canopy closes up.
      float gap = mix(0.3, mix(0.5, 0.14, smoothstep(2.0, 12.0, vh)), vSure);
      // Stands cluster: patches a few hundred metres wide are dense, the ground between them is thin and open.
      float thick = grain(vAt.xz / 240.0) * 0.6 + grain(vAt.zx / 73.0 + 0.41) * 0.4;
      gap = clamp(gap + (0.5 - thick) * 0.6 * woods, 0.02, 0.9);
      float mA = crownM * 0.62;
      vec3 crownA = crownLattice(onSlope, mA, seed, gap);
#ifdef LITE
      // Crowns a few pixels apart line up into rows of stripes; the lighter tiers have no 3D trees round the aircraft to hide them, so they fade out sooner.
      const float CROWN_AA_LO = 0.08, CROWN_AA_HI = 0.3;
#else
      const float CROWN_AA_LO = 0.28, CROWN_AA_HI = 0.85;
#endif
      float aaA = 1.0 - smoothstep(CROWN_AA_LO, CROWN_AA_HI, length(fwidth(onSlope / mA)));
      vec3 crown = crownA;
      float crownAA = aaA;
      // Two scales of crown, in patches a few hundred metres across: small young trees and a few old, broad ones (on every tier: the lighter ones
      // read as a carpet without them, and the lattice costs arithmetic only).
      float mB = crownM * 1.5;
      vec3 crownB = crownLattice(onSlope + 37.0, mB, seed + 5.0, gap * 0.6);
      float aaB = 1.0 - smoothstep(CROWN_AA_LO, CROWN_AA_HI, length(fwidth(onSlope / mB)));
      float crownBroad = smoothstep(0.44, 0.56, grain(vAt.xz / 190.0) * 0.65 + grain(vAt.zx / 67.0) * 0.35 + 0.12 * smoothstep(8.0, 18.0, vh));
      crown = mix(crownA, crownB, crownBroad);
      crownAA = mix(aaA, aaB, crownBroad);
      // Each crown is a small dome lit from the sun, with dark gaps between: it reads as relief, not as dots.
      float dotted = crown.x * (0.35 + 0.65 * crown.y) * crown.z;
      dotted = mix(0.3, dotted, crownAA);
      float specks = mix(0.3, dotted, 1.0 - smoothstep(1200.0, 3500.0, far));
      // Where the trees themselves stand, the ground needs none.
      // On the wider tiles the trees are stands of cheap ones, which hide less of it.
#ifdef LITE
      // A shade softer on the lighter tiers: their few 3D trees do not break up the rows of painted crowns close to, as they do on the full one.
      const float crownGain = 0.8;
#else
      const float crownGain = 1.0;
#endif
      float stands = step(1.5, planted), within = mix(treeReach, ringReach, stands);
      // The canopy ring of the wide tiles stays whole longer (see trees.ts), and stands for the painted crowns in more of the ground.
      float standing = step(0.5, planted) * mix(1.0, 0.5, stands) * (1.0 - smoothstep(within * mix(0.65, 0.82, stands), within * mix(0.95, 0.98, stands), length(vAt - cameraPosition)));
      // In summer too the forest beyond the planted trees is a canopy of crowns, lit on the side toward the sun.
      float crowns = mix(1.0 - smoothstep(0.08, 0.2, light), vForest, vSure) * (1.0 - steep) * (1.0 - snow) * (1.0 - 0.6 * standing) * (1.0 - smoothstep(4000.0, 12000.0, far)) * (1.0 - 0.65 * (1.0 - smoothstep(0.1, 0.45, daylight)));
      // (By night the eye resolves no crowns: the forest reads as one dark, soft mass, not swirls of small domes.)
      rich *= 1.0 + crowns * (dotted * 0.7 - 0.27) * mix(1.0, clamp(0.4 + vh / 14.0, 0.4, 1.25), vSure) * crownGain * (1.0 - smoothstep(1200.0, 6000.0, far) * 0.5) * (1.0 + 0.8 * photoSmooth);
      // Under a closed canopy the floor is in shade: where the trees stand, the ground showing between them is darker and browner
      // (needle litter and moss), most under tall dense spruce and least under open brush; the grass detail above lies dim there too.
      {
        float closed = mix(1.0 - smoothstep(0.08, 0.2, light), (gWhite + gBlack * 0.7 + gBirch * 0.6 + gPoplar * 0.6 + gMixed * 0.85) * smoothstep(2.0, 9.0, vh), vSure);
        float floorShade = clamp(closed, 0.0, 1.0) * standing * (1.0 - steep) * (1.0 - snow * 0.6) * (1.0 - built);
        rich *= mix(vec3(1.0), vec3(0.62, 0.6, 0.55), floorShade * 0.75);
      }
#ifdef LITE
      // The lighter tiers have no crowns to draw: two octaves of noise (two more texture reads) light the canopy in lumps whose
      // size follows the trees' height, tall forest coarser and deeper than low scrub, and meadow and brush get the finer one,
      // so that the ground below the wing is not a smooth carpet.
      {
        float lumpSize = clamp(9.0 + vh * 1.1, 10.0, 26.0) * 8.0;
        float lump = (texture2D(detailMap, (vAt.xz + bend * 5.0) / lumpSize).r - 0.5) * 0.7;
        float treeLumps = mix(1.0 - smoothstep(0.08, 0.2, light), mix(vForest, vForest * 0.5 + (gShrub + gTundra) * 0.5, 0.5), vSure) * (1.0 - steep) * (1.0 - snow)
          * smoothstep(60.0, 400.0, far) * (1.0 - smoothstep(5000.0, 14000.0, far));
        float grassLumps = max(green, vLeaf * vSure) * (1.0 - built) * (1.0 - clamp(crowns, 0.0, 1.0)) * (1.0 - steep) * (1.0 - snow)
          * smoothstep(40.0, 250.0, far) * (1.0 - smoothstep(2500.0, 8000.0, far)) * 0.6;
        float lumpsHere = max(treeLumps, grassLumps);
        vec2 lumpDx = dFdx(vAt.zx) / (lumpSize * 0.37), lumpDy = dFdy(vAt.zx) / (lumpSize * 0.37);
        if (lumpsHere > 0.02) lump += (textureGrad(detailMap, (vAt.zx + bend * 2.0) / (lumpSize * 0.37) + 0.43, lumpDx, lumpDy).r - 0.5) * 0.6;
        rich *= 1.0 + lumpsHere * lump * mix(1.1, 2.0, smoothstep(2.0, 12.0, vh * vSure));
      }
#endif
      // Spruce stays nearly black-green against it: from high up a snowy forest is mottled dark, each crown carrying
      // only part of a cover of snow, more so on the black spruce of the bogs. The sunlit side of a crown is a little paler.
      // A dark mass of conifer by land cover: tall white spruce nearly black, black spruce of the bogs thinner and lower, mixed
      // forest and birch paler (their bare twigs are grey-brown), and canopy height darkens it. Clustering makes dense stands
      // and thin ones; the painted crowns pick the snow off the tops of the trees, shade falls blue, and the side toward the sun is warm.
      float conifer = min(gWhite + gBlack * 0.85 + gMixed * 0.55 + (gBirch + gPoplar) * 0.42 + gShrub * 0.12, 1.0);
      float massHere = mix(0.6 * woods, conifer * (0.72 + 0.28 * smoothstep(2.0, 14.0, vh)), vSure);
      float density = smoothstep(0.2, 0.75, thick);
      // (The mix is in linear light, where half way to black is still a mid grey on the screen: dense stands go nearly all the way.)
      float fleck = mix(0.5, grain(vAt.xz / 9.0), 1.0 - smoothstep(0.35, 1.0, length(fwidth(vAt.xz / 9.0)))) - 0.5;
      // Snow lies on the forest floor and in the gaps, so the forest is pale (the picture's own dark forest is lifted to a snow albedo of 0.6 or more, above)
      // with the dark crowns carried on top of it. Near enough to count them each crown covers the snow where it stands; further off, where
      // the lattice cannot be told apart, the crowns average into a lighter share of the ground (a grey mass is what a polka-dot sheet of them was).
      // Dense stands are dark between their crowns too (shade, fallen needles, snow only on the tops); thin stands and clearings stay white.
      // Seen from a distance the crowns cannot be counted and a lattice of them is a sheet of polka dots, so the dark mass is laid out as irregular clumps
      // (three sizes of soft noise, each averaging out to an even share once finer than a pixel); the lattice of single crowns only shows near.
      float mass3 = 0.5, dust = 0.0;
      if (snow > 0.2) {
        vec2 p1 = vAt.xz / 24.0, p2 = vec2(vAt.z, vAt.x) / 9.0 + 3.7, p3 = vAt.xz / 70.0 + 9.1, p4 = vAt.xz / 4.2 + 5.3;
        mass3 = 0.32 * mix(0.5, grain(p1), 1.0 - smoothstep(0.3, 0.9, length(fwidth(p1))))
          + 0.4 * mix(0.5, grain(p2), 1.0 - smoothstep(0.3, 0.9, length(fwidth(p2))))
          + 0.28 * mix(0.5, grain(p3), 1.0 - smoothstep(0.3, 0.9, length(fwidth(p3))));
        // Snow dusted over the tops of the crowns: small paler patches inside the dark stands (averaged out once finer than a pixel).
        dust = mix(0.5, grain(p4), 1.0 - smoothstep(0.3, 0.9, length(fwidth(p4))));
      }
      // Stands are dark and dense with a fairly definite edge, the gaps and open ground between them stay white (a soft half-grey across the whole
      // forest read as cloud shadows on the snow, not as trees).
      float clumps = smoothstep(0.40, 0.58, mass3 + (density - 0.4) * 0.3);
      float shareFar = massHere * clamp(mix(0.08, 0.86, clumps) * (0.6 + 0.55 * density) + 0.16 * fleck, 0.0, 1.0);
      float shareNear = massHere * clamp(crown.x * (0.85 + 0.25 * fleck) * (0.85 + 0.3 * (crown.z - 0.62)) + density * 0.32 * (1.0 - crown.x), 0.0, 1.0);
      // Where the trees themselves stand (drawn one by one, with shadows of their own) no lattice of painted crowns is laid under them: it
      // showed as round grey discs on the snow that belonged to no tree. The ground there keeps only a light shade in the soft stands.
      float lattice = crownAA * (1.0 - smoothstep(400.0, 1600.0, far)) * (1.0 - 0.92 * standing);
      float snowMottle = mix(shareFar, max(shareNear, shareFar * 0.6), lattice) * (1.0 - 0.5 * standing);
      vec3 shadeSide = vec3(0.03, 0.043, 0.056), sunSide = vec3(0.105, 0.088, 0.066) * (0.5 + 0.5 * sunColor);
      // Blue in the gaps and on the far side, warm where the low sun strikes the crown; gone when the sun is down.
      float warmSide = smoothstep(0.35, 0.95, crown.y) * lattice * smoothstep(0.0, 0.12, sunDir.y) * (1.0 - dull);
      vec3 massColour = mix(shadeSide, sunSide, warmSide * crown.x);
      massColour = mix(massColour, vec3(0.3, 0.35, 0.44), smoothstep(0.58, 0.9, dust) * 0.55 * clamp(snow, 0.0, 1.0));
      // Bare birch and aspen are a grey-brown haze of twigs, not the blue-black of spruce.
      massColour = mix(massColour, vec3(0.2, 0.175, 0.165), vSure * min(gBirch + gPoplar, 1.0) * 0.8);
      // By night nothing lights the crowns against the snow: a forest is a darker patch of the same ground (about 0.7 of it, softly edged), not the black squares that the
      // dark-green crowns turn into under a ground dimmed to a few hundredths.
      massColour = mix(massColour, vec3(0.6, 0.65, 0.74) * 0.66, 1.0 - smoothstep(0.1, 0.45, daylight));
      // The trees drawn one by one stand on a forest floor that is itself dark with shade and fallen needles, so only part of it is lifted.
      // (A distance and not the tile's own standing value: that one is set for the whole tile, and it left a straight edge along the tiles that carry trees.)
      float underSnow = snow * smoothstep(0.1, 0.55, woods) * (1.0 - 0.35 * (1.0 - smoothstep(treeReach * 0.5, treeReach * 1.1, far)));
      // Whatever darkened it on the way (floor shade, the picture's dark forest), snow on the floor and between the crowns is no darker than 0.6 to 0.7, and blue.
      rich = max(rich, vec3(0.6, 0.65, 0.74) * (0.95 + 0.1 * fleck) * underSnow * (1.0 - 0.7 * steep));
      rich = mix(rich, massColour, clamp(underSnow * snowMottle, 0.0, 0.88));
      // The gaps between crowns and the shaded side of each lie in the blue of the sky.
      rich *= mix(vec3(1.0), vec3(0.94, 0.98, 1.06), underSnow * 0.4 * (1.0 - smoothstep(0.0, 0.5, specks)) * (1.0 - smoothstep(6000.0, 20000.0, far)));
      // In summer too, far country shows a canopy rather than a smooth wash: lighter crowns and dark gaps.
      // Close to, the real trees stand; beyond them this takes over, fading into an even shade far away.
      float canopy = mix(1.0 - smoothstep(0.03, 0.2, light), vForest, vSure) * (1.0 - steep) * (1.0 - snow) * (1.0 - standing) * (1.0 - smoothstep(6000.0, 16000.0, far)) * smoothstep(250.0, 900.0, far);
      rich *= 1.0 + canopy * (specks - 0.3) * 0.55 * crownGain * (0.7 + 0.6 * clump) * (1.0 - 0.65 * (1.0 - smoothstep(0.1, 0.45, daylight)));
#ifndef LITE
      // Open country the data calls shrub, tundra or fen: dwarf birch, willow and tussocks, each a small
      // lit dome with a dark gap between, so that remote ground has relief where the picture has none.
      float wild = (gShrub + gTundra * 0.45 + gFen * 0.2 + gBlack * 0.15) * vSure * (1.0 - smoothstep(500.0, 2500.0, far));
      float scrub = wild;
      // Meadow, willow and low brush that the picture shows green but no woods stand on: the same domes, so that the ground
      // a few hundred metres below the wing is not a blur of the satellite's own pixels.
      float meadow = max(green, vLeaf * vSure) * (1.0 - built) * (1.0 - clamp(crowns + canopy, 0.0, 1.0)) * smoothstep(80.0, 300.0, far) * (1.0 - smoothstep(1500.0, 4500.0, far));
      // Low brush and tussocks in two sizes of patch, each dome its own size and tone, laid on the slope so that they
      // stay round on a hillside, and on a lattice of the class's own so that no grid shows.
      // The places are bent by a wide, soft noise as well as a fine one (by about the size of a dome), so that the lattice does not show as rows of
      // rings from above; and the meadow's domes come in drifts of their own, thick in places and thin in others, not evenly over the field.
      vec2 bushP = onSlope + (vec2(grain(vAt.xz / 23.0 + 3.0), grain(vAt.zx / 23.0 + 9.0)) - 0.5) * 6.5 + (vec2(grain(vAt.xz / 9.0), grain(vAt.zx / 9.0)) - 0.5) * 1.7;
      meadow *= 0.3 + 0.7 * smoothstep(0.3, 0.7, grain(vAt.xz / 47.0 + 13.0) * 0.6 + grain(vAt.zx / 19.0) * 0.4);
      scrub = max(wild, meadow * 0.75) * (1.0 - snow) * (1.0 - steep);
      float bushAAa = 1.0 - smoothstep(0.25, 0.8, length(fwidth(bushP / 3.0)));
      float bushAAb = 1.0 - smoothstep(0.25, 0.8, length(fwidth(bushP / 7.0)));
      float bushBig = smoothstep(0.42, 0.58, grain(vAt.xz / 120.0) * 0.6 + grain(vAt.zx / 37.0) * 0.4);
      float bushAA = mix(bushAAa, bushAAb, bushBig);
      // At eye level (the camera within about 50 m of the ground) a lattice of lit domes reads as pale oval stamps on the grass: seen
      // that low they are a few metres wide and all alike. They fade out by 20 m up and come back by 50 m, and a soft fractal mottle
      // (three octaves of hashed noise, each left out where the pixel is wider than it) takes their place.
      float eyeLow = 1.0 - smoothstep(20.0, 50.0, max(cameraPosition.y - vAt.y, 0.0));
      if (scrub > 0.0) {
        float domes = scrub * (1.0 - eyeLow);
        if (domes > 0.0) {
          vec3 shrubby = mix(crownLattice(bushP, 3.0, seed + 11.0, 0.2 + 0.2 * gTundra), crownLattice(bushP + 19.0, 7.0, seed + 23.0, 0.5), bushBig);
          float bushTone = shrubby.x * (0.25 + 0.9 * shrubby.y) * shrubby.z;
          rich *= 1.0 + domes * bushAA * (bushTone - 0.28) * 0.9 * (1.0 - 0.65 * (1.0 - smoothstep(0.1, 0.45, daylight)));
          rich *= mix(vec3(1.0), vec3(0.94, 1.04, 0.88), domes * bushAA * shrubby.x);
        }
        float mottled = scrub * eyeLow;
        if (mottled > 0.0) {
          vec2 mp = vAt.xz + bend * 4.0;
          vec2 mw = fwidth(mp);
          float m1 = grain(mp / 13.0 + 21.0), m2 = grain(mp.yx / 4.7 + 5.0), m3 = grain(mp / 1.6 + 11.0), m4 = grain(mp.yx / 0.55 + 3.0);
          float mot = m1 * 0.42 + m2 * 0.3 + mix(0.5, m3, 1.0 - smoothstep(0.35, 0.9, length(mw) / 1.6)) * 0.18 + mix(0.5, m4, 1.0 - smoothstep(0.35, 0.9, length(mw) / 0.55)) * 0.1 - 0.5;
          rich *= 1.0 + mottled * mot * 0.85 * (1.0 - 0.65 * (1.0 - smoothstep(0.1, 0.45, daylight)));
          rich *= mix(vec3(1.0), vec3(0.95, 1.03, 0.9), mottled * smoothstep(0.0, 0.2, mot));
        }
      }
#endif
#ifndef LITE
      // Remote tundra, bog and scrub: lichen, tufted and bare rock in patches of their own sizes, laid on noise that is warped
      // and not on a lattice, so that no grid of domes shows however far the eye goes.
      float fineAA = 1.0 - smoothstep(0.5, 1.2, length(fwidth(vAt.xz / 7.5)));
      // Where the data has nothing, open ground that is not dark enough to be forest or built over counts as half tundra.
      float barren = ((gTundra + gShrub * 0.5 + gFen * 0.6 + gBlack * 0.3) * vSure + (1.0 - vSure) * 0.5 * smoothstep(0.1, 0.22, light) * (1.0 - built)) * (1.0 - snow) * (1.0 - 0.5 * steep) * smoothstep(120.0, 600.0, far) * (1.0 - smoothstep(9000.0, 24000.0, far));
      if (barren > 0.0) {
        vec2 warped = vAt.xz + 55.0 * vec2(grain(vAt.xz / 140.0), grain(vAt.zx / 140.0)) + 14.0 * vec2(grain(vAt.xz / 31.0), grain(vAt.zx / 31.0));
        float bigN = grain(warped / 70.0), midN = grain(warped.yx / 23.0);
        float fine = mix(0.5, grain(warped / 7.5), fineAA);
        float lichen = smoothstep(0.52, 0.8, bigN * 0.6 + midN * 0.4);
        float tufted = smoothstep(0.5, 0.82, midN * 0.45 + fine * 0.55);
        float outcrop = smoothstep(0.76, 0.9, grain(warped.yx / 160.0) * 0.55 + midN * 0.45) * gTundra * smoothstep(0.02, 0.25, 1.0 - face.y);
        rich = mix(rich, rich * vec3(1.24, 1.22, 1.04) + 0.03, lichen * 0.8 * barren);
        rich *= 1.0 - tufted * 0.3 * barren * (1.0 - 0.5 * lichen);
        rich *= 1.0 + (grain(warped / 45.0) - 0.5) * 0.3 * barren;
        rich = mix(rich, vec3(0.4, 0.38, 0.35) * (0.75 + 0.5 * fine), outcrop * 0.45 * barren);
      }
#endif
      // The forest's rolling crown shows the lie of the hills more than bare ground does.
      float forested = mix(1.0 - smoothstep(0.08, 0.2, light), vForest, vSure) * (1.0 - snow) * (1.0 - alpine);
      float facing = max(dot(faceLit, sunDir), 0.0);
      float facingBroad = max(dot(face, sunDir), 0.0);
      float level = max(sunDir.y, 0.0);
      // Flat ground keeps the picture's own brightness; slopes toward and away from the sun differ.
      // Far off the slopes are drawn with few triangles and read soft, so their lighting is pushed.
      float relief = mix(1.3, 2.2, smoothstep(5000.0, 30000.0, far)) + 1.2 * forested * (1.0 - smoothstep(5000.0, 30000.0, far));
      // Forested hills at mid distance (a few hundred metres to about ten kilometres): the ridges and hollows of the land are
      // the only relief the painted canopy has there, so the light and shade of their slopes is pushed a little further (#132).
      relief += 0.9 * forested * smoothstep(600.0, 2500.0, far) * (1.0 - smoothstep(9000.0, 30000.0, far));
      // The great ranges need their light and shade pushed further, or from afar they read as a white wash.
      relief *= 1.0 + 0.3 * smoothstep(1300.0, 2400.0, vAt.y);
      // Seen from a hundred kilometres the range is a few pixels high: more light and shade on its faces, and more colour in them.
      float distant = smoothstep(50000.0, 150000.0, far) * smoothstep(1200.0, 3000.0, vAt.y);
      relief *= 1.0 + 1.5 * distant;
      rich = max(mix(vec3(dot(rich, vec3(0.299, 0.587, 0.114))), rich, 1.0 + 0.3 * distant), 0.0);
      // Far snow country (the Alaska Range from the Fairbanks side): above the snowline the coarse picture is grey-brown rock and shade, but from afar the range
      // reads as a bright snow mass. The colour is pulled to a lit snow white above the line (about 1900 m in summer, 500 m under winter snow), and the steepest
      // faces keep some rock so that the peaks keep their shape; the light and shade just below still model it.
      // The line is the season's (snowlineAt): June's is lower than August's, and in April the lower slopes are still white from afar.
      float snowLineM = mix(clamp(snowLine + 200.0, 600.0, 1900.0), 500.0, snow);
      float farSnow = smoothstep(35000.0, 110000.0, far) * smoothstep(snowLineM, snowLineM + 800.0, vAt.y) * (1.0 - 0.5 * steep);
      float farLuma = dot(rich, vec3(0.299, 0.587, 0.114));
      rich = mix(rich, vec3(0.82, 0.87, 0.95) * (0.85 + 0.45 * farLuma), farSnow * 0.8);
      // Far country from the distant (Sentinel) pictures against the close ones: the two meet along a straight tile edge, and the far one comes out darker and bluer with
      // its detail washed out. Its tone is lifted toward the close pictures by distance (nothing at all near, full from 9 km, so no edge of its own) and the broad
      // patchiness that the close country has (stands of different trees, wet and dry ground) is put back as a soft mottle, for as far as the eye can tell it.
      float farTone = coarse * smoothstep(1500.0, 8000.0, far) * (1.0 - farSnow) * (1.0 - snow) * (1.0 - alpine);
      float farMottle = grain(vAt.xz / 900.0) * 0.45 + grain(vAt.zx / 230.0) * 0.35 + grain(vAt.xz / 60.0) * 0.2 - 0.5;
      rich *= mix(vec3(1.0), vec3(1.3, 1.42, 1.2), farTone);
      rich *= 1.0 + farMottle * 0.9 * farTone * (1.0 - smoothstep(30000.0, 90000.0, far));
      float shade = 1.0 + (facing - level) * relief * (1.0 - dull);
      // Snow and ice must keep their shape: flat snow sits well below white, the lit side no higher than white, and the
      // side turned from the sun goes blue-grey instead of clipping or dropping to the grey of rock.
      float richL = dot(rich, vec3(0.299, 0.587, 0.114));
      float snowy = max(lying * (1.0 - mix(0.7, 0.4, snowed) * steepSnow), smoothstep(1300.0, 2200.0, hy) * smoothstep(0.4, 0.6, richL) * (1.0 - mix(0.8, 0.5, snowed) * steepSnow)) * smoothstep(600.0, 1400.0, vAt.y) * (1.0 - rockFace);
      // Flat snow sits below white; the lit side rises to it, and the shaded side falls away to blue-grey.
      float snowShade = clamp(0.82 + (mix(facing, facingBroad, 0.5) - level) * relief * 0.7 * (1.0 - dull), 0.34, 0.97);
      shade = mix(shade, snowShade, snowy);
      // A far range seen against the sun shows its shaded faces: snow there is still bright (sky light, and the haze's own glow), so the shade is not let fall far.
      shade = mix(shade, max(shade, 0.84), farSnow);
      vec3 snowSide = mix(vec3(0.8, 0.9, 1.12), vec3(1.0), smoothstep(0.5, 0.92, snowShade));
      // Warm low sun by day; after it sets, the cool light of sky, moon and snow.
      float up = smoothstep(-0.06, 0.12, sunDir.y);
      vec3 warmth = mix(vec3(0.72, 0.86, 1.2) * (1.0 + snow * 0.7), mix(vec3(1.0), sunColor, mix(0.6, 0.08, max(snow, snowy)) * (1.0 - dull)), up);
      vec3 land = rich * clamp(shade, 0.4, 1.4) * warmth * mix(vec3(1.0), snowSide, snowy);
      // By moonlight the eye sees little colour: bare ground goes blue-grey, not olive and gold.
      // The cast is the light the night really has (scene.ts nightCast: starlight, the moon, a little from the aurora), normalised to keep the brightness, not a fixed teal.
      float nightAmt = 1.0 - smoothstep(0.1, 0.45, daylight);
      land = mix(land, vec3(dot(land, vec3(0.299, 0.587, 0.114))) * mix(vec3(0.78, 0.92, 1.28), nightCast, nightAmt), max(nightAmt * (1.0 - 0.5 * snow) * 0.92, dusk * 0.9));
      // Land cover tells apart in the dark as it does in a moonlit photograph: snow and open ground pale, forest a dark mass, towns in between.
      float canopyNight = clamp(mix(1.0 - smoothstep(0.08, 0.2, light), vForest, vSure), 0.0, 1.0) * (1.0 - built);
      land *= 1.0 - nightAmt * 0.24 * canopyNight * (1.0 - 0.5 * snow);
      land *= 1.0 + nightAmt * 0.16 * snow * (1.0 - canopyNight);
#ifdef LITE
      // The map's shore is a smooth polygon that the lighter tiers have no fine detail to roughen: along it the place it is read
      // from is wandered a few metres by noise, so that it runs like a bank (and the dark band of wet ground along it varies in width).
      float mapR = mapped.r, bankNoise = 1.0;
      vec2 gridDx = dFdx(vAt.xz), gridDy = dFdy(vAt.xz), mapDx = dFdx(vMapUv), mapDy = dFdy(vMapUv);
      float shoreSoft = texture2D(waterMask, vMapUv, 1.6).r, softR = texture2D(waterMask, vMapUv, softLod).r;
      if (shoreSoft > 0.01 && shoreSoft < 0.99) {
        // (Inside a branch the filter's own derivatives are not defined, so they are given.)
        vec2 shoreWarp = vec2(bend.x, textureGrad(detailMap, vAt.xz / 53.0 + 0.3, gridDx / 53.0, gridDy / 53.0).r - 0.5) * (20.0 / tileM);
        mapR = textureGrad(waterMask, vMapUv + shoreWarp, mapDx, mapDy).r;
        softR = textureGrad(waterMask, vMapUv + shoreWarp, mapDx * exp2(softLod), mapDy * exp2(softLod)).r;
        bankNoise = 0.55 + 0.9 * textureGrad(detailMap, vAt.zx / 23.0, gridDy / 23.0, gridDx / 23.0).r;
      }
#else
      float mapR = mapped.r, bankNoise = 1.0, softR = texture2D(waterMask, vMapUv, softLod).r;
#endif
      // The edge of mapped water is a short gradient (a few metres whatever the tile's size), not one pixel wide.
      // Frozen, the edge of a river is a soft one: the ice is snowed over and drifted up the bank, so the mask's blur counts for more and its ramp is wider
      // (a hard ramp on the picture's water pixels cut the ice out of the bank in a ragged line).
      float wet = smoothstep(mix(0.2, 0.08, snow), mix(0.8, 0.92, snow), mix(mapR, softR, mix(0.6, 0.85, snow)));
      // Roads: worn asphalt, or packed snow with darker wheel tracks; bridges carry them over water.
      // The mask's blue holds levels (see ROAD_LEVEL in water.ts): shoulder, track, gravel, asphalt, painted lines.
      // The mask is filtered between its pixels, and a level that climbs from nothing to asphalt passes through the levels of shoulder,
      // track and gravel on the way: a tan rim round every lot and road. So the class is the highest level among the four pixels the
      // filter reads (asphalt beats gravel beats shoulder), and the filtered level only says how far the edge has come: a smooth
      // feather of about a pixel along the contour of the filtered mask, and no class that the map does not hold.
      vec2 maskPx = vec2(textureSize(waterMask, 0));
      float finePx = 1.0 - smoothstep(2.5, 6.0, tileM / maskPx.x);
      float cls = 0.0;
      if (finePx > 0.0) {
        ivec2 c0 = ivec2(clamp(floor(vMapUv * maskPx - 0.5), vec2(0.0), maskPx - 1.0)), c1 = ivec2(min(vec2(c0) + 1.0, maskPx - 1.0));
        cls = max(max(texelFetch(waterMask, c0, 0).b, texelFetch(waterMask, ivec2(c1.x, c0.y), 0).b), max(texelFetch(waterMask, ivec2(c0.x, c1.y), 0).b, texelFetch(waterMask, c1, 0).b));
      }
      float isAsphalt = step(0.5, cls), isGravel = step(0.34, cls) * (1.0 - isAsphalt), isTrack = step(0.26, cls) * (1.0 - step(0.34, cls)), isShoulder = step(0.1, cls) * (1.0 - step(0.26, cls));
      // Only where a mask pixel is a few metres at most: on the wide far tiles a pixel is many times a road's width, and the filtered level is the honest one.
      float road = mix(smoothstep(0.44, 0.5, mapped.b), isAsphalt * smoothstep(0.2, 0.46, mapped.b), finePx);
      float sheet = mix(smoothstep(0.34, 0.37, mapped.b), isGravel * smoothstep(0.12, 0.34, mapped.b), finePx);
      float gravel = sheet * (1.0 - road);
      float track = mix(smoothstep(0.24, 0.27, mapped.b), isTrack * smoothstep(0.08, 0.24, mapped.b), finePx) * (1.0 - sheet);
      if (mapped.b > 0.05) {
        // Gravel shoulders either side of the main roads, lighter than the ground they cut through.
        float shoulder = mix(smoothstep(0.08, 0.16, mapped.b), isShoulder * smoothstep(0.04, 0.15, mapped.b), finePx) * (1.0 - sheet) * (1.0 - track) * (1.0 - snow * 0.6);
        land = mix(land, mix(land, vec3(0.3, 0.28, 0.25) * warmth, 0.4), shoulder);
      }
      if (sheet > 0.0 || track > 0.0) {
        // Gravel: pale grey-tan and speckled, blotched by wear; packed snow in winter. Tracks are fainter, a strip through the trees.
        float nearby = 1.0 - smoothstep(150.0, 900.0, far);
        float speckle = mix(0.5, grain(vAt.xz / 0.9), nearby) * 0.5 + mix(0.5, grain(vAt.xz / 3.4), nearby) * 0.5;
        vec3 gravelColour = mix(vec3(0.36, 0.33, 0.28), vec3(0.5, 0.5, 0.52), snow) * (0.78 + 0.44 * speckle);
        // The mask does not give the road's direction, so weather the surface broadly.
        gravelColour *= 0.9 + 0.2 * grain(vAt.xz / 11.0);
        float fade = 1.0 - smoothstep(9000.0, 16000.0, far) * 0.5;
        land = mix(land, gravelColour * warmth, gravel * 0.92 * fade);
        land = mix(land, mix(gravelColour * 0.8, land, 0.35) * warmth, track * 0.7 * fade);
        wet *= 1.0 - gravel;
      }
      if (road > 0.0) {
        vec3 paved = mix(vec3(0.085, 0.087, 0.09), vec3(0.3, 0.31, 0.34), snow);
        paved *= 0.85 + 0.3 * mix(0.5, grain(vAt.xz / 3.0), 1.0 - smoothstep(150.0, 900.0, far));
        float line = smoothstep(0.62, 0.72, mapped.b) * (1.0 - smoothstep(500.0, 1500.0, far));
        float centre = smoothstep(0.93, 0.985, mapped.b);
        // Paint is scuffed and patchy, and snow covers it.
        float wear = (0.55 + 0.45 * grain(vAt.xz / 1.7)) * (1.0 - snow * 0.85);
        paved = mix(paved, mix(vec3(0.6, 0.61, 0.58), vec3(0.74, 0.58, 0.12), centre), line * 0.85 * wear);
        land = mix(land, paved * warmth, road * (1.0 - smoothstep(9000.0, 16000.0, far) * 0.6));
        wet *= 1.0 - road;
      }
      // A soft shoulder of earth along an airport's pavement, a few metres wide, so that the edge of the pavement is not a hard line on grass.
      {
        float airPx = tileM / float(textureSize(airMap, 0).x);
        float shoulderA = airHere.g * (1.0 - airHere.r) * (1.0 - smoothstep(1.5, 5.0, airPx)) * (1.0 - smoothstep(200.0, 700.0, far)) * (1.0 - snow * 0.7) * (1.0 - wet);
        if (shoulderA > 0.01) {
          float sn = texture2D(detailMap, vAt.xz / 2.7).r * 0.6 + texture2D(detailMap, vAt.zx / 0.9 + 0.3).r * 0.4;
          float a = clamp(shoulderA * (0.7 + 1.6 * (sn - 0.5)), 0.0, 1.0);
          land = mix(land, vec3(0.2, 0.18, 0.14) * (0.7 + 0.6 * sn) * warmth, a * 0.7);
        }
      }
      // What the map shows is surely water; a guessed pond is let show some of the ground it lies on.
      float known = wet;
      // Ponds missing from the map show as nearly black patches of dead level ground.
      float around = AROUND;
      // Wider still, so that the shadow of one tree or a clump of them does not count.
      float broad = dot(BLUR3, vec3(0.299, 0.587, 0.114));
      float shoreM = shoreAt;
      // How near mapped water lies: the bank's wetness reaches about 7 m out.
      float inland = clamp(0.5 + shoreM / 14.0, 0.0, 1.0);
      // Dead level ground. The ramp on the slope is narrow and the height model is noisy, so on its own it cuts straight-edged wedges
      // (lines of equal slope across the mesh's triangles) out of a shoal; beside mapped water the ground is taken as level.
      float nearMapped = smoothstep(-90.0, -30.0, shoreM);
      float level0 = mix(smoothstep(0.993, 0.999, normalize(vSlope).y), 1.0, nearMapped);
      // Only nearby: far off, the coarse pictures turn dark forest into sheets of false lake.
      float close = 1.0 - smoothstep(7000.0, 14000.0, length(vAt - cameraPosition));
      // Not among buildings, where dark patches are their shadows.
      // Pond weed and reflections make a few bright specks in a dark pond; the wider tone decides, so a pond is not sprinkled with land.
      float pondTone = mix(around, broad, 0.5);
      float guessed = level0 * close * (1.0 - mapped.g) * (1.0 - smoothstep(0.014, 0.03, pondTone)) * (1.0 - smoothstep(0.014, 0.026, broad));
      // (On mapped water the ground's slope says nothing: the model's height there is noise, and it turned this on and off in triangles.)
      guessed = clamp(guessed * 1.5, 0.0, 1.0) * (1.0 - smoothstep(0.6, 0.95, known));
      wet = max(wet, guessed);
      // The picture's water often reaches past the mapped shore, and would show as a dark rim.
      vec2 texel = vec2(shoreStep, 0.0);
#ifdef LITE
      float shore = max(mapR, softR * 1.6);
#else
      float shore = max(max(texture2D(waterMask, vMapUv + texel).r, texture2D(waterMask, vMapUv - texel).r),
        max(texture2D(waterMask, vMapUv + texel.yx).r, texture2D(waterMask, vMapUv - texel.yx).r));
#endif
      // Silty rivers are lighter in the picture than that; one band wider keeps their edge from showing as a second outline.
      float rim = smoothstep(0.35, 0.65, shore) * (1.0 - smoothstep(0.02, 0.042, around));
      wet = max(wet, rim);
      known = max(known, rim);
      // The sea and its tide flats lie at nought; no map outline marks them.
      float sea = 1.0 - smoothstep(0.4, 1.6, vAt.y);
      wet = max(wet, sea);
      known = max(known, sea);

      // Higher flats show as reddish silt; grass is greener than it is red, and pavement is grey.
      float silt = (1.0 - smoothstep(16.0, 28.0, vAt.y)) * smoothstep(0.0, 0.012, ground.r - ground.g);
      wet = max(wet, silt);
      known = max(known, silt);
      // Its true colour, without the warming meant for grass and brush.
      rich = mix(rich, vec3(light) * vec3(1.06, 1.0, 0.9), silt);
      // Mapped water: the bank is dark and wet just outside it, and the water is shallow and greener inside it.
      float depth = smoothstep(0.55, 0.95, inland);
      land *= 1.0 - 0.3 * bankNoise * smoothstep(0.03, 0.3, inland) * (1.0 - wet) * (1.0 - 0.6 * snow);
      if (wet > 0.0) {
        // The wind decides how rough the water is. Cox and Munk (1954) measured the spread of wave slopes: it grows
        // with the wind speed, and more along the wind than across it. That spread sets the width of the sun's glitter
        // path (long and narrow on a calm lake, wide and ragged in a blow) and how well the surface mirrors the sky.
        float blow = length(wind);
        vec2 downwind = blow > 0.2 ? wind / blow : vec2(0.8, 0.6);
        float rough = smoothstep(0.0, 9.0, blow);
        float slopeAlong = 0.0015 + 0.00316 * blow, slopeAcross = 0.003 + 0.00192 * blow;
        float alphaAlong = sqrt(2.0 * slopeAlong), alphaAcross = sqrt(2.0 * slopeAcross);
        // Ripples tip the surface, running with the wind and finer in a blow.
        vec2 p = vAt.xz / mix(14.0, 8.0, rough) - downwind * time * (0.15 + 0.05 * blow);
#ifdef LITE
        vec2 ripple = vec2(grain(p + time * 0.6) - 0.5, grain(p.yx + time * 0.4) - 0.5);
#else
        vec2 ripple = vec2(grain(p + time * 0.6) - grain(p * 1.7 - time * 0.5), grain(p.yx + time * 0.4) - grain(p * 2.3 + time * 0.7));
#endif
        float calm = smoothstep(2000.0, 200.0, length(vAt - cameraPosition));
        vec3 n = normalize(vec3(ripple.x * mix(0.03, 0.14, rough) * calm, 1.0, ripple.y * mix(0.03, 0.14, rough) * calm));
        vec3 eye = normalize(cameraPosition - vAt);
        // Schlick's Fresnel for water (index 1.33): 2 percent looking straight down, nearly all at a graze.
        float facing = max(dot(n, eye), 0.0);
        float fresnel = 0.02 + 0.98 * pow(1.0 - facing, 5.0);
        vec3 bounce = reflect(-eye, n);
        // Gusts roughen patches of the surface, which then mirror less of the sky.
        float gusts = grain(vAt.xz / 260.0 + time * 0.03) * 0.6 + grain(vAt.zx / 71.0) * 0.4;
        // Only water on the map: the guessed ponds would glint like litter.
        float charted = smoothstep(0.35, 0.65, max(mapped.r, shore));
        // What the surface mirrors is the sky the dome draws in that direction (waterSky), so the water darkens and reddens with it: a
        // blend of the horizon and zenith colours, which at dusk is orange and blue and comes out pale green, is not the sky.
        vec3 sky = waterSky(bounce);
        // The northern lights, mirrored in open water: the same curtains the dome draws, read at a coarse angle so that the sheet's edge
        // and the fine rays blur into a soft glow (a lake is not a mirror of every ray), and dimmer and less saturated than the sky's,
        // so that the lobes are the sky's own, no greener and no harder-edged. Only the ripples tip the mirror (bounce already has them).
        if (aurora > 0.0 && bounce.y > 0.012) {
          vec3 glow = auroraLight(bounce, 0.02 + 0.02 * (1.0 - calm));
          float glowL = dot(glow, vec3(0.299, 0.587, 0.114));
          sky += mix(glow, vec3(glowL) * vec3(0.55, 1.0, 0.7), 0.3) * 0.7 * (1.0 - 0.6 * snow);
        }
        // No two waters are alike: silt and tannin turn one body teal or olive and another navy, and the
        // margins are shallow, lighter and warmer than the middle. The map outline is blurred to tell the two.
        // Ponds a few hundred metres apart differ too: the third term turns on a scale of single small bodies.
        float murk = grain(vAt.xz / 3200.0 + 3.7) * 0.45 + grain(vAt.zx / 640.0) * 0.3 + grain(vAt.xz / 140.0 + 9.1) * 0.25;
        float deep = smoothstep(1.0, 30.0, shoreM) * known + (1.0 - known) * 0.15;
        // Where the picture is dark flooded ground on both sides of the mapped outline, there is no shallows band to show: it
        // would end at the outline in a ruled line.
        deep = mix(deep, 1.0, guessed * 0.85);
        vec3 bed = mix(vec3(0.011, 0.033, 0.054), vec3(0.027, 0.052, 0.046), smoothstep(0.35, 0.75, murk));
        // Shallows are lighter and warmer, and show the bottom.
        bed += vec3(0.05, 0.066, 0.048) * (1.0 - deep) * (0.5 + murk);
        // What the water shows of the picture is its broad tone only: grass blades, shadows and speckle the noise
        // added to the ground above are not on the water, and a lake is not black with yellow dots.
        vec3 tone = clamp(BLUR3, vec3(0.012), vec3(0.26));
        float toneLight = dot(tone, vec3(0.299, 0.587, 0.114));
        vec3 underwater = vec3(toneLight) * vec3(0.9, 1.0, 0.95) + (tone - toneLight) * 0.4;
        float mirror = clamp((0.05 + 0.95 * fresnel) * mix(1.0, 0.65 + 0.6 * gusts, smoothstep(1.0, 6.0, blow)) * mix(1.0, 0.85, rough), 0.0, 0.97);
        // The water's own colour is lit like the land (the ground's brightness, and the sun's or the twilight's tone); the sky it mirrors is not.
        vec3 bodyLit = diffuse * mix(vec3(1.0), warmth, 0.7);
        vec3 open = mix((underwater * 0.38 + bed) * bodyLit, sky, mirror);
        // Toward the shore the bottom shows through: the picture's own colour takes over from the mirrored sky, so the
        // water meets the bank in one tone instead of ending in a dark outline. Guessed ponds, with no shore known, keep the picture.
        float margin = (1.0 - deep) * (1.0 - fresnel);
        open = mix(open, (mix(rich, underwater * 1.5, 0.45) * vec3(0.8, 0.88, 0.8) + vec3(0.0, 0.014, 0.012)) * bodyLit, clamp(margin * 0.6 + (1.0 - known) * 0.25, 0.0, 0.65) * (1.0 - 0.5 * mirror));
        // Right at the mapped edge the water takes the bank's own tone, and turns to water over a few metres: where the
        // picture beside the outline is dark (flooded wood, shadow) a light shallows band would end in a ruled line.
        float atEdge = (1.0 - smoothstep(0.3, 2.5, shoreM)) * known * (1.0 - guessed);
        open = mix(open, land * diffuse * 0.92, atEdge * (1.0 - mirror * 0.4) * 0.85);
        // Twilight: the water follows the sky where its line of sight ends (the horizon, at this bearing), in hue and never brighter than it.
        // The mirror alone is cooled and dimmed, but the lit body colour and the warm tint were still paint-pink under a dim purple horizon.
        // It fades out once the sun is well down: the horizon glow is gone, and the cap would crush the aurora the lake mirrors.
        float twi = (1.0 - smoothstep(-0.02, 0.12, sunDir.y)) * smoothstep(-0.15, -0.02, sunDir.y);
        if (twi > 0.0) {
          vec3 behind = waterSky(normalize(vec3(-eye.x, 0.03, -eye.z)));
          float behindL = dot(behind, vec3(0.2126, 0.7152, 0.0722)), openL = dot(open, vec3(0.2126, 0.7152, 0.0722));
          // Its hue, but muted toward a steel grey-blue: a lake is not as saturated as the glow it mirrors.
          vec3 hue = mix(vec3(behindL) * vec3(0.86, 0.96, 1.14), behind, 0.4);
          open = mix(open, hue * (openL / max(behindL, 1e-4)), 0.7 * twi);
          open *= mix(1.0, min(1.0, (behindL + 0.002) / max(openL, 1e-4)), twi);
        }
        // The sun's glitter. Far off it is the whole spread of slopes seen together (an anisotropic GGX lobe with
        // the Cox and Munk widths); close to, the ripples themselves throw single flashes.
        float far2 = length(vAt - cameraPosition);
        float near = smoothstep(900.0, 150.0, far2);
        float seen = max(eye.y, 0.03);
        float meanAlpha = 0.5 * (alphaAlong + alphaAcross);
        float shadowing = 2.0 * seen / (seen + sqrt(meanAlpha * meanAlpha + (1.0 - meanAlpha * meanAlpha) * seen * seen));
        vec3 glints = vec3(0.0);
        for (int i = 0; i < 2; i++) {
          vec3 lit = i == 0 ? sunDir : moonDir;
          float strength = i == 0 ? (1.0 - dull) : (1.0 - dull) * moonLit * 0.25 * (1.0 - smoothstep(0.1, 0.4, daylight)) * step(0.0, moonDir.y);
          if (strength <= 0.0 || lit.y <= 0.0) continue;
          vec3 colour = i == 0 ? sunColor : vec3(0.6, 0.68, 0.9);
          vec3 halfway = normalize(eye + lit);
          float hAlong = dot(halfway.xz, downwind), hAcross = dot(halfway.xz, vec2(-downwind.y, downwind.x));
          float k = hAlong * hAlong / (alphaAlong * alphaAlong) + hAcross * hAcross / (alphaAcross * alphaAcross) + halfway.y * halfway.y;
          float lobe = 1.0 / (3.14159 * alphaAlong * alphaAcross * k * k);
          float reflected = 0.02 + 0.98 * pow(1.0 - max(dot(eye, halfway), 0.0), 5.0);
          float lightShadow = 2.0 * lit.y / (lit.y + sqrt(meanAlpha * meanAlpha + (1.0 - meanAlpha * meanAlpha) * lit.y * lit.y));
          // Far off the sun's image breaks into flashes as the waves pass, more so in a blow.
          float flash = mix(1.0, 0.45 + 1.1 * (grain(vAt.xz / 55.0 + time * 0.4) * 0.6 + grain(vAt.zx / 19.0 - time * 0.7) * 0.4), rough);
          float broad = lobe * reflected * lightShadow * shadowing / (4.0 * seen) * mix(0.35, 10.0, rough) * flash;
          float sharp = pow(max(dot(bounce, lit), 0.0), mix(900.0, 180.0, rough)) * mix(0.3, 1.1, near);
          glints += colour * strength * mix(min(broad, 12.0), sharp + min(broad, 12.0) * 0.4, near);
        }
        open += glints * charted * mix(0.6, 1.0, charted);
        // Snow lies on the ice in drifts, lit like the snow on the banks.
        vec3 ice = vec3(0.62, 0.66, 0.72) * (0.92 + 0.16 * grain(vAt.xz / 40.0)) * (0.9 + 0.2 * grain(vAt.xz / 260.0)) * warmth;
        // The wind combs it into long ridges and scours some ice bare.
#ifndef LITE
        vec2 combed = vec2(dot(vAt.xz, vec2(0.8, 0.6)) / 24.0, dot(vAt.xz, vec2(-0.6, 0.8)) / 6.0);
        ice *= 1.0 + (grain(combed) - 0.5) * 0.1 * (1.0 - smoothstep(200.0, 1400.0, far));
        // Thin cracks and long pressure ridges along the flow, not round patches.
        vec2 along = vec2(dot(vAt.xz, vec2(0.8, 0.6)) / 140.0, dot(vAt.xz, vec2(-0.6, 0.8)) / 22.0) + 7.3;
        float crack = 1.0 - smoothstep(0.0, 0.035, abs(grain(along + grain(along * 2.0) * 0.8) - 0.5));
        float sheet = smoothstep(0.55, 0.85, grain(along * vec2(0.3, 0.7) + 3.1));
        ice = mix(ice, ice * vec3(0.8, 0.86, 0.93), (crack * 0.8 + sheet * 0.3) * (1.0 - smoothstep(1500.0, 6000.0, far)));
#endif
        // The variable open is the light leaving the water; the ground's brightness multiplies the whole colour again below, so it is divided out here.
        land = mix(land, mix(open / max(diffuse, vec3(0.05)), ice, snow), wet * mix(0.88, 1.0, known));
      }
      // Sand and gravel at the water's edge is wet, and darker for it.
      land *= mix(vec3(1.0), vec3(0.8, 0.82, 0.86), bare * smoothstep(0.35, 0.65, shore) * (1.0 - wet));
      // Mountains shade the valleys; after sunset only the summits still see the sun, and they glow.
      float sunLit = 1.0;
      // Water lies flat whatever the height model makes of it (its triangles are noise there), so it takes no slope in its shadows.
      float waterK = wet * mix(0.88, 1.0, known);
      if (sunShadowOn > 0.0) {
        vec3 lean = normalize(mix(normalize(vSlope), vec3(0.0, 1.0, 0.0), waterK));
        sunLit = terrainSun(vAt, lean);
        // Where the Earth's own shadow has climbed above the ground, nothing is in the sun.
        if (earthShadow > 1.0) sunLit *= smoothstep(earthShadow - 250.0, earthShadow + 250.0, vAt.y);
        // Faces turned from the sun are dark already, through their slope.
        sunLit = mix(sunLit, 1.0, 1.0 - smoothstep(0.0, 0.3, dot(lean, shadowDir)));
        sunLit = mix(1.0, sunLit, sunShadowOn);
        // Shade is lit by the sky alone: blue, and the less dark the lower the sun, which gave little light anyway.
        vec3 shaded = mix(vec3(0.6, 0.69, 0.88), vec3(0.34, 0.42, 0.63), smoothstep(0.03, 0.45, sunDir.y)) * mix(1.0, 1.15, snow);
        land *= mix(vec3(1.0), mix(min(shaded, vec3(1.0)), vec3(1.0), sunLit), mix(1.0, 0.5, waterK));
      }
      // Cloud shadows: look back along the sunlight to the height of the cloud.
      if (cloudShade > 0.0 && sunDir.y > 0.05) {
        vec2 under = vAt.xz + sunDir.xz * ((cloudBase + 150.0 - vAt.y) / max(sunDir.y, 0.18));
        vec2 at = (under - cloudArea.xy) / cloudArea.z;
        float edge = smoothstep(0.0, 0.1, min(min(at.x, at.y), min(1.0 - at.x, 1.0 - at.y)));
        float covered = smoothstep(0.05, 0.45, texture2D(cloudMap, at).r) * edge * cloudShade * (1.0 - dull) * smoothstep(0.05, 0.14, sunDir.y);
        land *= mix(vec3(1.0), vec3(0.3, 0.37, 0.55), covered);
      }
      // After rain the ground is darker, and slush on melting snow is greyer (wet.ts).
      land *= 1.0 - wetFilm * (0.16 * (1.0 - snow) + 0.1 * snow) * (1.0 - wet);
      diffuseColor *= vec4(land, ground.a);
      // Under the northern lights the snow, and the ice, takes on a faint green glow.
      // A small share only: the tint above has already dimmed the ground to a few hundredths, and a green add of the old size (0.03) was most of what the snow showed.
      diffuseColor.rgb += vec3(0.0008, 0.0045, 0.002) * min(aurora, 1.0) * snow * (1.0 - smoothstep(0.1, 0.4, daylight));
      // The landing light adds to the ground's own finished colour (not the picture's raw one, which is pale where the airport's grass was photographed dry): grass stays green in the beam.
      diffuseColor.rgb += beamAdd(clamp(land, 0.0, 1.5), vAt);
      // Wet roads mirror the sky and the lights; gravel only darkens. Snow and ice glitter close to (wet.ts).
      if (wetFilm + wetIce > 0.002 && road > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, wetPave(diffuseColor.rgb, vAt, 1.0), road);
#ifndef LITE
      float glintPx = length(fwidth(vAt.xz));
      if (snow > 0.2 && wet < 0.5 && road < 0.5) diffuseColor.rgb += snowGlint(vAt, snow * (1.0 - wet), glintPx);
#endif
      // Alpenglow: just after sunset the high snow and rock still take the last of the light, pink and orange, against the blue below.
      // Only faces turned to the sun, only ground that stands above the Earth's shadow (sunLit), only high ground or snow: flat land and hills in the
      // dark never glow. The weight is alpenglow(elevation) in sky.ts, nothing from about 2 degrees up and nothing from 4 degrees down.
      if (alpenglow > 0.0 && sunShadowOn > 0.0) {
        vec3 lean = normalize(vSlope);
        vec3 toward = normalize(vec3(sunDir.x, max(sunDir.y, 0.0) + 0.02, sunDir.z));
        float face = smoothstep(0.15, 0.7, dot(lean, toward));
        float high = max(smoothstep(500.0, 1700.0, vAt.y), snowy * 0.7);
        diffuseColor.rgb += max(rich, vec3(0.1)) * vec3(1.0, 0.5, 0.36) * alpenglow * sunLit * face * high * (1.0 - dull) * 0.7;
      }
      // After dark the street lamps lie on the road in pools.
      float lamps = road * (1.0 - smoothstep(0.1, 0.35, daylight));
      diffuseColor.rgb += vec3(0.11, 0.065, 0.022) * 0.6 * lamps * mix(0.55, smoothstep(0.35, 0.8, grain(vAt.xz / 28.0)), 1.0 - smoothstep(1500.0, 5000.0, length(vAt - cameraPosition)));
    `);
  };
  const forest = createTreeKinds(shadows, treeReach, ringReach);
  group.add(forest.group);
  /** Tiles on show this frame that have trees. */
  let shown: Shown[] = [];
  let paved = within([]);
  /** The airports' pavement, for the mask that tells the ground shader where airport land is. */
  let airZone: AirZone | null = null;
  /** The same outlines with their bounding boxes, so that a tile picks out the few that lie on it. */
  let pavedBoxes: { ring: [number, number][]; south: number; north: number; west: number; east: number }[] = [];
  const samplers = new Map<number, OffscreenCanvasRenderingContext2D>();
  const samplerFor = (grid: number) => {
    let g = samplers.get(grid);
    if (!g) samplers.set(grid, g = new OffscreenCanvas(grid, grid).getContext('2d', { willReadFrequently: true })!);
    return g;
  };

  /** A finer copy of a closest tile's picture, and its map outlines, for the grass to ask about. */
  const COVER = 128;
  const looker = new OffscreenCanvas(COVER, COVER).getContext('2d', { willReadFrequently: true })!;
  function cover(image: ImageBitmap, mask: OffscreenCanvas | null, airCanvas: OffscreenCanvas | null = null) {
    looker.setTransform(1, 0, 0, -1, 0, COVER);
    looker.drawImage(image, 0, 0, COVER, COVER);
    const picture = looker.getImageData(0, 0, COVER, COVER).data;
    // Airport land (the blue of the air mask), coarsely, north at the top like the outlines: the shader paints it as grass, so grass may stand on it.
    let air: Uint8Array | null = null;
    if (airCanvas) {
      looker.setTransform(1, 0, 0, 1, 0, 0);
      looker.clearRect(0, 0, COVER, COVER);
      looker.drawImage(airCanvas, 0, 0, COVER, COVER);
      const data = looker.getImageData(0, 0, COVER, COVER).data;
      air = new Uint8Array(COVER * COVER);
      for (let k = 0; k < air.length; k++) air[k] = data[k * 4 + 2];
      // The picture's own pixels again for the next reader of the canvas.
      looker.setTransform(1, 0, 0, -1, 0, COVER);
    }
    return {
      picture,
      air,
      mapped: mask?.getContext('2d')!.getImageData(0, 0, mask.width, mask.height) ?? null,
    };
  }
  /** A copy of the picture of each closest tile that has buildings on it, for roof colours; north at the top. */
  const ROOFS = 256;
  const roofer = new OffscreenCanvas(ROOFS, ROOFS).getContext('2d', { willReadFrequently: true })!;
  /** Closest tiles (by key) that a building stands on. */
  let townTiles = new Set<string>();
  let onPicture: (south: number, north: number, west: number, east: number) => void = () => {};
  function roofPicture(image: ImageBitmap) {
    roofer.setTransform(1, 0, 0, -1, 0, ROOFS);
    roofer.drawImage(image, 0, 0, ROOFS, ROOFS);
    return roofer.getImageData(0, 0, ROOFS, ROOFS).data;
  }
  /**
   * The roof colour of a building from the aerial picture: [r, g, b] 0-255; null where the picture shows no roof;
   * undefined while there is no usable picture there yet (not loaded, or only the satellite base).
   */
  function roofAt(lat: number, lon: number, width: number, depth: number, angleDeg: number): Rgb | null | undefined {
    const { x, y } = tileXY({ lat, lon }, MAX_ZOOM);
    const t = { z: MAX_ZOOM, x: Math.floor(x), y: Math.floor(y) };
    const picture = nodes.get(tileKey(t))?.mesh?.userData.roofs as Uint8ClampedArray | undefined;
    if (!picture) return undefined;
    return roofColour(picture, ROOFS, tileWidthM(t) / ROOFS, x - t.x, y - t.y, width, depth, (angleDeg * Math.PI) / 180);
  }

  /** The picture's colour on open ground there; null on water, roads, buildings and pavement. */
  function coverAt(p: LatLon): [number, number, number] | null {
    const { x, y } = tileXY(p, MAX_ZOOM);
    const found = nodes.get(tileKey({ z: MAX_ZOOM, x: Math.floor(x), y: Math.floor(y) }))?.mesh?.userData.cover as ReturnType<typeof cover> | undefined;
    if (!found || paved(p.lat, p.lon)) return null;
    const u = x % 1, v = y % 1, { picture, mapped, air } = found;
    if (mapped) {
      const m = (Math.floor(v * mapped.height) * mapped.width + Math.floor(u * mapped.width)) * 4;
      if (mapped.data[m] > 60 || mapped.data[m + 1] > 60 || mapped.data[m + 2] > 60) return null;
    }
    const i = (Math.floor(v * COVER) * COVER + Math.floor(u * COVER)) * 4;
    // The shader paints the margin along mapped water as water where the picture is dark.
    if (mapped && 0.299 * picture[i] + 0.587 * picture[i + 1] + 0.114 * picture[i + 2] < 60 && nearWater(mapped, u, v)) return null;
    // Airport land is painted as mown grass, whatever beige the picture makes of it (the same as the ground shader does): its brightness kept, its colour green.
    if (air && air[i / 4] > 100) {
      const y = 0.299 * picture[i] + 0.587 * picture[i + 1] + 0.114 * picture[i + 2];
      if (y < 190) {
        const k = Math.min(y, 70 + 0.5 * Math.max(y - 70, 0));
        return [0.85 * k, 1.1 * k, 0.55 * k];
      }
    }
    return [picture[i], picture[i + 1], picture[i + 2]];
  }

  /**
   * Trees for a tile, placed relative to its centre: single trees on the finest tile the tier draws (so every tier has near
   * trees), stands of cheap ones, as big as the ground they stand for, on the two levels above. What grows where, and how
   * tall, comes from the vegetation data when the tile has it, and from the picture otherwise.
   */
  function plant(t: Tile, dem: Dem, spots: Spot[], centre: THREE.Vector3, mask: OffscreenCanvas | null, slice: Slice | null) {
    const wet = mask?.getContext('2d')!.getImageData(0, 0, mask.width, mask.height).data;
    // Airport land (mown grass between the runways, taxiways and aprons, out to about 50 m from the pavement) grows no trees.
    let mown: Uint8ClampedArray | null = null, mownSize = 0;
    if (airZone && t.z >= 13) {
      const sw = tilePoint(t, 0, 1), ne = tilePoint(t, 1, 0);
      const drawn = airMask(airZone, t, tileWidthM(t), { south: sw.lat, north: ne.lat, west: sw.lon, east: ne.lon });
      if (drawn) { mown = drawn.getContext('2d')!.getImageData(0, 0, drawn.width, drawn.height).data; mownSize = drawn.width; }
    }
    const finest = finestZoom(detail), wide = t.z < finest;
    // One grid square is about CELL_M on the finest tiles whatever their width, and GRID squares on the wider ones.
    const grid = gridFor(tileWidthM(t), wide, cellOf(detail)), cell = tileWidthM(t) / grid;
    // A wide finest tile keeps its trees in a stand for each quarter, so that the nearer quarters can have their single trees
    // when the whole tile is more than the budget allows.
    const split = !wide && tileWidthM(t) > 700;
    const quarters: Placed[][] = split ? [[], [], [], []] : [[]];
    /** A wide flat-footed crown on a slope needs to know how the ground falls away round its rim (see `fitCrown`). */
    const rimAt = (p: LatLon, height: number, at: number) => {
      const r = crownReach(height, cell), dLat = r / 111320, dLon = dLat / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
      const ring = [[dLat, 0], [-dLat, 0], [0, dLon], [0, -dLon]].map(([a, b]) => elevation.sample(dem, { lat: p.lat + a, lon: p.lon + b }));
      return { fall: at - Math.min(...ring), spread: Math.max(...ring) - Math.min(...ring) };
    };
    for (const spot of spots) {
      const { u, v } = spot, p = tilePoint(t, u, v);
      if (flatten(p, -9999) !== -9999 || cutBack(p) || paved(p.lat, p.lon) || built(p.lat, p.lon)) continue; // Keep airfields and roofs clear.
      // Nothing is planted in the fields (hay and barley read as trees to the picture's speckle).
      if (slice && slice.rgba[(Math.min(slice.size - 1, Math.floor((1 - v) * slice.size)) * slice.size + Math.min(slice.size - 1, Math.floor(u * slice.size))) * 4] === GROUP.cultivated) continue;
      if (mown && mown[(Math.min(mownSize - 1, Math.floor(v * mownSize)) * mownSize + Math.min(mownSize - 1, Math.floor(u * mownSize))) * 4 + 2] > 128) continue;
      if (wet && wet[(Math.floor(v * mask!.height) * mask!.width + Math.floor(u * mask!.width)) * 4] > 100) continue;
      const at = local(p);
      const height = elevation.sample(dem, p);
      if (height < 1) continue; // Nothing grows in the sea.
      quarters[split ? (u < 0.5 ? 0 : 1) + (v < 0.5 ? 0 : 2) : 0].push({ at: new THREE.Vector3(at.x - centre.x, height, at.z - centre.z), species: spot.species, height: spot.height, tone: spot.tone, rim: wide ? rimAt(p, spot.height, height) : undefined });
    }
    // Each tree stands for more ground the wider the tile, so it is drawn bigger.
    const out: Planted[] = [];
    quarters.forEach((places, q) => {
      const stand = wide ? forest.plantRing(places, cell, centre) : forest.plant(places, centre, detail.scenery ? 1 : LOW_TREE_SCALE);
      if (stand) out.push({ stand, tile: split ? { z: t.z + 1, x: t.x * 2 + (q & 1), y: t.y * 2 + (q >> 1) } : t });
    });
    return out;
  }

  /**
   * Picks where a tile's trees grow: the picture is read here (the canvas is the page's) and the picking, which looks at every
   * square of the picture and its neighbours, is a job for a worker (or runs here when there is none).
   */
  function treeSpotsFor(t: Tile, image: ImageBitmap, slice: Slice | null): Promise<Spot[]> {
    const wide = t.z < finestZoom(detail);
    // One grid square is about CELL_M on the finest tiles whatever their width, and GRID squares on the wider ones.
    const grid = gridFor(tileWidthM(t), wide, cellOf(detail));
    const sampler = samplerFor(grid);
    // The bitmap was flipped for drawing on the ground; turn it back to north up.
    sampler.setTransform(1, 0, 0, -1, 0, grid);
    sampler.drawImage(image, 0, 0, grid, grid);
    const rgba = sampler.getImageData(0, 0, grid, grid).data;
    return pool.run('spots', { rgba, slice, grid, undergrowth: !wide && detail.scenery, varied: true }, [rgba.buffer], -t.z).then(unpackSpots);
  }

  /** Darkens the imagery at dusk and night. */
  const tint = new THREE.Color(1, 1, 1);

  const small = new OffscreenCanvas(16, 16).getContext('2d', { willReadFrequently: true })!;
  const crop = (image: ImageBitmap, x: number, y: number, size: number) => {
    small.clearRect(0, 0, 16, 16);
    small.drawImage(image, x, y, size, size, 0, 0, 16, 16);
    return small.getImageData(0, 0, 16, 16).data;
  };
  /** A close-up picture arriving over a distant one of the same ground shows how far apart the two satellites are. */
  function learnGain(t: Tile, image: ImageBitmap) {
    const above = nodes.get(tileKey({ z: t.z - 1, x: t.x >> 1, y: t.y >> 1 }));
    if (!above?.mesh?.userData.sentinel) return;
    try {
      const parent = (above.mesh.material as THREE.MeshBasicMaterial).map!.image as ImageBitmap, half = parent.width / 2;
      // The bitmaps are upside down, so the northern half is the lower one.
      const coarse = crop(parent, (t.x & 1) * half, (t.y & 1) ? 0 : half, half).slice();
      const measured = matchGain(coarse, crop(image, 0, 0, image.width));
      if (measured) { const g = gainFor(t).value; g.fromArray(blend(g.toArray() as [number, number, number], measured)); }
    } catch { /* the picture was already let go */ }
  }

  const tileCorner = (t: Tile, u: number, v: number): [number, number] => {
    const p = tilePoint(t, u, v);
    return [p.lat, p.lon];
  };

  async function build(t: Tile, node: Node) {
    const owner = nodes, from = version, lite = detail.lite;
    node.loading = true;
    pending++;
    try {
      const finest = finestZoom(detail), ringTile = isRingTile(t, detail);
      const picture = imagery(t, detail.sharp && t.z === MAX_ZOOM), covered = vegetation.slice(t).catch(() => null);
      picture.catch(() => { /* reported where it is awaited */ });
      let dem = await elevation.load(demTile(t));
      // A rough look at the ground (nine by nine points) tells whether this is mountain country, which gets a finer mesh and finer elevation.
      let low = Infinity, high = -Infinity;
      for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) {
        const h = elevation.sample(dem, tilePoint(t, i / 8, j / 8));
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
      const segments = segmentsFor(t.z, high - low, detail);
      if (segments > 32) dem = await elevation.load(demTile(t, true));
      const [{ image, sentinel }, slice] = await Promise.all([picture, covered]);
      if (owner !== nodes) return; // The world moved while loading.
      node.span = high - low;
      const SEGMENTS = segments;
      const side = SEGMENTS + 3; // One extra ring all round hangs down to hide seams.
      const centre = local(tilePoint(t, 0.5, 0.5));
      // The outlines of pavement that lie on this tile, for sinking the ground under them.
      const corners = [tilePoint(t, 0, 0), tilePoint(t, 1, 1)], tileSouth = Math.min(corners[0].lat, corners[1].lat) - 0.001, tileNorth = Math.max(corners[0].lat, corners[1].lat) + 0.001;
      const tileWest = Math.min(corners[0].lon, corners[1].lon) - 0.001, tileEast = Math.max(corners[0].lon, corners[1].lon) + 0.001;
      const onTile = pavedBoxes.filter(b => b.north >= tileSouth && b.south <= tileNorth && b.east >= tileWest && b.west <= tileEast);
      const sunk = onTile.length ? within(onTile.map(b => b.ring)) : null;
      const position = new Float32Array(side * side * 3), uv = new Float32Array(side * side * 2);
      const inset = 0.5 / image.width;
      const step = tileWidthM(t) / SEGMENTS;
      // The ground's height and slope at every mesh point, from a job (a worker's, where there is one) so that the page does not do the sums.
      const finestNow = (t.z === finest && plantsTrees(detail)) || ringTile;
      const outline = t.z >= 10 ? water.mask(t) : null;
      const shoreJob = outline && water.touches(t)
        ? (() => {
          const mask = outline.getContext('2d')!.getImageData(0, 0, outline.width, outline.height).data;
          return pool.run('shore', { rgba: mask, width: outline.width, tileM: tileWidthM(t) }, [mask.buffer], -t.z);
        })()
        : Promise.resolve(null);
      const [lattice, shoreBytes, spots] = await Promise.all([
        pool.run('lattice', { tile: t, segments: SEGMENTS, dem: { tile: dem.tile, heights: dem.heights }, origin: origin?.() }, [], -t.z),
        shoreJob,
        finestNow ? treeSpotsFor(t, image, slice) : Promise.resolve([] as Spot[]),
      ]);
      // The rest has to run on the page (a mesh, its pictures): a few tiles a frame, so that a burst of them does not make one long frame (work/gate.ts).
      await finishing.run(() => {
        if (owner !== nodes) { image.close(); return; } // The world moved while it was worked out.
        const normal = lattice.normals;
        const drop = tileWidthM(t) * 0.04;
        const meshBegan = performance.now();
        for (let j = 0; j < side; j++) {
          for (let i = 0; i < side; i++) {
            const skirt = i === 0 || j === 0 || i === side - 1 || j === side - 1;
            const u = Math.max(0, Math.min(1, (i - 1) / SEGMENTS)), v = Math.max(0, Math.min(1, (j - 1) / SEGMENTS));
            const k = j * side + i, at = lattice.x ? null : local(tilePoint(t, u, v));
            // From the job when it worked the places out (it has the scene's origin), or here.
            const p = lattice.lat ? { lat: lattice.lat[k], lon: lattice.lon![k] } : tilePoint(t, u, v);
            const dx = lattice.x ? lattice.x[k] : at!.x - centre.x, dz = lattice.z ? lattice.z[k] : at!.z - centre.z;
            // The ground under apron pavement is drawn lower than the pavement's own height, so that a bump of the mesh (which follows the elevation data by its
            // own triangles, not the pavement's) does not stand through it as a ragged patch of bare ground; the aircraft's `heightAt` is not lowered.
            position.set([dx, flatten(p, lattice.heights[latticeIndex(SEGMENTS, i, j)], step) - (skirt ? drop : 0) - (sunk?.(p.lat, p.lon) ? PAVED_SINK_M : 0), dz], k * 3);
            // Half a texel in from the edge, so that the edge of one tile and the edge of the next show the same ground.
            uv.set([inset + u * (1 - 2 * inset), 1 - (inset + v * (1 - 2 * inset))], k * 2);
          }
        }
        addCost('tile:mesh', performance.now() - meshBegan);
        const index: number[] = [];
        for (let j = 0; j < side - 1; j++) {
          for (let i = 0; i < side - 1; i++) {
            const a = j * side + i;
            index.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
        geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geometry.setIndex(index);
        geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
        const texture = new THREE.Texture(image);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(anisotropy, detail.aniso);
        texture.flipY = false; // Already flipped when decoded.
        texture.needsUpdate = true;
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, color: tint }));
        const wet = outline ? new THREE.CanvasTexture(outline) : null;
        // Distance to the mapped shore, for the shoals and the bank (water.ts, shoreField): only where the tile has water.
        let shoreTex = noShore;
        if (shoreBytes) {
          shoreTex = new THREE.DataTexture(shoreBytes, 256, 256, THREE.RedFormat, THREE.UnsignedByteType);
          shoreTex.minFilter = shoreTex.magFilter = THREE.LinearFilter;
          shoreTex.generateMipmaps = false;
          shoreTex.needsUpdate = true;
        }
        // Where an airport's pavement is near: the mask that lets the shader paint its unpaved land as grass and soften the pavement's edge.
        let airTex: THREE.Texture | null = null, airDrawn: OffscreenCanvas | null = null;
        if (airZone && t.z >= 13) {
          const sw = tilePoint(t, 0, 1), ne = tilePoint(t, 1, 0);
          const drawn = airMask(airZone, t, tileWidthM(t), { south: sw.lat, north: ne.lat, west: sw.lon, east: ne.lon });
          if (drawn) { airTex = new THREE.CanvasTexture(drawn); airDrawn = drawn; }
        }
        const veg = vegTexture(slice);
        const material = mesh.material as THREE.Material;
        material.onBeforeCompile = dress(wet ?? dry, shoreTex, sentinel, gainFor(t), plantsTrees(detail) && t.z === finest ? 1 : ringTile ? 2 : 0, lite, veg ?? noVeg, tileWidthM(t), tileWidthM(t) / SEGMENTS, airTex ?? dry);
        // The lite and full shaders must not share a compiled program.
        material.customProgramCacheKey = () => (lite ? 'terrain-lite' : 'terrain-full');
        mesh.userData.veg = veg;
        mesh.userData.zoom = t.z;
        mesh.userData.wet = wet;
        mesh.userData.air = airTex;
        mesh.userData.shore = shoreTex === noShore ? null : shoreTex;
        mesh.userData.sentinel = sentinel;
        if (!sentinel && t.z >= 12) learnGain(t, image);
        mesh.position.set(centre.x, 0, centre.z);
        let stands: Planted[] = [];
        if (t.z === MAX_ZOOM) mesh.userData.cover = cover(image, outline, airDrawn);
        // Roofs are read from real pictures only, and only where there are buildings and scenery is on.
        const roofs = t.z === MAX_ZOOM && !sentinel && detail.scenery && townTiles.has(tileKey(t));
        if (roofs) mesh.userData.roofs = roofPicture(image);
        if ((t.z === finest && plantsTrees(detail)) || ringTile) {
          stands = time('tile:plant', () => plant(t, dem, spots, centre, outline, slice));
        }
        mesh.visible = false;
        mesh.layers.enable(TERRAIN_LAYER);
        // The tile it replaces stayed on screen until now.
        dispose(node);
        node.mesh = mesh;
        node.stands = stands;
        node.built = from;
        group.add(mesh);
        if (roofs) {
          const [north, west] = tileCorner(t, 0, 0), [south, east] = tileCorner(t, 1, 1);
          onPicture(south, north, west, east);
        }
      });
    } catch (e) {
      console.warn('Terrain tile failed', e);
      node.failed = performance.now();
    } finally {
      node.loading = false;
      pending--;
    }
  }

  function dispose(node: Node) {
    if (!node.mesh) return;
    group.remove(node.mesh);
    node.stands = undefined;
    const material = node.mesh.material as THREE.MeshBasicMaterial;
    (material.map!.image as ImageBitmap).close();
    material.map!.dispose();
    material.dispose();
    node.mesh.geometry.dispose();
    (node.mesh.userData.wet as THREE.Texture | null)?.dispose();
    (node.mesh.userData.air as THREE.Texture | null)?.dispose();
    (node.mesh.userData.shore as THREE.Texture | null)?.dispose();
    (node.mesh.userData.veg as THREE.Texture | null)?.dispose();
  }

  function node(t: Tile) {
    let n = nodes.get(tileKey(t));
    if (!n) nodes.set(tileKey(t), (n = { used: frame }));
    n.used = frame;
    return n;
  }

  const request = (t: Tile, n: Node) => {
    if ((!n.mesh || n.built !== version) && !n.loading && pending < 16 && !(n.failed && performance.now() - n.failed < 10000)) void build(t, n);
  };

  function show(t: Tile, at: LatLon, heightM: number) {
    const n = node(t);
    if (wantsSplit(t, at, heightM, detail, (n.span ?? 0) >= MOUNTAIN_SPAN_M)) {
      const parts = children(t).map(c => [c, node(c)] as const);
      parts.sort((a, b) => tileDistanceM(a[0], at, heightM) - tileDistanceM(b[0], at, heightM));
      parts.forEach(([c, part]) => request(c, part));
      // Keep showing this tile until all four children are ready.
      if (parts.every(([, part]) => part.mesh)) {
        parts.forEach(([c]) => show(c, at, heightM));
        return;
      }
    }
    request(t, n);
    if (n.mesh) {
      n.mesh.visible = true;
      shownHash = (shownHash + n.mesh.id * 2654435761) >>> 0;
      const distance = tileDistanceM(t, at, heightM);
      if (n.stands && plantsTrees(detail)) {
        for (const { stand, tile } of n.stands) {
          const d = tile === t ? distance : tileDistanceM(tile, at, heightM), close = d < NEAR_TREES_M;
          shown.push({ stand, close, distance: d, ground: close ? tileDistanceM(tile, at, 0) : d });
        }
      }
    }
  }

  return {
    group,
    coverAt,
    /** Land cover group (see GROUP in vegetation.ts) and tree height in metres; null while the data is on its way. */
    vegetationAt: (p: LatLon) => vegetation.classAt(p),
    treeHeightAt: (p: LatLon) => vegetation.heightAt(p),
    /** Mapped water under the point. */
    onWater: (p: LatLon) => water.at(p.lat, p.lon),
    heightAt(p: LatLon): number | null {
      const h = elevation.heightAt(p);
      // Levelled as the finest mesh of the tier levels it, so that the aircraft stands on the surface that is drawn.
      return h === null ? null : flatten(p, h + relief(p, h, 17, q => elevation.heightAt(q) ?? h), widthAt(finestZoom(detail)) / 32);
    },
    /**
     * Height (metres) of the ground as it is DRAWN at a place: the visible terrain mesh, cut by a vertical ray. This
     * is what the eye sees, where `heightAt` is what the aircraft stands on; a test and the debug readout compare the two.
     * Null where no tile is on show.
     */
    drawnHeightAt(p: LatLon): number | null {
      const at = local(p);
      const ray = new THREE.Raycaster(new THREE.Vector3(at.x, 9000, at.z), new THREE.Vector3(0, -1, 0));
      ray.layers.enableAll();
      let best: { z: number; y: number } | null = null;
      for (const n of nodes.values()) {
        const m = n.mesh;
        if (!m || !m.visible) continue;
        m.updateMatrixWorld();
        const hit = ray.intersectObject(m, false)[0];
        const z = m.userData.zoom as number;
        if (hit && (!best || z > best.z)) best = { z, y: hit.point.y };
      }
      return best ? best.y : null;
    },
    /** Goes up when the tiles on show are not the ones of the last frame. */
    get revision() { return revision; },
    /** Tiles still on their way. */
    get pending() { return pending; },
    /** Trees drawn now per layer, for the debug readout. */
    trees: () => forest.stats(),
    setDetail(value: Detail) {
      // Tiles drawn with the other shader, or without their trees, are rebuilt (the old ones stay up until the new ones arrive).
      if (value.aniso !== detail.aniso) {
        for (const t of [landMap, detailMap]) {
          t.anisotropy = Math.min(anisotropy, value.aniso);
          t.needsUpdate = true;
        }
        version++;
      }
      if (value.lite !== detail.lite || value.scenery !== detail.scenery || value.canopy !== detail.canopy || finestZoom(value) !== finestZoom(detail)) version++;
      detail = value;
      treeReach.value = treeReachOf(value);
      ringReach.value = ringReachOf(value);
    },
    /** Rivers and lakes arrive after the flight starts; tiles already built are redone. */
    setRoads(roads: Road[]) {
      water.roads(roads);
      version++;
    },
    /** Parking lots, painted as paving or gravel. */
    setLots(lots: Lot[]) {
      water.lots(lots);
      version++;
    },
    /** Called when a close picture with roofs on it arrives, with the bounds of its ground. */
    set onPicture(fn: typeof onPicture) { onPicture = fn; },
    roofAt,
    setTown(buildings: ArrayLike<number>[]) {
      townTiles = new Set();
      for (const b of buildings) {
        const { x, y } = tileXY({ lat: b[0], lon: b[1] }, MAX_ZOOM);
        townTiles.add(tileKey({ z: MAX_ZOOM, x: Math.floor(x), y: Math.floor(y) }));
      }
      water.town(buildings);
      built = builtOn(buildings);
      version++;
    },
    setWater(data: Water) {
      water.load(data);
      version++;
    },
    /** The airports' runways, taxiways and aprons: the unpaved land round them is painted as grass, with a soft shoulder along the pavement. */
    setAirfield(zone: AirZone) {
      airZone = zone;
      version++;
    },
    /** Outlines of pavement, where no trees grow. */
    setPaved(rings: [number, number][][]) {
      paved = within(rings);
      pavedBoxes = rings.filter(r => r.length > 2).map(ring => ({ ring, south: Math.min(...ring.map(p => p[0])), north: Math.max(...ring.map(p => p[0])), west: Math.min(...ring.map(p => p[1])), east: Math.max(...ring.map(p => p[1])) }));
      version++;
    },
    setSnow(value: number) {
      air.snow.value = value;
      forest.setSnow(value);
    },
    setAutumn(value: number) {
      air.autumn.value = value;
      forest.setAutumn(value);
    },
    setBrightness(value: number) {
      tint.setScalar(value);
      forest.setNight(1 - THREE.MathUtils.smoothstep(value, 0.17, 0.3), value, air.nightCast.value);
      for (const n of nodes.values()) (n.mesh?.material as THREE.MeshBasicMaterial | undefined)?.color.copy(tint);
    },
    /** Waits (up to limitMs) for the finest elevation tile under a place, so that `heightAt` has an answer there. */
    heightReady: (p: LatLon, limitMs: number) => elevation.heightReady(p, undefined, limitMs),
    /** Coarser heights (about 260 m a pixel) for long radio paths, to limit downloads. */
    farHeightAt: (p: LatLon) => elevation.heightAt(p, 8),
    /** The same, waiting (up to limitMs) for the tile to arrive; null when it will not (offline). */
    farHeightReady: (p: LatLon, limitMs: number) => elevation.heightReady(p, 8, limitMs),
    /** Raw elevation at a chosen zoom, for the navigation display's terrain overlay; null while the tile loads. */
    mapHeightAt: (p: LatLon, z: number) => elevation.heightAt(p, z),
    /** Call every frame; heightM is the height above the ground. */
    update(at: LatLon, heightM: number, camera: THREE.Camera | null = null) {
      frame++;
      const selecting = performance.now();
      shown = [];
      for (const n of nodes.values()) if (n.mesh) n.mesh.visible = false;
      shownHash = 0;
      const roots = rootTiles(at, detail.rootZoom);
      // The coarse tiles go first, so that there is ground out to the horizon while the fine ones load.
      for (const root of roots) if (!node(root).mesh) request(root, node(root));
      for (const root of roots) show(root, at, Math.max(0, heightM));
      if (frame % 60 === 0) {
        for (const [key, n] of nodes) {
          if (frame - n.used > 600 && !n.loading) {
            dispose(n);
            nodes.delete(key);
          }
        }
        // Over the tier's memory budget, the tiles longest out of view go first; none in view are dropped.
        const built = [...nodes].filter(([, n]) => n.mesh && frame - n.used > 60).sort((a, b) => a[1].used - b[1].used);
        let tiles = 0, held = 0;
        for (const n of nodes.values()) if (n.mesh) { tiles++; for (const p of n.stands ?? []) held += p.stand.total; }
        for (const [key, n] of built) {
          if (tiles <= detail.tiles && held <= detail.trees.held) break;
          tiles--;
          for (const p of n.stands ?? []) held -= p.stand.total;
          dispose(n);
          nodes.delete(key);
        }
      }
      addCost('frame:terrain-select', performance.now() - selecting);
      const planting = performance.now();
      forest.update(plantsTrees(detail) ? shown : [], camera, detail.trees);
      addCost('frame:trees', performance.now() - planting);
    },
    /** Drop everything built around the old origin. */
    clear() {
      nodes.forEach(dispose);
      nodes = new Map();
    },
  };
}
