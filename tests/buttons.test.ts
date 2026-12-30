import { describe, expect, it } from 'vitest';
import type { Controls } from '../src/sim/fdm';
import {
  assign, createAxisReader, createButtonReader, defaults, heldActions, loadConfig, movedAxis, pressedInput, readAxis, type Pad,
} from '../src/ui/controller';

const pad = (id: string, axes: number[] = [0, 0, 0, 0], down: number[] = [], values: Record<number, number> = {}): Pad =>
  ({ id, axes, buttons: Array.from({ length: 8 }, (_, i) => ({ pressed: down.includes(i), value: values[i] ?? (down.includes(i) ? 1 : 0) })) });

describe('controller buttons', () => {
  it('fires presses once and holds continuously', () => {
    const read = createButtonReader();
    expect([...read(new Set(['view', 'brake']))].sort()).toEqual(['brake', 'view']);
    expect([...read(new Set(['view', 'brake']))]).toEqual(['brake']);
    expect([...read(new Set())]).toEqual([]);
    expect([...read(new Set(['view']))]).toEqual(['view']);
  });

  it('are found on whichever device they are pressed, hats included', () => {
    const config = defaults(), still = [pad('stick', [0, 0, 0, 0, 1.29]), pad('box')];
    expect(pressedInput(still, [still[0], pad('box', [0, 0, 0, 0], [3])], config)).toEqual({ pad: 'box', button: 3 });
    expect(pressedInput(still, [pad('stick', [0, 0, 0, 0, -1]), still[1]], config)).toEqual({ pad: 'stick', axis: 4, value: -1 });
    // Moving the stick while choosing a button is not an answer.
    expect(pressedInput(still, [pad('stick', [0.9, 0, 0, 0, 1.29]), still[1]], config)).toBeNull();
    assign(config, { action: 'view', binding: { pad: 'stick', axis: 4, value: -1 } });
    expect([...heldActions(config, [pad('stick', [0, 0, 0, 0, -1])])]).toEqual(['view']);
    expect([...heldActions(config, still)]).toEqual([]);
  });

  it('belong to one thing at a time', () => {
    const config = defaults();
    assign(config, { action: 'gear', binding: { pad: 'a', button: 1 } });
    assign(config, { action: 'view', binding: { pad: 'a', button: 1 } });
    expect(config.buttons).toEqual({ view: { pad: 'a', button: 1 } });
    assign(config, { axis: 'mixture', binding: { pad: 'a', axis: 3, invert: false } });
    expect(config.axes.throttle).toBeUndefined();
  });
});

describe('controller sticks and levers', () => {
  it('take their direction from the way they were moved', () => {
    const rest = [pad('s')];
    expect(movedAxis('aileron', rest, [pad('s', [-0.9, 0.1, 0, 0])])).toMatchObject({ axis: 0, invert: true });
    // Pulled back reads positive on a stick, and must come out negative.
    expect(movedAxis('elevator', rest, [pad('s', [0, 0.9, 0, 0])])).toMatchObject({ axis: 1, invert: true });
    expect(movedAxis('throttle', rest, [pad('s', [0, 0, 0, -0.9])])).toMatchObject({ axis: 3, invert: true });
    expect(movedAxis('brake', rest, [pad('s', [0, 0, 0, 0], [], { 6: 1 })])).toMatchObject({ button: 6 });
    expect(movedAxis('rudder', rest, [pad('s', [0.2, 0, 0, 0])])).toBeNull();
  });

  it('pull the nose up when the stick is pulled back', () => {
    expect(readAxis('elevator', defaults(), [pad('s', [0, 1, 0, 0])])).toBe(-1);
  });

  it('read a pedal that rests anywhere as off', () => {
    const config = defaults();
    config.axes.brake = movedAxis('brake', [pad('p', [0, 0, -1, 0])], [pad('p', [0, 0, 1, 0])])!;
    expect(readAxis('brake', config, [pad('p', [0, 0, -1, 0])])).toBe(0);
    expect(readAxis('brake', config, [pad('p', [0, 0, 0, 0])])).toBe(0.5);
  });

  it('can be made gentler, and leave a lever alone until it moves', () => {
    const config = { ...defaults(), deadZone: 0, curve: 2 };
    expect(readAxis('aileron', config, [pad('s', [0.5, 0, 0, 0])])).toBe(0.25);
    const apply = createAxisReader(config), c = { aileron: 0, elevator: 0, rudder: 0, throttle: 0.3, flaps: 0, brake: 0 } as Controls;
    apply(c, [pad('s', [0, 0, 0, 0])], 3);
    expect(c.throttle).toBe(0.3);
    apply(c, [pad('s', [0, 0, 0, -1])], 3);
    expect(c.throttle).toBe(1);
  });

  it('keep what an earlier version saved', () => {
    const old: Record<string, string> = { axes: '{"elevator":{"axis":5,"invert":true}}', buttons: '{"gear":2}' };
    const config = loadConfig(key => old[key] ?? null);
    expect(config.axes.elevator).toMatchObject({ axis: 5, invert: false });
    expect(config.buttons.gear).toEqual({ pad: null, button: 2 });
  });
});
