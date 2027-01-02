import * as THREE from 'three';

/**
 * How a flight deck is lit and textured beyond what its model carries. The 737 models' plastic is one
 * flat colour per part and their cabin sits under a shell that shades the sun, so the lining went almost
 * black by day. Two things are added to the standard material by a shader hook:
 *  - cabin light: the skylight that comes in through the windows, as a soft fill that follows
 *    the colour, texture and baked shade of each surface (the sun's own shadow stays);
 *  - detail: a fine stipple that catches the light like moulded plastic, and a soft mottling of the
 *    colour (wear, dust and the unevenness of paint), both projected from three sides of the part so that
 *    they need no texture coordinates (the models' plain parts have none worth using).
 */
export const cabinLight = { ambient: { value: 0.95 }, roof: { value: 0.35 }, bump: { value: 0.9 }, mottle: { value: 0.18 },
  /** Seen through the windows from outside, a flight deck is a shaded room: how much of the fill (sky, environment) and of the direct light (sun, lamps) reaches what is seen. 1 from the seat. */
  outsideFill: { value: 1 }, outsideDirect: { value: 1 },
  /** The soft shoulder on the light that leaves a surface (0 none): bright panels roll off instead of clipping to white. */
  shoulder: { value: 0.5 } };

/** The flood lights over the panel after dark: cool and dim, so that the backlit panels lead (the lining stays grey, not sepia). */
export const FLOOD_COLOUR = '#aebdd8';
export const FLOOD_POWER = 0.42;
/** The flight deck dimmer (a setting): 1 is the usual, 0 off, up to 1.5. It scales the flood lights and, a little, the panel backlight. */
export const deck = { level: 1 };
/** How much of the panel backlight a dimmer setting leaves: the lettering stays readable when the flood lights are off. */
export const backlightAt = (level: number) => 0.45 + 0.55 * Math.min(1.5, Math.max(0, level));

/**
 * How much of the sky's fill and of the direct light (sun, lamps) reaches a flight deck seen through its windows from outside:
 * a shaded room behind tinted glass, dimmer still after dark, its own lamps not. 1 and 1 from the seat.
 */
export function roomSeenFromOutside(seen: boolean, dark: number) {
  return seen ? { fill: 0.42 - 0.17 * dark, direct: 0.55 + 0.45 * dark } : { fill: 1, direct: 1 };
}

let grain: THREE.DataTexture | undefined;
/** 128 pixels square, tiling: fine speckle in red and soft blobs in green. */
export function stipple(): THREE.DataTexture {
  if (grain) return grain;
  const n = 128, data = new Uint8Array(n * n * 4);
  let seed = 11;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const cells = (size: number) => {
    const g = new Float32Array(size * size);
    for (let i = 0; i < g.length; i++) g[i] = random();
    return (x: number, y: number) => {
      const fx = (x / n) * size, fy = (y / n) * size;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      const s = (t: number) => t * t * (3 - 2 * t);
      const at = (i: number, j: number) => g[(((j % size) + size) % size) * size + (((i % size) + size) % size)];
      const a = at(x0, y0) * (1 - s(tx)) + at(x0 + 1, y0) * s(tx), b = at(x0, y0 + 1) * (1 - s(tx)) + at(x0 + 1, y0 + 1) * s(tx);
      return a * (1 - s(ty)) + b * s(ty);
    };
  };
  const fine = cells(64), blob = cells(8), mid = cells(16);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = (y * n + x) * 4;
    const speckle = Math.min(1, Math.max(0, 0.5 + (random() - 0.5) * 0.8 + (fine(x, y) - 0.5) * 0.6));
    data[o] = speckle * 255;
    data[o + 1] = (0.65 * blob(x, y) + 0.35 * mid(x, y)) * 255;
    data[o + 2] = 128;
    data[o + 3] = 255;
  }
  grain = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.magFilter = THREE.LinearFilter;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.generateMipmaps = true;
  grain.anisotropy = 4;
  grain.needsUpdate = true;
  return grain;
}

/** What a lining material is dressed as by `shadeCabin`: a flight deck's wall liner (panel seams, a soft sheen gradient) or a leather seat (quilted channels, stitching). */
export type Finish = '' | 'liner' | 'seat';

