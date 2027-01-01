/**
 * The controls fade away when nothing has touched them for a few seconds, and come back at once when the mouse
 * moves or a key that is not for flying is pressed. Until the first touch of mouse or keyboard they stay, so that
 * a newcomer sees where everything is.
 */
export const IDLE_MS = 5000;

/** Keys that fly the aircraft: holding one of them must not bring the controls back over the view. */
export const FLYING_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Space',
  'KeyZ', 'KeyX', 'KeyR', 'KeyF', 'KeyI', 'KeyK', 'KeyB', 'Digit9', 'Digit0', 'BracketLeft', 'BracketRight', 'KeyG', 'KeyN', 'KeyJ', 'KeyL']);

export interface Idle {
  /** Something touched the controls or the mouse moved: show them. */
  wake(now: number): void;
  /** A flying key: starts the clock if it has not started, but never brings the controls back. */
  arm(now: number): void;
  /** Whether they should be faded at this moment. */
  idle(now: number): boolean;
}

export function createIdle(after = IDLE_MS): Idle {
  let last: number | null = null;
  return {
    wake: now => void (last = now),
    arm: now => void (last ??= now),
    idle: now => last !== null && now - last >= after,
  };
}

export type UiMode = 'auto' | 'show' | 'idle' | 'hide';

/** The link's ui= word: show keeps the controls up, idle fades them, hide removes them; anything else is the usual fading. */
export const uiMode = (word: string | null): UiMode => (['show', 'idle', 'hide'] as const).find(m => m === word) ?? 'auto';

/** Wires the idle state to the page: body.idle is what the style sheet fades. */
export function watchIdle(mode: UiMode, body: HTMLElement = document.body) {
  if (mode === 'hide') return void body.classList.add('bare');
  if (mode === 'idle') return void body.classList.add('idle', 'idle-held');
  if (mode === 'show') return;
  const state = createIdle();
  const wake = () => { state.wake(performance.now()); body.classList.remove('idle'); };
  addEventListener('mousemove', wake, { passive: true });
  addEventListener('pointerdown', wake, { passive: true });
  addEventListener('wheel', wake, { passive: true });
  addEventListener('keydown', e => { if (!FLYING_KEYS.has(e.code) && !e.ctrlKey && !e.metaKey) wake(); });
  // The first touch of the keyboard while flying starts the clock too, without showing anything.
  addEventListener('keydown', e => { if (FLYING_KEYS.has(e.code)) state.arm(performance.now()); });
  setInterval(() => {
    const open = !!document.querySelector('#settings[open], #helpBox[open]') || !!document.querySelector('header :focus-visible, footer :focus-visible');
    if (!open && state.idle(performance.now())) body.classList.add('idle');
  }, 500);
}
