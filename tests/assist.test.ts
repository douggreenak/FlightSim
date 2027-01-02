import { describe, expect, it } from 'vitest';
import { assistFor, describeAssist, weakReasons } from '../src/assist';
import { rateHardware, type Hints } from '../src/quality';

const base: Hints = { touch: false, shortSide: 1080, width: 1920, height: 1080, dpr: 1, cores: 8, memoryGb: 8, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', maxTexture: 16384, maxSamples: 8, maxAniso: 16, floatTargets: true };
const assist = (o: Partial<Hints>) => { const h = { ...base, ...o }; return assistFor(h, rateHardware(h)); };

describe('the weak-chip profile', () => {
  it('leaves strong chips on the GPU-heavy path', () => {
    for (const gpu of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Apple M2', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)']) {
      const a = assist({ gpu });
      expect(a).toMatchObject({ weak: false, reasons: [], finishFloorMs: 5 });
    }
  });
  it('picks the integrated Intel HD and UHD chips, and the software renderer', () => {
    for (const gpu of ['ANGLE (Intel, Mesa Intel(R) HD Graphics 530 (SKL GT2), OpenGL 4.6)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)']) {
      const a = assist({ gpu });
      expect(a.weak, gpu).toBe(true);
      expect(a.reasons.length).toBeGreaterThan(0);
      expect(a.finishFloorMs).toBe(3);
    }
  });
  it('does not call Iris Xe weak on a machine with plenty of cores, but does on four cores', () => {
    const iris = 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)';
    expect(assist({ gpu: iris, cores: 8 }).weak).toBe(false);
    expect(assist({ gpu: iris, cores: 4 }).weak).toBe(true);
  });
  it('counts a phone chip and a tiny texture limit as weak, and a chip it cannot name as not weak', () => {
    expect(assist({ gpu: 'Mali-G78' }).weak).toBe(true);
    expect(assist({ maxTexture: 2048 }).weak).toBe(true);
    expect(assist({ gpu: null }).weak).toBe(false);
    expect(weakReasons({ ...base, gpu: 'Some Unknown Chip 9000' }, rateHardware({ ...base, gpu: 'Some Unknown Chip 9000' }))).toEqual([]);
  });
  it('sizes the worker pool from the cores, leaving two free', () => {
    expect(assist({ cores: 16 }).workers).toBe(4);
    expect(assist({ cores: 4 }).workers).toBe(2);
    expect(assist({ cores: 3 }).workers).toBe(1);
    expect(assist({ cores: 2 }).workers).toBe(0);
    expect(assist({ cores: null }).workers).toBe(2);
  });
  it('describes itself', () => {
    expect(describeAssist(assist({ gpu: 'llvmpipe (LLVM 15)', cores: 8 }))).toMatch(/CPU assist on \(drawing on the processor\): 4 worker threads/);
    expect(describeAssist(assist({ cores: 2 }))).toMatch(/no spare cores/);
  });
});
