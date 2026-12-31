/**
 * A modest 737 systems layer: battery and electrics, APU, engine start, fuel pumps and crossfeed,
 * hydraulics, bleed air and pressurisation, with the annunciators and messages they raise.
 *
 * It is honest about what it is: the flight model (JSBSim) has no electrical, hydraulic or pneumatic
 * systems, so these are small state machines that sit beside it. What they do change in the flight:
 * whether the engines run (start sequence, fuel lever, fuel feed), whether the displays and radios have
 * power, and the cabin altitude. The hydraulics and the bleed air are shown, not flown (no control loss).
 * The ordinary start ("ready") leaves everything on and the engines running, as the simulator always
 * began. The cold and dark start (ground only) has every switch off and starts from the battery.
 *
 * The switch panel and the bus arrangement follow the 737NG overhead in outline; the numbers are
 * round figures chosen to look right, not Boeing data. Written for this project; the sequence of a start
 * (starter to 25% N2, light-off with the fuel lever, starter cut-out near 56%) is common knowledge.
 */

export const IDLE_N1 = 22, IDLE_N2 = 58.5;

/** Every switch the flight deck has for these systems. true is the usual "on" position. */
export interface Switches {
  battery: boolean;
  /** Ground power connected and selected: only on the ground. */
  extPower: boolean;
  /** The APU master switch (OFF or ON); START is the `apuStart` action. */
  apu: boolean;
  apuGen: boolean;
  gen: [boolean, boolean];
  apuBleed: boolean;
  bleed: [boolean, boolean];
  /** The isolation valve between the two bleed ducts (open: AUTO or OPEN). */
  isolation: boolean;
  pack: [boolean, boolean];
  /** The fuel levers: true is IDLE, false is CUTOFF. */
  lever: [boolean, boolean];
  /** The engine start switches: true is GRD (latched until the starter cuts out). */
  start: [boolean, boolean];
  /** Left forward and aft, right forward and aft, centre left and centre right. */
  pumps: [boolean, boolean, boolean, boolean, boolean, boolean];
  crossfeed: boolean;
  /** Engine driven pumps 1 and 2, electric pumps 1 and 2. */
  hydEng: [boolean, boolean];
  hydElec: [boolean, boolean];
}

export type SwitchName = keyof Switches;

export type EngineState = 'off' | 'crank' | 'start' | 'run' | 'down';

export interface Message {
  text: string;
  level: 'warning' | 'caution' | 'advisory';
}

/** What the flight model and the aircraft tell the systems each step. */
export interface Inputs {
  dt: number;
  onGround: boolean;
  /** Aircraft true altitude, feet. */
  altFt: number;
  ias: number;
  /** Outside air temperature, degrees C (at the aircraft; a sea-level 15 is fine on the ground). */
  oatC: number;
  /** Left, right (and centre) tank contents, pounds: wings first, centre last. */
  tanks: [number, number, number];
  /** The flight model's own figures for each engine, used while that engine runs. */
  engines: { n1: number; n2: number; egtC: number; fuelPph: number }[];
}

export type LampName =
  | 'bat-disch' | 'standby-off' | 'transfer-1' | 'transfer-2' | 'gen-off-1' | 'gen-off-2' | 'apu-gen-off'
  | 'hyd-eng-1' | 'hyd-eng-2' | 'hyd-elec-1' | 'hyd-elec-2'
  | 'fuel-lfwd' | 'fuel-laft' | 'fuel-rfwd' | 'fuel-raft' | 'fuel-ctr-l' | 'fuel-ctr-r'
  | 'pack-1' | 'pack-2' | 'eng-valve-1' | 'eng-valve-2' | 'spar-valve-1' | 'spar-valve-2' | 'xfeed-open' | 'grd-pwr' | 'cab-alt';

export const LAMPS: LampName[] = [
  'bat-disch', 'standby-off', 'transfer-1', 'transfer-2', 'gen-off-1', 'gen-off-2', 'apu-gen-off', 'hyd-eng-1', 'hyd-eng-2', 'hyd-elec-1', 'hyd-elec-2',
  'fuel-lfwd', 'fuel-laft', 'fuel-rfwd', 'fuel-raft', 'fuel-ctr-l', 'fuel-ctr-r', 'pack-1', 'pack-2', 'eng-valve-1', 'eng-valve-2', 'spar-valve-1', 'spar-valve-2', 'xfeed-open', 'grd-pwr', 'cab-alt',
];

