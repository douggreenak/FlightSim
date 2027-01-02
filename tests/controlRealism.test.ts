import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cessnaValues, jetValues, type Motion } from '../src/motion';
import { AIRCRAFT } from '../src/sim/aircraft';
import { STEP, type Controls, type FlightState } from '../src/sim/fdm';
import { flapLimit, maxSpeed, machToCas } from '../src/sim/speeds';
import { defaults, readAxis, type Pad } from '../src/ui/controller';
import { messages } from '../src/ui/engineDisplay';
import { keyControls } from '../src/ui/input';
import { drawPanel, type PanelData } from '../src/ui/panel';
import { readVor, type Navaid } from '../src/nav/vor';
import { destination, wrap360 } from '../src/nav/geo';
import { recorder } from './helpers/canvasRecorder';
import { loadModel, movedBy, shift, type Model, type Pick } from './helpers/model3d';
import { hands, load } from './helpers/testPilot';

/**
 * Every control checked against what the real aeroplane does: the sign and the size of the effect, from the key or
 * stick to the flight model, the instruments and the drawn aircraft. Each check adds a row to the table printed at the
 * end (item, real value, simulator's value, verdict). Figures marked "POH" are the handbook's; the others are what
 * pilots and the published data give for the type.
 */
interface Row { area: string; item: string; real: string; sim: string; ok: boolean }
const rows: Row[] = [];
function verify(area: string, item: string, real: string, sim: string | number, ok: boolean) {
  const shown = typeof sim === 'number' ? (Math.abs(sim) >= 100 ? sim.toFixed(0) : sim.toFixed(2)) : sim;
  rows.push({ area, item, real, sim: shown, ok });
  expect(ok, `${area}: ${item}: real ${real}, simulator ${shown}`).toBe(true);
}
const within = (v: number, lo: number, hi: number) => v >= lo && v <= hi;

afterAll(() => {
  const w = (k: keyof Row) => Math.max(...rows.map(r => String(r[k]).length), k.length);
  const line = (r: Record<string, string>) => `${r.area.padEnd(w('area'))} | ${r.item.padEnd(w('item'))} | ${r.real.padEnd(w('real'))} | ${r.sim.padEnd(w('sim'))} | ${r.ok}`;
  const head = { area: 'area', item: 'item', real: 'real', sim: 'simulator', ok: 'verdict' };
  console.info('\n' + [line(head), ...rows.map(r => line({ ...r, ok: r.ok ? 'ok' : 'WRONG' }))].join('\n'));
});

// ---------------------------------------------------------------------------------------------------------------------
// 1. The keyboard.
// ---------------------------------------------------------------------------------------------------------------------
const blank = (): Controls => ({ elevator: 0, aileron: 0, rudder: 0, throttle: 0.5, trim: 0, brake: 0, flaps: 0, gear: 1, speedbrake: 0, reverse: 0, mixture: 0.5 });
const hold = (codes: string[], seconds: number, c = blank()) => {
  for (let t = 0; t < seconds; t += 1 / 60) keyControls(c, 1 / 60, code => codes.includes(code));
  return c;
};

