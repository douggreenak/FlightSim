/**
 * Wheel brakes, antiskid, the 737's autobrake and brake heat.
 *
 * JSBSim turns a brake position into a friction coefficient between rolling resistance and the gear's static friction
 * (`rolling + (static - rolling) * position`, with `ground/static-friction-factor` scaling the static part). Its tyres
 * hold 0.8 when dry, which is what the side force of a tyre on dry concrete can reach, but nothing like what a set
 * of brakes delivers while stopping, and with that figure the jet stopped in half the distance of the real one. Here the
 * pedal (or the autobrake) asks for a braking coefficient of at most `maxMu`, the antiskid lets no more than a share
 * of what the surface can give through (a wet, snowy or icy runway gives far less), the heat the brakes take up fades
 * them when they are very hot, and only then is the coefficient turned into a position for the flight model.
 *
 * The autobrake is the 737's: a selector at OFF, 1, 2, 3, MAX or RTO. Settings 1, 2 and 3 hold a deceleration (4.0,
 * 5.0 and 7.2 feet per second squared of the aircraft as a whole, so the spoilers, drag and reversers count and the
 * brakes make up the rest); MAX and RTO ask for all the brakes have. 1 to 3 and MAX brake after touchdown with the
 * thrust levers at idle, RTO on a rejected take-off above 88 knots. Advancing the thrust levers, or pressing the
 * pedals, disarms it.
 */

export const G_FPS2 = 32.174;
export const KT_TO_FPS = 1.68781;
export const LB_TO_N = 4.44822;

/** OFF, 1, 2, 3, MAX, RTO as the selector turns. */
export type Autobrake = 0 | 1 | 2 | 3 | 4 | 5;
export const AUTOBRAKE_LABEL = ['OFF', '1', '2', '3', 'MAX', 'RTO'] as const;
/** The deceleration each of 1, 2 and 3 holds, in feet per second squared (MAX and RTO ask for the most there is). */
export const AUTOBRAKE_FPS2: readonly number[] = [0, 4.0, 5.0, 7.2];
/** The next position of the selector (one key, wrapping round). */
export const nextAutobrake = (a: Autobrake): Autobrake => ((a + 1) % 6) as Autobrake;

export interface BrakeSpec {
  /** The most the wheel brakes can hold once the antiskid has done its work, as a friction coefficient on the wheels that carry them. */
  maxMu: number;
  /** The gear's static friction (the flight model's), which the brake position scales and the surface reduces. */
  staticMu: number;
  /** The gear's rolling friction, the flight model's. */
  rollingMu: number;
  /** What share of the surface's friction the antiskid can use (it lets a wheel slip a little). */
  antiskid: number;
  /** How fast the pressure builds with the pedal pressed, per second (1 is full pressure in a second). */
  rise: number;
  /** Joules a degree Celsius of heat takes up in all the brakes together, 0 for no brake heat. */
  heatJPerK: number;
  /** Share of the weight carried by the braked wheels. */
  mainShare: number;
}

export const BRAKES_737: BrakeSpec = { maxMu: 0.42, staticMu: 0.8, rollingMu: 0.02, antiskid: 0.85, rise: 1.6, heatJPerK: 3.1e5, mainShare: 0.9 };
export const BRAKES_C172: BrakeSpec = { maxMu: 0.5, staticMu: 0.8, rollingMu: 0.02, antiskid: 0.85, rise: 4, heatJPerK: 0, mainShare: 0.85 };

export interface Surface { film: number; puddle: number; ice: number; snow: number }
export const DRY: Surface = { film: 0, puddle: 0, ice: 0, snow: 0 };

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * How much of the dry friction a pavement has: 1 dry, a half when wet and a little less with standing water,  * a third on snow that has been ploughed and packed, a tenth on ice. The worst of them counts.
 */
export function surfaceFactor(s: Surface): number {
  const wet = 1 - 0.5 * s.film - 0.15 * s.puddle;
  const snow = 1 - 0.62 * smooth(0.3, 0.8, s.snow);
  const ice = 1 - 0.88 * s.ice;
  return Math.max(0.08, Math.min(wet, snow, ice));
}
/** The word for it, as a pilot would give the runway. */
export function surfaceName(s: Surface): 'dry' | 'wet' | 'snow' | 'ice' {
  if (s.ice > 0.3) return 'ice';
  if (s.snow > 0.5) return 'snow';
  return s.film > 0.3 ? 'wet' : 'dry';
}

/** How much of its grip a brake keeps when hot: all of it up to 500 degrees, then less, down to 60 percent at 1000 and above. */
export const fade = (tempC: number) => 1 - 0.4 * smooth(500, 1000, tempC);

export interface BrakeInput {
  dt: number;
  /** Any wheel on the ground. */
  onGround: boolean;
  /** The main wheels (which have the brakes) are on the ground. */
  mainsDown: boolean;
  /** Ground speed in feet per second, and the weight in pounds. */
  groundFps: number; weightLbs: number;
  /** The pedals, 0 to 1 (1 for the parking brake, which is not the pedals: `parking`). */
  pedal: number; parking: boolean;
  /** The thrust levers, 0 idle to 1. */
  throttle: number;
  autobrake: Autobrake;
  /** The friction a surface keeps as a factor of the dry one, and the air's temperature. */
  surface: number; ambientC: number;
  /** The aircraft has brakes that the autobrake can work (the 737). */
  jet: boolean;
}

