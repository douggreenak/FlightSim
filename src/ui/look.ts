/** Drag the view to look around; C or a double click looks ahead again. */
export function createLook(element: HTMLElement) {
  const look = { yaw: 0, pitch: 0 };
  const centre = () => { look.yaw = look.pitch = 0; };
  let from: { x: number; y: number } | null = null;
  element.addEventListener('pointerdown', e => {
    from = { x: e.clientX, y: e.clientY };
    element.setPointerCapture(e.pointerId);
  });
  element.addEventListener('pointermove', e => {
    if (!from) return;
    // The world follows the pointer, as if dragging it round.
    look.yaw = Math.max(-2.7, Math.min(2.7, look.yaw + (e.clientX - from.x) * 0.004));
    look.pitch = Math.max(-1, Math.min(1, look.pitch + (e.clientY - from.y) * 0.004));
    from = { x: e.clientX, y: e.clientY };
  });
  for (const type of ['pointerup', 'pointercancel'] as const) element.addEventListener(type, () => (from = null));
  element.addEventListener('dblclick', centre);
  addEventListener('keydown', e => {
    if (e.code === 'KeyC' && !(e.target instanceof HTMLInputElement)) centre();
  });
  return look;
}
