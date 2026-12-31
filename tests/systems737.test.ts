import { describe, expect, it } from 'vitest';
import { cabinTarget, createSystems737, altitudeOfPressure, pressurePsi, IDLE_N2, type Inputs, type Systems737 } from '../src/sim/systems737';

const ground = (over: Partial<Inputs> = {}): Inputs => ({
  dt: 0.1, onGround: true, altFt: 439, ias: 0, oatC: 10, tanks: [8500, 8500, 4000],
  engines: [{ n1: 22, n2: IDLE_N2, egtC: 400, fuelPph: 1200 }, { n1: 22, n2: IDLE_N2, egtC: 400, fuelPph: 1200 }], ...over,
});
const run = (s: Systems737, seconds: number, over: Partial<Inputs> = {}) => {
  for (let t = 0; t < seconds; t += 0.1) s.step(ground(over));
};

describe('the ordinary start', () => {
  it('has everything on and the engines running, and changes nothing', () => {
    const s = createSystems737('ready');
    run(s, 30);
    const st = s.state();
    expect(st.engines.every(e => e.state === 'run')).toBe(true);
    expect(st.power.main).toBe(true);
    expect(st.hyd.every(p => p === 3000)).toBe(true);
    expect(st.bleed.packs).toEqual([true, true]);
    expect(s.messages({ onGround: true, altFt: 439 })).toEqual([]);
    expect(st.battery.pct).toBe(100);
  });
  it('shows the flight model\'s own engine figures while running', () => {
    const s = createSystems737('ready');
    const out = s.step(ground({ engines: [{ n1: 80, n2: 90, egtC: 700, fuelPph: 5000 }, { n1: 80, n2: 90, egtC: 700, fuelPph: 5000 }] }));
    expect(out.engines[0]).toMatchObject({ n1: 80, n2: 90, running: true });
  });
});

describe('cold and dark', () => {
  it('has no power, dead engines, and no hydraulic pressure', () => {
    const s = createSystems737('cold');
    run(s, 5);
    const st = s.state();
    expect(st.power).toMatchObject({ main: false, standby: false, lamps: false });
    expect(st.engines.every(e => e.state === 'off' && e.n2 === 0)).toBe(true);
    expect(st.hyd).toEqual([0, 0]);
    expect(st.cab.altFt).toBeCloseTo(439, -1);
  });
  it('the battery gives lamps and standby power but no glass', () => {
    const s = createSystems737('cold');
    s.set('battery', true);
    run(s, 2);
    const st = s.state();
    expect(st.power).toMatchObject({ main: false, standby: true, lamps: true });
    expect(st.lamps('transfer-1')).toBe(true);
    expect(st.lamps('bat-disch')).toBe(true);
  });
  it('the battery runs down when nothing charges it', () => {
    const s = createSystems737('cold');
    s.set('battery', true);
    run(s, 600);
    expect(s.state().battery.pct).toBeLessThan(92 - 8);
  });
});

describe('the APU', () => {
  it('needs the battery, then reaches 100% in about half a minute and powers the buses', () => {
    const s = createSystems737('cold');
    s.apuStart();
    run(s, 5);
    expect(s.state().apu.rpm).toBe(0);
    s.set('battery', true);
    s.apuStart();
    run(s, 10);
    expect(s.state().apu.rpm).toBeGreaterThan(20);
    expect(s.state().apu.ready).toBe(false);
    run(s, 30);
    const apu = s.state().apu;
    expect(apu.ready).toBe(true);
    expect(apu.egtC).toBeGreaterThan(300);
    expect(apu.egtC).toBeLessThan(500);
    s.set('apuGen', true);
    run(s, 1);
    const st = s.state();
    expect(st.power.main).toBe(true);
    expect(st.buses.ac).toEqual([true, true]);
  });
  it('spools down when switched off, and is not started without fuel', () => {
    const s = createSystems737('cold');
    s.set('battery', true);
    s.apuStart();
    run(s, 40, { tanks: [5, 8500, 4000] });
    expect(s.state().apu.rpm).toBe(0);
    s.apuStart();
    run(s, 40);
    expect(s.state().apu.ready).toBe(true);
    s.set('apu', false);
    run(s, 40);
    expect(s.state().apu.rpm).toBe(0);
  });
});

/** Powers the aircraft from the APU, with fuel pumps on. */
function withApu() {
  const s = createSystems737('cold');
  s.set('battery', true);
  s.apuStart();
  run(s, 40);
  s.set('apuGen', true);
  s.set('apuBleed', true);
  s.set('pumps', [true, true, true, true, true, true]);
  s.set('bleed', [true, true]);
  run(s, 12);
  return s;
}