/**
 * Wall liner: the model's walls are one flat colour with no texture coordinates, so the look is made from the part's own
 * coordinates: moulded panel joints (grooves) every 0.36 m across the face the part mostly shows, a finer vertical rib, and a
 * slow darkening toward the window reveals (the higher the part, the lighter; lower on the wall is scuffed and darker).
 * The grooves fade where their width falls under a pixel, or they would sparkle.
 */
const LINER = `{
          vec3 an = abs(normalize(vPartN));
          vec2 lp = an.x >= an.z && an.x >= an.y ? vPart.zy : an.z >= an.y ? vPart.xy : vPart.xz;
          vec2 cell = vec2(0.36, 0.3);
          vec2 cd = abs(fract(lp / cell + 0.5) - 0.5) * cell;
          float lw = max(fwidth(lp.x), fwidth(lp.y));
          float fade = 1.0 - smoothstep(0.004, 0.02, lw);
          float groove = (1.0 - smoothstep(0.003, 0.0085 + lw, min(cd.x, cd.y))) * fade;
          // Each panel a shade of its own.
          vec2 pid = floor(lp / cell + 0.5);
          float tone = 0.94 + 0.1 * fract(sin(dot(pid, vec2(12.9898, 78.233))) * 43758.5453);
          float rib = (0.5 + 0.5 * sin(lp.x * 140.0)) * (1.0 - smoothstep(0.004, 0.02, lw)) ;
          diffuseColor.rgb *= (1.0 - 0.42 * groove - 0.05 * rib) * tone;
          diffuseColor.rgb *= 0.86 + 0.14 * smoothstep(-0.5, 0.6, vPart.y);
        }`;

/**
 * Leather seat: vertical quilted channels and a horizontal break across the part's main face, each a soft dark groove with a row
 * of pale stitches beside it, like a 737 flight deck seat's panels. Each fades out where it is finer than a pixel.
 */
const SEAT = `{
          vec3 an = abs(normalize(vPartN));
          vec2 sp = an.z >= an.x && an.z >= an.y ? vPart.xy : an.x >= an.y ? vPart.zy : vPart.xz;
          float pitch = 0.105;
          float sw = max(fwidth(sp.x), fwidth(sp.y));
          float quiet = 1.0 - smoothstep(0.003, 0.014, sw);
          float d1 = abs(fract(sp.x / pitch + 0.5) - 0.5) * pitch;
          float d2 = abs(fract(sp.y / 0.16 + 0.5) - 0.5) * 0.16;
          float seam = min(d1, d2);
          float grooveS = (1.0 - smoothstep(0.003, 0.008 + sw, seam)) * quiet;
          // Stitches: short dashes either side of the seam, 5 mm out.
          float along = d1 < d2 ? sp.y : sp.x;
          float dash = step(0.5, fract(along / 0.009));
          float stitchLine = (1.0 - smoothstep(0.0004, 0.0012 + sw, abs(seam - 0.0055))) * dash * quiet;
          diffuseColor.rgb *= 1.0 - 0.5 * grooveS;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.6, 0.54), 0.55 * stitchLine);
          // Leather: a soft cushioning, each channel a little lighter in the middle.
          diffuseColor.rgb *= 0.94 - 0.06 * cos(d1 / pitch * 6.2832);
        }`;

