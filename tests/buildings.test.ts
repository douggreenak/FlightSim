import { describe, expect, it } from 'vitest';
import { roofKind, type Building } from '../src/terrain/buildings';

const at = (width: number, depth: number, angle: number, height: number): Building => [64.8, -147.8, width, depth, angle, height];

describe('building roofs', () => {
  it('gives small low buildings a steep roof, gable or hip', () => {
    const kinds = new Set<string>();
    for (let angle = 0; angle < 40; angle++) kinds.add(roofKind(at(10, 8, angle, 5)));
    expect([...kinds].sort()).toEqual(['gable', 'hip']);
  });
  it('leaves tall and large buildings flat unless they are low halls', () => {
    expect(roofKind(at(30, 30, 0, 30))).toBe('flat'); // a tower
    expect(roofKind(at(60, 40, 0, 20))).toBe('flat'); // too tall for a hall
    expect(roofKind(at(120, 80, 0, 8))).toBe('flat'); // a warehouse beyond 4500 square metres
    expect(roofKind(at(7, 50, 0, 6))).toBe('flat'); // too narrow for a hall
  });
  it('gives about a third of the low halls a shallow gable, and the rest a flat roof', () => {
    let shallow = 0, flat = 0;
    for (let angle = 0; angle < 180; angle++) {
      const kind = roofKind(at(30, 20, angle, 7));
      if (kind === 'shallow') shallow++;
      else if (kind === 'flat') flat++;
      else throw new Error(`a hall got a ${kind} roof`);
    }
    expect(shallow).toBe(60);
    expect(flat).toBe(120);
  });
  it('always answers the same for the same building', () => {
    expect(roofKind(at(30, 20, 17, 7))).toBe(roofKind(at(30, 20, 17, 7)));
  });
});
