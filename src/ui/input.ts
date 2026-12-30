import type { Controls } from '../sim/fdm';
import { calibrate, type Calibration } from '../sim/instruments';

export interface AxisMap { axis: number; invert: boolean; calibration?: Calibration }
export type Mapping = Record<'aileron' | 'elevator' | 'rudder' | 'throttle', AxisMap>;

const DEFAULTS: Mapping = {
  aileron: { axis: 0, invert: false },
  elevator: { axis: 1, invert: false },
  rudder: { axis: 2, invert: false },
  throttle: { axis: 3, invert: true },
};

export function loadMapping(): Mapping {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('axes') ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

const clamp = (v: number, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));
const DEADZONE = 0.04;

/** Keys meant for a box being typed in, or for an open dialog, are not for flying. */
export const typing = (e: Event) => (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox')
  || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement || !!document.querySelector('dialog[open]');

export function createInput(mapping: Mapping) {
  const held = new Set<string>();
  const last: Partial<Record<keyof Mapping, number>> = {};
  addEventListener('keydown', e => {
    if (typing(e)) return;
    if (e.key.startsWith('Arrow') || e.key.startsWith('Page') || e.key === ' ') e.preventDefault();
    held.add(e.code);
  });
  addEventListener('keyup', e => held.delete(e.code));
  addEventListener('blur', () => held.clear());

  return function update(c: Controls, dt: number) {
    const dir = (neg: string, pos: string) => (held.has(pos) ? 1 : 0) - (held.has(neg) ? 1 : 0);
    // Keys deflect while held and centre on release. JSBSim: negative elevator pitches up.
    const spring = (v: number, d: number, rate: number) =>
      d ? clamp(v + d * rate * dt) : Math.sign(v) * Math.max(0, Math.abs(v) - 2 * dt);
    c.aileron = spring(c.aileron, dir('ArrowLeft', 'ArrowRight'), 1.2);
    c.elevator = spring(c.elevator, dir('ArrowDown', 'ArrowUp'), 1);
    c.rudder = spring(c.rudder, dir('KeyZ', 'KeyX'), 1.5);
    c.throttle = clamp(c.throttle + dir('PageDown', 'PageUp') * 0.5 * dt, 0, 1);
    c.throttle = clamp(c.throttle + dir('KeyF', 'KeyR') * 0.5 * dt, 0, 1);
    c.trim = clamp(c.trim + dir('End', 'Home') * 0.15 * dt + dir('KeyK', 'KeyI') * 0.15 * dt);
    c.brake = held.has('Space') || held.has('KeyB') ? 1 : 0;
    c.mixture = clamp(c.mixture + dir('Digit9', 'Digit0') * 0.4 * dt, 0, 1);

    const pad = navigator.getGamepads?.().find(p => p);
    if (!pad) return;
    for (const name of Object.keys(mapping) as (keyof Mapping)[]) {
      const { axis, invert, calibration } = mapping[name];
      let v = pad.axes[axis];
      if (v === undefined) continue;
      v = calibrate(v, calibration);
      if (invert) v = -v;
      if (name === 'throttle') {
        // Only take over once the lever moves, so keys still work.
        if (last.throttle !== undefined && Math.abs(v - last.throttle) > 0.01) c.throttle = (v + 1) / 2;
        last.throttle = v;
      } else {
        const moved = Math.abs(v) > DEADZONE;
        if (moved || last[name]) c[name] = moved ? v : 0;
        last[name] = moved ? 1 : 0;
      }
    }
  };
}