describe('engine start', () => {
  it('goes through starter, light-off and idle, then hands over to the flight model', () => {
    const s = withApu();
    s.startEngine(1);
    run(s, 4);
    expect(s.state().engines[1].state).toBe('crank');
    run(s, 14);
    const cranking = s.state().engines[1];
    expect(cranking.n2).toBeCloseTo(25, 0);
    expect(cranking.state).toBe('crank');
    expect(cranking.egtC).toBeLessThan(100);
    // The fuel lever is what lights it.
    s.setAt('lever', 1, true);
    run(s, 3);
    expect(s.state().engines[1].state).toBe('start');
    let peak = 0;
    for (let t = 0; t < 60 && s.state().engines[1].state !== 'run'; t += 0.1) {
      s.step(ground());
      peak = Math.max(peak, s.state().engines[1].egtC);
    }
    expect(s.state().engines[1].state).toBe('run');
    expect(peak).toBeGreaterThan(450);
    const out = s.step(ground());
    expect(out.engines[1].running).toBe(true);
    expect(out.engines[0].running).toBe(false);
    expect(s.switches.start[1]).toBe(false);
  });
  it('needs bleed air', () => {
    const s = createSystems737('cold');
    s.set('battery', true);
    s.apuStart();
    run(s, 40);
    s.set('apuGen', true);
    s.set('pumps', [true, true, true, true, true, true]);
    s.startEngine(0);
    run(s, 30);
    expect(s.state().engines[0].n2).toBe(0);
    s.set('apuBleed', true);
    run(s, 30);
    expect(s.state().engines[0].n2).toBeGreaterThan(20);
  });
  it('does not light without the fuel lever at IDLE, and gives up after a while', () => {
    const s = withApu();
    s.startEngine(0);
    run(s, 60);
    expect(s.state().engines[0].state).toBe('crank');
    expect(s.state().engines[0].egtC).toBeLessThan(100);
    run(s, 20);
    expect(['down', 'off']).toContain(s.state().engines[0].state);
  });
  it('does not light with every fuel pump off', () => {
    const s = withApu();
    s.set('pumps', [false, false, false, false, false, false]);
    s.setAt('lever', 0, true);
    s.startEngine(0);
    run(s, 40);
    expect(s.state().engines[0].state).toBe('crank');
  });
  it('the second engine can start from the first one\'s bleed air with the APU off', () => {
    const s = withApu();
    for (const i of [1, 0]) {
      s.setAt('lever', i, true);
      s.startEngine(i);
      for (let t = 0; t < 80 && s.state().engines[i].state !== 'run'; t += 0.1) s.step(ground());
      expect(s.state().engines[i].state).toBe('run');
    }
    s.set('apuGen', false);
    s.set('apuBleed', false);
    s.set('apu', false);
    s.set('gen', [true, true]);
    s.set('hydEng', [true, true]);
    run(s, 40);
    const st = s.state();
    expect(st.power.main).toBe(true);
    expect(st.hyd[0]).toBeGreaterThan(2900);
    expect(st.bleed.duct[0]).toBeGreaterThan(25);
  });
});

describe('shutdown and fuel feed', () => {
  it('the fuel lever at CUTOFF runs the engine down over many seconds', () => {
    const s = createSystems737('ready');
    s.setAt('lever', 0, false);
    run(s, 1);
    expect(s.state().engines[0].state).toBe('down');
    const n2a = s.state().engines[0].n2;
    run(s, 10);
    const n2b = s.state().engines[0].n2;
    expect(n2b).toBeLessThan(n2a);
    expect(n2b).toBeGreaterThan(5);
    run(s, 200);
    expect(s.state().engines[0].state).toBe('off');
    const out = s.step(ground());
    expect(out.engines[0].running).toBe(false);
  });
  it('an engine with no pumps and no fuel in its tanks starves in a few seconds; with pumps off it suction feeds low down', () => {
    const s = createSystems737('ready');
    s.set('pumps', [false, false, false, false, false, false]);
    run(s, 10, { onGround: false, altFt: 5000 });
    expect(s.state().engines.every(e => e.state === 'run')).toBe(true);
    run(s, 10, { onGround: false, altFt: 30000 });
    expect(s.state().engines.every(e => e.state === 'down')).toBe(true);
    expect(s.messages({ onGround: false, altFt: 30000 }).some(m => m.text === 'DUAL ENGINE FAILURE')).toBe(true);
  });
  it('the crossfeed lets one side\'s pumps feed both engines', () => {
    const s = createSystems737('ready');
    s.set('pumps', [false, false, true, true, false, false]);
    s.set('crossfeed', false);
    run(s, 10, { onGround: false, altFt: 30000 });
    expect(s.state().engines[0].state).toBe('down');
    expect(s.state().engines[1].state).toBe('run');
    const t = createSystems737('ready');
    t.set('pumps', [false, false, true, true, false, false]);
    t.set('crossfeed', true);
    run(t, 10, { onGround: false, altFt: 30000 });
    expect(t.state().engines.every(e => e.state === 'run')).toBe(true);
  });
  it('flames out when the tanks run dry', () => {
    const s = createSystems737('ready');
    run(s, 10, { onGround: false, altFt: 5000, tanks: [0, 0, 0] });
    expect(s.state().engines.every(e => e.state === 'down')).toBe(true);
  });
});

