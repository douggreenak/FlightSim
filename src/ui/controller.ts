/**
 * Joysticks, yokes, throttle quadrants, pedals and gamepads: what each of their
 * sticks, levers and buttons does. Several can be used at once.
 */
import type { Controls } from '../sim/fdm';
import { calibrate, type Calibration } from '../sim/instruments';

/** `want` is the sign the simulator needs when the control is moved as the prompt asks. */
export const AXES = {
  aileron: { name: 'Roll (ailerons)', prompt: 'push the stick or yoke to the RIGHT', want: 1, lever: false },
  elevator: { name: 'Pitch (elevator)', prompt: 'PULL the stick or yoke back', want: -1, lever: false },
  rudder: { name: 'Rudder', prompt: 'push the RIGHT pedal, or twist or push right', want: 1, lever: false },
  throttle: { name: 'Throttle', prompt: 'move the throttle toward FULL POWER', want: 1, lever: true },
  brake: { name: 'Brake pedal or trigger', prompt: 'press the brake fully', want: 1, lever: true },
  brakeLeft: { name: 'Left toe brake', prompt: 'press the LEFT toe brake (the top of the left pedal) fully', want: 1, lever: true },
  brakeRight: { name: 'Right toe brake', prompt: 'press the RIGHT toe brake (the top of the right pedal) fully', want: 1, lever: true },
  mixture: { name: 'Mixture lever', prompt: 'move the mixture lever toward RICH', want: 1, lever: true },
  flaps: { name: 'Flap lever', prompt: 'move the flap lever toward FLAPS DOWN', want: 1, lever: true },
  speedbrake: { name: 'Speedbrake lever', prompt: 'move the speedbrake lever toward OUT', want: 1, lever: true },
} as const;
export type AxisName = keyof typeof AXES;
/** Pedals that rest anywhere and press down to brake: the single brake and the two toe brakes. */
export const isBrake = (name: AxisName) => name === 'brake' || name === 'brakeLeft' || name === 'brakeRight';

export const ACTIONS = {
  brake: 'Brakes (hold)', trimDown: 'Trim nose down (hold)', trimUp: 'Trim nose up (hold)',
  flapsUp: 'Flaps up', flapsDown: 'Flaps down', gear: 'Landing gear', speedbrake: 'Speedbrake', reverse: 'Reverse thrust',
  obs1Down: 'OBS 1 −', obs1Up: 'OBS 1 +', obs2Down: 'OBS 2 −', obs2Up: 'OBS 2 +', view: 'Change view', pause: 'Pause',
  throttleUp: 'More power (hold)', throttleDown: 'Less power (hold)', rudderLeft: 'Rudder left (hold)', rudderRight: 'Rudder right (hold)',
  mixtureUp: 'Mixture richer (hold)', mixtureDown: 'Mixture leaner (hold)',
  lookLeft: 'Look left (hold)', lookRight: 'Look right (hold)', lookUp: 'Look up (hold)', lookDown: 'Look down (hold)', lookAhead: 'Look ahead',
  map: 'Show or hide the map', replay: 'Replay', easy: 'Easy handling on or off',
} as const;
export type Action = keyof typeof ACTIONS;

/** Actions that act for as long as the button is down. */
export const HELD: Action[] = ['brake', 'trimDown', 'trimUp', 'throttleUp', 'throttleDown', 'rudderLeft', 'rudderRight',
  'mixtureUp', 'mixtureDown', 'lookLeft', 'lookRight', 'lookUp', 'lookDown'];

/** `pad` names the device; null means whichever is first. */
export interface AxisBinding { pad: string | null; axis?: number; button?: number; invert: boolean; rest?: number; calibration?: Calibration }
/** A button, or one position of a hat switch that reports itself as an axis. */
export interface ButtonBinding { pad: string | null; button?: number; axis?: number; value?: number }
export interface Config {
  axes: Partial<Record<AxisName, AxisBinding>>;
  buttons: Partial<Record<Action, ButtonBinding>>;
  /** Ignored travel round the centre, and how much gentler than straight the response is (1 to 2.5). */
  deadZone: number; curve: number;
}

/** What is read of a connected device. */
export interface Pad { id: string; axes: readonly number[]; buttons: readonly { pressed: boolean; value?: number }[] }