export interface BrakeOutput {
  /** For the flight model: the brake position and `ground/static-friction-factor`. */
  position: number; staticFactor: number;
  /** The friction coefficient the brakes give, 0 to maxMu. */
  mu: number;
}

export function createBrakes(spec: BrakeSpec) {
  let pressure = 0;
  // The autobrake's state.
  let mode: Autobrake = 0, armed = false, disarmed = false, down = 0, integral = 0, decel = 0, lastFps = -1, demand = 0;
  let tempC = 15, heat = 0, brakeMu = 0;

  function reset(ambientC = 15) {
    pressure = 0; mode = 0; armed = false; disarmed = false; down = 0; integral = 0; decel = 0; lastFps = -1; demand = 0; tempC = ambientC; heat = 0; brakeMu = 0;
  }

  function update(i: BrakeInput): BrakeOutput {
    // Brakes cool in the air slowly, and faster with wheels turning; the tyres and heat sink lose their heat over the better part of an hour.
    if (spec.heatJPerK > 0) {
      const tau = i.groundFps > 30 ? 1500 : 2400;
      tempC += (i.ambientC - tempC) * Math.min(1, i.dt / tau);
    }
    // The autobrake's selector: turning it lets it act again.
    if (i.autobrake !== mode) { mode = i.autobrake; disarmed = false; integral = 0; armed = false; }
    if (!i.onGround) { down = 0; armed = false; integral = 0; lastFps = -1; decel = 0; if (mode !== 5) disarmed = false; }
    else if (i.mainsDown) down += i.dt;
    // The deceleration of the aircraft as a whole, smoothed over half a second.
    if (i.onGround && lastFps >= 0) {
      const a = Math.max(-2 * G_FPS2, Math.min(2 * G_FPS2, (lastFps - i.groundFps) / i.dt));
      decel += (a - decel) * Math.min(1, i.dt / 0.6);
    }
    lastFps = i.onGround ? i.groundFps : -1;

    const kts = i.groundFps / KT_TO_FPS;
    let auto = 0;
    if (i.jet && mode !== 0 && !disarmed) {
      // Advancing the thrust levers, or standing on the pedals, disarms it.
      if (armed && (i.throttle > 0.3 || i.pedal > 0.6 && !i.parking)) { disarmed = true; armed = false; }
      const idle = i.throttle < 0.08;
      if (mode === 5) {
        // A rejected take-off: above 88 knots with the thrust levers brought back.
        if (i.mainsDown && idle && (armed || kts > 88)) armed = true;
      } else if (i.mainsDown && idle && down > (mode === 4 ? 0.5 : 1)) armed = true;
      if (armed) {
        if (mode >= 4) auto = 1;
        else {
          const error = (AUTOBRAKE_FPS2[mode] - decel) / G_FPS2;
          // Pressure is only added while there is pressure to add, so that the integral cannot wind up.
          const wind = (demand >= 1 && error > 0) || (demand <= 0 && error < 0);
          if (!wind) integral = Math.max(0, Math.min(1, integral + 0.9 * error * i.dt));
          auto = Math.max(0, Math.min(1, integral + 1.6 * error));
        }
        demand = auto;
      } else demand = 0;
    } else demand = 0;

    const want = Math.max(i.pedal, auto);
    // Pressure builds over about half a second and is let go at once.
    pressure = want > pressure ? Math.min(want, pressure + spec.rise * i.dt) : want;
    if (!i.onGround || !i.mainsDown) pressure = 0;

    // What the wheels can hold: the surface, less the antiskid's margin, and the brakes themselves, less their fade.
    const staticFactor = Math.max(0.05, Math.min(1, i.surface));
    const grip = spec.antiskid * spec.staticMu * staticFactor;
    const hot = spec.heatJPerK > 0 ? fade(tempC) : 1;
    const mu = Math.min(pressure * spec.maxMu * hot, grip);
    brakeMu = mu;
    const position = mu <= spec.rollingMu ? 0 : Math.min(1, (mu - spec.rollingMu) / Math.max(1e-3, spec.staticMu * staticFactor - spec.rollingMu));

    // The work of the brakes becomes heat: their force on the weight they carry, times the speed.
    if (spec.heatJPerK > 0 && mu > 0) {
      heat = mu * spec.mainShare * i.weightLbs * LB_TO_N * (i.groundFps * 0.3048) * i.dt;
      tempC += heat / spec.heatJPerK;
    }
    return { position, staticFactor, mu };
  }

  return {
    reset, update,
    get tempC() { return tempC; },
    get mu() { return brakeMu; },
    /** The selector position the autobrake is really at: 0 when it has disarmed itself. */
    get autobrake(): Autobrake { return disarmed ? 0 : mode; },
    get active() { return armed && !disarmed && demand > 0.02; },
    get armed() { return armed && !disarmed; },
    get disarmed() { return disarmed; },
    get decelFps2() { return decel; },
    get pressure() { return pressure; },
  };
}