/** Colours of the lamps: amber for a fault, blue for a state. */
export const LAMP_COLOUR: Record<LampName, 'amber' | 'blue' | 'red'> = {
  'bat-disch': 'amber', 'standby-off': 'amber', 'transfer-1': 'amber', 'transfer-2': 'amber', 'gen-off-1': 'blue', 'gen-off-2': 'blue', 'apu-gen-off': 'blue',
  'hyd-eng-1': 'amber', 'hyd-eng-2': 'amber', 'hyd-elec-1': 'amber', 'hyd-elec-2': 'amber',
  'fuel-lfwd': 'amber', 'fuel-laft': 'amber', 'fuel-rfwd': 'amber', 'fuel-raft': 'amber', 'fuel-ctr-l': 'amber', 'fuel-ctr-r': 'amber',
  'pack-1': 'amber', 'pack-2': 'amber', 'eng-valve-1': 'blue', 'eng-valve-2': 'blue', 'spar-valve-1': 'blue', 'spar-valve-2': 'blue',
  'xfeed-open': 'blue', 'grd-pwr': 'blue', 'cab-alt': 'amber',
};

export const READY_SWITCHES: Switches = {
  battery: true, extPower: false, apu: false, apuGen: false, gen: [true, true], apuBleed: false, bleed: [true, true], isolation: true, pack: [true, true],
  lever: [true, true], start: [false, false], pumps: [true, true, true, true, true, true], crossfeed: false, hydEng: [true, true], hydElec: [true, true],
};

export const COLD_SWITCHES: Switches = {
  battery: false, extPower: false, apu: false, apuGen: false, gen: [false, false], apuBleed: false, bleed: [false, false], isolation: true, pack: [false, false],
  lever: [false, false], start: [false, false], pumps: [false, false, false, false, false, false], crossfeed: false, hydEng: [false, false], hydElec: [false, false],
};

/** Standard atmosphere pressure at an altitude, pounds per square inch. */
export function pressurePsi(altFt: number): number {
  const h = Math.max(-1000, altFt);
  return h < 36089 ? 14.696 * (1 - 6.8755856e-6 * h) ** 5.2559 : 14.696 * 0.22336 * Math.exp(-(h - 36089) / 20806);
}

/** The altitude at which the standard pressure is `psi`: the inverse of pressurePsi. */
export function altitudeOfPressure(psi: number): number {
  const p = psi / 14.696;
  if (p >= 0.22336) return (1 - p ** (1 / 5.2559)) / 6.8755856e-6;
  return 36089 - 20806 * Math.log(p / 0.22336);
}

/** The most the cabin is allowed above the outside pressure, psi, and the highest cabin altitude the schedule allows. */
export const MAX_DIFF_PSI = 7.8, MAX_CABIN_FT = 8000, MAX_RELIEF_PSI = 8.65;

/** Where the automatic pressurisation sends the cabin for a flight altitude: the field's height until the pressure difference limit bites. */
export function cabinTarget(flightFt: number, fieldFt: number): number {
  const wanted = altitudeOfPressure(pressurePsi(flightFt) + MAX_DIFF_PSI);
  return Math.min(MAX_CABIN_FT, Math.max(fieldFt, wanted));
}

const move = (from: number, to: number, step: number) => from + Math.max(-step, Math.min(step, to - from));
const bool6 = (v: boolean): Switches['pumps'] => [v, v, v, v, v, v];

export interface EngineOut {
  state: EngineState;
  n1: number; n2: number; egtC: number; fuelPph: number;
  /** The flight model should have this engine running. */
  running: boolean;
  /** Fuel is reaching the engine. */
  fed: boolean;
}

