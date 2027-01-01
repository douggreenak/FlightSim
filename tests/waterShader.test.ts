import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SKY_LOOKUP, SKY_VIEW_LOOKUP } from '../src/skyLut';

/**
 * The terrain shader is one big string that only a graphics card can compile, so these read its source for the rules that
 * the water look depends on (a browser shot checks the rest): what the water mirrors is the sky dome's own sky, nothing about the
 * water is sun-coloured once the sun is down, and the slope of the (noisy) height model does not decide where water is.
 */
const source = readFileSync(new URL('../src/terrain/terrain.ts', import.meta.url), 'utf8');
const water = source.slice(source.indexOf('vec3 waterSky(vec3 d)'));

describe('water shading source', () => {
  it('mirrors the sky table, not a blend of the horizon and zenith colours', () => {
    expect(water).toContain('vec3 sky = waterSky(bounce);');
    expect(water).not.toMatch(/vec3 sky = mix\(horizon, zenith/);
  });
  it('lets no sun-coloured term through once the sun is below the horizon', () => {
    const fn = water.slice(0, water.indexOf('return c;'));
    // Every use of the sun's colour sits beside the factor that is zero with the sun down.
    const uses = fn.split('\n').filter(line => line.includes('sunColor'));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toContain('above');
    expect(fn).toContain('float above = smoothstep(-0.03, 0.08, sunDir.y);');
  });
  it('does not light the water twice (a fixed night dimming on top of the sky colours)', () => {
    expect(source).not.toContain('open *= mix(1.0, 0.4');
    expect(source).toContain('vec3 bodyLit = diffuse * mix(vec3(1.0), warmth, 0.7);');
  });
  it('keeps the slope out of the water: the height model is noise there and cut wedges in it', () => {
    expect(source).toContain('normalize(mix(normalize(vSlope), vec3(0.0, 1.0, 0.0), waterK))');
    expect(source).toContain('* (1.0 - smoothstep(0.6, 0.95, known))');
    expect(source).toContain('float level0 = mix(smoothstep(0.993, 0.999, normalize(vSlope).y), 1.0, nearMapped);');
  });
});

describe('shoals and banks', () => {
  it('come from the distance to the shore, not from blurred copies of the mask (whose pixels showed as wedges)', () => {
    expect(source).toContain('float deep = smoothstep(1.0, 30.0, shoreM)');
    expect(source).toContain('float atEdge = (1.0 - smoothstep(0.3, 2.5, shoreM))');
    expect(source).not.toMatch(/texture2D\(waterMask, vMapUv, shallows\)/);
    expect(source).not.toMatch(/texture2D\(waterMask, vMapUv, bankLod\)/);
  });
});

describe('sky lookup chunks', () => {
  it('share one lookup function, and only the dome also takes the fog layer', () => {
    expect(SKY_VIEW_LOOKUP).toContain('vec3 skyLookup(vec3 d, vec3 sunDir)');
    expect(SKY_VIEW_LOOKUP).not.toContain('aerLayer');
    expect(SKY_LOOKUP).toContain(SKY_VIEW_LOOKUP.trim());
    expect(SKY_LOOKUP).toContain('uniform vec4 aerLayer;');
  });
});
