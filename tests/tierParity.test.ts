import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { choose, type Shown } from '../src/terrain/batches';
import { DETAIL } from '../src/terrain/tiles';

/**
 * The lighter tiers keep the look of the full one where it is cheap (issues on Auto, Medium and Low looking far from High): a short
 * ring of cheap 3D trees, the painted crowns, and a sand edge that follows the shore field and not the land cover's 100 m cells.
 * The ground shader is one big string that only a graphics card can compile, so its source is read for those rules.
 */
const source = readFileSync(new URL('../src/terrain/terrain.ts', import.meta.url), 'utf8');

describe('lighter tiers keep the painted crowns', () => {
  it('runs both scales of crown on every tier (no LITE guard round the second lattice)', () => {
    const at = source.indexOf('vec3 crownB = crownLattice');
    expect(at).toBeGreaterThan(0);
    const before = source.slice(source.lastIndexOf('float mB', at) - 200, at);
    expect(before).not.toMatch(/#ifn?def LITE/);
    // Nearly as strong as the full shader's (it was 0.55, for a lighter tier with no trees at all).
    expect(source).toContain('const float crownGain = 0.8;');
    expect(source).toContain('const float crownGain = 1.0;');
    expect(source).not.toContain('const float crownGain = 0.55;');
  });
});

describe('the shore field on every tier', () => {
  it('is read once, before the sand and the haze clean-up that go by it, and the wet bank reuses that read', () => {
    const reads = source.split('\n').filter(l => l.includes('texture2D(shoreMap, vMapUv)'));
    expect(reads).toHaveLength(1);
    const first = source.indexOf('float shoreAt');
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(source.indexOf('float over = max(lighter, greyer)'));
    expect(first).toBeLessThan(source.indexOf('float pale = '));
    expect(source).toContain('float shoreM = shoreAt;');
  });
  it('keeps the haze clean-up and the sand cut off the land cover beside water', () => {
    expect(source).toMatch(/float over = max\(lighter, greyer\).*smoothstep\(12\.0, 105\.0, -shoreAt\)/);
    expect(source).toContain('float byWater = 1.0 - smoothstep(12.0, 105.0, -shoreAt);');
  });
  it('leaves the full shader (Normal, High) as it was for the sand', () => {
    expect(source).toMatch(/#else\s+const float byWater = 0\.0;\s+#endif/);
  });
});

describe('the cheap trees on Low', () => {
  it('plants the finest tiles of Low too, and reads their reach from the tier', () => {
    expect(source).toContain('const plantsTrees = (d: Detail) => d.scenery || d.canopy > 0;');
    expect(source).toContain('d.canopy > 0 ? d.canopy : widthAt(finestZoom(d) - 1) * d.reach * 1.2');
    // Undergrowth shrubs are for the tiers with scenery only.
    expect(source).toContain('undergrowth: !wide && detail.scenery');
  });
  it('sends them to the cone layer, with no detailed trees or shadows to take them first', () => {
    const stand = { id: 1, ring: false, total: 500, kinds: [{ count: 500 }], origin: { x: 0, y: 0, z: 0 } } as never;
    const shown = [{ stand, close: true, distance: 100, ground: 100 }] as unknown as Shown[];
    const set = choose(shown, DETAIL.low.trees, () => true);
    expect(set.near).toHaveLength(0);
    expect(set.shadow).toHaveLength(0);
    expect(set.far).toHaveLength(1);
  });
});
