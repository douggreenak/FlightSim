import type { Values } from './rig';
import { spoilerAngles } from './sim/spoilers';
import { fanDrawnRpm } from './sim/engineSpeed';

/** Everything that moves on the drawn aircraft. */
import type { LampName } from './sim/systems737';

export interface Motion {
  /** The marker beacon overhead while its signal is keyed on. */
  marker?: 'OM' | 'MM' | 'IM' | null;
  aileron: number; elevator: number; rudder: number;
  /** The nose wheel's angle in degrees (positive right); without it, the rudder pedals' position stands in. */
  steer?: number;
  /** Flap position, and the lever that commands it, 0 up to 1 full. */
  flaps: number; flapLever: number;
  /** Speed brake and ground spoiler panels, and the speed brake lever. */
  speedbrake: number; groundSpoilers: number; speedbrakeLever: number;
  /** The landing gear lever: 1 down, 0 up. */
  gearLever: number;
  gear: number; throttle: number; mixture: number; trim: number; reverser: number;
  /** How far the 737's wings are bent up by their load, in metres at the model's measure. */
  flex: number;
  /** Propeller RPM, or fan speed as N1 percent. */
  rpm: number;
  /** The 737's fan speed of each engine, N1 percent (each fan turns at its own speed); `rpm` stands for both when absent. */
  n1s?: readonly number[];
  /** Fuel aboard in pounds, and the local time of day in hours, for the Cessna's small gauges. */
  fuelLbs: number; clock: number;
  /** The parking brake is set (its lever shows red). */
  parked?: boolean;
  /** The master caution light, which lights with a caution on the engine display. */
  master?: boolean;
  /** The 737's panels have power (they are lit from behind after dark only then); undefined means yes. */
  powered?: boolean;
  /** The overhead annunciators that are lit. */
  lamps?: readonly LampName[];
  /** Lights every annunciator, to look at where they are (pose=lampsAll:1). */
  lampsAll?: number;
  dt: number;
  /** The player has paused the flight: a propeller is drawn as blades, held where they stand, not as the blur of a turning disc. */
  held?: boolean;
}

/** The FlightGear properties behind the Cessna's surfaces and controls. */
export function cessnaValues(m: Motion): Values {
  return {
    'surface-positions/left-aileron-pos-norm': m.aileron,
    'surface-positions/right-aileron-pos-norm': m.aileron,
    'surface-positions/elevator-pos-norm': m.elevator,
    // The real rudder moves 16 degrees each way.
    'surface-positions/rudder-pos-norm': m.rudder * 1.25,
    'surface-positions/flap-pos-norm': m.flaps,
    'controls/flight/elevator-trim': m.trim,
    'fdm/jsbsim/fcs/steer-pos-deg': m.steer ?? m.rudder * 10,
    'sim/model/c172p/cockpit/yoke-aileron': m.aileron,
    'sim/model/c172p/cockpit/yoke-elevator': m.elevator,
    'sim/model/c172p/cockpit/pedals-rudder': -m.rudder,
    'sim/model/c172p/cockpit/flaps-lever': m.flapLever,
    'controls/engines/current-engine/throttle': m.throttle,
    'controls/engines/current-engine/mixture': m.mixture,
    // Aviation gasoline weighs six pounds a gallon, shared between two wing tanks.
    'consumables/fuel/tank[0]/indicated-level-gal_us': m.fuelLbs / 12,
    'consumables/fuel/tank[1]/indicated-level-gal_us': m.fuelLbs / 12,
    // Engine instruments, estimated from how fast the engine turns.
    'engines/active-engine/indicated-oil-final-temperature-degf': m.rpm > 300 ? 180 : 60,
    'engines/active-engine/indicated-oil-pressure-psi': m.rpm > 300 ? 40 + m.rpm * 0.015 : 0,
    'systems/electrical/amps': m.rpm > 900 ? 3 : -8,
    'systems/vacuum/suction-inhg': m.rpm > 300 ? Math.min(5.1, 3.2 + m.rpm / 1000) : 0,
    'sim/model/c172p/local-time-seconds': m.clock * 3600,
  };
}

/** Wings carry the weight once flying; on the ground they take it up as speed builds. */
export function wingFlex(load: number, onGround: boolean, ias: number): number {
  const carried = onGround ? Math.min(1, (ias / 140) ** 2) : 1;
  return Math.max(-0.5, Math.min(2.5, load)) * 0.13 * carried;
}

export function jetValues(m: Motion): Values {
  const values: Values = {
    // Scaled so the surfaces reach the real aircraft's limits: about 20 degrees.
    'sim/multiplay/generic/float[7]': m.aileron * 0.55,
    'sim/multiplay/generic/float[8]': m.aileron * 0.55,
    'sim/multiplay/generic/float[9]': m.elevator * 0.7,
    'sim/multiplay/generic/float[11]': -m.rudder * 0.87,
    'surface-positions/flap-pos-norm': m.flaps,
    'systems/hydraulic/elevator-manual': m.elevator,
    'systems/hydraulic/aileron-manual': m.aileron,
    // The model's pedals slide aft for a positive value on the left pedal and forward on the right: right rudder is positive.
    'controls/flight/rudder': m.rudder,
    'controls/flight/elevator-trim': m.trim * 0.1,
    'controls/flight/flaps': m.flapLever,
    'controls/flight/speedbrake-norm': m.speedbrakeLever,
    'sim/systems/wingflexer/z-m': m.flex,
  };
  for (let i = 0; i < 3; i++) values[`gear/gear[${i}]/position-norm`] = m.gear;
  for (let i = 0; i < 2; i++) {
    values[`controls/engines/engine[${i}]/throttle`] = m.throttle;
    // The model turns each fan by 5 rpm for each unit of this property, in its own direction: give it the drawn speed over 5.
    values[`engines/engine[${i}]/n1`] = fanDrawnRpm(m.n1s?.[i] ?? m.rpm) / 5;
    values[`engines/engine[${i}]/reverser-pos-norm`] = m.reverser;
  }
  const { left, right } = spoilerAngles({ wheel: m.aileron, brake: m.speedbrake, ground: m.groundSpoilers });
  // FlightGear numbers the panels from the left tip to the right tip.
  [...left].reverse().concat(right).forEach((deg, i) => {
    // The inboard ground spoilers are animated in degrees, the others as fractions.
    const full = [60, 33, 33, 38, 38, -1, -1, 38, 38, 33, 33, 60][i];
    values[`controls/flight/spoiler-${i + 1}`] = deg / full;
  });
  return values;
}