export const defaults = (): Config => ({
  axes: {
    aileron: { pad: null, axis: 0, invert: false },
    // A stick pulled back reads positive, and the elevator needs negative to raise the nose.
    elevator: { pad: null, axis: 1, invert: true },
    rudder: { pad: null, axis: 2, invert: false },
    throttle: { pad: null, axis: 3, invert: true },
  },
  buttons: {}, deadZone: 0.04, curve: 1,
});

/** The saved set-up, taking over what an earlier version saved. */
export function loadConfig(read: (key: string) => string | null): Config {
  const config = defaults();
  const parse = (key: string) => {
    try { return JSON.parse(read(key) ?? 'null'); } catch { return null; }
  };
  const saved = parse('controller');
  if (saved?.axes && saved?.buttons) return { ...config, ...saved };
  for (const [name, old] of Object.entries(parse('axes') ?? {}) as [AxisName, { axis: number; invert: boolean; calibration?: Calibration }][]) {
    // The elevator used to be the wrong way round unless reversed by hand.
    config.axes[name] = { pad: null, ...old, invert: name === 'elevator' ? !old.invert : old.invert };
  }
  for (const [action, button] of Object.entries(parse('buttons') ?? {}) as [Action, number][]) config.buttons[action] = { pad: null, button };
  return config;
}

const find = (pads: readonly Pad[], id: string | null) => (id === null ? pads[0] : pads.find(p => p.id === id));
const clamp = (v: number, low = -1, high = 1) => Math.max(low, Math.min(high, v));

/** Where a control is: -1 to 1 for a stick, 0 to 1 for a lever. Null if its device is not there. */
export function readAxis(name: AxisName, config: Config, pads: readonly Pad[]): number | null {
  const bound = config.axes[name], pad = bound && find(pads, bound.pad);
  if (!bound || !pad) return null;
  // An analogue trigger is a button with a travel.
  if (bound.button !== undefined) return pad.buttons[bound.button]?.value ?? null;
  const raw = pad.axes[bound.axis!];
  if (raw === undefined) return null;
  if (isBrake(name)) {
    const full = bound.invert ? -1 : 1, rest = bound.rest ?? -full;
    return clamp((raw - rest) / (full - rest || 1), 0, 1);
  }
  let v = calibrate(raw, bound.calibration);
  if (bound.invert) v = -v;
  if (AXES[name].lever) return clamp((v + 1) / 2, 0, 1);
  const travel = Math.max(0, Math.abs(v) - config.deadZone) / (1 - config.deadZone);
  return Math.sign(v) * Math.min(1, travel) ** config.curve;
}

/** Puts the sticks and levers into the aircraft's controls. */
export function createAxisReader(config: Config) {
  const last: Partial<Record<AxisName, number>> = {};
  return function apply(c: Controls, pads: readonly Pad[], notches: number) {
    for (const name of Object.keys(AXES) as AxisName[]) {
      const v = readAxis(name, config, pads);
      if (v === null) continue;
      if (name === 'brake') {
        if (v > 0.05) c.brake = Math.max(c.brake, v);
      } else if (name === 'brakeLeft' || name === 'brakeRight') {
        // Each toe brake works its own wheel: pressing one alone turns the aircraft that way.
        if (v > 0.05) c[name] = Math.max(c[name] ?? 0, v);
      } else if (AXES[name].lever) {
        // A lever takes over only once it moves, so that keys and clicks still work.
        const before = last[name];
        if (before === undefined) last[name] = v;
        else if (Math.abs(v - before) > 0.005) {
          c[name] = name === 'flaps' ? Math.round(v * notches) / notches : v;
          last[name] = v;
        }
      } else {
        // A centred stick leaves the keys in charge, after letting go once.
        if (v !== 0 || last[name]) c[name] = v;
        last[name] = v === 0 ? 0 : 1;
      }
    }
  };
}

/** Which actions have their button or hat position held. */
export function heldActions(config: Config, pads: readonly Pad[]): Set<Action> {
  const out = new Set<Action>();
  for (const [action, bound] of Object.entries(config.buttons) as [Action, ButtonBinding][]) {
    const pad = find(pads, bound.pad);
    const down = bound.button !== undefined ? pad?.buttons[bound.button]?.pressed : Math.abs((pad?.axes[bound.axis!] ?? 9) - bound.value!) < 0.1;
    if (down) out.add(action);
  }
  return out;
}

