/**
 * The controls sheet (H or ?): every key and mouse action, in four groups. One list feeds the sheet,
 * so that what it says is what the keys do; tests/bindings.test.ts checks that no key is listed twice.
 */
export type Group = 'Flight' | 'Aircraft' | 'Camera' | 'Radios';

export interface Binding {
  group: Group;
  /** Alternatives: any one of these does it. Each is one key cap, or several pressed together (joined with +). */
  keys: string[];
  text: string;
  /** Only shown for this kind of aircraft. */
  only?: 'jet' | 'piston';
  /** The KeyboardEvent.code values the entry stands for, for the duplicate check. */
  codes?: string[];
}

export const GROUPS: Group[] = ['Flight', 'Aircraft', 'Camera', 'Radios'];

export const BINDINGS: Binding[] = [
  { group: 'Flight', keys: ['←', '→'], text: 'Roll', codes: ['ArrowLeft', 'ArrowRight'] },
  { group: 'Flight', keys: ['↓', '↑'], text: 'Pitch: Down pulls the nose up, Up pushes it down', codes: ['ArrowDown', 'ArrowUp'] },
  { group: 'Flight', keys: ['Z', 'X'], text: 'Rudder left / right', codes: ['KeyZ', 'KeyX'] },
  { group: 'Flight', keys: ['R', 'PgUp'], text: 'More power', codes: ['KeyR', 'PageUp'] },
  { group: 'Flight', keys: ['F', 'PgDn'], text: 'Less power', codes: ['KeyF', 'PageDown'] },
  { group: 'Flight', keys: ['I', 'Home'], text: 'Pitch trim, nose down', codes: ['KeyI', 'Home'] },
  { group: 'Flight', keys: ['K', 'End'], text: 'Pitch trim, nose up', codes: ['KeyK', 'End'] },
  { group: 'Flight', keys: ['Space', 'B'], text: 'Brakes (the parking brake comes off with power)', codes: ['Space', 'KeyB'] },
  { group: 'Flight', keys: ['L'], text: 'Easy handling on or off: holds your heading and limits bank and pitch', codes: ['KeyL'] },
  { group: 'Flight', keys: ['P'], text: 'Pause', codes: ['KeyP'] },
  { group: 'Aircraft', keys: ['['], text: 'Flaps up', codes: ['BracketLeft'] },
  { group: 'Aircraft', keys: [']'], text: 'Flaps down', codes: ['BracketRight'] },
  { group: 'Aircraft', keys: ['G'], text: 'Landing gear', only: 'jet', codes: ['KeyG'] },
  { group: 'Aircraft', keys: ['N'], text: 'Speedbrake (the spoilers rise by themselves on landing)', only: 'jet', codes: ['KeyN'] },
  { group: 'Aircraft', keys: ['J'], text: 'Reverse thrust, after touchdown', only: 'jet', codes: ['KeyJ'] },
  { group: 'Aircraft', keys: ['U'], text: 'Autobrake selector: off, 1, 2, 3, max, RTO (pressing the brakes or advancing the thrust levers switches it off)', only: 'jet', codes: ['KeyU'] },
  { group: 'Aircraft', keys: ['9', '0'], text: 'Mixture leaner / richer', only: 'piston', codes: ['Digit9', 'Digit0'] },
  { group: 'Aircraft', keys: ['Enter'], text: 'Restart, after a crash', codes: ['Enter'] },
  { group: 'Camera', keys: ['V'], text: 'Change view: cockpit, panel, outside, fly-by', codes: ['KeyV'] },
  { group: 'Camera', keys: ['Q'], text: 'Look at the flight and navigation displays, and back', only: 'jet', codes: ['KeyQ'] },
  { group: 'Camera', keys: ['Drag'], text: 'Look around' },
  { group: 'Camera', keys: ['Wheel'], text: 'Zoom' },
  { group: 'Camera', keys: ['C', 'Double-click'], text: 'Look straight ahead', codes: ['KeyC'] },
  { group: 'Camera', keys: ['Y'], text: 'Replay the last five minutes, from outside', codes: ['KeyY'] },
  { group: 'Camera', keys: ['M'], text: 'Map on or off', codes: ['KeyM'] },
  { group: 'Radios', keys: [',', '.'], text: 'NAV 1 course (OBS) left / right', codes: ['Comma', 'Period'] },
  { group: 'Radios', keys: [';', "'"], text: 'NAV 2 course (OBS) left / right', codes: ['Semicolon', 'Quote'] },
  { group: 'Radios', keys: ['Shift'], text: 'With any of those: steps of 10°' },
  { group: 'Radios', keys: ['Wheel'], text: 'Over a dial in the cockpit: turn it' },
  { group: 'Radios', keys: ['Double-click'], text: 'On the map: move there' },
];

/** What the keys do that belong to no group: the sheet itself. */
export const SHEET_KEYS = ['H', '?'];

/** The entries for one aircraft, in groups. */
export function bindingsFor(jet: boolean): { group: Group; items: Binding[] }[] {
  return GROUPS.map(group => ({ group, items: BINDINGS.filter(b => b.group === group && (!b.only || (b.only === 'jet') === jet)) }));
}

/** A key that should not be taken from the flying keys by the sheet, or by anything else in the page, to close it. */
export const isModifierKey = (code: string) => /^(Shift|Control|Alt|Meta|CapsLock|OS)(Left|Right)?$/.test(code);

/** Draws the sheet's lists into `into`, replacing what was there. */
export function drawBindings(into: HTMLElement, jet: boolean) {
  into.replaceChildren(...bindingsFor(jet).map(({ group, items }) => {
    const section = document.createElement('section');
    const h = document.createElement('h3');
    h.textContent = group;
    section.append(h);
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'bind';
      const keys = document.createElement('span');
      keys.className = 'caps';
      item.keys.forEach((k, i) => {
        if (i) keys.append(' ');
        const cap = document.createElement('kbd');
        cap.textContent = k;
        keys.append(cap);
      });
      const text = document.createElement('span');
      text.textContent = item.text;
      row.append(keys, text);
      section.append(row);
    }
    return section;
  }));
}
