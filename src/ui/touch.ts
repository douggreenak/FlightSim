import type { Controls } from '../sim/fdm';

/** Softens a stick near its middle, where small corrections are made. */
export const soften = (v: number) => 0.4 * v + 0.6 * v * Math.abs(v);

/**
 * On-screen controls for phones and tablets: a stick, a throttle, a rudder
 * bar and buttons for the brakes, flaps and view.
 */
export function createTouch(box: HTMLElement, act: (what: 'flapsDown' | 'flapsUp' | 'view' | 'gear' | 'speedbrake' | 'reverse') => void) {
  box.innerHTML = `
    <div class="stick" aria-label="Stick"><i></i></div>
    <span class="label power">Power</span>
    <input class="throttle" type="range" min="0" max="100" value="0" aria-label="Throttle">
    <div class="rest">
      <span class="label">◀ Rudder ▶</span>
      <input class="rudder" type="range" min="-100" max="100" value="0" aria-label="Rudder">
      <button data-do="brake">Brake</button> <button data-do="view">View</button> <button data-do="gear" data-jet>Gear</button>
      <button data-do="flapsUp">Flaps ▲</button> <button data-do="flapsDown">Flaps ▼</button>
      <button data-do="trimDown">Trim down</button> <button data-do="trimUp">Trim up</button>
      <button data-do="mixtureLean" data-piston>Mixture -</button> <button data-do="mixtureRich" data-piston>Mixture +</button>
      <button data-do="speedbrake" data-jet>Spoilers</button> <button data-do="reverse" data-jet>Reverse</button>
    </div>`;
  const stick = box.querySelector<HTMLElement>('.stick')!, knob = stick.querySelector('i')!;
  const throttle = box.querySelector<HTMLInputElement>('.throttle')!, rudder = box.querySelector<HTMLInputElement>('.rudder')!;
  let held: { id: number; x: number; y: number } | null = null;
  let braking = false, trimming = 0, mixing = 0, moved: number | null = null, steering = false;

  const move = (e: PointerEvent) => {
    if (held?.id !== e.pointerId) return;
    const area = stick.getBoundingClientRect(), reach = area.width / 2;
    held.x = Math.max(-1, Math.min(1, (e.clientX - area.left - reach) / reach));
    held.y = Math.max(-1, Math.min(1, (e.clientY - area.top - reach) / reach));
    knob.style.transform = `translate(${held.x * reach * 0.7}px, ${held.y * reach * 0.7}px)`;
  };
  stick.addEventListener('pointerdown', e => {
    held = { id: e.pointerId, x: 0, y: 0 };
    stick.setPointerCapture(e.pointerId);
    move(e);
  });
  stick.addEventListener('pointermove', move);
  const release = () => {
    held = null;
    knob.style.transform = '';
  };
  stick.addEventListener('pointerup', release);
  stick.addEventListener('pointercancel', release);
  throttle.oninput = () => (moved = +throttle.value / 100);
  rudder.oninput = () => (steering = true);
  // The rudder springs back to the middle when let go.
  rudder.onchange = () => {
    rudder.value = '0';
  };
  for (const button of box.querySelectorAll('button')) {
    const what = button.dataset.do!;
    // The brakes, the trim and the mixture work for as long as they are held.
    const hold = what === 'brake' ? (on: boolean) => (braking = on)
      : what === 'mixtureRich' || what === 'mixtureLean' ? (on: boolean) => (mixing = on ? (what === 'mixtureRich' ? 1 : -1) : 0)
      : what === 'trimUp' || what === 'trimDown' ? (on: boolean) => (trimming = on ? (what === 'trimUp' ? -1 : 1) : 0) : null;
    if (hold) {
      button.addEventListener('pointerdown', () => hold(true));
      for (const end of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(end, () => hold(false));
    } else button.onclick = () => act(what as 'view');
  }

  // Show them on touch screens, and on anything once it is touched.
  const show = () => (box.hidden = false);
  if (matchMedia('(pointer: coarse)').matches) show();
  else addEventListener('touchstart', show, { once: true });

  return {
    /** Call after the keys have been read, so that a finger overrides them. */
    apply(c: Controls, dt: number) {
      if (box.hidden) return;
      // Pulling the stick toward you raises the nose; JSBSim's elevator is negative for that.
      if (held) {
        c.aileron = soften(held.x);
        c.elevator = -soften(held.y);
      }
      if (steering) {
        c.rudder = +rudder.value / 100;
        if (rudder.value === '0') steering = false;
      }
      if (moved !== null) c.throttle = moved;
      else throttle.value = String(Math.round(c.throttle * 100));
      moved = null;
      if (braking) c.brake = 1;
      if (mixing) c.mixture = Math.max(0, Math.min(1, c.mixture + mixing * 0.3 * dt));
      c.trim = Math.max(-1, Math.min(1, c.trim + trimming * 0.15 * dt));
    },
    /** The gear, spoiler and reverser buttons are the jet's alone, the mixture buttons the piston plane's. */
    setAircraft(jet: boolean) {
      for (const button of box.querySelectorAll<HTMLElement>('[data-jet]')) button.hidden = !jet;
      for (const button of box.querySelectorAll<HTMLElement>('[data-piston]')) button.hidden = jet;
    },
  };
}
