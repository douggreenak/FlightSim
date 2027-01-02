import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AERIAL, installAerial } from '../src/aerial';
import { AERIAL_KM, AERIAL_SLICES } from '../src/atmos';
import { nightFade } from '../src/skyLut';

installAerial();

describe('aerial perspective chunks', () => {
  const chunks = THREE.ShaderChunk as Record<string, string>;
  it('replaces the four fog chunks, keeping the old linear fog as a fallback', () => {
    expect(chunks.fog_fragment).toContain('aerialApply');
    expect(chunks.fog_vertex).toContain('vAerial');
    expect(chunks.fog_pars_vertex).toContain('varying vec3 vAerial');
    expect(chunks.fog_pars_fragment).toContain('varying vec3 vAerial');
    expect(chunks.fog_pars_fragment).toContain('smoothstep(fogNear');
    expect(chunks.fog_pars_fragment).toContain('FOG_EXP2');
  });
  it('reads the table with the same sizes the bake writes', () => {
    expect(chunks.fog_pars_fragment).toContain(`/ ${(AERIAL_SLICES * 32).toFixed(1)}`);
    expect(chunks.fog_pars_fragment).toContain(AERIAL_KM.toFixed(1));
  });
  it('has balanced braces in the chunk code', () => {
    const code = chunks.fog_pars_fragment;
    expect(code.split('{').length).toBe(code.split('}').length);
    expect(code.split('(').length).toBe(code.split(')').length);
  });
});

describe('the compile hook', () => {
  const shader = () => ({ uniforms: {} as Record<string, unknown>, vertexShader: '', fragmentShader: '' });
  it('gives a plain material the shared uniforms', () => {
    const s = shader();
    new THREE.MeshBasicMaterial().onBeforeCompile(s as never, undefined as never);
    expect(s.uniforms.aerAtlas).toBe(AERIAL.aerAtlas);
    expect(s.uniforms.aerLayer).toBe(AERIAL.aerLayer);
  });
  it('runs a material\'s own function first, and keeps it as the cache key', () => {
    const seen: string[] = [];
    const own = (s: { uniforms: Record<string, unknown> }) => { seen.push(Object.keys(s.uniforms).join()); s.uniforms.mine = 1; };
    const a = new THREE.MeshBasicMaterial(), b = new THREE.MeshBasicMaterial();
    a.onBeforeCompile = own as never;
    const s = shader();
    a.onBeforeCompile(s as never, undefined as never);
    expect(seen).toEqual(['']);
    expect(s.uniforms.mine).toBe(1);
    expect(s.uniforms.aerMode).toBe(AERIAL.aerMode);
    expect(a.customProgramCacheKey()).toBe(own.toString());
    expect(b.customProgramCacheKey()).not.toBe(a.customProgramCacheKey());
  });
  it('shares a wrapper between materials that share a function, and keeps their own functions apart', () => {
    const f = () => undefined, a = new THREE.PointsMaterial(), b = new THREE.PointsMaterial();
    a.onBeforeCompile = f; b.onBeforeCompile = f;
    expect(a.onBeforeCompile).toBe(b.onBeforeCompile);
    const g = () => 1;
    b.onBeforeCompile = g;
    expect(a.onBeforeCompile).not.toBe(b.onBeforeCompile);
  });
  it('knows whether it draws sRGB to the screen or linear light into post.ts\'s target', () => {
    expect(AERIAL.aerLinear.value).toBe(0);
    const chunks = THREE.ShaderChunk as Record<string, string>;
    expect(chunks.fog_pars_fragment).toContain('uniform float aerLinear');
    // Linear output is neither decoded on the way in nor encoded on the way out.
    expect(chunks.fog_pars_fragment).toMatch(/aerLinear > 0\.5 \? max\(col/);
    expect(chunks.fog_pars_fragment).toMatch(/aerLinear > 0\.5 \? mapped : pow\(mapped/);
  });
});

describe('night fade of the baked light', () => {
  it('is full by day and twilight, none well after dark, and never rises as the sun sinks', () => {
    expect(nightFade(45)).toBe(1);
    expect(nightFade(-6)).toBeGreaterThan(0.99);
    expect(nightFade(-25)).toBe(0);
    for (let e = 10; e > -30; e -= 1) expect(nightFade(e - 1)).toBeLessThanOrEqual(nightFade(e) + 1e-9);
  });
});
