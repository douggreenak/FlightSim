import { describe, expect, it } from 'vitest';
import { createButtonReader } from '../src/ui/buttons';

describe('joystick buttons', () => {
  it('fires presses once and holds continuously', () => {
    const read = createButtonReader(), map = { view: 0, brake: 1 };
    expect([...read(map, [true, true])].sort()).toEqual(['brake', 'view']);
    expect([...read(map, [true, true])]).toEqual(['brake']);
    expect([...read(map, [false, false])]).toEqual([]);
    expect([...read(map, [true, false])]).toEqual(['view']);
  });
});