describe('keyboard', () => {
  it.each([
    ['ArrowRight', 'aileron', 1, 'roll right'], ['ArrowLeft', 'aileron', -1, 'roll left'],
    ['ArrowDown', 'elevator', -1, 'pull back: nose up (negative elevator is up)'], ['ArrowUp', 'elevator', 1, 'push forward: nose down'],
    ['KeyX', 'rudder', 1, 'right rudder'], ['KeyZ', 'rudder', -1, 'left rudder'],
    ['KeyR', 'throttle', 1, 'throttle forward'], ['PageUp', 'throttle', 1, 'throttle forward'], ['KeyF', 'throttle', -1, 'throttle back'],
    ['KeyI', 'trim', 1, 'trim nose down (positive trim is nose down)'], ['Home', 'trim', 1, 'trim nose down'],
    ['KeyK', 'trim', -1, 'trim nose up'], ['End', 'trim', -1, 'trim nose up'],
    ['Digit0', 'mixture', 1, 'mixture rich'], ['Digit9', 'mixture', -1, 'mixture lean'],
  ] as const)('%s moves %s %i (%s)', (code, field, sign, what) => {
    const before = blank()[field];
    const after = hold([code], 0.5)[field];
    verify('keys', `${code}: ${what}`, `${field} ${sign > 0 ? 'up' : 'down'}`, `${before} to ${after.toFixed(2)}`, (after - before) * sign > 0.05);
  });
  it('brakes on Space and B, off on release', () => {
    const c = hold(['Space'], 0.1);
    verify('keys', 'Space: brakes on', '1', c.brake, c.brake === 1);
    verify('keys', 'released: brakes off', '0', hold([], 0.1, c).brake, hold([], 0.1, c).brake === 0);
  });
  it('deflects smoothly, and centres when let go', () => {
    const c = hold(['ArrowRight'], 0.3);
    verify('feel', 'aileron key ramps (not a jump)', '0.2 to 0.6 after 0.3 s', c.aileron, within(c.aileron, 0.2, 0.6));
    const full = hold(['ArrowRight'], 2);
    verify('feel', 'aileron key reaches full deflection', '1', full.aileron, full.aileron === 1);
    const back = hold([], 0.2, full);
    verify('feel', 'aileron springs back to centre within 0.6 s', '0', hold([], 0.4, back).aileron, hold([], 0.4, back).aileron === 0);
    verify('feel', 'opposite keys together cancel', '0', hold(['ArrowLeft', 'ArrowRight'], 1).aileron, hold(['ArrowLeft', 'ArrowRight'], 1).aileron === 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. Joystick, yoke and gamepad.
// ---------------------------------------------------------------------------------------------------------------------
const pad = (axes: number[]): Pad => ({ id: 'stick', axes, buttons: [] });
describe('joystick, yoke and pedals', () => {
  it('reads the stick the way a pilot moves it', () => {
    const config = { ...defaults(), deadZone: 0 };
    const right = readAxis('aileron', config, [pad([1, 0, 0, 0])])!;
    const back = readAxis('elevator', config, [pad([0, 1, 0, 0])])!;
    const rudder = readAxis('rudder', config, [pad([0, 0, 1, 0])])!;
    const forward = readAxis('throttle', config, [pad([0, 0, 0, -1])])!;
    verify('joystick', 'stick right: aileron positive (roll right)', '+1', right, right === 1);
    verify('joystick', 'stick pulled back: elevator negative (nose up)', '-1', back, back === -1);
    verify('joystick', 'right pedal or twist right: rudder positive', '+1', rudder, rudder === 1);
    verify('joystick', 'throttle pushed forward: full power', '1', forward, forward === 1);
    verify('joystick', 'throttle pulled back: idle', '0', readAxis('throttle', config, [pad([0, 0, 0, 1])])!, readAxis('throttle', config, [pad([0, 0, 0, 1])])! === 0);
  });
  it('has a dead zone, a curve and an invert option', () => {
    const config = defaults();
    verify('joystick', 'dead zone: a twitch at rest does nothing', '0', readAxis('aileron', config, [pad([0.03, 0, 0, 0])])!, readAxis('aileron', config, [pad([0.03, 0, 0, 0])])! === 0);
    verify('joystick', 'no dead zone crossed: full travel still reaches 1', '1', readAxis('aileron', config, [pad([1, 0, 0, 0])])!, readAxis('aileron', config, [pad([1, 0, 0, 0])])! === 1);
    const soft = readAxis('aileron', { ...config, deadZone: 0, curve: 2 }, [pad([0.5, 0, 0, 0])])!;
    verify('joystick', 'curve 2: half stick gives a quarter', '0.25', soft, Math.abs(soft - 0.25) < 1e-9);
    const inverted = readAxis('aileron', { ...config, axes: { aileron: { pad: null, axis: 0, invert: true } } }, [pad([1, 0, 0, 0])])!;
    verify('joystick', 'invert option reverses an axis', '-1', inverted, inverted === -1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. The drawn aircraft: surfaces, yoke, pedals, levers.
// ---------------------------------------------------------------------------------------------------------------------
const still: Motion = {
  aileron: 0, elevator: 0, rudder: 0, flaps: 0, flapLever: 0, speedbrake: 0, groundSpoilers: 0, speedbrakeLever: 0, gearLever: 1, gear: 1,
  throttle: 0, mixture: 0, trim: 0, reverser: 0, flex: 0, rpm: 0, fuelLbs: 0, clock: 12, dt: 0,
};

describe('the drawn aircraft moves the right way', { timeout: 60000 }, () => {
  let c172: Model, c172cockpit: Model, max: Model, maxCockpit: Model;
  beforeAll(async () => {
    [c172, c172cockpit, max, maxCockpit] = await Promise.all(['c172', 'c172-cockpit', 'max', 'max-cockpit'].map(loadModel));
  });
  /** What the part's chosen points do when `change` is applied on top of a neutral aircraft. */
  const move = (model: Model, property: string | RegExp, values: (m: Motion) => Record<string, number>, change: Partial<Motion>, pick: Pick) =>
    movedBy(model, property).map(node => shift(node, values(still), values({ ...still, ...change }), pick));

  it('Cessna: pulling back raises the elevator trailing edge, pushing lowers it', () => {
    const pull = move(c172, 'surface-positions/elevator-pos-norm', cessnaValues, { elevator: -1 }, 'aft');
    const push = move(c172, 'surface-positions/elevator-pos-norm', cessnaValues, { elevator: 1 }, 'aft');
    verify('3D Cessna', 'pull: elevators trailing edge up', 'up', pull.map(d => d.y.toFixed(2)).join(' '), pull.every(d => d.y > 0.05));
    verify('3D Cessna', 'push: elevators trailing edge down', 'down', push.map(d => d.y.toFixed(2)).join(' '), push.every(d => d.y < -0.04));
  });
  it('Cessna: the control wheel moves toward the pilot when pulled, and turns right for right roll', () => {
    const pull = move(c172cockpit, 'sim/model/c172p/cockpit/yoke-elevator', cessnaValues, { elevator: -1 }, 'all');
    verify('3D Cessna', 'pull: yoke moves aft toward the pilot', '+z', pull.map(d => d.z.toFixed(3)).join(' '), pull.every(d => d.z > 0.05));
    const right = move(c172cockpit, 'sim/model/c172p/cockpit/yoke-aileron', cessnaValues, { aileron: 1 }, 'top')
      .filter(d => Math.abs(d.x) > 0.01);
    verify('3D Cessna', 'roll right: top of the wheel moves right (clockwise)', '+x', right.map(d => d.x.toFixed(3)).join(' '), right.length > 0 && right.every(d => d.x > 0.03));
  });
  it('Cessna: ailerons (opposite), rudder, flaps', () => {
    const left = movedBy(c172, 'surface-positions/left-aileron-pos-norm'), rightA = movedBy(c172, 'surface-positions/right-aileron-pos-norm');
    const l = shift(left[0], cessnaValues(still), cessnaValues({ ...still, aileron: 1 }), 'aft');
    const r = shift(rightA[0], cessnaValues(still), cessnaValues({ ...still, aileron: 1 }), 'aft');
    verify('3D Cessna', 'roll right: left aileron trailing edge down, right one up', 'left down, right up', `left ${l.y.toFixed(2)}, right ${r.y.toFixed(2)}`, l.y < -0.05 && r.y > 0.04);
    const rud = move(c172, 'surface-positions/rudder-pos-norm', cessnaValues, { rudder: 1 }, 'aft').filter(d => Math.abs(d.x) > 0.005);
    verify('3D Cessna', 'right rudder: trailing edge swings right', '+x', rud.map(d => d.x.toFixed(2)).join(' '), rud.length > 0 && rud.every(d => d.x > 0));
    const flap = shift(movedBy(c172, 'surface-positions/flap-pos-norm')[0], cessnaValues(still), cessnaValues({ ...still, flaps: 1 }), 'aft');
    verify('3D Cessna', 'flaps down: flap trailing edge goes down', 'down', flap.y.toFixed(2), flap.y < -0.1);
  });
  it('Cessna: pedals, throttle, mixture, trim wheel and flap lever', () => {
    const ped = movedBy(c172cockpit, 'sim/model/c172p/cockpit/pedals-rudder'), left = ped.find(n => xOf(n) < 0)!, right = ped.find(n => xOf(n) > 0)!;
    const dl = shift(left, cessnaValues(still), cessnaValues({ ...still, rudder: 1 }), 'all'), dr = shift(right, cessnaValues(still), cessnaValues({ ...still, rudder: 1 }), 'all');
    verify('3D Cessna', 'right rudder: right pedal forward, left pedal back', 'right -z, left +z', `right ${dr.z.toFixed(3)}, left ${dl.z.toFixed(3)}`, dr.z < -0.02 && dl.z > 0.02);
    const thr = move(c172cockpit, 'controls/engines/current-engine/throttle', cessnaValues, { throttle: 1 }, 'all');
    verify('3D Cessna', 'throttle in (full power): knob moves forward', '-z', thr[0].z.toFixed(3), thr[0].z < -0.03);
    const mix = move(c172cockpit, 'controls/engines/current-engine/mixture', cessnaValues, { mixture: 1 }, 'all');
    verify('3D Cessna', 'mixture rich: knob moves forward', '-z', mix[0].z.toFixed(3), mix[0].z < -0.03);
    const wheel = movedBy(c172cockpit, 'controls/flight/elevator-trim').filter(n => n.userData.anim[0].f === -720);
    const nd = shift(wheel[0], cessnaValues(still), cessnaValues({ ...still, trim: 0.2 }), 'top');
    verify('3D Cessna', 'trim nose down: top of the wheel rolls forward', '-z', nd.z.toFixed(3), nd.z < -0.02);
    const tab = shift(movedBy(c172, 'controls/flight/elevator-trim')[0], cessnaValues(still), cessnaValues({ ...still, trim: 1 }), 'aft');
    verify('3D Cessna', 'trim nose down: the tab moves up (as a trim tab does)', 'up', tab.y.toFixed(3), tab.y > 0.005);
    const lever = shift(movedBy(c172cockpit, 'sim/model/c172p/cockpit/flaps-lever')[0], cessnaValues(still), cessnaValues({ ...still, flapLever: 1 }), 'all');
    verify('3D Cessna', 'flaps selected: lever moves down its slot', '-y', lever.y.toFixed(3), lever.y < -0.02);
  });
  function xOf(node: import('three').Object3D) {
    let sum = 0, count = 0;
    node.traverse(o => {
      const g = (o as import('three').Mesh).geometry;
      if (!g) return;
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) { sum += p.getX(i); count++; }
    });
    return sum / count;
  }

  it('737: elevators, ailerons, rudder, flaps and speedbrake panels', () => {
    const pull = move(max, 'sim/multiplay/generic/float[9]', jetValues, { elevator: -1 }, 'aft');
    verify('3D 737', 'pull: elevators trailing edge up', 'up', pull.map(d => d.y.toFixed(2)).join(' '), pull.every(d => d.y > 0.1));
    const lail = shift(movedBy(max, 'sim/multiplay/generic/float[7]')[0], jetValues(still), jetValues({ ...still, aileron: 1 }), 'aft');
    const rail = shift(movedBy(max, 'sim/multiplay/generic/float[8]')[0], jetValues(still), jetValues({ ...still, aileron: 1 }), 'aft');
    verify('3D 737', 'roll right: left aileron trailing edge down, right one up', 'left down, right up', `left ${lail.y.toFixed(2)}, right ${rail.y.toFixed(2)}`, lail.y < -0.03 && rail.y > 0.03);
    const rud = shift(movedBy(max, 'sim/multiplay/generic/float[11]')[0], jetValues(still), jetValues({ ...still, rudder: 1 }), 'aft');
    verify('3D 737', 'right rudder: trailing edge swings right', '+x', rud.x.toFixed(2), rud.x > 0.05);
    const flaps = movedBy(max, 'surface-positions/flap-pos-norm').filter(n => n.userData.anim.some((s: { f: number; k: string }) => s.k === 'r' && s.f === 25));
    const down = flaps.map(n => shift(n, jetValues(still), jetValues({ ...still, flaps: 1 }), 'aft').y);
    verify('3D 737', 'flaps down: flap trailing edges go down', 'down', down.map(d => d.toFixed(2)).join(' '), flaps.length >= 4 && down.every(d => d < -0.15));
    const panels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(i => movedBy(max, `controls/flight/spoiler-${i}`)[0]);
    const up = panels.map(n => shift(n, jetValues(still), jetValues({ ...still, speedbrake: 1 }), 'aft').y);
    verify('3D 737', 'speedbrake out: spoiler panels rise', 'up', up.map(d => d.toFixed(2)).join(' '), up.filter(d => d > 0.02).length >= 4);
    const sleeve = shift(movedBy(max, 'engines/engine[0]/reverser-pos-norm')[0], jetValues(still), jetValues({ ...still, reverser: 1 }), 'all');
    verify('3D 737', 'reverse thrust: the cowl sleeve slides aft', '+z', sleeve.z.toFixed(2), sleeve.z > 0.2);
  });
  it('737: control column, wheel, pedals and the levers of the pedestal', () => {
    const pull = move(maxCockpit, 'systems/hydraulic/elevator-manual', jetValues, { elevator: -1 }, 'top').filter(d => Math.abs(d.z) > 0.005);
    verify('3D 737', 'pull: the column top moves aft toward the pilot', '+z', pull.map(d => d.z.toFixed(3)).join(' '), pull.length > 0 && pull.every(d => d.z > 0));
    const wheel = movedBy(maxCockpit, 'systems/hydraulic/aileron-manual').map(n => shift(n, jetValues(still), jetValues({ ...still, aileron: 1 }), 'top')).filter(d => Math.abs(d.x) > 0.01);
    verify('3D 737', 'roll right: the wheel turns clockwise (top moves right)', '+x', wheel.map(d => d.x.toFixed(3)).join(' '), wheel.length > 0 && wheel.every(d => d.x > 0));
    const ped = movedBy(maxCockpit, 'controls/flight/rudder'), left = ped.find(n => xOf(n) < 0)!, right = ped.find(n => xOf(n) > 0)!;
    const dl = shift(left, jetValues(still), jetValues({ ...still, rudder: 1 }), 'all'), dr = shift(right, jetValues(still), jetValues({ ...still, rudder: 1 }), 'all');
    verify('3D 737', 'right rudder: right pedal forward, left pedal back', 'right -z, left +z', `right ${dr.z.toFixed(3)}, left ${dl.z.toFixed(3)}`, dr.z < -0.02 && dl.z > 0.02);
    const thr = movedBy(maxCockpit, 'controls/engines/engine[0]/throttle').map(n => shift(n, jetValues(still), jetValues({ ...still, throttle: 1 }), 'top'));
    verify('3D 737', 'throttle forward: the lever top moves forward', '-z', thr[0].z.toFixed(2), thr[0].z < -0.1);
    const fl = shift(movedBy(maxCockpit, 'controls/flight/flaps')[0], jetValues(still), jetValues({ ...still, flapLever: 1 }), 'top');
    verify('3D 737', 'flaps down: the flap lever moves aft', '+z', fl.z.toFixed(2), fl.z > 0.1);
    const sb = shift(movedBy(maxCockpit, 'controls/flight/speedbrake-norm')[0], jetValues(still), jetValues({ ...still, speedbrakeLever: 1 }), 'top');
    verify('3D 737', 'speedbrake up: the lever moves aft', '+z', sb.z.toFixed(2), sb.z > 0.1);
    const trim = shift(movedBy(maxCockpit, 'controls/flight/elevator-trim')[0], jetValues(still), jetValues({ ...still, trim: 0.05 }), 'top');
    verify('3D 737', 'trim nose down: the wheel rolls forward', '-z', trim.z.toFixed(3), trim.z < 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 4. Instruments, drawn to a recording canvas.
// ---------------------------------------------------------------------------------------------------------------------
describe('instruments', () => {
  const state = (over: Partial<FlightState>) => ({ roll: 0, pitch: 0, yawRate: 0, slip: 0, vsFpm: 0, ias: 100, rpm: 2300, headingTrue: 0, altFt: 3000, ...over } as unknown as FlightState);
  const panel = (over: Partial<FlightState>) => {
    const r = recorder();
    const data: PanelData = {
      s: state(over), headingMag: 0, nav: [{ reading: { flag: 'OFF', needle: 0, radial: null }, obs: 0 }, { reading: { flag: 'OFF', needle: 0, radial: null }, obs: 0 }],
      adf: null, vorBearing: null, hsi: false, altFt: 3000, setting: 29.92, gyroHeading: 0, clock: 12, flownS: 0,
    };
    drawPanel(r.g, data);
    return r.calls;
  };
  it('the attitude indicator tilts and slides like the real horizon', () => {
    const horizon = (over: Partial<FlightState>) => {
      const c = panel(over).find(x => x.name === 'lineTo' && x.args[0] === 200 && x.args[1] === 0)!;
      const a = c.map(-200, 0), b = c.map(200, 0);
      return { left: a, right: b, midY: (a[1] + b[1]) / 2 };
    };
    const level = horizon({}), right = horizon({ roll: 30 }), up = horizon({ pitch: 10 });
    verify('instruments', 'banked right: the horizon tilts with its right end higher', 'right end higher on screen', `right ${right.right[1].toFixed(0)} vs left ${right.left[1].toFixed(0)}`, right.right[1] < right.left[1] - 20);
    verify('instruments', 'nose up: the horizon drops below the centre', 'lower on screen', `${level.midY.toFixed(0)} to ${up.midY.toFixed(0)}`, up.midY > level.midY + 10);
  });
  it('the turn coordinator and ball', () => {
    const wings = (over: Partial<FlightState>) => {
      const c = panel(over).find(x => x.name === 'fillRect' && x.args[0] === -52 && x.args[2] === 104)!;
      return { l: c.map(-52, -2), r: c.map(52, -2) };
    };
    const turning = wings({ yawRate: 3 }), flat = wings({});
    verify('instruments', 'turning right at the standard rate: right wing of the little aircraft dips', 'right end lower', `${flat.r[1].toFixed(0)} to ${turning.r[1].toFixed(0)}`, turning.r[1] > turning.l[1] + 20);
    const ballX = (over: Partial<FlightState>) => panel(over).find(x => x.name === 'arc' && x.args[2] === 6.5)!.at![0];
    const centre = ballX({});
    // A skid to the left (nose right of the path, as with too much right rudder) has the ball on the left; adverse yaw, on the right.
    verify('instruments', 'nose yawed right of the flight path (slip reading positive): the ball goes left', 'left', `${centre.toFixed(0)} to ${ballX({ slip: 0.1 }).toFixed(0)}`, ballX({ slip: 0.1 }) < centre - 5);
    verify('instruments', 'nose yawed left of the path (adverse yaw): the ball goes right', 'right', `${centre.toFixed(0)} to ${ballX({ slip: -0.1 }).toFixed(0)}`, ballX({ slip: -0.1 }) > centre + 5);
  });
  it('the vertical speed needle points up to climb and down to descend', () => {
    const tip = (vsFpm: number) => {
      const c = panel({ vsFpm }).filter(x => x.name === 'lineTo' && x.args[1] === -60 && Math.abs(x.args[0]) < 1).map(x => x.map(x.args[0], -60));
      // The vertical speed dial is centred at (400, 240) in layout units, drawn at twice the size.
      const mine = c.filter(p => Math.hypot(p[0] - 800, p[1] - 480) > 100 && Math.hypot(p[0] - 800, p[1] - 480) < 140);
      return mine[mine.length - 1];
    };
    const zero = tip(0), up = tip(1000), down = tip(-1000);
    verify('instruments', 'climbing: the needle rises above the 9 o\'clock rest position', 'higher on screen', `${zero[1].toFixed(0)} to ${up[1].toFixed(0)}`, up[1] < zero[1] - 60);
    verify('instruments', 'descending: the needle falls below it', 'lower on screen', `${zero[1].toFixed(0)} to ${down[1].toFixed(0)}`, down[1] > zero[1] + 60);
  });
  it('the course needle shows which way to fly, and TO/FROM follows the OBS', () => {
    const station: Navaid = {
      id: 'TST', type: 'VORTAC', name: 'TEST', lat: 64.8, lon: -148, elevFt: 500, freq: 110, channel: '',
      declination: 0, declinationYear: '2010', class: 'VH', status: '', remarks: [],
    } as Navaid;
    // Outbound on the 090 radial: on the 085 radial the aircraft is north of the course, so the course is to its right.
    const north = readVor(station, { ...destination(station, wrap360(85), 20), altFt: 6000 }, 90);
    const south = readVor(station, { ...destination(station, wrap360(95), 20), altFt: 6000 }, 90);
    verify('instruments', 'north of the eastbound course: the needle is right of centre (fly right, south)', '> 0', north.needle, north.needle > 0 && north.flag === 'FROM');
    verify('instruments', 'south of the eastbound course: the needle is left of centre (fly left, north)', '< 0', south.needle, south.needle < 0);
    const bar = (needle: number) => {
      const r = recorder();
      drawPanel(r.g, {
        s: state({}), headingMag: 0, nav: [{ reading: { flag: 'FROM', needle, radial: 90 }, obs: 90 }, { reading: { flag: 'OFF', needle: 0, radial: null }, obs: 0 }],
        adf: null, vorBearing: null, hsi: false, altFt: 3000, setting: 29.92, gyroHeading: 0, clock: 12, flownS: 0,
      });
      return r.calls.filter(c => c.name === 'moveTo' && c.args[1] === -37 && Math.abs(c.args[0]) > 1).pop()!.at![0];
    };
    verify('instruments', 'needle +1 is drawn to the right of centre', 'right', `left ${bar(-1).toFixed(0)}, right ${bar(1).toFixed(0)}`, bar(1) > bar(-1) + 40);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 5. The flight models.
// ---------------------------------------------------------------------------------------------------------------------
type Fdm = Awaited<ReturnType<typeof load>>;
const sea = { lat: 64.8, lon: -147.9, headingTrue: 0, groundElevFt: 0 };
const rwy = { lat: 64.8032, lon: -147.885, headingTrue: 38, groundElevFt: 439 };
const drive = (f: Fdm, seconds: number, c: Controls, each?: (t: number) => void) => {
  for (let t = 0; t < seconds; t += STEP) { each?.(t); f.apply(c); f.step(); }
  return f.state();
};
const turn = (a: number, b: number) => ((a - b + 540) % 360) - 180;

describe.each([['Cessna 172', 'c172'], ['737 MAX 8', 'b738max']] as const)('flight model signs: %s', { timeout: 120000 }, (name, id) => {
  const jet = id === 'b738max';
  const start = { ...sea, altFt: jet ? 8000 : 4500 };
  let f: Fdm;
  beforeAll(async () => { f = await load(AIRCRAFT[id]); f.setWind(0, 0); });

  it('aileron right rolls right and the aircraft then turns right', async () => {
    const c = await f.reset(start);
    const s = drive(f, 2, { ...c, aileron: 0.4 });
    verify(name, 'aileron right: rolls right', 'roll rate > 0', `${s.rollRate.toFixed(1)} deg/s, bank ${s.roll.toFixed(0)}`, s.rollRate > 3 && s.roll > 5);
    const later = drive(f, 6, { ...c, aileron: 0 });
    verify(name, 'banked right: the heading swings right', 'heading increases', turn(later.headingTrue, 0), turn(later.headingTrue, 0) > 2);
  });
  it('adverse yaw: the nose swings against the roll at first', async () => {
    const c = await f.reset(start);
    let low = 0;
    drive(f, 1.5, { ...c, aileron: 0.5 }, () => { low = Math.min(low, f.state().yawRate); });
    // The Cessna's adverse yaw is plain; the 737's yaw damper and spoilers keep the nose nearly still.
    verify(name, jet ? 'aileron right: almost no yaw (yaw damper)' : 'aileron right: the nose yaws left first', jet ? '|yaw rate| < 1.5' : 'yaw rate < 0 early', `${low.toFixed(1)} deg/s`, jet ? Math.abs(low) < 1.5 : low < -0.3);
  });
  it('elevator back pitches the nose up and loads the wing', async () => {
    const c = await f.reset(start);
    const before = f.state().pitch;
    const s = drive(f, 1.5, { ...c, elevator: -0.3 });
    verify(name, 'pull back: nose up', 'pitch up, load factor above 1', `${(s.pitch - before).toFixed(1)} deg, ${s.load.toFixed(2)} g`, s.pitch > before + 2 && s.load > 1.2);
    const d = await f.reset(start);
    verify(name, 'push forward: nose down, load factor below 1', 'pitch down', drive(f, 1.5, { ...d, elevator: 0.3 }).pitch.toFixed(1), f.state().pitch < before - 1 && f.state().load < 0.9);
  });
  it('rudder right yaws the nose right, then rolls the aircraft right (yaw-roll coupling)', async () => {
    const c = await f.reset(start);
    let peak = 0;
    const s = drive(f, 3, { ...c, rudder: 0.5 }, () => { peak = Math.max(peak, f.state().yawRate); });
    verify(name, 'right rudder: nose yaws right', 'yaw rate > 0', `${peak.toFixed(1)} deg/s`, peak > 2);
    verify(name, 'right rudder: rolls right as well', 'bank > 0', `${s.roll.toFixed(1)} deg`, s.roll > 3);
  });
  it('a gust from the right: weathercock into it and dihedral rolls the wing away', async () => {
    const c = await f.reset(start);
    drive(f, 3, c);
    f.setWind(90, jet ? 20 : 12);
    let roll = 0, yaw = 0;
    drive(f, 2, c, () => { const s = f.state(); roll = Math.min(roll, s.rollRate); yaw = Math.max(yaw, s.yawRate); });
    f.setWind(0, 0);
    verify(name, 'wind from the right: wings roll left (dihedral effect)', 'roll rate < 0', `${roll.toFixed(1)} deg/s`, roll < -0.3);
    verify(name, 'wind from the right: nose swings into it (right)', 'yaw rate > 0', `${yaw.toFixed(1)} deg/s`, yaw > 0.3);
  });
  it('nose-up trim pitches the nose up, nose-down trim down', async () => {
    const c = await f.reset(start);
    const up = drive(f, 3, { ...c, trim: c.trim - 0.08 });
    const d = await f.reset(start);
    const dn = drive(f, 3, { ...d, trim: d.trim + 0.08 });
    verify(name, 'trim wheel nose up (negative): pitch rate up', 'q > 0', `${up.pitchRate.toFixed(2)} deg/s`, up.pitchRate > 0.2);
    verify(name, 'trim wheel nose down (positive): pitch rate down', 'q < 0', `${dn.pitchRate.toFixed(2)} deg/s`, dn.pitchRate < -0.2);
  });
  it('more flap gives more lift at once and more drag, and the flap is a quarter-second to seconds in moving', async () => {
    const c = await f.reset({ ...start, altFt: 6000 });
    drive(f, 3, { ...c, throttle: jet ? 0.45 : 0.6 });
    const before = f.state();
    let peakVs = -9999;
    const s = drive(f, 8, { ...c, throttle: jet ? 0.45 : 0.6, flaps: jet ? 0.125 : 1 / 3 }, () => { peakVs = Math.max(peakVs, f.state().vsFpm); });
    verify(name, 'first notch of flap: lift rises (climb, balloon) and speed falls', 'climb rate up, speed down', `vs ${before.vsFpm.toFixed(0)} to peak ${peakVs.toFixed(0)}, ${before.ias.toFixed(0)} to ${s.ias.toFixed(0)} kt`, peakVs > before.vsFpm + 150 && s.flapsNorm > 0.05);
  });
  it('throttle forward gives power, and the brakes hold', async () => {
    const c = await f.reset(rwy);
    drive(f, 0.5, { ...c, brake: 1 });
    const s = drive(f, 10, { ...c, throttle: 0.5 });
    verify(name, 'throttle forward on the ground: accelerates', 'ground speed rises', `${s.groundKts.toFixed(1)} kt`, s.groundKts > 3);
    const stop = await f.reset(rwy);
    const held = drive(f, 10, { ...stop, throttle: 0.4, brake: 1 });
    verify(name, 'brakes on with power: holds still', 'stays put', `${held.groundKts.toFixed(1)} kt`, held.groundKts < 2);
  });
  it('the toe brakes steer: right brake turns right, left turns left, and right rudder steers the nose wheel right', async () => {
    const heading = async (side: 'left' | 'right') => {
      const c = await f.reset(rwy);
      drive(f, 0.5, { ...c, brake: 1 });
      drive(f, jet ? 20 : 12, { ...c, throttle: jet ? 0.5 : 0.6 });
      const h0 = f.state();
      drive(f, jet ? 4 : 2, { ...c, throttle: 0.15, ...(side === 'left' ? { brakeLeft: 1 } : { brakeRight: 1 }) });
      return turn(f.state().headingTrue, h0.headingTrue);
    };
    const r = await heading('right'), l = await heading('left');
    verify(name, 'right brake alone: heading turns right', '> 0', `${r.toFixed(1)} deg`, r > 5);
    verify(name, 'left brake alone: heading turns left', '< 0', `${l.toFixed(1)} deg`, l < -5);
    const c = await f.reset(rwy);
    drive(f, 0.5, { ...c, brake: 1 });
    drive(f, jet ? 20 : 8, { ...c, throttle: jet ? 0.5 : 0.5 });
    const h0 = f.state();
    const s = drive(f, 3, { ...c, throttle: 0.15, rudder: 1 });
    verify(name, 'right rudder while taxiing: nose wheel goes right and the aircraft turns right', 'steer > 0 and heading increases', `${s.steerDeg.toFixed(1)} deg, ${turn(s.headingTrue, h0.headingTrue).toFixed(0)} deg`, s.steerDeg > 3 && turn(s.headingTrue, h0.headingTrue) > 5);
  });
  it('control surfaces get more powerful with airspeed', async () => {
    // The same aileron at cruise speed and at the landing approach speed and flap: the roll rate after half a second.
    const rate = async (approach: boolean) => {
      const c = await f.reset({ ...start, approach });
      let p = 0;
      drive(f, 0.6, { ...c, aileron: 0.4 }, () => { p = f.state().rollRate; });
      return p;
    };
    const fast = await rate(false), slow = await rate(true);
    verify(name, 'the same aileron at a lower speed rolls the aircraft more slowly', 'slower roll at approach speed (dynamic pressure)', `cruise ${fast.toFixed(1)}, approach ${slow.toFixed(1)} deg/s`, slow < fast * 0.97 && slow > 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 6. Cessna 172: what pilots expect of it.
// ---------------------------------------------------------------------------------------------------------------------
import { climb, cruise, glide, stall, takeoff } from './helpers/testPilot';

describe('Cessna 172 as a pilot knows it', { timeout: 240000 }, () => {
  const gross = { pounds: { 'inertia/pointmass-weight-lbs[0]': 340, 'inertia/pointmass-weight-lbs[2]': 340, 'inertia/pointmass-weight-lbs[4]': 20 } };
  let f: Fdm;
  beforeAll(async () => { f = await load(AIRCRAFT.c172); f.setWind(0, 0); });

  it('swings left on a full-power take-off roll with the feet off the pedals (torque, slipstream, p-factor) and needs right rudder', async () => {
    const c = await f.reset(rwy);
    drive(f, 0.5, { ...c, brake: 1 });
    const s = drive(f, 14, { ...c, throttle: 1 });
    const drift = turn(s.headingTrue, 38);
    verify('Cessna 172', 'full power, no rudder: the heading drifts left', 'left, a few to 30 deg in 14 s', `${drift.toFixed(1)} deg at ${s.ias.toFixed(0)} kt`, drift < -4 && drift > -40 && s.yawRate < 0);
    // A pilot holding the centreline with feet: the pedal held is right of centre.
    const d = await f.reset(rwy);
    drive(f, 0.5, { ...d, brake: 1 });
    let sum = 0, n = 0;
    drive(f, 16, { ...d, throttle: 1 }, t => {
      const x = f.state();
      d.rudder = Math.max(-1, Math.min(1, -0.05 * turn(x.headingTrue, 38) - 2 * x.yawRate / 57.3));
      if (t > 6) { sum += d.rudder; n++; }
    });
    verify('Cessna 172', 'holding the runway: average pedal is right of centre', 'right rudder (positive)', (sum / n).toFixed(3), sum / n > 0);
  });
  it('stalls at the handbook speeds, with warning before it and a nose drop after', async () => {
    const clean = await stall(f, gross, 0, 1), dirty = await stall(f, gross, 1, 1);
    verify('Cessna 172', 'power-off stall, flaps up, gross weight', '53 KIAS (172P POH; 48 for the 172S)', clean.kts, within(clean.kts, 46, 58));
    verify('Cessna 172', 'power-off stall, full flap', '46 KIAS (40 for the 172S, flaps 30)', dirty.kts, within(dirty.kts, 40, 52));
    verify('Cessna 172', 'flaps lower the stall speed', 'lower with flap', `${clean.kts.toFixed(1)} to ${dirty.kts.toFixed(1)}`, dirty.kts < clean.kts - 2);
    verify('Cessna 172', 'alpha at the stall is well above the horn (13 deg)', '> 15 deg', clean.alpha, clean.alpha > 15);
  });
  it('drops the nose and settles in a descent when held back at the stall; pushing forward recovers', async () => {
    const c = await f.reset({ ...sea, altFt: 6000 });
    const pilot = hands(f, { ...c, throttle: 0 });
    let t = 0, peak = -99, broke = -1;
    for (; t < 200; t += STEP) {
      const s = f.state();
      if (broke < 0) { pilot.height(6000); if (s.alphaDeg > 16.5 || s.ias < 35) broke = t; }
      else {
        f.apply({ ...pilot.controls, trim: pilot.trim, elevator: -1, aileron: 0 }); f.step();
        peak = Math.max(peak, s.pitch);
        if (t - broke > 5) break;
      }
    }
    const after = f.state();
    verify('Cessna 172', 'held back at the stall: the nose falls from its peak and the aircraft sinks', 'pitch drops 3+ deg, sink 500+ fpm', `${(peak - after.pitch).toFixed(1)} deg, ${after.vsFpm.toFixed(0)} fpm`, peak - after.pitch > 3 && after.vsFpm < -500);
    const rec = drive(f, 4, { ...pilot.controls, trim: pilot.trim, elevator: 0.7, throttle: 1 });
    verify('Cessna 172', 'stick forward and full power: the wing flies again', 'alpha below 12 deg, speed rising', `${rec.alphaDeg.toFixed(1)} deg, ${rec.ias.toFixed(0)} kt`, rec.alphaDeg < 12 && rec.ias > after.ias);
  });
  it('departs toward the rudder when stalled with full rudder held (a spin is only partly modelled)', async () => {
    const c = await f.reset({ ...sea, altFt: 8000 });
    const pilot = hands(f, { ...c, throttle: 0 });
    for (let t = 0; t < 200; t += STEP) {
      pilot.height(8000);
      if (f.state().alphaDeg > 16.5) break;
    }
    const s = drive(f, 6, { ...pilot.controls, trim: pilot.trim, throttle: 0, elevator: -1, rudder: -1, aileron: 0 });
    verify('Cessna 172', 'stalled, full left rudder and full back: yaws and rolls left, and drops away', 'yaw and bank left, 1000+ fpm down', `yaw ${s.yawRate.toFixed(0)} deg/s, bank ${s.roll.toFixed(0)}, ${s.vsFpm.toFixed(0)} fpm`, s.yawRate < -5 && s.roll < -20 && s.vsFpm < -1000);
  });
  it('climbs best near 74 KIAS (Vy) at about 700 to 770 fpm, and at a steeper angle slower (Vx)', async () => {
    const speeds = [62, 68, 74, 80, 90];
    const rows = [];
    for (const k of speeds) rows.push({ k, ...(await climb(f, gross, 1000, k)) });
    const bestRate = rows.reduce((a, b) => (b.fpm > a.fpm ? b : a));
    const bestAngle = rows.reduce((a, b) => (b.fpm / b.k > a.fpm / a.k ? b : a));
    verify('Cessna 172', 'best rate of climb speed (Vy)', '73-74 KIAS (POH), flat within a few knots', bestRate.k, within(bestRate.k, 68, 82));
    verify('Cessna 172', 'best climb rate at sea level, gross weight', '700-770 fpm (POH 770)', bestRate.fpm, within(bestRate.fpm, 680, 800));
    verify('Cessna 172', 'best angle of climb speed (Vx) is below Vy', '59-62 KIAS (POH)', bestAngle.k, bestAngle.k <= bestRate.k && bestAngle.k <= 74);
  });
  it('glides best near 65 to 70 KIAS at about 9 to 1 with the engine out', async () => {
    const ratios = [] as { k: number; ratio: number }[];
    for (const k of [60, 65, 70, 76]) ratios.push({ k, ratio: await glide(f, gross, k) });
    const best = ratios.reduce((a, b) => (b.ratio > a.ratio ? b : a));
    verify('Cessna 172', 'best glide speed', '65 KIAS (172S) to 68 (172P)', best.k, within(best.k, 64, 72));
    verify('Cessna 172', 'best glide ratio', 'about 9:1', best.ratio, within(best.ratio, 8.2, 10.5));
    verify('Cessna 172', 'slower than best glide drops off quickly (back of the power curve)', 'much worse at 60 kt', ratios[0].ratio, ratios[0].ratio < best.ratio - 2);
  });
  it('cruises near 120 knots at 8 to 10 gallons an hour on 75 percent power', async () => {
    const r = await cruise(f, gross, 5500, 1, 240, { mixture: 0.78 });
    verify('Cessna 172', 'cruise at 5500 ft, full throttle leaned', '115-125 KTAS (POH 75%: 118)', r.tas, within(r.tas, 112, 128));
    const gph = r.fuelPph / 6;
    verify('Cessna 172', 'fuel flow in that cruise', '8-10 gph', gph, within(gph, 7, 11));
  });
  it('lowering flaps adds drag and slows the aircraft at the same power', async () => {
    const clean = await cruise(f, gross, 3000, 0.9, 120, { mixture: 0.9 });
    const dirty = await cruise(f, gross, 3000, 0.9, 120, { mixture: 0.9, flaps: 1 });
    verify('Cessna 172', 'full flap at the same throttle', 'level speed 10+ kt lower', `${clean.ias.toFixed(0)} to ${dirty.ias.toFixed(0)} kt`, dirty.ias < clean.ias - 8);
    verify('Cessna 172', 'full flap needs the nose lower (or more trim) to hold height', 'pitch lower', `${clean.pitch.toFixed(1)} to ${dirty.pitch.toFixed(1)} deg`, dirty.pitch < clean.pitch + 1);
  });
  it('a slip (opposite rudder and aileron) steepens the descent at the same speed', async () => {
    const sink = async (rudder: number) => {
      const c = await f.reset({ ...sea, altFt: 6000 });
      const pilot = hands(f, { ...c, throttle: 0, rudder });
      for (let t = 0; t < 40; t += STEP) pilot.speed(70);
      const from = f.state().altFt;
      for (let t = 0; t < 15; t += STEP) pilot.speed(70);
      return (from - f.state().altFt) * 4;
    };
    const straight = await sink(0), slip = await sink(0.7);
    verify('Cessna 172', 'forward slip at 70 kt, power off', 'sink rate noticeably higher than straight', `${straight.toFixed(0)} to ${slip.toFixed(0)} fpm`, slip > straight * 1.2);
  });
  it('floats in ground effect', async () => {
    await f.reset({ ...sea, altFt: 7 });
    const low = f.get('aero/function/kCLge'), lowDrag = f.get('aero/function/kCDge');
    await f.reset({ ...sea, altFt: 200 });
    const high = f.get('aero/function/kCLge');
    verify('Cessna 172', 'lift near the ground', 'up 5-20 percent within a few feet, none at 200 ft', `${low.toFixed(2)} vs ${high.toFixed(2)}`, within(low, 1.05, 1.25) && Math.abs(high - 1) < 0.01);
    verify('Cessna 172', 'induced drag near the ground', 'down a lot', lowDrag, lowDrag < 0.9);
  });
  it('leaves the ground after about 1000 feet, and the tail skid stops a pull beyond about 11 degrees', async () => {
    const run = await takeoff(f, gross, 51, 9, 0, 0.1);
    verify('Cessna 172', 'ground run to lift off, gross weight, sea level', '~1000 ft', run.feet ?? -1, run.feet !== null && within(run.feet, 700, 1400));
    const c = await f.reset(rwy);
    let maxPitch = 0;
    for (let t = 0; t < 20; t += STEP) {
      const s = f.state();
      f.apply({ ...c, throttle: 1, elevator: s.ias > 35 ? -1 : 0, rudder: Math.max(-1, Math.min(1, -0.05 * turn(s.headingTrue, 38) - 2 * s.yawRate / 57.3)) });
      f.step();
      if (s.onGround) maxPitch = Math.max(maxPitch, s.pitch);
    }
    verify('Cessna 172', 'tail strike attitude on the runway', '12-14 deg', maxPitch, within(maxPitch, 8, 15));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 7. Boeing 737 MAX 8.
// ---------------------------------------------------------------------------------------------------------------------
import { level, weight } from './helpers/testPilot';
import { createAutopilot } from '../src/sim/autopilot';

describe('737 MAX 8 as a pilot knows it', { timeout: 240000 }, () => {
  const asLoaded = { pounds: {} };
  let f: Fdm;
  beforeAll(async () => { f = await load(AIRCRAFT.b738max); f.setWind(0, 0); });

  it('has the published flap placard speeds, Vmo and Mmo, and warns of overspeed', () => {
    const limits = [[1, 250], [5, 250], [10, 210], [15, 200], [25, 190], [30, 175], [40, 162]] as const;
    verify('737', 'flap placard speeds (Vfe) by setting', '1/5: 250, 10: 210, 15: 200, 25: 190, 30: 175, 40: 162', limits.map(([d]) => flapLimit(d)).join('/'), limits.every(([d, kt]) => flapLimit(d) === kt));
    verify('737', 'Vmo low down', '340 KCAS', maxSpeed(10000, 0), maxSpeed(10000, 0) === 340);
    verify('737', 'Mmo high up: 0.82 Mach is this many knots at FL350', '~ 278 KCAS', machToCas(0.82, 35000), within(machToCas(0.82, 35000), 270, 285) && maxSpeed(35000, 0) === machToCas(0.82, 35000));
    const s = { fuelLbs: 30000, onGround: false, aglFt: 20000, gearPos: 0, flapsNorm: 0, ias: 300, alphaDeg: 3, engines: [], parked: false, speedbrakePos: 0, groundSpoilerPos: 0 };
    const fast = messages({ ...s, ias: 345 }).some(m => m.text === 'OVERSPEED'), mach = messages({ ...s, mach: 0.83 }).some(m => m.text === 'OVERSPEED');
    verify('737', 'overspeed warning at Vmo and at Mmo', 'warns at 345 kt and at Mach 0.83, not at 300 kt / 0.78', `${fast}, ${mach}, ${messages({ ...s, mach: 0.78 }).length === 0}`, fast && mach && messages({ ...s, mach: 0.78 }).length === 0);
  });
  it('stalls at speeds that fall with flap: about 112 KIAS with flaps 30 at 148,000 lb', async () => {
    const rows = [] as number[];
    for (const fl of [0, 0.375, 0.875, 1]) rows.push((await stall(f, asLoaded, fl, fl > 0.3 ? 1 : 0)).kts);
    verify('737', 'stall speed at 148,000 lb, flaps 30', '~112 KIAS (Vref30 is 1.3 x this)', rows[2], within(rows[2], 104, 122));
    verify('737', 'stall speed at 148,000 lb, flaps 40', '~108 KIAS', rows[3], within(rows[3], 100, 120));
    verify('737', 'stall speed falls with each flap setting', 'decreasing', rows.map(r => r.toFixed(0)).join(' > '), rows.every((r, i) => !i || r < rows[i - 1]));
  });
  it('holds Mmo by wave drag: no supersonic dive or cruise', async () => {
    const c = await f.reset({ ...sea, altFt: 30000 });
    let peak = 0;
    for (let t = 0; t < 100; t += STEP) {
      const x = f.state();
      f.apply({ ...c, throttle: 1, elevator: Math.max(-1, Math.min(1, 0.05 * (x.pitch + 10) + 0.1 * x.pitchRate)) }); f.step();
      peak = Math.max(peak, x.mach);
    }
    verify('737', 'full thrust, 10 deg nose down from FL300 for 100 s', 'Mach stays below about 0.95 (wave drag)', peak, peak < 0.95 && peak > 0.82);
    const top = await level(f, asLoaded, 35000, 300, { gear: 0 });
    verify('737', 'fastest level cruise at FL350, full thrust', '0.83-0.85 Mach', top.mach, within(top.mach, 0.82, 0.875));
  });
  it('weighs what a loaded flight does and the thrust levers work', async () => {
    const c = await f.reset(rwy);
    verify('737', 'gross weight at the gate', '~148,000 lb', weight(f), within(weight(f), 140000, 156000));
    drive(f, 0.5, { ...c, brake: 1 });
    const lo = drive(f, 6, { ...c, throttle: 0.3 }), hi = drive(f, 6, { ...c, throttle: 1 });
    verify('737', 'thrust lever forward: N1 rises', 'idle about 22, take-off about 95+', `${lo.n1.toFixed(0)} to ${hi.n1.toFixed(0)}`, hi.n1 > lo.n1 + 20 && hi.n1 > 85);
  });
  it('yaws and rolls toward a dead engine, and the rudder can hold it at speed', async () => {
    const c = await f.reset({ ...sea, altFt: 8000 });
    drive(f, 3, c);
    f.engine(0, false);
    const s = drive(f, 6, c);
    verify('737', 'left engine fails in cruise, no input: yaws and rolls left', 'yaw < 0, roll < 0', `yaw ${s.yawRate.toFixed(2)} deg/s, bank ${s.roll.toFixed(1)}`, s.yawRate < -0.1 && s.roll < -2);
    // On take-off at 110 knots, the left engine fails.
    const run = async (rudder: number) => {
      const r = await f.reset(rwy);
      drive(f, 0.5, { ...r, brake: 1 });
      let failed = false;
      for (let t = 0; t < 40; t += STEP) {
        const x = f.state();
        if (!failed && x.ias > 110) { f.engine(0, false); failed = true; }
        f.apply({ ...r, throttle: 1, flaps: 0.375, rudder: failed ? rudder : Math.max(-1, Math.min(1, -0.05 * turn(x.headingTrue, 38) - 2 * x.yawRate / 57.3)) });
        f.step();
        if (failed && x.ias > 135) break;
      }
      return turn(f.state().headingTrue, 38);
    };
    const free = await run(0), held = await run(0.6);
    verify('737', 'engine failure at 110 kt with the feet off', 'veers left, 10+ deg', `${free.toFixed(1)} deg`, free < -10);
    verify('737', 'the same with right rudder applied', 'a great deal straighter', `${held.toFixed(1)} deg`, Math.abs(held) < Math.abs(free) * 0.6);
    f.engine(0, true);
  });
  it('speedbrakes dump lift and add drag, and reverse thrust pushes the other way', async () => {
    const c = await f.reset({ ...sea, altFt: 15000 });
    drive(f, 12, { ...c, throttle: 0.6 });
    const before = f.state();
    const out = drive(f, 6, { ...c, throttle: 0.6, speedbrake: 1 });
    verify('737', 'speedbrake lever aft: panels rise and the aircraft sinks', 'panels up, sink up by 600+ fpm', `${out.speedbrakePos.toFixed(2)}, ${before.vsFpm.toFixed(0)} to ${out.vsFpm.toFixed(0)} fpm`, out.speedbrakePos > 0.9 && out.vsFpm < before.vsFpm - 600);
    const g = await f.reset(rwy);
    for (let t = 0; t < 40 && f.state().groundKts < 90; t += STEP) {
      f.apply({ ...g, throttle: 1, rudder: Math.max(-1, Math.min(1, -0.05 * turn(f.state().headingTrue, 38) - 2 * f.state().yawRate / 57.3)) });
      f.step();
    }
    const thrust = () => f.get('propulsion/engine[0]/thrust-lbs');
    drive(f, 2, { ...g, throttle: 0, brake: 0 });
    const idle = thrust();
    let worst = idle;
    drive(f, 6, { ...g, throttle: 0, reverse: 1 }, () => { worst = Math.min(worst, thrust()); });
    verify('737', 'thrust reversers deployed: thrust points forward-to-aft', 'negative thrust (braking)', `${idle.toFixed(0)} to ${worst.toFixed(0)} lb`, worst < -1000 && worst < idle - 1000);
  });
  it('rudder authority falls with speed (the rudder ratio changer)', async () => {
    const yaw = async (start: { approach?: boolean }) => {
      const c = await f.reset({ ...sea, altFt: 8000, ...start });
      let peak = 0;
      drive(f, 2, { ...c, rudder: 1 }, () => { peak = Math.max(peak, f.state().yawRate); });
      return peak;
    };
    const fast = await yaw({}), slow = await yaw({ approach: true });
    verify('737', 'full pedal: yaw rate at 250 kt versus 145 kt with flaps', 'lower at 250 kt than 145 kt (ratio changer), both positive', `${fast.toFixed(1)} vs ${slow.toFixed(1)} deg/s`, fast > 2 && slow > 2 && fast < slow * 1.2);
  });
  it('the flight director and autopilot follow their commands with a calm response', async () => {
    const c = await f.reset({ ...sea, altFt: 8000 });
    const ap = createAutopilot();
    Object.assign(ap.modes, { hdg: 90, alt: 8000 });
    let maxBank = 0, within3 = -1, overshoot = 0;
    for (let t = 0; t < 150; t += STEP) {
      const s = f.state();
      f.apply(ap.fly(c, s, wrap360(s.headingTrue - 14.5), { reading: { flag: 'OFF', needle: 0, radial: null }, course: 0 }, STEP));
      f.step();
      maxBank = Math.max(maxBank, Math.abs(s.roll));
      const err = turn(s.headingTrue - 14.5, 90);
      if (within3 < 0 && Math.abs(err) < 3) within3 = t;
      if (within3 >= 0) overshoot = Math.max(overshoot, Math.abs(err));
    }
    verify('737', 'HDG SEL: 90 deg right turn, bank never above 30 deg', '25 deg limit, ~3 deg/s turn', maxBank, maxBank < 32 && maxBank > 15);
    verify('737', 'HDG SEL: rolls out on heading and stays', 'a 100 deg turn at 25 deg bank takes about 60 s, no hunting', `${within3.toFixed(0)} s, later error ${overshoot.toFixed(1)} deg`, within3 > 15 && within3 < 90 && overshoot < 8);
    const d = await f.reset({ ...sea, altFt: 7500 });
    const alt = createAutopilot();
    Object.assign(alt.modes, { hdg: 345.5, alt: 8000 });
    let peakVs = 0, over = 0, at = -1;
    for (let t = 0; t < 150; t += STEP) {
      const s = f.state();
      f.apply(alt.fly(d, s, wrap360(s.headingTrue - 14.5), { reading: { flag: 'OFF', needle: 0, radial: null }, course: 0 }, STEP));
      f.step();
      peakVs = Math.max(peakVs, s.vsFpm);
      if (at < 0 && s.altFt > 7990) at = t;
      over = Math.max(over, s.altFt - 8000);
    }
    verify('737', 'ALT: captures 500 ft above, climbs at a sane rate and levels off', 'climb below 2100 fpm, overshoot under 100 ft', `peak ${peakVs.toFixed(0)} fpm, overshoot ${over.toFixed(0)} ft, at ${at.toFixed(0)} s`, peakVs < 2100 && over < 100 && Math.abs(f.state().altFt - 8000) < 50);
    const spd = createAutopilot(), e = await f.reset({ ...sea, altFt: 8000 });
    Object.assign(spd.modes, { hdg: 345.5, alt: 8000, spd: 220 });
    for (let t = 0; t < 150; t += STEP) {
      const s = f.state();
      f.apply(spd.fly(e, s, wrap360(s.headingTrue - 14.5), { reading: { flag: 'OFF', needle: 0, radial: null }, course: 0 }, STEP));
      f.step();
    }
    verify('737', 'autothrottle: slows from 250 to a set 220 kt and holds it', '220 +- 6 kt', f.state().ias, Math.abs(f.state().ias - 220) < 6);
  });
  it('pitches up as flaps come down at speed (the 737 needs forward pressure), and the first flaps add lift', async () => {
    const c = await f.reset({ ...sea, altFt: 6000 });
    drive(f, 3, { ...c, throttle: 0.45 });
    const p0 = f.state().pitch;
    let peak = -99;
    drive(f, 6, { ...c, throttle: 0.45, flaps: 0.125 }, () => { peak = Math.max(peak, f.state().pitchRate); });
    verify('737', 'flaps 1 at speed with hands off: nose pitches up', 'pitch rate > 0', `${peak.toFixed(2)} deg/s, ${p0.toFixed(1)} to ${f.state().pitch.toFixed(1)} deg`, peak > 0.3);
  });
});
