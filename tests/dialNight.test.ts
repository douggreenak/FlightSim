import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { dialExposure, postLight, postLit } from '../src/cabinShade';

describe('dial faces at night', () => {
  it('are at full brightness by day, whatever the knob says', () => {
    for (const level of [0, 0.5, 1, 1.5]) expect(dialExposure(0, level)).toBe(1);
  });
  it('are cut sharply in the dark and follow the panel-light knob', () => {
    const usual = dialExposure(1, 1), off = dialExposure(1, 0), full = dialExposure(1, 1.5);
    expect(usual).toBeLessThan(0.7);
    expect(off).toBeGreaterThan(0.05);
    expect(off).toBeLessThan(usual);
    expect(full).toBeGreaterThan(usual);
    expect(full).toBeLessThanOrEqual(1);
  });
  it('fade in with the dark and ignore a nonsense knob', () => {
    expect(dialExposure(0.5, 1)).toBeGreaterThan(dialExposure(1, 1));
    expect(dialExposure(1, -3)).toBe(dialExposure(1, 0));
    expect(dialExposure(1, 9)).toBe(dialExposure(1, 1.5));
    expect(dialExposure(7, 1)).toBe(dialExposure(1, 1));
  });
});

describe('post-lamp fall-off', () => {
  it('adds a shader hook that reads the shared night level, and keeps an earlier hook', () => {
    const material = new THREE.MeshBasicMaterial();
    let earlier = 0;
    material.onBeforeCompile = () => { earlier++; };
    postLit(material, 0.04);
    const shader = {
      uniforms: {} as Record<string, { value: number }>,
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader: '#include <common>\n#include <map_fragment>',
    };
    material.onBeforeCompile(shader as never, null as never);
    expect(earlier).toBe(1);
    expect(shader.uniforms.postNight).toBe(postLight.night);
    expect(shader.vertexShader).toContain('vDialY = position.y / 0.0400');
    expect(shader.fragmentShader).toContain('postNight');
  });
});