export function createSystems737(initial: 'ready' | 'cold' = 'ready') {
  let sw: Switches = structuredClone(initial === 'cold' ? COLD_SWITCHES : READY_SWITCHES);
  let preset = initial;
  let battery = initial === 'cold' ? 92 : 100;
  let apuRpm = 0, apuEgt = 15, apuStarting = false;
  const eng = [0, 1].map(() => ({ state: (initial === 'ready' ? 'run' : 'off') as EngineState, n1: initial === 'ready' ? IDLE_N1 : 0, n2: initial === 'ready' ? IDLE_N2 : 0, egtC: 15, fuelPph: 0, since: 0, starve: 0 }));
  const duct = initial === 'ready' ? [40, 40] : [0, 0];
  let hyd: [number, number] = initial === 'ready' ? [3000, 3000] : [0, 0];
  let cab: { altFt: number; rate: number; field: number } | null = null;
  const lampState = new Map<LampName, boolean>();
  let auto: { stage: number; since: number; every: number } | null = null;
  let time = 0;
  let last = {
    ac: [initial === 'ready', initial === 'ready'] as [boolean, boolean], bat: initial === 'ready', hot: true, standby: initial === 'ready',
    fed: [true, true], pumpOk: bool6(initial === 'ready'), hydPumps: [initial === 'ready', initial === 'ready', initial === 'ready', initial === 'ready'], packOk: [initial === 'ready', initial === 'ready'], startAir: [false, false],
  };

  function sources(inp: Inputs) {
    const apuReady = apuRpm >= 95;
    const genOk = [0, 1].map(i => sw.gen[i] && eng[i].state === 'run' && eng[i].n2 >= 50);
    const ext = sw.extPower && inp.onGround;
    // Each transfer bus takes its own engine generator, else the APU or ground power.
    const ac: [boolean, boolean] = [0, 1].map(i => genOk[i] || (sw.apuGen && apuReady) || ext) as [boolean, boolean];
    return { genOk, apuReady, ext, ac };
  }

  function step(inp: Inputs) {
    const dt = Math.min(inp.dt, 0.25);
    time += dt;
    const { genOk, apuReady, ext, ac } = sources(inp);
    const anyAc = ac[0] || ac[1];
    const hot = battery > 0;
    const bat = sw.battery && (hot || anyAc);
    const standby = sw.battery && (anyAc || battery > 0);
    last.ac = ac;
    last.bat = bat;
    last.hot = hot;
    last.standby = standby;

    // Battery: it feeds the buses when no engine generator, APU or ground power is on, and is charged by them.
    if (anyAc) battery = Math.min(100, battery + 0.04 * dt);
    else if (sw.battery) battery = Math.max(0, battery - (apuStarting ? 0.25 : 0.02) * dt);

    // The APU: a start needs the battery bus and fuel in the left tank, and takes about 25 seconds to reach 100%.
    const apuFuel = inp.tanks[0] > 20;
    if (!sw.apu || !bat || !apuFuel) apuStarting = false;
    if (sw.apu && bat && apuFuel && apuStarting) {
      apuRpm = move(apuRpm, 100, (apuRpm < 60 ? 3.4 : 4.4) * dt);
      if (apuRpm >= 99.9) apuStarting = false;
    } else if (sw.apu && bat && apuFuel && apuRpm > 50) {
      apuRpm = move(apuRpm, 100, 3 * dt);
    } else apuRpm = move(apuRpm, 0, (apuRpm > 50 ? 3 : 5) * dt);
    {
      const r = apuRpm / 100, hotter = apuRpm < 99 && (sw.apu && (apuStarting || apuRpm > 50));
      const target = inp.oatC + 330 * r + (hotter ? 280 * Math.exp(-(((apuRpm - 55) / 16) ** 2)) : 0);
      apuEgt += (target - apuEgt) * Math.min(1, dt / 4);
    }
    const apuRunning = apuRpm > 5 && sw.apu;
    const apuFuelPph = apuRunning ? 100 + 150 * (apuRpm / 100) : 0;
    const apuOnBus = sw.apuGen && apuReady;

    // Bleed air: each engine bleeds from its own N2, the APU when selected; the isolation valve joins the two ducts.
    const engBleed = [0, 1].map(i => (sw.bleed[i] && eng[i].n2 > 38 ? Math.min(45, 22 + 0.42 * (eng[i].n2 - 38) + 8) : 0));
    const apuBleed = sw.apuBleed && apuRpm >= 90 ? 38 : 0;
    const left = Math.max(engBleed[0], apuBleed), right = engBleed[1];
    const wantDuct = sw.isolation ? [Math.max(left, right), Math.max(left, right)] : [left, right];
    for (let i = 0; i < 2; i++) duct[i] = move(duct[i], wantDuct[i], (wantDuct[i] > duct[i] ? 25 : 12) * dt);
    const packOk = [0, 1].map(i => sw.pack[i] && duct[i] >= 15 && (bat || anyAc));
    last.packOk = packOk;

    // Fuel pumps: left pumps on transfer bus 1, right on 2; each centre pump on the bus of its own side.
    const tank = (i: number) => inp.tanks[i];
    const bus = [ac[0], ac[0], ac[1], ac[1], ac[0], ac[1]];
    const has = [tank(0) > 15, tank(0) > 15, tank(1) > 15, tank(1) > 15, tank(2) > 15, tank(2) > 15];
    const pumpOk = sw.pumps.map((on, i) => on && bus[i] && has[i]) as Switches['pumps'];
    last.pumpOk = pumpOk;
    const side = (i: number) => (i === 0 ? pumpOk[0] || pumpOk[1] || pumpOk[4] : pumpOk[2] || pumpOk[3] || pumpOk[5]);
    const sideFuel = (i: number) => (i === 0 ? tank(0) > 15 || tank(2) > 15 : tank(1) > 15 || tank(2) > 15);
    const feed = [0, 1].map(i => (side(i) || (sw.crossfeed && side(1 - i))) && sideFuel(i));
    // Without pumps an engine can still suck fuel from its own tank at lower levels, as a real one does.
    const suction = [0, 1].map(i => inp.altFt < 20000 && sideFuel(i));
    last.fed = feed;

    // The engines.
    const startAir = [0, 1].map(i => duct[i] >= 25 || inp.ias > 180);
    last.startAir = startAir as [boolean, boolean];
    for (let i = 0; i < 2; i++) {
      const e = eng[i], f = inp.engines[i];
      e.since += dt;
      const fuelOk = feed[i] || (e.state === 'run' && suction[i]);
      const set = (s: EngineState) => { if (e.state !== s) { e.state = s; e.since = 0; } };
      if (!bat && sw.start[i] && e.state !== 'run') sw.start[i] = false;
      const starter = sw.start[i] && bat && startAir[i] && e.state !== 'run';
      const windmill = inp.ias > 180 ? Math.min(24, 8 + inp.ias / 15) : 0;
      switch (e.state) {
        case 'run': {
          if (!sw.lever[i] || !fuelOk) {
            // Starved or cut off: the engine runs down from where it is.
            e.starve += dt;
            if (!sw.lever[i] || e.starve > 3) { set('down'); e.starve = 0; }
          } else e.starve = 0;
          if (f) { e.n1 = f.n1; e.n2 = f.n2; e.egtC = f.egtC; e.fuelPph = f.fuelPph; }
          break;
        }
        case 'start': {
          // Light-off has happened: N2 climbs to idle, the EGT overshoots and settles; the starter cuts out near 56%.
          if (!sw.lever[i] || !feed[i]) { sw.start[i] = false; set('down'); break; }
          e.n2 = Math.min(IDLE_N2, e.n2 + Math.max(1.1, (IDLE_N2 - e.n2) / 7) * dt);
          e.n1 = move(e.n1, e.n2 * (IDLE_N1 / IDLE_N2), 3 * dt);
          const p = (e.n2 - 22) / (IDLE_N2 - 22);
          e.egtC = move(e.egtC, inp.oatC + 120 + 480 * Math.exp(-(((p - 0.35) / 0.28) ** 2)) + 120 * p, 120 * dt);
          e.fuelPph = move(e.fuelPph, 380 + 300 * (1 - p), 400 * dt);
          if (e.n2 >= IDLE_N2 - 2.5) { sw.start[i] = false; set('run'); }
          break;
        }
        default: {
          // Off, cranking or running down: N2 follows the starter or the airflow, else falls away.
          const want = starter ? 25 : windmill;
          if (e.n2 < want) e.n2 = move(e.n2, want, 2.2 * dt);
          else e.n2 = Math.max(want, e.n2 - Math.max(0.6 * dt, (e.n2 * dt) / 20));
          if (e.n2 < 0.05) e.n2 = 0;
          e.n1 = move(e.n1, e.n2 * 0.34, 2.5 * dt);
          e.fuelPph = 0;
          e.egtC = move(e.egtC, inp.oatC, (e.egtC > 150 ? 6 : 2) * dt);
          if (starter) set('crank');
          else if (e.state === 'crank') set(e.n2 > 1 ? 'down' : 'off');
          else if (e.state === 'down' && e.n2 <= 0 && e.since > 1) set('off');
          // Light-off: the starter has the core turning at 22% or more, the lever is at IDLE and fuel is on its way.
          const wind = !starter && windmill >= 20;
          if ((starter || wind) && sw.lever[i] && feed[i] && e.n2 >= 22 && (bat || wind)) set('start');
          // A start left too long without a light-off is given up.
          if (e.state === 'crank' && e.since > 70) { sw.start[i] = false; set('down'); }
        }
      }
    }

    // Hydraulics: system A has engine pump 1 and electric pump 2; B has engine pump 2 and electric pump 1.
    const engPump = [0, 1].map(i => sw.hydEng[i] && eng[i].n2 >= 20);
    const elecPump = [0, 1].map(i => sw.hydElec[i] && ac[i]);
    last.hydPumps = [engPump[0], engPump[1], elecPump[0], elecPump[1]];
    const wantHyd = [engPump[0] || elecPump[1] ? 3000 : 0, engPump[1] || elecPump[0] ? 3000 : 0];
    hyd = [move(hyd[0], wantHyd[0], (wantHyd[0] > hyd[0] ? 1500 : 450) * dt), move(hyd[1], wantHyd[1], (wantHyd[1] > hyd[1] ? 1500 : 450) * dt)];

    // Pressurisation: the field's height on the ground; in the air the schedule if a pack runs, else the aircraft's height.
    if (inp.onGround || !cab) {
      const field = inp.onGround ? inp.altFt : cab?.field ?? 439;
      cab = { altFt: cab && !inp.onGround ? cab.altFt : inp.onGround ? inp.altFt : cabinTarget(inp.altFt, field), rate: 0, field };
      if (inp.onGround) cab.altFt = move(cab.altFt, inp.altFt, 1500 / 60 * dt);
    } else {
      const pressurised = packOk[0] || packOk[1];
      const want = pressurised ? cabinTarget(inp.altFt, cab.field) : inp.altFt;
      const limit = pressurised ? (want > cab.altFt ? 500 : 750) : 3000;
      const was = cab.altFt;
      cab.altFt = move(cab.altFt, want, (limit / 60) * dt);
      // The relief valve opens before the cabin is more than 8.65 psi above the air outside, whatever the rate.
      cab.altFt = Math.max(cab.altFt, altitudeOfPressure(pressurePsi(inp.altFt) + MAX_RELIEF_PSI));
      cab.rate += ((cab.altFt - was) / Math.max(dt, 1e-3) * 60 - cab.rate) * Math.min(1, dt / 2);
    }
    const diff = Math.max(0, pressurePsi(cab.altFt) - pressurePsi(inp.altFt));

    // Lamps.
    const lit = (n: LampName, on: boolean) => lampState.set(n, on && (bat || hot && sw.battery));
    lit('bat-disch', sw.battery && !anyAc && battery > 0);
    lit('standby-off', !standby);
    lit('transfer-1', !ac[0]);
    lit('transfer-2', !ac[1]);
    lit('gen-off-1', !genOk[0] && eng[0].state === 'run');
    lit('gen-off-2', !genOk[1] && eng[1].state === 'run');
    lit('apu-gen-off', apuReady && !sw.apuGen);
    lit('hyd-eng-1', !engPump[0]);
    lit('hyd-eng-2', !engPump[1]);
    lit('hyd-elec-1', !elecPump[0]);
    lit('hyd-elec-2', !elecPump[1]);
    (['fuel-lfwd', 'fuel-laft', 'fuel-rfwd', 'fuel-raft', 'fuel-ctr-l', 'fuel-ctr-r'] as LampName[]).forEach((n, i) => lit(n, !pumpOk[i]));
    lit('pack-1', sw.pack[0] && !packOk[0] && !inp.onGround);
    lit('pack-2', sw.pack[1] && !packOk[1] && !inp.onGround);
    // The fuel valves close with the levers: ENG VALVE CLOSED and SPAR VALVE CLOSED.
    for (const i of [0, 1]) {
      lit(i ? 'eng-valve-2' : 'eng-valve-1', !sw.lever[i]);
      lit(i ? 'spar-valve-2' : 'spar-valve-1', !sw.lever[i]);
    }
    lit('xfeed-open', sw.crossfeed);
    lampState.set('grd-pwr', inp.onGround && eng.every(e => e.state !== 'run') && !(apuRpm >= 95));
    lit('cab-alt', cab.altFt >= 10000);

    automate(dt);

    return {
      engines: eng.map((e, i): EngineOut => ({ state: e.state, n1: e.n1, n2: e.n2, egtC: e.egtC, fuelPph: e.fuelPph, running: e.state === 'run', fed: feed[i] })),
      fuelBurnApuPph: apuFuelPph,
      apuOnBus,
      cab: { altFt: cab.altFt, rateFpm: cab.rate, diffPsi: diff },
    };
  }

  /** The state that can be read at any time (and is drawn by the cockpit). */
  function state(inp?: Pick<Inputs, 'onGround' | 'altFt' | 'ias'>) {
    const apuReady = apuRpm >= 95;
    return {
      preset,
      switches: sw,
      battery: { pct: battery, volts: sw.battery ? 22 + 2.8 * (battery / 100) + (last.ac[0] || last.ac[1] ? 2.2 : 0) : 0 },
      buses: { hot: last.hot, battery: last.bat, standby: last.standby, ac: last.ac, dc: last.ac[0] || last.ac[1] || last.bat },
      /** Power for the cockpit's glass, radios and flight computers: the transfer buses (or standby for the small instrument). */
      power: { main: last.ac[0] || last.ac[1], standby: last.standby, lamps: last.bat || (sw.battery && last.hot) },
      apu: { rpm: apuRpm, egtC: apuEgt, running: sw.apu && apuRpm > 5, ready: apuReady, starting: apuStarting, genOnBus: sw.apuGen && apuReady },
      engines: eng.map(e => ({ state: e.state, n1: e.n1, n2: e.n2, egtC: e.egtC, fuelPph: e.fuelPph })),
      bleed: { duct: [...duct], apu: sw.apuBleed && apuRpm >= 90, packs: last.packOk },
      hyd: [...hyd],
      fuel: { pumps: last.pumpOk, fed: last.fed },
      lamps: (name: LampName) => lampState.get(name) ?? false,
      cab: cab ? { altFt: cab.altFt, rateFpm: cab.rate, diffPsi: Math.max(0, pressurePsi(cab.altFt) - pressurePsi(inp?.altFt ?? cab.altFt)) } : { altFt: 0, rateFpm: 0, diffPsi: 0 },
      autostart: auto !== null,
    };
  }

  /** The cautions and warnings these systems raise, most urgent first. */
  function messages(inp: Pick<Inputs, 'onGround' | 'altFt'>): Message[] {
    const out: Message[] = [];
    const alive = last.bat || last.ac[0] || last.ac[1];
    if (!alive) return out;
    const flying = !inp.onGround;
    const running = eng.some(e => e.state === 'run');
    if (cab && cab.altFt >= 10000 && flying) out.push({ text: 'CABIN ALTITUDE', level: 'warning' });
    if ((running || flying) && eng.every(e => e.state !== 'run') && flying) out.push({ text: 'DUAL ENGINE FAILURE', level: 'warning' });
    [0, 1].forEach(i => {
      if (eng[i].state === 'run' && !sw.gen[i]) out.push({ text: `GEN ${i + 1} OFF BUS`, level: 'caution' });
    });
    if (running || flying) {
      if (hyd[0] < 1500) out.push({ text: 'HYD PRESS SYS A', level: 'caution' });
      if (hyd[1] < 1500) out.push({ text: 'HYD PRESS SYS B', level: 'caution' });
      if (!last.ac[0]) out.push({ text: 'TRANSFER BUS 1 OFF', level: 'caution' });
      if (!last.ac[1]) out.push({ text: 'TRANSFER BUS 2 OFF', level: 'caution' });
      if (!last.fed[0]) out.push({ text: 'FUEL FEED ENG 1', level: 'caution' });
      if (!last.fed[1]) out.push({ text: 'FUEL FEED ENG 2', level: 'caution' });
      const leftSwitch = sw.pumps.filter((on, i) => on && !last.pumpOk[i]);
      if (leftSwitch.length) out.push({ text: 'FUEL PUMP PRESS LOW', level: 'caution' });
    }
    if (flying && !last.packOk[0] && !last.packOk[1]) out.push({ text: 'PACKS OFF', level: 'advisory' });
    if (sw.battery && !last.ac[0] && !last.ac[1] && battery < 25) out.push({ text: 'BATTERY LOW', level: 'caution' });
    if (apuRpm >= 95 && sw.apu && !sw.apuGen && !running) out.push({ text: 'APU GEN OFF BUS', level: 'advisory' });
    return out;
  }

  // The switch actions, each as the flight deck would have them.
  function set<K extends SwitchName>(name: K, value: Switches[K]) {
    sw[name] = value;
  }

  /** Flips one element of a pair or group of switches. */
  function setAt<K extends 'gen' | 'bleed' | 'pack' | 'lever' | 'start' | 'hydEng' | 'hydElec' | 'pumps'>(name: K, index: number, value: boolean) {
    (sw[name] as boolean[])[index] = value;
  }

  /** The battery bus has power (read from the switches, so that it is right before the next step). */
  const live = () => sw.battery && (battery > 0 || last.ac[0] || last.ac[1]);

  /** The APU switch to START: master on, then the start while the battery bus is live. */
  function apuStart() {
    sw.apu = true;
    if (live() && apuRpm < 95) apuStarting = true;
  }

  function startEngine(i: number) {
    if (live() && eng[i].state !== 'run') sw.start[i] = true;
  }

  /** Flight deck ready for take-off, cold and dark, or any switch set to match. */
  function reset(kind: 'ready' | 'cold') {
    preset = kind;
    sw = structuredClone(kind === 'cold' ? COLD_SWITCHES : READY_SWITCHES);
    battery = kind === 'cold' ? 92 : 100;
    apuRpm = 0; apuEgt = 15; apuStarting = false;
    const ready = kind === 'ready';
    for (const e of eng) Object.assign(e, { state: ready ? 'run' : 'off', n1: ready ? IDLE_N1 : 0, n2: ready ? IDLE_N2 : 0, egtC: 15, fuelPph: 0, since: 0, starve: 0 });
    duct[0] = duct[1] = ready ? 40 : 0;
    hyd = ready ? [3000, 3000] : [0, 0];
    cab = null;
    auto = null;
    lampState.clear();
    last = {
      ac: [ready, ready], bat: ready, hot: true, standby: ready, fed: [true, true], pumpOk: bool6(ready), hydPumps: [ready, ready, ready, ready],
      packOk: [ready, ready], startAir: [false, false],
    };
  }

  /** A cold and dark aircraft taken part of the way, instantly (for links that look at it, and tests): 'battery', or 'apu' (APU running and on the buses, pumps on). */
  function pose(stage: 'battery' | 'apu') {
    reset('cold');
    sw.battery = true;
    if (stage === 'apu') {
      Object.assign(sw, { apu: true, apuGen: true, apuBleed: true, pumps: [true, true, true, true, true, true], hydElec: [true, true], hydEng: [true, true], gen: [true, true], bleed: [true, true] });
      apuRpm = 100; apuEgt = 345;
      last.ac = [true, true];
      hyd = [3000, 3000];
      duct[0] = duct[1] = 38;
    }
  }

  // ----- Autostart and shutdown: the whole sequence, for those who just want to fly. -----
  type Stage = { name: string; run: () => void; until: () => boolean };
  const stages = (): Stage[] => {
    const e = (i: number) => eng[i];
    const engineStage = (i: number): Stage[] => [
      { name: `Start engine ${i + 1}`, run: () => { startEngine(i); }, until: () => e(i).n2 >= 22 || e(i).state === 'run' },
      { name: `Engine ${i + 1} fuel`, run: () => { sw.lever[i] = true; startEngine(i); }, until: () => e(i).state === 'run' },
    ];
    return [
      { name: 'Battery on', run: () => { sw.battery = true; sw.hydElec = [true, true]; sw.hydEng = [true, true]; sw.pumps = [true, true, true, true, true, true]; }, until: () => last.bat },
      { name: 'Start the APU', run: () => { if (!last.ac[0] && !last.ac[1] && !sw.extPower) apuStart(); }, until: () => apuRpm >= 95 || last.ac[0] || e(0).state === 'run' },
      { name: 'APU power and air', run: () => { sw.apuGen = true; sw.apuBleed = true; sw.gen = [true, true]; sw.bleed = [true, true]; sw.pack = [false, false]; }, until: () => (last.ac[0] && last.ac[1]) || e(0).state === 'run' },
      ...engineStage(1), ...engineStage(0),
      { name: 'Generators and packs', run: () => { sw.gen = [true, true]; sw.pack = [true, true]; sw.apuBleed = false; }, until: () => last.ac[0] && last.ac[1] },
      { name: 'APU off', run: () => { sw.apuGen = false; sw.apu = false; }, until: () => true },
    ];
  };
  let plan: Stage[] = [];
  function autostart() {
    plan = stages();
    auto = { stage: 0, since: time, every: 0 };
  }
  function shutdown() {
    auto = null;
    sw.lever = [false, false];
    sw.start = [false, false];
    sw.apuGen = false;
    sw.apuBleed = false;
    sw.apu = false;
  }
  function automate(dt: number) {
    if (!auto) return;
    const stage = plan[auto.stage];
    if (!stage) { auto = null; return; }
    // The act is repeated twice a second: a switch can be undone by the player, and some acts wait for the battery.
    auto.every -= dt;
    if (auto.every <= 0) { stage.run(); auto.every = 0.5; }
    if (stage.until() || time - auto.since > 90) auto = { stage: auto.stage + 1, since: time, every: 0 };
  }

  /** What to do next to get the engines going: a hint in plain words, or '' when they are running. */
  function nextStep(): string {
    const running = eng.map(e => e.state === 'run');
    if (running[0] && running[1]) return '';
    if (!sw.battery) return 'Switch the battery on.';
    if (!last.ac[0] && !last.ac[1] && !(apuRpm >= 95) && !running[0] && !running[1]) return apuStarting ? 'The APU is starting.' : 'Start the APU (or connect ground power).';
    if (!last.ac[0] && !last.ac[1]) return sw.apuGen ? 'Wait for the APU.' : 'Switch the APU generator on.';
    if (!sw.pumps.some((p, i) => p && last.pumpOk[i])) return 'Switch the fuel pumps on.';
    const todo = [1, 0].find(i => !running[i])!;
    if (duct[todo] < 25 && !running[1 - todo]) return 'Bleed air is needed: switch the APU bleed on.';
    if (eng[todo].state === 'off' || eng[todo].state === 'down') return `Turn start switch ${todo + 1} to GRD.`;
    if (eng[todo].n2 < 22) return `Engine ${todo + 1} is spinning up: raise its fuel lever to IDLE at about 25% N2.`;
    return sw.lever[todo] ? `Engine ${todo + 1} is starting.` : `Raise fuel lever ${todo + 1} to IDLE.`;
  }

  return { step, state, messages, set, setAt, apuStart, startEngine, reset, pose, autostart, shutdown, nextStep, get switches() { return sw; } };
}

export type Systems737 = ReturnType<typeof createSystems737>;
/** What the cockpit reads from the systems each frame. */
export type SysSnapshot = ReturnType<Systems737['state']>;
