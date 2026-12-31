import { describe, expect, it } from 'vitest';
import { allMessages, engineFigures, masterCaution, messages, wobble } from '../src/ui/engineDisplay';

const base = {
  fuelLbs: 21000, onGround: false, aglFt: 5000, gearPos: 0, flapsNorm: 0, ias: 250, alphaDeg: 3, parked: false,
  speedbrakePos: 0, groundSpoilerPos: 0,
  engines: [{ n1: 60, n2: 85, fuelPph: 3000, egtC: 500 }, { n1: 60, n2: 85, fuelPph: 3000, egtC: 500 }],
};

describe('737 engine display messages', () => {
  it('shows nothing and leaves the master caution dark in normal flight', () => {
    expect(messages(base)).toEqual([]);
    expect(masterCaution(messages(base))).toBe(false);
  });

  it('warns of low fuel, a failed engine, a stall and the wheels up for landing', () => {
    expect(messages({ ...base, fuelLbs: 1500 }).map(m => m.text)).toEqual(['LOW FUEL']);
    expect(messages({ ...base, engines: [base.engines[0], { n1: 3, n2: 8, fuelPph: 0, egtC: 500 }] }).map(m => m.text)).toEqual(['ENG 2 FAIL']);
    expect(messages({ ...base, alphaDeg: 15 })[0]).toEqual({ text: 'STALL', level: 'warning' });
    const landing = messages({ ...base, aglFt: 400, flapsNorm: 0.75, ias: 140 });
    expect(landing.map(m => m.text)).toEqual(['CONFIG GEAR NOT DOWN']);
    expect(messages({ ...base, aglFt: 400, flapsNorm: 0.75, gearPos: 1 })).toEqual([]);
    expect(masterCaution(landing)).toBe(true);
  });

  it('lists the parking brake and speed brakes without calling for attention', () => {
    const list = messages({ ...base, onGround: true, aglFt: 0, ias: 0, parked: true, speedbrakePos: 0.5 });
    expect(list.map(m => m.text)).toEqual(['SPEEDBRAKES EXTENDED', 'PARKING BRAKE SET']);
    expect(masterCaution(list)).toBe(false);
  });

  it('does not call a failure on the ground with the engines off', () => {
    expect(messages({ ...base, onGround: true, aglFt: 0, ias: 0, engines: [{ n1: 0, n2: 0, fuelPph: 0, egtC: 500 }, { n1: 0, n2: 0, fuelPph: 0, egtC: 500 }] })).toEqual([]);
  });
});

describe('engine figures', () => {
  it('drifts by a few hundredths and never settles', () => {
    const readings = Array.from({ length: 50 }, (_, i) => wobble(i * 0.37, 1, 0.06));
    expect(Math.max(...readings.map(Math.abs))).toBeLessThanOrEqual(0.06);
    expect(new Set(readings.map(v => v.toFixed(3))).size).toBeGreaterThan(30);
  });

  it('has plausible idle values and nothing when stopped', () => {
    const idle = engineFigures(22, 58.5);
    expect(idle.oilPsi).toBeGreaterThan(35);
    expect(idle.oilPsi).toBeLessThan(55);
    expect(idle.hydPsi).toBe(3000);
    const off = engineFigures(0, 0);
    expect([off.oilPsi, off.vib, off.hydPsi]).toEqual([0, 0, 0]);
  });
});

describe('systems messages on the engine display', () => {
  it('adds the systems layer\'s messages, most urgent first, without repeats', () => {
    const extra = [{ text: 'HYD PRESS SYS A', level: 'caution' as const }, { text: 'CABIN ALTITUDE', level: 'warning' as const }, { text: 'LOW FUEL', level: 'caution' as const }];
    const list = allMessages({ ...base, fuelLbs: 1500 }, extra).map(m => m.text);
    expect(list).toEqual(['CABIN ALTITUDE', 'LOW FUEL', 'HYD PRESS SYS A']);
    expect(allMessages(base, [])).toEqual(messages(base));
    expect(masterCaution(allMessages(base, [{ text: 'GEN 1 OFF BUS', level: 'caution' }]))).toBe(true);
    expect(masterCaution(allMessages(base, [{ text: 'APU GEN OFF BUS', level: 'advisory' }]))).toBe(false);
  });
});