/** Adds the cabin light, and the detail where asked, to a lit material. Safe to call once per material. */
/** `roofed`: the part sits under the roof, out of the sun's shadow picture, so that the direct light on it is scaled down (`cabinLight.roof`) instead. */
export function shadeCabin(material: THREE.MeshStandardMaterial, detail: boolean, roofed = false, albedo = 1, shade = false, finish: Finish = '', ceiling = 0) {
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prior?.call(material, shader, renderer);
    shader.uniforms.cabinAmbient = cabinLight.ambient;
    shader.uniforms.cabinRoof = cabinLight.roof;
    shader.uniforms.outsideFill = cabinLight.outsideFill;
    shader.uniforms.outsideDirect = cabinLight.outsideDirect;
    shader.uniforms.cabinShoulder = cabinLight.shoulder;
    if (detail) {
      shader.uniforms.grainMap = { value: stipple() };
      shader.uniforms.grainBump = cabinLight.bump;
      shader.uniforms.grainMottle = cabinLight.mottle;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPart;\nvarying vec3 vPartN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = position;\nvPartN = normal;');
    const planes = `
      vec3 grainAt(vec3 p, vec3 w, float s) {
        return texture2D(grainMap, p.yz * s).rgb * w.x + texture2D(grainMap, p.xz * s).rgb * w.y + texture2D(grainMap, p.xy * s).rgb * w.z;
      }`;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float cabinAmbient;
        uniform float cabinRoof;
        uniform float outsideFill;
        uniform float outsideDirect;
        uniform float cabinShoulder;
        varying vec3 vPart;
        varying vec3 vPartN;
        ${detail ? `uniform sampler2D grainMap;\nuniform float grainBump;\nuniform float grainMottle;${planes}` : ''}`)
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
        ${shade ? `{
          // A baked-looking shade for a flight deck's lining and seats: darker where two of the walls, roof and floor meet, and toward the floor.
          vec3 q = clamp(abs(vPart) / vec3(1.25, 0.9, 1.1), 0.0, 1.0);
          float ex = smoothstep(0.6, 1.0, q.x), ey = smoothstep(0.55, 0.95, q.y), ez = smoothstep(0.7, 1.0, q.z);
          float corner = clamp(ex * ey + ey * ez + ex * ez, 0.0, 1.0);
          diffuseColor.rgb *= (1.0 - 0.32 * corner) * (1.0 - 0.22 * smoothstep(0.2, -0.9, vPart.y));
          {
            // The floor (level, low): dark non-slip matting with a fine diamond tread, not the lining's pale colour. The tread fades out where its cells are smaller than a pixel or two.
            float floorMask = smoothstep(0.85, 0.95, vPartN.y) * smoothstep(-0.78, -0.86, vPart.y);
            vec2 tp = vPart.xz * 70.0;
            float cell = min(abs(fract(tp.x + tp.y) - 0.5), abs(fract(tp.x - tp.y) - 0.5));
            float tread = smoothstep(0.08, 0.3, cell);
            float aa = clamp(1.0 - fwidth(tp.x) * 1.6, 0.0, 1.0);
            diffuseColor.rgb *= mix(1.0, 0.42 * (0.82 + 0.18 * mix(0.6, tread, aa)), floorMask);
          }
          #ifdef USE_COLOR
          {
            // The model's baked shade (vertex colours) is a mesh of long thin triangles behind the seats: there it smears into dark, jagged patches.
            // From the rear of the seats back, it gives way to a smooth gradient (darker toward the floor and the rear corners).
            float rear = smoothstep(0.5, 0.78, vPart.z);
            float smoothShade = 0.56 * (1.0 - 0.3 * smoothstep(0.1, -0.9, vPart.y)) * (1.0 - 0.18 * smoothstep(0.55, 1.05, vPart.z));
            diffuseColor.rgb *= mix(vec3(1.0), vec3(smoothShade) / max(vColor.rgb, vec3(0.06)), rear);
          }
          #endif
        }` : ''}
        ${albedo !== 1 ? `diffuseColor.rgb *= ${albedo.toFixed(3)};` : ''}
        ${ceiling > 0 ? `{
          // A plate's paint is capped at a mid grey, so that pale plates stay under the lettering on them in full sun (the lettering is a decal, drawn lit as it is).
          float plateTop = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b);
          diffuseColor.rgb *= min(1.0, ${ceiling.toFixed(3)} / max(plateTop, 0.001));
        }` : ''}
        ${finish === 'liner' ? LINER : ''}
        ${finish === 'seat' ? SEAT : ''}
        ${detail ? `vec3 grainW = pow(abs(normalize(vPartN)), vec3(6.0));
        grainW /= grainW.x + grainW.y + grainW.z;
        vec3 broad = grainAt(vPart, grainW, 1.3);
        diffuseColor.rgb *= 1.0 + (broad.g - 0.5) * grainMottle;` : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${detail ? `{
          float height = grainAt(vPart, grainW, 17.0).r * grainBump * 0.0005;
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec3 grad = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
          normal = normalize(abs(det) * normal - grad);
        }` : ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        ${roofed ? 'reflectedLight.directDiffuse *= cabinRoof;\n        reflectedLight.directSpecular *= cabinRoof;' : ''}
        reflectedLight.indirectDiffuse += diffuseColor.rgb * cabinAmbient * ${roofed ? '0.7 * ' : ''}(0.9 + 0.1 * normal.y);
        reflectedLight.indirectDiffuse *= outsideFill;
        reflectedLight.indirectSpecular *= outsideFill;
        reflectedLight.directDiffuse *= outsideDirect;
        reflectedLight.directSpecular *= outsideDirect;`)
      // The light that leaves the surface rolls off softly past the middle of the range, so that white paint and lettering keep their contrast.
      .replace('#include <opaque_fragment>', `
        {
          float top = max(max(outgoingLight.r, outgoingLight.g), outgoingLight.b);
          outgoingLight *= (1.0 + 0.25 * cabinShoulder) / (1.0 + cabinShoulder * top);
        }
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `cabin${detail ? 'D' : ''}${roofed ? 'R' : ''}${shade ? 'S' : ''}${albedo.toFixed(3)}${finish}${ceiling.toFixed(2)}`;
}

/**
 * How bright a dial face (its black ground and the white marks on it) is after dark, as a share of its daylight brightness. At night a
 * real panel is nearly black with only the markings and needles lit by the post lamps, and how strongly follows the panel-light knob
 * (`deck.level`): off (0) leaves just a trace, the usual setting (1) a soft warm glow, the top of the knob (1.5) a bright one.
 * By day (`dark` 0) it is 1.
 */
export function dialExposure(dark: number, level: number) {
  const knob = Math.min(1.5, Math.max(0, level)), d = Math.min(1, Math.max(0, dark));
  return 1 - d * (1 - (0.1 + 0.34 * knob));
}

/** A dial's post-lamp fall-off: the lamps sit above the bezel, so the lit markings are brightest at the top of the face and fade toward its foot. `night` is 0 by day, 1 in full dark. */
export const postLight = { night: { value: 0 } };

/** Lets a plain (unlit) dial face fall off from the top down by night (`postLight`). Its geometry is centred on the dial. */
export function postLit<T extends THREE.MeshBasicMaterial>(material: T, radius = 0.0415): T {
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prior?.call(material, shader, renderer);
    shader.uniforms.postNight = postLight.night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vDialY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvDialY = position.y / ${radius.toFixed(4)};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float postNight;\nvarying float vDialY;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb *= mix(1.0, 0.42 + 0.58 * smoothstep(-0.9, 0.85, vDialY), postNight);
        // Only the markings and needles are lit: a dial's greys (its ground, its shading) sink further than its whites.
        diffuseColor.rgb = pow(diffuseColor.rgb, vec3(1.0 + 0.7 * postNight));`);
  };
  material.customProgramCacheKey = () => 'dialPost';
  material.needsUpdate = true;
  return material;
}

