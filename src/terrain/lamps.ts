import * as THREE from 'three';
import { RISE_GLSL } from './pavement';

/**
 * Airfield lamps as a real light looks from a distance: a small intense white-hot point, a coloured halo round it, brightest
 * when seen along the beam (runway lamps shine along the runway, less from the side), a faint shimmer in the air far off, a
 * broad bloom in haze and fog, and flashers that flash in sequence. One shader draws them all; each lamp carries its own
 * colour for each face, its beam and its flash pattern as vertex attributes.
 */

/** How far lamps carry through the haze, in metres: the scene's visibility, set each frame. */
export const lampReach = { value: 60000 };
/** Seconds, set each frame. */
export const lampClock = { value: 0 };
/** 0 in dry air to 1 in rain or snow: each lamp gets a wider halo and a faint vertical flare, as lights do through wet air and glass. */
export const lampRain = { value: 0 };
/** Screen size factor: lamps grow on big screens so that they keep their look. */
export const lampScale = { value: 1 };

export interface LampSpec {
  at: THREE.Vector3;
  /** Colour seen from the side `aim` points to (or from anywhere, if the lamp has no aim). */
  colour: THREE.Color;
  /** Colour seen from the opposite side, for lamps that show a different colour each way. Defaults to `colour`. */
  colourBack?: THREE.Color;
  /** Horizontal direction the lamp faces; omitted for a lamp that shines all round. */
  aim?: THREE.Vector3;
  /** The lamp shines both ways along `aim` (edge lamps and centreline lamps do) rather than only to its front. */
  both?: boolean;
  /** How tightly the beam is held: the light is the cosine of the angle to the axis to this power. */
  sharp?: number;
  /** The share of full brightness left abeam of the beam. */
  floor?: number;
  /** Brightness multiplier; flashers and strobes are several times a steady lamp. */
  gain?: number;
  /** Flash rate (per second), and where in the second it starts and how long it lasts (seconds). Steady when omitted. */
  pulse?: [number, number, number];
}

/** How far lamps are lit as the ground darkens: 0 at `from` and brighter, 1 at `to` and darker, a smooth ramp between (ground brightness: 1 day, 0 night). */
export function nightFactor(brightness: number, from: number, to: number): number {
  const t = Math.max(0, Math.min(1, (from - brightness) / (from - to)));
  return t * t * (3 - 2 * t);
}

