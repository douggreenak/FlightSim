import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The heaps and the decks are ShaderMaterials (not three.js's own), so the fog has to be asked for by hand: they are seen through the same
// aerial perspective as the land (src/aerial.ts), after the colour is encoded, as for every other material. The shaders cannot run here; the
// text is checked so that a rewrite of them does not quietly drop the fog again (clouds as dark cut-outs in 1 mile of fog, #125).
const source = readFileSync(new URL('../src/clouds.ts', import.meta.url), 'utf8');

describe('cloud shaders and the air', () => {
  it('asks for fog on the heaps and on the decks', () => {
    expect(source.match(/fog: true,/g)?.length).toBe(2);
    expect(source.match(/\.\.\.fogUniforms\(\)/g)?.length).toBe(2);
  });
  it('puts the fog after the colour space in both fragment shaders, and the vertex part in both vertex shaders', () => {
    const tail = source.match(/#include <colorspace_fragment>\s*#include <fog_fragment>/g);
    expect(tail?.length).toBe(2);
    expect(source.match(/#include <fog_vertex>/g)?.length).toBe(2);
    expect(source.match(/#include <fog_pars_vertex>/g)?.length).toBe(2);
    expect(source.match(/#include <fog_pars_fragment>/g)?.length).toBe(2);
  });
  it('loads the aerial module first so that its fog chunks are the ones compiled', () => {
    expect(source).toMatch(/import '\.\/aerial';/);
  });
});
