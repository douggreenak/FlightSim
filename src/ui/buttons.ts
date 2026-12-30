export const ACTIONS = {
  brake: 'Brakes (hold)', trimDown: 'Trim nose down (hold)', trimUp: 'Trim nose up (hold)',
  flapsUp: 'Flaps up', flapsDown: 'Flaps down', gear: 'Landing gear', speedbrake: 'Speedbrake', reverse: 'Reverse thrust',
  obs1Down: 'OBS 1 −', obs1Up: 'OBS 1 +', obs2Down: 'OBS 2 −', obs2Up: 'OBS 2 +', view: 'Change view', pause: 'Pause',
} as const;
export type Action = keyof typeof ACTIONS;
export type ButtonMap = Partial<Record<Action, number>>;

/** Actions that act for as long as the button is down. */
export const HELD: Action[] = ['brake', 'trimDown', 'trimUp'];

/** Turns button states into actions: held ones every time, others once per press. */
export function createButtonReader() {
  let previous: boolean[] = [];
  return function read(map: ButtonMap, pressed: boolean[]): Set<Action> {
    const out = new Set<Action>();
    for (const [action, index] of Object.entries(map) as [Action, number][]) {
      if (pressed[index] && (HELD.includes(action) || !previous[index])) out.add(action);
    }
    previous = pressed;
    return out;
  };
}

/** The settings list: click Assign, then press the joystick button. */
export function createButtonSettings(box: HTMLElement, map: ButtonMap, save: () => void) {
  let waiting: Action | null = null;
  const rows = (Object.keys(ACTIONS) as Action[]).map(action => {
    const row = document.createElement('div');
    row.innerHTML = `<span>${ACTIONS[action]}</span> <button type="button"></button>`;
    const button = row.querySelector('button')!;
    const label = () => (button.textContent = waiting === action ? 'Press a button…' : map[action] === undefined ? 'Assign' : `Button ${map[action]! + 1}`);
    button.onclick = () => {
      // Clicking again clears it.
      if (waiting === action) {
        delete map[action];
        waiting = null;
        save();
      } else waiting = action;
      rows.forEach(r => r());
    };
    label();
    box.append(row);
    return label;
  });

  return {
    /** Returns true while it is using the joystick to assign a button. */
    capture(pressed: boolean[]): boolean {
      if (!waiting) return false;
      const index = pressed.indexOf(true);
      if (index >= 0) {
        map[waiting] = index;
        waiting = null;
        save();
        rows.forEach(r => r());
      }
      return true;
    },
  };
}
