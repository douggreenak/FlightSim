import { describe, expect, it } from 'vitest';
import { between, createRecorder } from '../src/replay';

describe('the flight recorder', () => {
  it('slides between samples, going the short way round the compass', () => {
    const mid = between({ headingTrue: 350, alt: 100, onGround: true }, { headingTrue: 10, alt: 200, onGround: false }, 0.5);
    expect(mid).toEqual({ headingTrue: 360, alt: 150, onGround: true });
  });

  it('keeps lists as lists, sliding numbers and holding names', () => {
    expect(between({ lamps: ['A', 'B'] }, { lamps: ['C'] }, 0.5).lamps).toEqual(['A', 'B']);
    expect(between({ hyd: [0, 100] }, { hyd: [100, 200] }, 0.5).hyd).toEqual([50, 150]);
    expect(Array.isArray(between({ lamps: [] as string[] }, { lamps: [] as string[] }, 0.5).lamps)).toBe(true);
  });

  it('keeps ten samples a second whatever the frame rate, and forgets the oldest', () => {
    const tape = createRecorder<{ t: number }>(2);
    let t = 0;
    for (let i = 0; i < 180; i++) {
      t += 1 / 60;
      tape.add(1 / 60, () => ({ t }));
    }
    expect(tape.length).toBeCloseTo(1.9, 5);
    expect(tape.at(tape.length)!.t).toBeGreaterThan(2.85);
    expect(tape.at(0)!.t).toBeCloseTo(1.1, 0);
    tape.clear();
    expect(tape.at(0)).toBeNull();
  });
});
