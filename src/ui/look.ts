const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** How far out the chase camera is after a zoom by this factor, or how wide the eye sees. */
export function zoomed(look: { distance: number; lens: number }, factor: number, outside: boolean) {
  if (outside) look.distance = clamp(look.distance * factor, 0.45, 8);
  else look.lens = clamp(look.lens * factor, 0.3, 1.15);
}

/**
 * Drag the view to look around; the wheel or a pinch zooms; C or a double click
 * looks ahead again.
 */
export function createLook(element: HTMLElement, outside: () => boolean) {
  const look = { yaw: 0, pitch: 0, distance: 1, lens: 1 };
  const centre = () => Object.assign(look, { yaw: 0, pitch: 0, distance: 1, lens: 1 });
  const fingers = new Map<number, { x: number; y: number }>();
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  element.addEventListener('pointerdown', e => {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    element.setPointerCapture(e.pointerId);
  });
  element.addEventListener('pointermove', e => {
    const from = fingers.get(e.pointerId);
    if (!from) return;
    if (fingers.size === 2) {
      const before = spread();
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      zoomed(look, before / Math.max(1, spread()), outside());
      return;
    }
    // The world follows the pointer, as if dragging it round.
    look.yaw = wrap(look.yaw + (e.clientX - from.x) * 0.004);
    look.pitch = clamp(look.pitch + (e.clientY - from.y) * 0.004, -1, 1);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  for (const type of ['pointerup', 'pointercancel'] as const) element.addEventListener(type, e => fingers.delete(e.pointerId));
  element.addEventListener('dblclick', centre);
  // On the window, so that a dial under the pointer has had the wheel first.
  addEventListener('wheel', e => {
    if (e.target !== element || e.defaultPrevented) return;
    zoomed(look, Math.exp((e.deltaMode ? e.deltaY * 40 : e.deltaY) * 0.0012), outside());
  }, { passive: true });
  addEventListener('keydown', e => {
    if (e.code === 'KeyC' && !(e.target instanceof HTMLInputElement)) centre();
  });
  return look;
}
