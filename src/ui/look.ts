const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** How far out the chase camera is after a zoom by this factor, or how wide the eye sees. */
export function zoomed(look: { distance: number; lens: number }, factor: number, outside: boolean) {
  if (outside) look.distance = clamp(look.distance * factor, 0.45, 8);
  else look.lens = clamp(look.lens * factor, 0.3, 1.15);
}

/** A way of looking: which way, and how wide. */
export interface Pose { yaw: number; pitch: number; lens: number }
export interface Look extends Pose {
  distance: number;
  /** Where the view is easing to, if it is: set by clicking a display. */
  glide?: Pose | null;
  /** How the view was before it went to a display, to go back to. */
  back?: Pose | null;
  /** The display it is on. */
  focus?: string | null;
}

/**
 * The glance that puts a point of the cockpit in the middle of the view, for an eye at
 * `eye` that naturally looks `down` radians, with the cockpit's nose along -z.
 */
export function facing(eye: [number, number, number], at: [number, number, number], down: number, lens: number): Pose {
  const dx = at[0] - eye[0], dy = at[1] - eye[1], dz = at[2] - eye[2];
  return { yaw: -Math.atan2(dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) + down, lens };
}

/** The glance that puts the middle of two points of the cockpit (two displays side by side) in the middle of the view. */
export function facingBoth(eye: [number, number, number], a: [number, number, number], b: [number, number, number], down: number, lens: number): Pose {
  return facing(eye, [0, 1, 2].map(k => (a[k] + b[k]) / 2) as [number, number, number], down, lens);
}

/** Looks at a display, or, if it is already the one in view, goes back to how things were. */
export function focusOn(look: Look, key: string, pose: Pose) {
  if (look.focus === key && look.back) {
    look.glide = look.back;
    look.back = look.focus = null;
    return;
  }
  look.back ??= { yaw: look.yaw, pitch: look.pitch, lens: look.lens };
  look.focus = key;
  look.glide = pose;
}

/** Takes the view out of any glide: the pilot has hold of it. */
export function release(look: Look) {
  look.glide = look.back = look.focus = null;
}

/** Eases the view toward where it is going. */
export function glide(look: Look, dt: number) {
  const to = look.glide;
  if (!to) return;
  const k = 1 - Math.exp(-dt * 7);
  look.yaw = wrap(look.yaw + wrap(to.yaw - look.yaw) * k);
  look.pitch += (to.pitch - look.pitch) * k;
  look.lens += (to.lens - look.lens) * k;
  if (Math.abs(wrap(to.yaw - look.yaw)) + Math.abs(to.pitch - look.pitch) + Math.abs(to.lens - look.lens) < 0.002) {
    Object.assign(look, to);
    look.glide = null;
  }
}

/** Looks straight ahead again, with the wide eye or the near camera. */
export function centred(look: Look & { distance: number }) {
  Object.assign(look, { yaw: 0, pitch: 0, distance: 1, lens: 1 });
  release(look);
}

/**
 * Drag the view to look around; the wheel or a pinch zooms; C or a double click
 * looks ahead again.
 */
export function createLook(element: HTMLElement, outside: () => boolean) {
  const look: Look = { yaw: 0, pitch: 0, distance: 1, lens: 1 };
  const centre = () => centred(look);
  const fingers = new Map<number, { x: number; y: number }>(), origin = new Map<number, { x: number; y: number }>();
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  element.addEventListener('pointerdown', e => {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    origin.set(e.pointerId, { x: e.clientX, y: e.clientY });
    element.setPointerCapture(e.pointerId);
  });
  element.addEventListener('pointermove', e => {
    const from = fingers.get(e.pointerId);
    if (!from) return;
    // A click that wobbles a little is still a click, and leaves the view gliding.
    const start = origin.get(e.pointerId) ?? from;
    if (fingers.size === 2 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) release(look);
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
  for (const type of ['pointerup', 'pointercancel'] as const) element.addEventListener(type, e => { fingers.delete(e.pointerId); origin.delete(e.pointerId); });
  element.addEventListener('dblclick', centre);
  // On the window, so that a dial under the pointer has had the wheel first.
  addEventListener('wheel', e => {
    if (e.target !== element || e.defaultPrevented) return;
    release(look);
    zoomed(look, Math.exp((e.deltaMode ? e.deltaY * 40 : e.deltaY) * 0.0012), outside());
  }, { passive: true });
  addEventListener('keydown', e => {
    if (e.code === 'KeyC' && !(e.target instanceof HTMLInputElement)) centre();
  });
  return look;
}
