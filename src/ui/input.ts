import type { Controls } from '../sim/fdm';

const clamp = (v: number, lo = -1, hi = 1) => Math.max(lo, Math.min(hi, v));

/** Keys meant for a box being typed in, or for a dialog that has taken the screen (the controller set-up; the controls sheet does not), are not for flying. */
export const typing = (e: Event) => (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox')
  || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement || !!document.querySelector('dialog:modal')
  || (e instanceof KeyboardEvent && (e.ctrlKey || e.metaKey || e.altKey));

export function createInput() {
  const held = new Set<string>();
  addEventListener('keydown', e => {
    if (typing(e)) return;
    if (e.key.startsWith('Arrow') || e.key.startsWith('Page') || e.key === ' ') e.preventDefault();
    held.add(e.code);
  });
  addEventListener('keyup', e => held.delete(e.code));
  addEventListener('blur', () => held.clear());

  /** `also` are keys held down by a controller's buttons. */
  return function update(c: Controls, dt: number, also: Set<string> = new Set()) {
    keyControls(c, dt, code => held.has(code) || also.has(code));
  };
}

/**
 * What the flying keys do to the controls in `dt` seconds. JSBSim's signs are used throughout: a positive
 * elevator or trim is nose down, so the Down arrow (pull) and End (trim nose up) take them negative, as
 * pulling back on a yoke does; a positive aileron or rudder is right.
 */
export function keyControls(c: Controls, dt: number, down: (code: string) => boolean) {
  const dir = (neg: string, pos: string) => (down(pos) ? 1 : 0) - (down(neg) ? 1 : 0);
  // Keys deflect while held and centre on release. JSBSim: negative elevator pitches up.
  const spring = (v: number, d: number, rate: number) =>
    d ? clamp(v + d * rate * dt) : Math.sign(v) * Math.max(0, Math.abs(v) - 2 * dt);
  c.aileron = spring(c.aileron, dir('ArrowLeft', 'ArrowRight'), 1.2);
  c.elevator = spring(c.elevator, dir('ArrowDown', 'ArrowUp'), 1);
  c.rudder = spring(c.rudder, dir('KeyZ', 'KeyX'), 1.5);
  c.throttle = clamp(c.throttle + dir('PageDown', 'PageUp') * 0.5 * dt, 0, 1);
  c.throttle = clamp(c.throttle + dir('KeyF', 'KeyR') * 0.5 * dt, 0, 1);
  c.trim = clamp(c.trim + dir('End', 'Home') * 0.15 * dt + dir('KeyK', 'KeyI') * 0.15 * dt);
  c.brake = down('Space') || down('KeyB') ? 1 : 0;
  // The toe brakes are read again from the pedals, if there are any, after this.
  c.brakeLeft = c.brakeRight = undefined;
  c.mixture = clamp(c.mixture + dir('Digit9', 'Digit0') * 0.4 * dt, 0, 1);
}