/**
 * After dark a lit panel's glow picture lights its markings, not its plain plastic: the glow of a dark pad (a glareshield, a black
 * moulding, which the picture paints a dim brown) is held to a fraction, or it turns rust-red under the lamps. Goes into a fragment
 * shader after the emissive map is read; a glow picture's texel of this luminance or more keeps its whole glow.
 */
export const GLOW_GATE = `#include <emissivemap_fragment>
        #ifdef USE_EMISSIVEMAP
        totalEmissiveRadiance *= mix(0.04, 1.0, smoothstep(0.16, 0.5, dot(emissiveColor.rgb, vec3(0.3, 0.59, 0.11))));
        #endif`;

/**
 * A part that stays the same dark grey whatever colour the lamps are (the yoke, its column, the armrests and the thrust levers: black
 * plastic in a real flight deck, which a warm dome lamp turned brown at night while a cold, dark deck left it navy). The light that
 * leaves the surface keeps its brightness and loses its hue (a faint cool tint remains). Call before `shadeCabin` sets its own cache key,
 * or after, since the key is extended either way.
 */
export function neutralLit(material: THREE.MeshStandardMaterial, cool = 0.03) {
  const prior = material.onBeforeCompile, key = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    prior?.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      {
        float luma = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
        outgoingLight = vec3(luma) * vec3(${(1 - cool).toFixed(3)}, 1.0, ${(1 + cool).toFixed(3)});
      }
      #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `${key ? key.call(material) : ''}neutral`;
  material.needsUpdate = true;
  return material;
}
