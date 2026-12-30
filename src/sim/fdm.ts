import { JSBSimSdk } from '@0x62/jsbsim-wasm';

export const STEP = 1 / 120;
const FILES = ['aircraft/c172p/c172p.xml', 'engine/eng_io320.xml', 'engine/prop_75in2f.xml'];

export interface Start {
  lat: number; lon: number; headingTrue: number; groundElevFt: number;
  /** Omit to start on the ground. */
  altFt?: number;
}

/** Positive means: nose down, roll right, yaw right, more throttle or flap, nose-up trim as in JSBSim. */
export interface Controls {
  elevator: number; aileron: number; rudder: number; throttle: number; flaps: number; trim: number; brake: number;
}

export interface Assets {
  moduleUrl: string; wasmUrl: string;
  /** Reads a file under public/jsbsim. */
  readFile: (path: string) => Promise<string>;
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

export async function createFdm({ moduleUrl, wasmUrl, readFile }: Assets) {
  const files = await Promise.all(FILES.map(async f => [f, await readFile(f)] as const));

  async function build() {
    const sdk = await JSBSimSdk.create({ moduleUrl, wasmUrl, log: { console: false } });
    for (const [path, text] of files) sdk.writeDataFile(path, text);
    sdk.configurePaths({ rootDir: '/runtime', aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
    if (!sdk.loadModel('c172p')) throw new Error('JSBSim could not load the c172p');
    sdk.setDt(STEP);
    return sdk;
  }
  let sdk = await build();
  let used = false;

  const get = (p: string) => sdk.getPropertyValue(p);
  const set = (p: string, v: number) => sdk.setPropertyValue(p, v);

  /** Level-cruise throttle and trim for air starts were found with JSBSim's trim routine. */
  /** Places the aircraft and returns the control positions it should start with. */
  async function reset(start: Start): Promise<Controls> {
    const air = start.altFt !== undefined;
    holdHeading = null;
    wingBias = 0;
    // A plain JSBSim reset keeps history from the last flight, which can throw the
    // aircraft into a spin, so each new flight gets a fresh instance.
    if (used) {
      const old = sdk;
      sdk = await build();
      old.destroy();
    }
    used = true;
    set('ic/lat-geod-deg', start.lat);
    set('ic/long-gc-deg', start.lon);
    set('ic/terrain-elevation-ft', start.groundElevFt);
    set('ic/psi-true-deg', start.headingTrue);
    set('ic/theta-deg', 0);
    set('ic/phi-deg', 0);
    set('ic/vc-kts', air ? 100 : 0);
    if (air) set('ic/h-sl-ft', start.altFt!);
    else set('ic/h-agl-ft', 4.5);
    const c: Controls = { elevator: 0, aileron: 0, rudder: 0, throttle: air ? 0.73 : 0, flaps: 0, trim: air ? 0.19 : 0, brake: 0 };
    apply(c);
    set('fcs/mixture-cmd-norm', 1);
    sdk.runIc();
    set('propulsion/set-running', -1);
    return c;
  }

  function apply(c: Controls) {
    set('fcs/elevator-cmd-norm', c.elevator);
    set('fcs/aileron-cmd-norm', c.aileron);
    // JSBSim's rudder command is positive to the left.
    set('fcs/rudder-cmd-norm', -c.rudder);
    set('fcs/throttle-cmd-norm', c.throttle);
    set('fcs/flap-cmd-norm', c.flaps);
    set('fcs/pitch-trim-cmd-norm', c.trim);
    set('fcs/left-brake-cmd-norm', c.brake);
    set('fcs/right-brake-cmd-norm', c.brake);
  }

  /** Wind given as the true direction it blows from. */
  function setWind(fromDeg: number, kts: number) {
    const r = (fromDeg * Math.PI) / 180, fps = kts * 1.68781;
    set('atmosphere/wind-north-fps', -fps * Math.cos(r));
    set('atmosphere/wind-east-fps', -fps * Math.sin(r));
  }

  let holdHeading: number | null = null;
  let wingBias = 0;
  /**
   * Easy handling: when you let go it holds your heading, in the air with aileron
   * and on the ground with rudder, against propeller torque.
   */
  function assist(c: Controls): Controls {
    const airborne = get('position/h-agl-ft') > 8;
    const out = { ...c };
    const heading = get('attitude/psi-deg');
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
    vsFpm: get('velocities/h-dot-fps') * 60,
    rpm: get('propulsion/engine/propeller-rpm'),
    yawRate: (get('velocities/r-rad_sec') * 180) / Math.PI,
    slip: get('accelerations/Ny'),
  });

  return { step: () => sdk.run(), apply, reset, setWind, setGround, state, assist };
}

export type FlightState = ReturnType<Awaited<ReturnType<typeof createFdm>>['state']>;
