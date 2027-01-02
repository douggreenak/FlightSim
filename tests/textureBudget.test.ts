import { describe, expect, it } from 'vitest';
import { capFor, fitSize, GLOW_CAP, INTERIOR_CAP, TEXTURE_CAP, textureBytes } from '../src/textureBudget';
import { TIERS } from '../src/quality';

describe('the picture size budget', () => {
  it('leaves pictures that fit alone', () => {
    expect(fitSize(1024, 512, 2048)).toEqual([1024, 512]);
    expect(fitSize(4096, 4096, 4096)).toEqual([4096, 4096]);
  });
  it('scales the longer side down to the cap and keeps the shape', () => {
    expect(fitSize(4096, 4096, 2048)).toEqual([2048, 2048]);
    expect(fitSize(2048, 1759, 1024)).toEqual([1024, 880]);
    expect(fitSize(2048, 1024, 512)).toEqual([512, 256]);
  });
  it('never makes a side smaller than one pixel, and ignores a nonsense cap', () => {
    expect(fitSize(4096, 2, 64)).toEqual([64, 1]);
    expect(fitSize(300, 300, 0)).toEqual([300, 300]);
    expect(fitSize(300, 300, NaN)).toEqual([300, 300]);
  });
  it('grows with the tier and never asks for less than 1024', () => {
    const caps = TIERS.map(t => TEXTURE_CAP[t]);
    expect([...caps].sort((a, b) => a - b)).toEqual(caps);
    expect(caps[0]).toBeGreaterThanOrEqual(1024);
  });
  it('counts a 4096 paint at 85 MB with its mipmaps, and a quarter of that at half the size', () => {
    expect(textureBytes(4096, 4096) / 2 ** 20).toBeCloseTo(85.3, 1);
    expect(textureBytes(2048, 2048) * 4).toBeCloseTo(textureBytes(4096, 4096), -1);
    expect(textureBytes(1024, 1024, false)).toBe(4 * 1024 * 1024);
  });
  it('caps cabin and flight deck pictures at 2048 on every tier, and leaves paint alone', () => {
    expect(INTERIOR_CAP).toBe(2048);
    expect(capFor('models/tex/c172p-Models-interior.webp', TEXTURE_CAP.normal)).toBe(2048);
    expect(capFor('models/tex/max-Models-Cockpit-ECAM.webp', 4096)).toBe(2048);
    expect(capFor('models/tex/cabin-carpet.webp', 4096)).toBe(2048);
    expect(capFor('models/tex/c172p-Models-panel.webp', 1024)).toBe(1024);
    expect(capFor('models/tex/max-Models-Liveries-9-ASA.webp', 4096)).toBe(4096);
    // The Cessna cabin's baked glow pictures are soft: 512 is plenty. The 737's window glow is another picture and keeps its size.
    expect(GLOW_CAP).toBe(512);
    expect(capFor('models/tex/c172p-Models-interior-glow.webp', 4096)).toBe(512);
    expect(capFor('models/tex/c172p-Models-panel-parts-glow.webp', 256)).toBe(256);
    expect(capFor('models/tex/max-glow.webp', 4096)).toBe(4096);
    expect(capFor('models/tex/c172p-Models-Liveries-N6575E-fuselage.webp', 4096)).toBe(4096);
  });
});