/** Turns held buttons into actions: held ones every time, others once per press. */
export function createButtonReader() {
  let previous = new Set<Action>();
  return function read(down: Set<Action>): Set<Action> {
    const out = new Set([...down].filter(a => HELD.includes(a) || !previous.has(a)));
    previous = down;
    return out;
  };
}

/** What has been moved since `base` was taken, to bind to a stick or lever. */
export function movedAxis(name: AxisName, base: readonly Pad[], pads: readonly Pad[]): AxisBinding | null {
  let best: AxisBinding | null = null, most = 0.5;
  for (const pad of pads) {
    const was = base.find(p => p.id === pad.id);
    if (!was) continue;
    pad.axes.forEach((v, axis) => {
      const delta = v - was.axes[axis];
      if (Math.abs(delta) <= most) return;
      most = Math.abs(delta);
      best = { pad: pad.id, axis, invert: Math.sign(delta) !== AXES[name].want, ...(isBrake(name) && { rest: was.axes[axis] }) };
    });
    // Triggers, for the things that only go one way.
    if (AXES[name].lever) pad.buttons.forEach((b, button) => {
      const delta = (b.value ?? 0) - (was.buttons[button]?.value ?? 0);
      if (delta > most) [most, best] = [delta, { pad: pad.id, button, invert: false }];
    });
  }
  return best;
}

/** A button pressed since `base`, or a hat moved. Axes already flying the aircraft are passed over. */
export function pressedInput(base: readonly Pad[], pads: readonly Pad[], config: Config): ButtonBinding | null {
  for (const pad of pads) {
    const was = base.find(p => p.id === pad.id);
    if (!was) continue;
    const button = pad.buttons.findIndex((b, i) => b.pressed && !was.buttons[i]?.pressed);
    if (button >= 0) return { pad: pad.id, button };
    const flying = Object.values(config.axes).filter(a => find(pads, a.pad) === pad).map(a => a.axis);
    const axis = pad.axes.findIndex((v, i) => !flying.includes(i) && Math.abs(v) <= 1.05 && Math.abs(v - was.axes[i]) > 0.5);
    if (axis >= 0) return { pad: pad.id, axis, value: pad.axes[axis] };
  }
  return null;
}

/** Gives an input to one thing only, taking it from whatever had it. */
export function assign(config: Config, to: { axis: AxisName; binding: AxisBinding } | { action: Action; binding: ButtonBinding }) {
  const same = (a: AxisBinding | ButtonBinding, b: AxisBinding | ButtonBinding) =>
    (a.pad === b.pad || a.pad === null || b.pad === null) && a.button === b.button && a.axis === b.axis
    && (a as ButtonBinding).value === (b as ButtonBinding).value;
  if ('axis' in to) {
    for (const [name, bound] of Object.entries(config.axes) as [AxisName, AxisBinding][]) if (same(bound, to.binding)) delete config.axes[name];
    config.axes[to.axis] = to.binding;
  } else {
    for (const [action, bound] of Object.entries(config.buttons) as [Action, ButtonBinding][]) if (same(bound, to.binding)) delete config.buttons[action];
    config.buttons[to.action] = to.binding;
  }
}

export function describe(bound: AxisBinding | ButtonBinding | undefined): string {
  if (!bound) return 'Not set';
  if (bound.button !== undefined) return `Button ${bound.button + 1}`;
  return (bound as ButtonBinding).value !== undefined ? `Hat ${bound.axis! + 1} (${(bound as ButtonBinding).value!.toFixed(1)})` : `Axis ${bound.axis! + 1}`;
}

/** The buttons offered by the step-by-step set-up; the rest can be set one at a time. */
const GUIDED_ACTIONS: Action[] = ['brake', 'trimDown', 'trimUp', 'flapsUp', 'flapsDown', 'gear', 'speedbrake', 'reverse', 'view', 'lookAhead', 'pause'];

type Step = { axis: AxisName } | { action: Action };

