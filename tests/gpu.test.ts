import { describe, expect, it } from 'vitest';
import { cardInUse, describeCard, gpuTip, looksIntegrated, maybeSecondCard, platformOf, POWER_PREFERENCE, WHY_NOT_BOTH, type CardFacts } from '../src/gpu';
import { rateHardware, seedTier, type Hints } from '../src/quality';
import { readFileSync } from 'node:fs';

const UHD630 = 'ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E9B) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const RTX = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
const M2 = 'Apple M2';
const RADEON = 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
const SWIFT = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)';
const facts = (renderer: string | null, more: Partial<CardFacts> = {}): CardFacts => ({ renderer, cores: 8, screenLong: 1920, platform: 'windows', ...more });

describe('asking for the strong card', () => {
  it('asks for high-performance', () => expect(POWER_PREFERENCE).toBe('high-performance'));
  it('every WebGL context the sim makes asks for it', () => {
    const scene = readFileSync('src/scene.ts', 'utf8'), device = readFileSync('src/ui/device.ts', 'utf8'), aircraft = readFileSync('src/aircraft3d.ts', 'utf8');
    expect(scene).toMatch(/new THREE\.WebGLRenderer\(\{[^}]*powerPreference: POWER_PREFERENCE/);
    expect(device).toContain("getContext('webgl2', ASK)");
    expect(device).toContain("getContext('webgl', ASK)");
    expect(aircraft).toContain("getContext('webgl2', { powerPreference: 'high-performance' })");
    // No bare WebGL context anywhere else.
    for (const file of ['src/ui/mapBase.ts', 'src/skyLut.ts', 'src/post.ts']) expect(readFileSync(file, 'utf8')).not.toMatch(/getContext\('webgl2?'\)/);
  });
});

describe('the card line', () => {
  it('names the card and what was asked', () => expect(describeCard(RTX)).toBe('Graphics card: NVIDIA GeForce RTX 3060 (high-performance)'));
  it('says so when the processor draws', () => expect(describeCard(SWIFT)).toMatch(/drawing on the processor/));
  it('says so when the browser will not tell', () => expect(describeCard(null)).toMatch(/not reported/));
});

describe('which chips look integrated', () => {
  it('Intel UHD and AMD Radeon Graphics are; Apple, NVIDIA and software are not', () => {
    expect(looksIntegrated(UHD630)).toBe(true);
    expect(looksIntegrated(RADEON)).toBe(true);
    expect(looksIntegrated('Intel(R) HD Graphics 530')).toBe(true);
    expect(looksIntegrated(M2)).toBe(false);
    expect(looksIntegrated(RTX)).toBe(false);
    expect(looksIntegrated(SWIFT)).toBe(false);
    expect(looksIntegrated(null)).toBe(false);
  });
});

describe('the tip', () => {
  it('appears for a UHD 630 with 16 cores, with Windows steps', () => {
    const t = gpuTip(facts(UHD630, { cores: 16 }))!;
    expect(t).not.toBeNull();
    expect(t.steps.join(' ')).toMatch(/Settings > System > Display > Graphics/);
    expect(t.steps.join(' ')).toMatch(/High performance/);
    expect(t.steps.join(' ')).toMatch(/ANGLE/);
    expect(t.why).toBe(WHY_NOT_BOTH);
  });
  it('appears for AMD Radeon Graphics on a big screen even with few cores', () => {
    expect(gpuTip(facts(RADEON, { cores: 4, screenLong: 2560 }))).not.toBeNull();
    expect(gpuTip(facts(RADEON, { cores: 4, screenLong: 1366 }))).toBeNull();
  });
  it('is not shown for Apple, NVIDIA or software drawing unless asked', () => {
    expect(gpuTip(facts(M2, { platform: 'mac' }))).toBeNull();
    expect(gpuTip(facts(RTX))).toBeNull();
    expect(gpuTip(facts(SWIFT))).toBeNull();
  });
  it('stays away once dismissed, but comes back when the player asks', () => {
    expect(gpuTip(facts(UHD630, { dismissed: true }))).toBeNull();
    expect(gpuTip(facts(UHD630, { dismissed: true, asked: true }))).not.toBeNull();
    expect(gpuTip(facts(RTX, { asked: true }))).not.toBeNull();
    expect(gpuTip(facts(SWIFT, { asked: true }))!.headline).toMatch(/processor/);
  });
  it('gives each system its own steps, and all of them when it is unknown', () => {
    expect(gpuTip(facts(UHD630, { platform: 'mac' }))!.steps.join(' ')).toMatch(/Automatic graphics switching/);
    expect(gpuTip(facts(UHD630, { platform: 'linux' }))!.steps.join(' ')).toMatch(/DRI_PRIME=1/);
    expect(gpuTip(facts(UHD630, { platform: 'linux' }))!.steps.join(' ')).toMatch(/__NV_PRIME_RENDER_OFFLOAD=1/);
    const all = gpuTip(facts(UHD630, { platform: 'other' }))!.steps.join(' ');
    expect(all).toMatch(/Windows/); expect(all).toMatch(/macOS/); expect(all).toMatch(/Linux/);
  });
  it('is sure enough to show when WebGPU lists a stronger card', () => {
    const f = facts('Intel(R) HD Graphics 530', { cores: 4, screenLong: 1366, webgpu: 'NVIDIA GeForce GTX 1650' });
    expect(maybeSecondCard(f)).toBe(true);
    expect(gpuTip(f)!.headline).toMatch(/GTX 1650/);
    expect(maybeSecondCard({ ...f, webgpu: 'Intel(R) HD Graphics 530' })).toBe(false);
  });
});

describe('the platform', () => {
  it('reads it from the user agent', () => {
    expect(platformOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126')).toBe('windows');
    expect(platformOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari')).toBe('mac');
    expect(platformOf('Mozilla/5.0 (X11; Linux x86_64) Chrome/126')).toBe('linux');
    expect(platformOf('Mozilla/5.0 (Linux; Android 14) Chrome')).toBe('other');
  });
});

describe('scoring on the card really in use', () => {
  it('reports a change only when the running card differs from the probe', () => {
    expect(cardInUse(UHD630, RTX)).toBe(RTX);
    expect(cardInUse(RTX, RTX)).toBeNull();
    expect(cardInUse(RTX, 'NVIDIA GeForce RTX 3060')).toBeNull();
    expect(cardInUse(UHD630, null)).toBeNull();
  });
  const base: Omit<Hints, 'gpu'> = { touch: false, shortSide: 1080, cores: 16, memoryGb: 8, width: 1920, height: 1080, dpr: 1 };
  it('scores the simulated cases', () => {
    expect(seedTier({ ...base, gpu: RTX })).toBe('high');
    expect(seedTier({ ...base, gpu: UHD630 })).toBe('medium');
    expect(rateHardware({ ...base, gpu: UHD630 }).ceiling).not.toBe('high');
    expect(seedTier({ ...base, gpu: M2 })).toBe('high');
    expect(seedTier({ ...base, gpu: RADEON })).not.toBe('high');
    expect(seedTier({ ...base, gpu: SWIFT })).toBe('low');
  });
  it('a hybrid laptop that moves from the small chip to the big one climbs to where the big one allows', () => {
    const probed = rateHardware({ ...base, gpu: UHD630 }).seed;
    const running = cardInUse(UHD630, RTX)!;
    const after = rateHardware({ ...base, gpu: running }).seed;
    expect(['low', 'medium', 'normal', 'high'].indexOf(after)).toBeGreaterThan(['low', 'medium', 'normal', 'high'].indexOf(probed));
  });
});