describe('hydraulics and electrics', () => {
  it('a lost generator is covered by the other bus source (APU) only when its switch is on', () => {
    const s = createSystems737('ready');
    s.set('gen', [false, true]);
    run(s, 1);
    expect(s.state().buses.ac).toEqual([false, true]);
    expect(s.state().lamps('transfer-1')).toBe(true);
    s.apuStart();
    run(s, 40);
    s.set('apuGen', true);
    run(s, 1);
    expect(s.state().buses.ac).toEqual([true, true]);
  });
  it('system A falls to its other pump when engine 1 is shut down, B is untouched', () => {
    const s = createSystems737('ready');
    s.setAt('lever', 0, false);
    run(s, 60);
    expect(s.state().hyd).toEqual([3000, 3000]); // electric pump 2 still feeds A
    s.set('hydElec', [false, false]);
    run(s, 30);
    expect(s.state().hyd[0]).toBe(0);
    expect(s.state().hyd[1]).toBe(3000);
    expect(s.messages({ onGround: true, altFt: 439 }).some(m => m.text === 'HYD PRESS SYS A')).toBe(true);
  });
});

describe('pressurisation', () => {
  it('pressure and altitude convert both ways', () => {
    for (const ft of [0, 8000, 25000, 37000, 41000]) expect(altitudeOfPressure(pressurePsi(ft))).toBeCloseTo(ft, -1);
  });
  it('keeps the cabin low until the difference limit, then never above 8000 ft or 7.8 psi', () => {
    expect(cabinTarget(10000, 439)).toBe(439);
    expect(cabinTarget(20000, 439)).toBeLessThan(1000);
    expect(cabinTarget(30000, 439)).toBeGreaterThan(4000);
    expect(cabinTarget(41000, 439)).toBe(8000);
    expect(pressurePsi(cabinTarget(37000, 439)) - pressurePsi(37000)).toBeLessThanOrEqual(7.81);
  });
  it('climbs at a gentle rate and shows a warning if the packs are off', () => {
    const s = createSystems737('ready');
    s.step(ground());
    const air = (alt: number): Partial<Inputs> => ({ onGround: false, altFt: alt, ias: 250 });
    for (let t = 0; t < 1500; t += 0.1) s.step(ground(air(Math.min(35000, 439 + t * 25))));
    const cab = s.state({ onGround: false, altFt: 35000, ias: 250 }).cab;
    expect(cab.altFt).toBeGreaterThan(1000);
    expect(cab.altFt).toBeLessThan(8000);
    expect(Math.abs(cab.rateFpm)).toBeLessThan(560);
    // A fast climb never takes the difference past the relief valve.
    const quick = createSystems737('ready');
    for (let a = 439; a < 40000; a += 8) quick.step(ground({ onGround: false, altFt: a, ias: 300 }));
    expect(quick.state({ onGround: false, altFt: 40000, ias: 300 }).cab.diffPsi).toBeLessThan(8.7);
    expect(cab.diffPsi).toBeLessThan(8.7);
    expect(s.messages({ onGround: false, altFt: 35000 }).some(m => m.text === 'CABIN ALTITUDE')).toBe(false);
    s.set('pack', [false, false]);
    for (let t = 0; t < 400; t += 0.1) s.step(ground(air(35000)));
    expect(s.state().cab.altFt).toBeGreaterThan(10000);
    expect(s.messages({ onGround: false, altFt: 35000 }).some(m => m.level === 'warning' && m.text === 'CABIN ALTITUDE')).toBe(true);
  });
});

describe('autostart and the hint', () => {
  it('starts cold and dark aircraft all the way to two running engines on generators', () => {
    const s = createSystems737('cold');
    expect(s.nextStep()).toMatch(/battery/i);
    s.autostart();
    let t = 0;
    for (; t < 300 && !(s.state().engines.every(e => e.state === 'run') && !s.state().autostart); t += 0.1) s.step(ground());
    const st = s.state();
    expect(st.engines.every(e => e.state === 'run')).toBe(true);
    expect(st.buses.ac).toEqual([true, true]);
    expect(st.apu.running).toBe(false);
    expect(st.bleed.packs).toEqual([true, true]);
    expect(st.autostart).toBe(false);
    expect(t).toBeLessThan(200);
    expect(s.nextStep()).toBe('');
  });
  it('the shutdown cuts the fuel and the APU', () => {
    const s = createSystems737('ready');
    s.shutdown();
    run(s, 300);
    expect(s.state().engines.every(e => e.state === 'off')).toBe(true);
    expect(s.state().power.main).toBe(false);
  });
  it('the hint follows the state', () => {
    const s = createSystems737('cold');
    s.set('battery', true);
    run(s, 1);
    expect(s.nextStep()).toMatch(/APU/);
    s.apuStart();
    run(s, 40);
    expect(s.nextStep()).toMatch(/generator/i);
    s.set('apuGen', true);
    run(s, 1);
    expect(s.nextStep()).toMatch(/pump/i);
  });
});