/** The controller screen: move or press the thing you want, and it is set. */
export function createControllerSettings(box: HTMLDialogElement, config: Config, save: () => void, connected: () => Pad[]) {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    Object.assign(element, props);
    element.append(...children);
    return element;
  };
  const button = (text: string, onclick: () => void) => make('button', { type: 'button', textContent: text, onclick });
  /** A copy, since a browser changes the very object it handed out. */
  const snapshot = (pads: Pad[]): Pad[] => pads.map(p => ({ id: p.id, axes: [...p.axes], buttons: p.buttons.map(b => ({ pressed: b.pressed, value: b.value })) }));

  let waiting: Step | null = null, queue: Step[] = [];
  /** The inputs as they were when the question was asked; null until everything is still. */
  let base: Pad[] | null = null, previous: Pad[] = [], still = 0;
  let calibrating: Map<string, { min: number; max: number }> | null = null;
  let timer = 0;

  const status = make('p', { className: 'pad-status' });
  const prompt = make('p', { className: 'pad-prompt', hidden: true });
  const promptText = make('span');
  prompt.append(promptText, button('Skip', () => ask(queue.shift() ?? null)), button('Stop', () => { queue = []; ask(null); }));
  const guided = button('Set up step by step', () => {
    queue = [...(Object.keys(AXES) as AxisName[]).map(axis => ({ axis })), ...GUIDED_ACTIONS.map(action => ({ action }))];
    ask(queue.shift()!);
  });

  const axisRows = (Object.keys(AXES) as AxisName[]).map(name => {
    const meter = make('i'), value = make('span'), reverse = make('input', { type: 'checkbox', ariaLabel: `${AXES[name].name} reversed` });
    reverse.onchange = () => { config.axes[name]!.invert = reverse.checked; save(); };
    const set = button('Set', () => { queue = []; ask(isWaiting({ axis: name }) ? null : { axis: name }); });
    set.dataset.axis = name;
    const clear = button('✕', () => { delete config.axes[name]; save(); paint(); });
    clear.ariaLabel = `Clear ${AXES[name].name}`;
    const row = make('div', { className: 'pad-row' }, make('b', { textContent: AXES[name].name }), make('span', { className: 'pad-meter' }, meter), value, set,
      make('label', {}, reverse, ' reversed'), clear);
    return { name, row, meter, value, reverse, set };
  });
  const actionRows = (Object.keys(ACTIONS) as Action[]).map(action => {
    const set = button('', () => { queue = []; ask(isWaiting({ action }) ? null : { action }); });
    set.dataset.action = action;
    const clear = button('✕', () => { delete config.buttons[action]; save(); paint(); });
    clear.ariaLabel = `Clear ${ACTIONS[action]}`;
    const row = make('div', { className: 'pad-row' }, make('b', { textContent: ACTIONS[action] }), set, clear);
    return { action, row, set };
  });

  const slider = (label: string, key: 'deadZone' | 'curve', min: number, max: number) => {
    const input = make('input', { type: 'range', min: String(min), max: String(max), step: '0.01', ariaLabel: label });
    input.oninput = () => { config[key] = +input.value; save(); };
    return { input, key, row: make('label', { className: 'pad-row' }, make('b', { textContent: label }), input) };
  };
  const sliders = [slider('Dead zone at centre', 'deadZone', 0, 0.3), slider('Softer near centre', 'curve', 1, 2.5)];

  const calibrateButton = button('Calibrate', () => {
    if (!calibrating) {
      if (!connected().length) return void (calibrateButton.textContent = 'No controller found. Press a button on it, then try again');
      calibrating = new Map();
      calibrateButton.textContent = 'Move everything to its limits, let go, then press here';
      return;
    }
    const pads = connected();
    for (const [name, bound] of Object.entries(config.axes) as [AxisName, AxisBinding][]) {
      const pad = find(pads, bound.pad), seen = bound.axis === undefined ? undefined : calibrating.get(`${pad?.id} ${bound.axis}`);
      // Only what was moved; a lever has no centre of its own.
      if (pad && seen && seen.max - seen.min > 0.5 && !isBrake(name)) {
        bound.calibration = { ...seen, centre: AXES[name].lever ? (seen.min + seen.max) / 2 : pad.axes[bound.axis!] };
      }
    }
    calibrating = null;
    calibrateButton.textContent = 'Calibrated. Press to redo';
    save();
  });
  calibrateButton.id = 'calibrate';

  const reset = button('Back to the standard set-up', () => {
    Object.assign(config, defaults());
    save();
    paint();
  });

  box.append(
    make('form', { method: 'dialog', className: 'closer' }, make('button', { textContent: '✕', ariaLabel: 'Close controller settings' })),
    make('h2', { textContent: 'Controller' }), status,
    make('p', {}, 'Press ', make('b', { textContent: 'Set' }), ', then move the stick or lever, or press the button, that you want. Lines light up as you use them, so you can check.'),
    guided, prompt,
    make('h3', { textContent: 'Sticks and levers' }), ...axisRows.map(r => r.row),
    ...sliders.map(s => s.row), make('p', {}, calibrateButton, ' ', reset),
    make('h3', { textContent: 'Buttons and hat switches' }), ...actionRows.map(r => r.row),
    make('form', { method: 'dialog' }, make('button', { textContent: 'Done' })),
  );

  const isWaiting = (step: Step) => !!waiting && ('axis' in step ? 'axis' in waiting && waiting.axis === step.axis : 'action' in waiting && waiting.action === step.action);

  function ask(step: Step | null) {
    waiting = step;
    base = null;
    still = 0;
    paint();
    if (step) ('axis' in step ? axisRows.find(r => r.name === step.axis)! : actionRows.find(r => r.action === step.action)!).row.scrollIntoView?.({ block: 'nearest' });
  }

  function paint() {
    prompt.hidden = !waiting;
    if (waiting) {
      promptText.textContent = 'axis' in waiting
        ? `${AXES[waiting.axis].name}: ${AXES[waiting.axis].prompt}. `
        : `${ACTIONS[waiting.action]}: press the button, or move the hat, that you want. `;
    }
    for (const { name, reverse, set } of axisRows) {
      const bound = config.axes[name];
      set.textContent = isWaiting({ axis: name }) ? 'Move it now…' : `${bound ? describe(bound) : 'Set'}`;
      reverse.checked = !!bound?.invert;
      reverse.disabled = !bound || bound.button !== undefined;
    }
    for (const { action, set } of actionRows) set.textContent = isWaiting({ action }) ? 'Press it now…' : config.buttons[action] ? describe(config.buttons[action]) : 'Set';
    for (const { input, key } of sliders) input.value = String(config[key]);
  }

  function tick() {
    const pads = connected();
    status.textContent = pads.length ? `Connected: ${pads.map(p => p.id).join(' · ')}` : 'No controller found. Plug it in, then press any button on it.';
    if (calibrating) {
      for (const pad of pads) pad.axes.forEach((v, i) => {
        const key = `${pad.id} ${i}`, seen = calibrating!.get(key) ?? { min: v, max: v };
        calibrating!.set(key, { min: Math.min(seen.min, v), max: Math.max(seen.max, v) });
      });
    }
    if (waiting && !base) {
      // Wait for the last answer to be let go of before listening for the next.
      const quiet = pads.length && pads.every(p => p.buttons.every(b => !b.pressed)
        && p.axes.every((v, i) => Math.abs(v - (previous.find(q => q.id === p.id)?.axes[i] ?? 99)) < 0.05));
      still = quiet ? still + 1 : 0;
      if (still >= 4) base = snapshot(pads);
    } else if (waiting && base) {
      // A device that only now woke up is listened to from here.
      for (const pad of snapshot(pads)) if (!base.some(p => p.id === pad.id)) base.push(pad);
      const binding = 'axis' in waiting ? movedAxis(waiting.axis, base, pads) : pressedInput(base, pads, config);
      if (binding) {
        assign(config, 'axis' in waiting ? { axis: waiting.axis, binding: binding as AxisBinding } : { action: waiting.action, binding });
        save();
        ask(queue.shift() ?? null);
      }
    }
    previous = snapshot(pads);
    // Show what is being used.
    for (const { name, meter, value, row } of axisRows) {
      const v = readAxis(name, config, pads), lever = AXES[name].lever;
      meter.style.left = `${v === null ? 50 : lever ? 0 : 50 + Math.min(0, v) * 50}%`;
      meter.style.width = `${v === null ? 0 : lever ? v * 100 : Math.abs(v) * 50}%`;
      value.textContent = v === null ? '' : `${Math.round(v * 100)}%`;
      row.classList.toggle('live', v !== null && !lever && Math.abs(v) > 0.05);
    }
    const down = heldActions(config, pads);
    for (const { action, row } of actionRows) row.classList.toggle('live', down.has(action));
  }

  return {
    open() {
      box.showModal();
      box.scrollTop = 0;
      paint();
      tick();
      timer = window.setInterval(tick, 50);
      box.addEventListener('close', () => {
        clearInterval(timer);
        queue = [];
        waiting = null;
        calibrating = null;
        calibrateButton.textContent = 'Calibrate';
      }, { once: true });
    },
  };
}
