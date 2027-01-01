import { describe, expect, it } from 'vitest';
import { BINDINGS, GROUPS, bindingsFor, isModifierKey } from '../src/ui/bindings';
import { FLYING_KEYS, createIdle, uiMode } from '../src/ui/idle';
import { indicatorPose, indicatorWords } from '../src/ui/indicator';

describe('controls sheet', () => {
  it('lists no key twice for one aircraft', () => {
    for (const jet of [true, false]) {
      const seen = new Map<string, string>();
      for (const { items } of bindingsFor(jet)) for (const b of items) for (const code of b.codes ?? []) {
        expect(seen.get(code), `${code} is listed twice: ${seen.get(code)} and ${b.text}`).toBeUndefined();
        seen.set(code, b.text);
      }
    }
  });
  it('has every group, each with something in it, for both aircraft', () => {
    for (const jet of [true, false]) expect(bindingsFor(jet).map(g => g.group)).toEqual(GROUPS);
    for (const jet of [true, false]) for (const g of bindingsFor(jet)) expect(g.items.length).toBeGreaterThan(0);
  });
  it('shows the jet-only and piston-only keys only to their aircraft', () => {
    const texts = (jet: boolean) => bindingsFor(jet).flatMap(g => g.items.map(i => i.text));
    expect(texts(true).some(t => t.startsWith('Landing gear'))).toBe(true);
    expect(texts(false).some(t => t.startsWith('Landing gear'))).toBe(false);
    expect(texts(false).some(t => t.startsWith('Mixture'))).toBe(true);
    expect(texts(true).some(t => t.startsWith('Mixture'))).toBe(false);
  });
  it('gives every entry at least one key cap', () => {
    for (const b of BINDINGS) expect(b.keys.length).toBeGreaterThan(0);
  });
  it('knows a modifier from a key', () => {
    expect(isModifierKey('ShiftLeft')).toBe(true);
    expect(isModifierKey('KeyZ')).toBe(false);
  });
  it('lists every key it documents for flying as one that does not bring the controls back', () => {
    for (const b of BINDINGS.filter(x => x.group === 'Flight' && !['KeyP', 'KeyL'].includes(x.codes?.[0] ?? ''))) for (const c of b.codes ?? []) expect(FLYING_KEYS.has(c), c).toBe(true);
  });
});

describe('idle fade', () => {
  it('waits for a first touch, then fades after the time', () => {
    const idle = createIdle(5000);
    expect(idle.idle(100000)).toBe(false);
    idle.wake(1000);
    expect(idle.idle(5999)).toBe(false);
    expect(idle.idle(6000)).toBe(true);
    idle.wake(6000);
    expect(idle.idle(6100)).toBe(false);
  });
  it('a flying key starts the clock but does not restart it', () => {
    const idle = createIdle(5000);
    idle.arm(1000);
    idle.arm(5000);
    expect(idle.idle(6000)).toBe(true);
  });
  it('reads the link word', () => {
    expect(uiMode('idle')).toBe('idle');
    expect(uiMode('hide')).toBe('hide');
    expect(uiMode('show')).toBe('show');
    expect(uiMode(null)).toBe('auto');
    expect(uiMode('nonsense')).toBe('auto');
  });
});

describe('control indicator', () => {
  it('puts the stick where it leans', () => {
    expect(indicatorPose({ aileron: 0, elevator: 0, rudder: 0, throttle: 0 })).toEqual({ stickX: 50, stickY: 50, rudderX: 50, power: 0 });
    // Pulling back is a negative elevator: the dot goes down.
    expect(indicatorPose({ aileron: 1, elevator: -1, rudder: -1, throttle: 1 })).toEqual({ stickX: 100, stickY: 100, rudderX: 0, power: 100 });
    expect(indicatorPose({ aileron: 9, elevator: 9, rudder: 9, throttle: 9 }).stickX).toBe(100);
  });
  it('words for each aircraft', () => {
    const c = { flaps: 0.5, trim: -0.05, gear: 1, brake: 1, speedbrake: 0, reverse: 0, mixture: 0.8 };
    expect(indicatorWords(c, 5, true)).toEqual(['Flaps 5°', 'Trim −0.05', 'Gear down', 'Brakes']);
    expect(indicatorWords(c, 10, false)).toEqual(['Flaps 10°', 'Trim −0.05', 'Mixture 80%', 'Brakes']);
  });
});
