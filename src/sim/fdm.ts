import { groundSpoilers } from './spoilers';
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
import { AIRCRAFT, type Aircraft } from './aircraft';
import { crashReason, type Impact } from './crash';
import { egtC } from './egt';
import { windmillRpm } from './engineSpeed';
import { trackOf } from './instruments';
import { nosewheelCommand, slew, STEER_RATE } from './steering';
import { createGusts, type Roughness } from './air';
import { createBrakes, KT_TO_FPS, type Autobrake } from './brakes';

export const STEP = 1 / 120;

export interface Start {
  lat: number; lon: number; headingTrue: number; groundElevFt: number;
  /** Omit to start on the ground. */
  altFt?: number;
  /** Start configured for landing. */
  approach?: boolean;
  /** Air start at this indicated speed (knots) rather than the aircraft's cruise or approach speed. */
  kts?: number;
  /** Jet on the ground: leave the engines shut down (cold and dark). */
  cold?: boolean;
}

/** Positive means: nose down (elevator and trim alike), roll right, yaw right, more throttle or flap, as in JSBSim. */
export interface Controls {
  elevator: number; aileron: number; rudder: number; throttle: number; trim: number; brake: number;
  /** The toe brakes on their own (pedals that have them): each side takes the larger of this and `brake`. Unset when not used. */
  brakeLeft?: number; brakeRight?: number;
  /** 0 is up, 1 is fully down. */
  flaps: number;
  /** 1 is down. */
  gear: number;
  speedbrake: number;
  /** 737 only: 1 with the reverse thrust levers pulled. */
  reverse: number;
  /** 1 is full rich. Piston engines only. */
  mixture: number;
  /** 737 only: the autobrake selector, 0 OFF, 1, 2, 3, 4 MAX, 5 RTO (see brakes.ts). Left out means OFF. */
  autobrake?: Autobrake;
}

