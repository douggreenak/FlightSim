import type { Modes } from '../sim/autopilot';
import { bearing3, wrap360 } from '../nav/geo';

/** The autopilot controls, for the 737 or the Cessna's KAP 140: each button holds the value in the box beside it. */
export function createMcp(box: HTMLElement, modes: Modes, now: () => { headingMag: number; altFt: number; ias: number }) {
  box.innerHTML = `<b></b>
    <span><button data-m="hdg">HDG</button> <input data-v="hdg" type="number" step="5" aria-label="Autopilot heading"></span>
    <span><button data-m="nav">VOR (NAV 1)</button> <button data-m="app">APP</button></span>
    <span><button data-m="alt">ALT</button> <input data-v="alt" type="number" step="500" min="0" max="41000" aria-label="Autopilot altitude"></span>
    <span><button data-m="spd">SPD</button> <input data-v="spd" type="number" step="5" min="120" max="340" aria-label="Autopilot speed"></span>
    <button data-m="off" title="Disconnect the autopilot">OFF</button>
    <span class="fma" role="status"></span>`;
  const button = (m: string) => box.querySelector<HTMLButtonElement>(`button[data-m=${m}]`)!;
  const input = (m: string) => box.querySelector<HTMLInputElement>(`input[data-v=${m}]`)!;
  const current = {
    hdg: () => Math.round(now().headingMag),
    alt: () => Math.round(now().altFt / 100) * 100,
    spd: () => Math.round(now().ias),
  };
  for (const m of ['hdg', 'alt', 'spd'] as const) {
    button(m).onclick = () => {
      if (modes[m] === null) {
        if (input(m).value === '') input(m).value = String(current[m]());
        modes[m] = +input(m).value;
        if (m === 'hdg') modes.nav = false;
      } else modes[m] = null;
      button(m).blur();
    };
    input(m).oninput = () => {
      if (modes[m] !== null && input(m).value !== '') modes[m] = m === 'hdg' ? wrap360(+input(m).value) : +input(m).value;
    };
  }
  button('nav').onclick = () => {
    modes.nav = !modes.nav;
    if (modes.nav) modes.hdg = null;
    button('nav').blur();
  };
  button('app').onclick = () => {
    // Heading stays on until the localizer is received.
    modes.app = !modes.app;
    button('app').blur();
  };

  button('off').onclick = () => {
    Object.assign(modes, { hdg: null, nav: false, app: false, alt: null, spd: null });
    button('off').blur();
  };

  return {
    /** The value set in a window, whether or not it is being held. */
    selected: (m: 'hdg' | 'alt' | 'spd') => (input(m).value === '' ? null : +input(m).value),
    /** Turns a window's knob, starting from what the aircraft is doing now. */
    turn(m: 'hdg' | 'alt' | 'spd', delta: number) {
      const was = input(m).value === '' ? current[m]() : +input(m).value;
      input(m).value = String(m === 'hdg' ? wrap360(was + delta) : Math.max(m === 'spd' ? 120 : 0, Math.min(m === 'spd' ? 340 : 41000, was + delta)));
      input(m).dispatchEvent(new Event('input'));
    },
    press: (m: 'hdg' | 'nav' | 'app' | 'alt' | 'spd') => button(m).click(),
    reset(jet: boolean) {
      box.hidden = false;
      box.querySelector('b')!.textContent = jet ? 'Autopilot' : 'KAP 140 autopilot';
      // The Cessna's flies no throttle.
      input('spd').parentElement!.hidden = !jet;
      for (const m of ['hdg', 'alt', 'spd']) input(m).value = '';
    },
    /** Keeps the lamps right when a mode is dropped by moving a control. */
    update(localizer: boolean) {
      const on = [modes.nav && 'VOR', modes.app && (localizer ? 'APP' : 'APP waiting: tune an ILS on NAV 1'), modes.hdg !== null && `HDG ${bearing3(modes.hdg)}`,
        modes.alt !== null && `ALT ${modes.alt}`, modes.spd !== null && `SPD ${modes.spd}`].filter(Boolean);
      const words = on.length ? `AP: ${on.join(' · ')}` : 'Autopilot off';
      const fma = box.querySelector('.fma')!;
      if (fma.textContent !== words) fma.textContent = words;
      button('hdg').ariaPressed = String(modes.hdg !== null);
      button('nav').ariaPressed = String(modes.nav);
      button('app').ariaPressed = String(modes.app);
      button('alt').ariaPressed = String(modes.alt !== null);
      button('spd').ariaPressed = String(modes.spd !== null);
    },
  };
}
