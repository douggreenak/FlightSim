/** A knob or window in the cockpit that the mouse can work. */
export interface Dial {
  /** Where it is in the cockpit, metres, and how far round that the pointer counts. */
  at: [number, number, number];
  radius: number;
  /** Shown beside the pointer. */
  tip: () => string;
  /** One notch of the wheel: +1 up or -1 down. `big` with Shift held. */
  turn?: (step: number, big: boolean) => void;
  press?: () => void;
}

/** Where a point in the cockpit is on screen, in CSS pixels, with its size there. */
export type Project = (at: [number, number, number], radius: number) => { x: number; y: number; radius: number } | null;

/** The dial under the pointer: the one whose centre is nearest, among those it is within. */
export function dialAt(dials: Dial[], project: Project, x: number, y: number): Dial | null {
  let best: Dial | null = null, near = 1;
  for (const dial of dials) {
    const seen = project(dial.at, dial.radius);
    if (!seen) continue;
    const off = Math.hypot(x - seen.x, y - seen.y) / Math.max(seen.radius, 8);
    if (off < near) [best, near] = [dial, off];
  }
  return best;
}

/** Scrolling over a dial turns it, and clicking presses it. */
export function createDials(element: HTMLElement, tip: HTMLElement, dials: () => Dial[], project: Project) {
  const under = (e: MouseEvent) => {
    const box = element.getBoundingClientRect();
    return dialAt(dials(), project, e.clientX - box.left, e.clientY - box.top);
  };
  let travelled = 0, pressed: { x: number; y: number } | null = null;

  function show(e: MouseEvent, dial: Dial | null) {
    tip.hidden = !dial;
    element.style.cursor = dial ? (dial.turn ? 'ns-resize' : 'pointer') : '';
    if (!dial) return;
    tip.textContent = dial.tip();
    tip.style.left = `${e.clientX + 14}px`;
    tip.style.top = `${e.clientY + 16}px`;
  }

  element.addEventListener('pointermove', e => show(e, e.buttons ? null : under(e)));
  element.addEventListener('pointerleave', () => (tip.hidden = true));
  element.addEventListener('wheel', e => {
    const dial = under(e);
    if (!dial?.turn) return;
    e.preventDefault();
    // A mouse wheel sends about 100 a notch; a touchpad sends many small amounts.
    travelled += e.deltaMode ? e.deltaY * 40 : e.deltaY || e.deltaX;
    const notches = Math.trunc(travelled / 50);
    if (notches) {
      travelled = 0;
      dial.turn(-Math.sign(notches), e.shiftKey);
      show(e, dial);
    }
  }, { passive: false });
  element.addEventListener('pointerdown', e => (pressed = e.button === 0 ? { x: e.clientX, y: e.clientY } : null));
  element.addEventListener('pointerup', e => {
    // Dragging looks around; only a click that stays put presses.
    if (!pressed || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 4) return;
    const dial = under(e);
    dial?.press?.();
    if (dial) show(e, dial);
  });
}