export interface Assets {
  moduleUrl: string; wasmUrl: string;
  /** Reads a file under public/jsbsim. */
  readFile: (path: string) => Promise<string>;
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

export async function createFdm({ moduleUrl, wasmUrl, readFile }: Assets, aircraft: Aircraft = AIRCRAFT.c172) {
  const files = await Promise.all(aircraft.files.map(async f => [f, await readFile(f)] as const));

  async function build() {
    const sdk = await JSBSimSdk.create({ moduleUrl, wasmUrl, log: { console: false } });
    for (const [path, text] of files) sdk.writeDataFile(path, text);
    sdk.configurePaths({ rootDir: '/runtime', aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
    if (!sdk.loadModel(aircraft.model)) throw new Error(`JSBSim could not load the ${aircraft.name}`);
    sdk.setDt(STEP);
    return sdk;
  }
  let sdk = await build();
  let used = false;

  const brakes = createBrakes(aircraft.brakes);
  /** How much of the dry friction the runway keeps (brakes.ts: `surfaceFactor`). */
  let surface = 1, ambientC = 15;
  const get = (p: string) => sdk.getPropertyValue(p);
  const set = (p: string, v: number) => sdk.setPropertyValue(p, v);

  /** Level-cruise throttle and trim for air starts were found with JSBSim's trim routine. */
  /** Places the aircraft and returns the control positions it should start with. */
  async function reset(start: Start): Promise<Controls> {
    const air = start.altFt !== undefined;
    holdHeading = null;
    wingBias = 0;
    lifting = false;
    reverser = 0;
    brakes.reset(ambientC);
    wind.north = wind.east = 0;
    // A plain JSBSim reset keeps history from the last flight, which can throw the
    // aircraft into a spin, so each new flight gets a fresh instance.
    if (used) {
      const old = sdk;
      sdk = await build();
      old.destroy();
    }
    used = true;
    parked = tapped = false;
    steerCmd = 0;
    set('ic/lat-geod-deg', start.lat);
    set('ic/long-gc-deg', start.lon);
    set('ic/terrain-elevation-ft', start.groundElevFt);
    set('ic/psi-true-deg', start.headingTrue);
    set('ic/theta-deg', 0);
    set('ic/phi-deg', 0);
    const trimmed = start.approach ? aircraft.approach : aircraft.air;
    set('ic/vc-kts', air ? start.kts ?? trimmed.kts : 0);
    if (air) set('ic/h-sl-ft', start.altFt!);
    else set('ic/h-agl-ft', aircraft.groundHeightFt);
    const c: Controls = {
      elevator: 0, aileron: 0, rudder: 0, brake: 0, speedbrake: 0, reverse: 0, mixture: 1,
      flaps: start.approach ? aircraft.approach.flaps : 0, gear: air && !start.approach && aircraft.retractableGear ? 0 : 1,
      throttle: air ? trimmed.throttle : 0, trim: air ? trimmed.trim : aircraft.takeoffTrim,
    };
    // High up a piston engine wants more throttle and a leaner mixture.
    if (air && !aircraft.jet) {
      c.throttle = Math.min(1, c.throttle + Math.max(0, start.altFt! - 4500) / 20000);
      c.mixture = Math.max(0.75, Math.min(1, 1 - (start.altFt! - 3000) / 25000));
    }
    // Gear starts where it is commanded, not part way through moving.
    if (aircraft.retractableGear) set('gear/gear-pos-norm', c.gear);
    if (start.approach) set('fcs/flap-pos-norm', c.flaps);
    apply(c);
    set('fcs/mixture-cmd-norm', c.mixture);
    sdk.runIc();
    // A cold and dark jet keeps its engines off; JSBSim loads them stopped.
    if (!(start.cold && aircraft.jet && !air)) set('propulsion/set-running', -1);
    // Engines start at full power and take seconds to slow to the throttle's setting,
    // so let them, then put the aircraft back where it began.
    if (aircraft.jet || !air) {
      for (let t = 0; t < 10; t += STEP) sdk.run();
      sdk.runIc();
    }
    parked = !air;
    return c;
  }

  /**
   * One engine on or off (the jet's start sequence and fuel lever are the systems layer's: it calls this when
   * an engine lights up and when it is shut down). Switching on is instant at idle; the displays are drawn
   * by the systems layer while an engine starts, so there is no jump.
   */
  function engine(i: number, on: boolean) {
    if (!aircraft.jet) return;
    set('propulsion/active_engine', i);
    if (on) {
      set('propulsion/cutoff_cmd', 0);
      set('propulsion/set-running', i);
      // JSBSim starts a running engine with its N1 high and lets it settle; start it at idle, where the displays left it.
      set(`propulsion/engine[${i}]/n1`, 22);
      set(`propulsion/engine[${i}]/n2`, 58.5);
    } else set('propulsion/cutoff_cmd', 1);
    set('propulsion/active_engine', -1);
  }

  /** The auxiliary power unit burns fuel from the left tank. */
  function burn(lbs: number) {
    if (!aircraft.jet || lbs <= 0) return;
    set('propulsion/tank[0]/contents-lbs', Math.max(0, get('propulsion/tank[0]/contents-lbs') - lbs));
  }

  /** The parking brake holds a new flight on the ground until power is added or the brakes are tapped. */
  let parked = false, tapped = false;

  let lifting = false, reverser = 0, steerCmd = 0;
  const onGround = () => [0, 1, 2].some(i => get(`gear/unit[${i}]/WOW`) > 0);

  function apply(c: Controls) {
    set('fcs/elevator-cmd-norm', c.elevator);
    set('fcs/aileron-cmd-norm', c.aileron);
    // JSBSim's rudder command is positive to the left.
    set('fcs/rudder-cmd-norm', -c.rudder);
    // The nose wheel follows the rudder, a lot at taxi speed and a little in the take-off and landing roll.
    steerCmd = slew(steerCmd, nosewheelCommand(c.rudder, get('velocities/vg-fps') / 1.68781, get('gear/unit[0]/WOW') > 0, aircraft.steer), STEER_RATE, STEP);
    set('fcs/steer-cmd-norm', steerCmd);
    let throttle = c.throttle;
    if (aircraft.jet) {
      // The sleeves only open on the ground, taking two seconds, and then the engines spool up.
      const speed = get('velocities/vg-fps') / 1.68781;
      const want = c.reverse && onGround() && speed > 30 ? 1 : 0;
      reverser += clamp(want - reverser, STEP / 2);
      for (let i = 0; i < 2; i++) set(`propulsion/engine[${i}]/reverser-angle-rad`, reverser * 2.6);
      // Full reverse thrust down to about 70 knots, then brought back to idle by 40 (the engines would swallow what the wheels throw up).
      if (want && reverser > 0.9) throttle = Math.max(throttle, 0.6 * Math.max(0, Math.min(1, (speed - 40) / 30)) + 0.05);
    }
    for (let i = 0; i < aircraft.engines; i++) set(`fcs/throttle-cmd-norm[${i}]`, throttle);
    if (aircraft.retractableGear) set('gear/gear-cmd-norm', c.gear);
    // The ground spoilers look after themselves, and take the flight spoilers up with them.
    if (aircraft.jet) lifting = groundSpoilers(lifting, onGround(), c.throttle, get('velocities/vg-fps') / 1.68781);
    set('fcs/speedbrake-cmd-norm', lifting ? 1 : c.speedbrake);
    if (aircraft.jet) set('fcs/spoiler-cmd-norm', lifting ? 1 : 0);
    if (!aircraft.jet) {
      set('fcs/mixture-cmd-norm', c.mixture);
      // Enriching the mixture of a stopped engine cranks it: the starter runs until it fires (JSBSim fires it at about 450 rpm).
      set('propulsion/magneto_cmd', 3);
      set('propulsion/starter_cmd', c.mixture > 0.25 && get('propulsion/total-fuel-lbs') > 1 && get('propulsion/engine/propeller-rpm') < 500 ? 1 : 0);
    }
    set('fcs/flap-cmd-norm', c.flaps);
    set('fcs/pitch-trim-cmd-norm', c.trim);
    if (c.brake > 0.5) tapped = true;
    else if (tapped || c.throttle > 0.12) parked = false;
    if (!parked) tapped = false;
    const left = parked ? 1 : Math.max(c.brake, c.brakeLeft ?? 0), right = parked ? 1 : Math.max(c.brake, c.brakeRight ?? 0), most = Math.max(left, right);
    const mains = get('gear/unit[1]/WOW') > 0 || get('gear/unit[2]/WOW') > 0;
    const out = brakes.update({
      dt: STEP, onGround: onGround(), mainsDown: mains, groundFps: get('velocities/vg-fps'), weightLbs: get('inertia/weight-lbs'),
      pedal: most, parking: parked, throttle: c.throttle, autobrake: aircraft.jet ? c.autobrake ?? 0 : 0, surface, ambientC, jet: aircraft.jet,
    });
    set('ground/static-friction-factor', out.staticFactor);
    // Toe brakes: each wheel takes the larger of its own toe brake and the common brake. The brake model works out one
    // position for the harder of the two (antiskid, heat, autobrake); the lighter side gets its share of it.
    const share = (p: number) => (parked || most < 1e-3 ? 1 : p / most);
    set('fcs/left-brake-cmd-norm', out.position * share(left));
    set('fcs/right-brake-cmd-norm', out.position * share(right));
  }

  const WIND_RATE_FPS = 5; // Per second: a sudden gust would throw the aircraft about.
  const wind = { north: 0, east: 0, toNorth: 0, toEast: 0 };
  const ease = (from: number, to: number) => from + clamp(to - from, WIND_RATE_FPS * STEP);

  /** Wind given as the true direction it blows from. It builds up over a few seconds. */
  function setWind(fromDeg: number, kts: number) {
    const r = (fromDeg * Math.PI) / 180, fps = kts * 1.68781;
    wind.toNorth = -fps * Math.cos(r);
    wind.toEast = -fps * Math.sin(r);
  }

  const gusts = createGusts();
  let rough: Roughness = { across: 0, upDown: 0 };
  /** Degrees hotter or colder than the standard atmosphere. */
  let warmth = 0;
  const setRoughness = (value: Roughness) => { rough = value; };
  /** The temperature at the field, which sets how thick the air is. */
  const setAir = (tempC: number) => { warmth = (tempC - (15 - 0.0019812 * 439)) * 1.8; ambientC = tempC; };
  /** What the runway is like: the share of the dry friction it keeps, 1 dry down to about 0.1 on ice (see `surfaceFactor`). */
  const setSurface = (factor: number) => { surface = Math.max(0.05, Math.min(1, factor)); };

  function step() {
    wind.north = ease(wind.north, wind.toNorth);
    wind.east = ease(wind.east, wind.toEast);
    const gust = gusts(STEP, rough, { tasFps: get('velocities/vt-fps'), aglFt: get('position/h-agl-ft'), spanFt: aircraft.spanFt });
    set('atmosphere/wind-north-fps', wind.north + gust.north);
    set('atmosphere/wind-east-fps', wind.east + gust.east);
    set('atmosphere/wind-down-fps', gust.down);
    set('atmosphere/delta-T', warmth);
    return sdk.run();
  }

  let holdHeading: number | null = null;
  let wingBias = 0;
  /**
   * Easy handling: when you let go it holds your heading, in the air with aileron
   * and on the ground with rudder, against propeller torque. In the Cessna it
   * also steadies the nose, so that it does not porpoise. In both, keys held down
   * cannot roll the aircraft over, dive it or stall it.
   */
  function assist(c: Controls): Controls {
    const airborne = get('position/h-agl-ft') > 8;
    const out = { ...c };
    const heading = get('attitude/psi-deg');
    if (airborne && !aircraft.jet && c.elevator === 0) out.elevator = clamp(1.5 * get('velocities/q-rad_sec'), 0.25);
    // A held key gives all the elevator there is, enough to strike the tail or stall. Pulling,
    // the pull eases as the nose reaches a comfortable climbing attitude.
    if (c.elevator < 0) {
      const room = (aircraft.jet ? 15 : 10) - get('attitude/theta-deg');
      const pull = Math.max(0, Math.min(aircraft.jet ? 0.5 : 0.6, 0.08 * room - 4 * get('velocities/q-rad_sec')));
      out.elevator = Math.max(c.elevator, -pull);
    }
    // And a long push stops at a descending attitude, short of a dive.
    if (airborne && c.elevator > 0) {
      const room = get('attitude/theta-deg') + 10;
      out.elevator = Math.min(c.elevator, Math.max(0, Math.min(0.5, 0.08 * room + 4 * get('velocities/q-rad_sec'))));
    }
    // Rudder held in the air would roll the aircraft over: less of it, with the wings held level.
    if (airborne && c.rudder !== 0 && c.aileron === 0) {
      holdHeading = null;
      out.rudder = clamp(c.rudder, aircraft.jet ? 0.25 : 0.5);
      out.aileron = clamp(-0.04 * get('attitude/phi-deg') - 0.5 * get('velocities/p-rad_sec'), 0.8);
      return out;
    }
    // A held turn key rolls to a firm turn and stays there.
    if (airborne && c.aileron !== 0) {
      const way = Math.sign(c.aileron);
      const allowed = 0.04 * (33 - way * get('attitude/phi-deg')) - 0.8 * way * get('velocities/p-rad_sec');
      out.aileron = way * Math.min(Math.abs(c.aileron), Math.max(-0.5, allowed));
    }
    if (airborne ? c.aileron !== 0 : c.rudder !== 0) {
      holdHeading = null;
      return out;
    }
    holdHeading ??= heading;
    const error = ((holdHeading - heading + 540) % 360) - 180;
    if (airborne) {
      const bankError = clamp(error, 15) - get('attitude/phi-deg');
      wingBias = clamp(wingBias + 0.004 * bankError * STEP, 0.15);
      out.aileron = clamp(wingBias + 0.02 * bankError - 0.3 * get('velocities/p-rad_sec'), 0.3);
    } else {
      out.rudder = clamp(0.15 * error - 2 * get('velocities/r-rad_sec'), 1);
    }
    return out;
  }

  /** Ground height under the aircraft, for the landing gear. */
  const setGround = (elevFt: number) => set('position/terrain-elevation-asl-ft', elevFt);

  /** What the crash judgement looks at, read fresh from the flight model. */
  const impact = (): Impact => ({
    aglFt: get('position/h-agl-ft'),
    vsFpm: get('velocities/h-dot-fps') * 60,
    pitch: get('attitude/theta-deg'),
    roll: get('attitude/phi-deg'),
    gearPos: aircraft.retractableGear ? get('gear/gear-pos-norm') : 1,
    groundHeightFt: aircraft.groundHeightFt,
    onGround: onGround(),
    wingReachFt: aircraft.wingReachFt,
    wingClearFt: aircraft.wingClearFt,
    gsKts: get('velocities/vg-fps') / 1.68781,
    hardFpm: aircraft.hardFpm,
  });
  /**
   * After a crash the flight goes on where it is: the aircraft is put level on the ground surface right under where it
   * struck (on its wheels, at the parked ride height), at rest, and keeps its heading, fuel, engines and controls.
   * Only the flight model's own attitude and velocity can be set in JSBSim by way of the initial conditions, so this runs them
   * again on the same instance. `groundFt` is the terrain height the flight model was given.
   */
  function recover(groundFt: number) {
    const s = state();
    const lat = s.lat, lon = s.lon, heading = s.headingTrue;
    const flaps = get('fcs/flap-pos-norm'), engines = aircraft.jet ? [0, 1].map(i => get(`propulsion/engine[${i}]/n1`) > 5) : [true];
    for (const w of ['north', 'east', 'down']) set(`atmosphere/wind-${w}-fps`, 0);
    set('ic/lat-geod-deg', lat);
    set('ic/long-gc-deg', lon);
    set('ic/terrain-elevation-ft', groundFt);
    set('position/terrain-elevation-asl-ft', groundFt);
    set('ic/psi-true-deg', heading);
    set('ic/theta-deg', 0);
    set('ic/phi-deg', 0);
    set('ic/vg-kts', 0);
    set('ic/h-agl-ft', aircraft.groundHeightFt);
    // A wreck has its gear down: there is nothing to slide on otherwise.
    if (aircraft.retractableGear) set('gear/gear-pos-norm', 1);
    set('fcs/flap-pos-norm', flaps);
    sdk.runIc();
    if (!aircraft.jet) set('propulsion/set-running', -1);
    else engines.forEach((on, i) => { if (on) { set('propulsion/active_engine', i); set('propulsion/set-running', i); } });
    if (aircraft.jet) set('propulsion/active_engine', -1);
    holdHeading = null;
    wingBias = 0;
    lifting = false;
    reverser = 0;
    parked = false;
  }

  /** The verdict of this moment alone; the page uses a flight guard, which is patient. */
  const crash = () => crashReason(impact());

  const state = () => ({
    lat: get('position/lat-geod-deg'),
    lon: get('position/long-gc-deg'),
    altFt: get('position/h-sl-ft'),
    aglFt: get('position/h-agl-ft'),
    pitch: get('attitude/theta-deg'),
    roll: get('attitude/phi-deg'),
    headingTrue: get('attitude/psi-deg'),
    ias: get('velocities/vc-kts'),
    groundKts: get('velocities/vg-fps') / 1.68781,
    /** The way the aircraft is moving over the ground, degrees true: the heading, plus the drift of the wind. */
    trackTrue: trackOf(get('velocities/v-east-fps'), get('velocities/v-north-fps'), get('attitude/psi-deg')),
    vsFpm: get('velocities/h-dot-fps') * 60,
    rpm: aircraft.jet ? 0 : Math.max(get('propulsion/engine/propeller-rpm'), windmillRpm(get('velocities/vc-kts'))),
    n1: aircraft.jet ? get('propulsion/engine[0]/n1') : 0,
    engines: aircraft.jet ? [0, 1].map(i => {
      const n2 = get(`propulsion/engine[${i}]/n2`), pps = get(`propulsion/engine[${i}]/fuel-flow-rate-pps`);
      return { n1: get(`propulsion/engine[${i}]/n1`), n2, fuelPph: pps * 3600, egtC: egtC(n2, pps, get('position/h-sl-ft'), get('propulsion/tat-c')) };
    }) : [],
    fuelLbs: get('propulsion/total-fuel-lbs'),
    /** Left wing, right wing and centre tank (the 737 only). */
    tanks: (aircraft.jet ? [0, 1, 2].map(i => get(`propulsion/tank[${i}]/contents-lbs`)) : [0, 0, 0]) as [number, number, number],
    weightLbs: get('inertia/weight-lbs'),
    mach: get('velocities/mach'),
    flapsNorm: get('fcs/flap-pos-norm'),
    speedbrakePos: aircraft.jet ? get('fcs/speedbrake-pos-norm') : 0,
    groundSpoilerPos: aircraft.jet ? get('fcs/spoiler-pos-norm') : 0,
    onGround: onGround(),
    /** The nose wheel's angle in degrees, positive to the right. */
    steerDeg: get('fcs/steer-pos-deg'),
    parked,
    reverserPos: reverser,
    /** The brakes: the friction they give now, their temperature, and where the autobrake stands (0 when disarmed). */
    brakeMu: brakes.mu,
    brakeTempC: brakes.tempC,
    autobrake: brakes.autobrake as Autobrake,
    autobrakeOn: brakes.active,
    autobrakeDisarmed: brakes.disarmed,
    surface,
    /** Load factor: 1 in level flight. */
    load: get('accelerations/Nz'),
    gearPos: aircraft.retractableGear ? get('gear/gear-pos-norm') : 1,
    rollRate: (get('velocities/p-rad_sec') * 180) / Math.PI,
    pitchRate: (get('velocities/q-rad_sec') * 180) / Math.PI,
    yawRate: (get('velocities/r-rad_sec') * 180) / Math.PI,
    slip: get('accelerations/Ny'),
    alphaDeg: get('aero/alpha-deg'),
  });

  return { step, apply, reset, engine, burn, setWind, setAir, setSurface, setRoughness, setGround, recover, state, assist, crash, impact, get, set };
}

export type FlightState = ReturnType<Awaited<ReturnType<typeof createFdm>>['state']>;