/** Gathers lamps and makes one Points object. */
export function lampGeometry(list: LampSpec[]) {
  const n = list.length;
  const position = new Float32Array(n * 3), colour = new Float32Array(n * 3), back = new Float32Array(n * 3), aim = new Float32Array(n * 3);
  const tune = new Float32Array(n * 4), pulse = new Float32Array(n * 3);
  list.forEach((l, i) => {
    l.at.toArray(position, i * 3);
    l.colour.toArray(colour, i * 3);
    (l.colourBack ?? l.colour).toArray(back, i * 3);
    if (l.aim) l.aim.clone().setY(0).normalize().toArray(aim, i * 3);
    tune.set([l.gain ?? 1, l.sharp ?? 2, l.floor ?? 0.2, l.both ? 1 : 0], i * 4);
    if (l.pulse) pulse.set(l.pulse, i * 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  g.setAttribute('colourBack', new THREE.BufferAttribute(back, 3));
  g.setAttribute('aim', new THREE.BufferAttribute(aim, 3));
  g.setAttribute('tune', new THREE.BufferAttribute(tune, 4));
  g.setAttribute('pulse', new THREE.BufferAttribute(pulse, 3));
  g.computeBoundingSphere();
  return g;
}

export interface LampShader {
  /** Size in pixels of a steady lamp close up. */
  size: number;
  /** Distance inside which a lamp keeps its full size, and the least it shrinks to far off. */
  within?: number;
  least?: number;
  /** A brighter lamp carries farther through haze by this factor. */
  power?: number;
  /** Adds light rather than covering what is behind: right for lamps at night, wrong for the day look of a PAPI. */
  additive?: boolean;
  /** Stays visible with the sky still bright. */
  day?: boolean;
  /** The lamps stand on pavement that rises with the distance (`pavementRise`): they rise with it, so that they are not buried in it far off. */
  rise?: boolean;
}

/** The shader for lamps made by `lampGeometry`. Set `material.uniforms.level` (0 to 1) and `.size` as the light changes. */
export function lampMaterial(o: LampShader) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      reach: lampReach, time: lampClock, scale: lampScale, rain: lampRain,
      size: { value: o.size }, level: { value: 1 }, within: { value: o.within ?? 700 }, least: { value: o.least ?? 0.3 }, power: { value: o.power ?? 1 },
    },
    vertexShader: /* glsl */`
      uniform float reach, time, scale, size, within, least, power, rain;
      attribute vec3 colourBack, aim, pulse;
      attribute vec4 tune;
      varying vec3 vColour;
      varying float vLevel, vHaze, vBloom;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec3 rw = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 wp = rw;
        ${o.rise ? `wp.y += ${RISE_GLSL};` : ''}
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        vec3 toEye = cameraPosition - wp;
        float dist = length(toEye);
        vec3 v = toEye / max(dist, 0.001);
        // Beam: the lamp's brightness along the line from it to the eye.
        float level = 1.0;
        vec3 tint = color;
        if (dot(aim, aim) > 0.01) {
          float c = dot(aim, v);
          if (tune.w > 0.5) { if (c < 0.0) tint = colourBack; c = abs(c); } else c = max(c, 0.0);
          // Measured across the ground only, so a lamp is not dimmed by being seen from above.
          float lateral = max(length(v.xz), 0.05);
          c = clamp(c / lateral, 0.0, 1.0);
          level = tune.z + (1.0 - tune.z) * pow(c, tune.y);
          // Lamps are aimed a little above the horizon: from straight overhead they are weak.
          level *= 1.0 - 0.55 * smoothstep(0.2, 0.85, v.y);
        }
        // A flash: on for pulse.z seconds, pulse.x times a second, starting pulse.y after the top of each cycle.
        if (pulse.x > 0.0) {
          float t = mod(time * pulse.x, 1.0) / pulse.x - pulse.y;
          level *= step(0.0, t) * step(t, pulse.z);
        }
        // Shimmer of far lamps in unsteady air: small, and only where the light has a long way through it.
        float far = smoothstep(1200.0, 7000.0, dist);
        level *= 1.0 + 0.16 * far * sin(time * 11.0 + dot(wp.xz, vec2(0.173, 0.291)) * 3.7) * sin(time * 3.1 + wp.x * 0.05);
        float haze = exp(-pow(dist / max(reach * power * sqrt(tune.x), 1.0), 2.0) * 3.0);
        // In haze and fog each lamp has a wide soft glow round it, and the point itself is weaker.
        float scatter = smoothstep(26000.0, 3000.0, reach) * smoothstep(150.0, 2500.0, dist);
        vBloom = scatter;
        // Controllers turn the runway lights up as the visibility falls (brightness steps 3 to 5).
        level *= 1.0 + 0.5 * smoothstep(20000.0, 4000.0, reach);
        vHaze = haze;
        vColour = tint;
        vLevel = level * tune.x;
        float grow = clamp(within / max(-mv.z, 1.0), least, 1.0);
        gl_PointSize = size * scale * grow * (0.72 + 0.28 * min(level * tune.x, 2.0)) * (1.0 + 2.0 * scatter + 0.6 * rain) * (0.85 + 0.15 * sqrt(tune.x));
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float level, rain;
      varying vec3 vColour;
      varying float vLevel, vHaze, vBloom;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec2 q = (gl_PointCoord - 0.5) * 2.0;
        float r2 = dot(q, q);
        if (r2 > 1.0) discard;
        // A small hot core, a coloured halo, and in haze a wide faint bloom.
        float core = exp(-r2 * 12.0);
        float halo = exp(-r2 * 2.8) * 0.75;
        float bloom = exp(-r2 * 1.7) * 0.6 * vBloom;
        float flare = rain * exp(-q.x * q.x * 70.0) * exp(-abs(q.y) * 2.2) * 0.3;
        float strength = (core * (1.0 - 0.5 * vBloom) + halo * (1.0 + 0.6 * rain) + bloom + flare) * clamp(vLevel, 0.0, 3.0) * vHaze * level;
        vec3 rgb = mix(vColour, vec3(1.0), core * 0.55 * clamp(vLevel, 0.0, 1.0));
        gl_FragColor = vec4(rgb, ${o.additive ? '1.0' : 'clamp(strength, 0.0, 1.0)'});
        ${o.additive ? 'gl_FragColor.rgb *= strength;' : ''}
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, vertexColors: false,
    blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  // `color` is a vertex attribute here: three only declares it when vertex colours are on, and the shader reads it by that name.
  material.vertexColors = true;
  material.toneMapped = true;
  return material;
}
