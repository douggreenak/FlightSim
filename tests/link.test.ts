import { describe, expect, it } from 'vitest';
import { readLink } from '../src/ui/link';

describe('links to a place', () => {
  it('reads a position, time and view', () => {
    const l = readLink('?lat=64.8&lon=-147.8&alt=2000&hdg=90&month=1&view=outside&paused=1');
    expect(l.start).toEqual({ lat: 64.8, lon: -147.8, headingTrue: 90, groundElevFt: 439, altFt: 2000 });
    expect(l).toMatchObject({ month: 1, hour: null, view: 'outside', paused: true });
  });
  it('ignores a link without a position, and bad numbers', () => {
    expect(readLink('').start).toBeNull();
    expect(readLink('?lat=abc&lon=2').start).toBeNull();
  });

  it('reads the kind of air', () => {
    expect(readLink('?air=smoke').air).toBe('smoke');
    expect(readLink('?month=1').air).toBeNull();
  });

  it('can choose the paint and hold the windscreen weather', () => {
    const l = readLink('?aircraft=c172&paint=PT-IAO&glass=rain:0.8,ice:0.2,fog:1,snow:x');
    expect(l.paint).toBe('PT-IAO');
    expect(l.glass).toEqual({ rain: 0.8, ice: 0.2 });
    expect(readLink('').paint).toBeNull();
    expect(readLink('').glass).toEqual({});
  });

  it('reads the northern lights Kp and a look at the sky', () => {
    expect(readLink('?kp=4&sky=72,19')).toMatchObject({ kp: 4, sky: [72, 19] });
    expect(readLink('')).toMatchObject({ kp: null, sky: null });
  });

  it('reads the 737 start state, and ordinary links stay ready to fly', () => {
    expect(readLink('?aircraft=b738max').cold).toBe(false);
    expect(readLink('?cold=0').cold).toBe(false);
    expect(readLink('?cold=1')).toMatchObject({ cold: true, coldStage: null });
    expect(readLink('?cold=battery')).toMatchObject({ cold: true, coldStage: 'battery' });
    expect(readLink('?cold=apu&eicas=sys')).toMatchObject({ cold: true, coldStage: 'apu', eicas: true });
  });

  it('lays every radio out when asked (radios=all), as the browser tests do', () => {
    expect(readLink('?radios=all').allRadios).toBe(true);
    expect(readLink('?radios=tabs').allRadios).toBe(false);
    expect(readLink('').allRadios).toBe(false);
  });
});
