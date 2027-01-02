import { describe, expect, it } from 'vitest';
import { pickPaint, readLink, VISIBILITY_MILES } from '../src/ui/link';

describe('links to a place', () => {
  it('reads a position, time and view', () => {
    const l = readLink('?lat=64.8&lon=-147.8&alt=2000&hdg=90&month=1&view=outside&paused=1');
    expect(l.start).toEqual({ lat: 64.8, lon: -147.8, headingTrue: 90, groundElevFt: 439, altFt: 2000 });
    expect(l).toMatchObject({ month: 1, hour: null, view: 'outside', paused: true });
  });
  it('reads the 737 display options: look=displays, the navigation display range, the terrain switch', () => {
    expect(readLink('?look=displays&ndrange=80&terr=0')).toMatchObject({ look: 'displays', ndRange: 80, terr: false });
    expect(readLink('')).toMatchObject({ look: null, ndRange: null, terr: true });
  });
  it('reads a field of view', () => {
    expect(readLink('?fov=75').fov).toBe(75);
    expect(readLink('').fov).toBeNull();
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

  it('picks the paint: the link first, the remembered one only on a link that is not scripted', () => {
    const ids = ['N6575E', 'OH-CTL', 'PT-IAO'];
    expect(pickPaint(ids, 'PT-IAO', 'OH-CTL', false)).toBe('PT-IAO');
    expect(pickPaint(ids, null, 'OH-CTL', false)).toBe('OH-CTL');
    // A scripted link (paused, or naming a view) looks the same on every profile.
    expect(pickPaint(ids, null, 'OH-CTL', true)).toBe('N6575E');
    expect(pickPaint(ids, 'nope', 'OH-CTL', true)).toBe('N6575E');
    expect(pickPaint(ids, null, 'gone', false)).toBe('N6575E');
    expect(pickPaint([], null, null, false)).toBeUndefined();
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

  it('turns a visibility the list lacks into the nearest one it has (vis=60, vis=16)', () => {
    expect(readLink('?vis=60').visibility).toBe(50);
    expect(readLink('?vis=16').visibility).toBe(20);
    expect(readLink('?vis=4').visibility).toBe(3);
    expect(readLink('?vis=0').visibility).toBe(1);
    expect(readLink('?vis=-5').visibility).toBe(1);
    expect(readLink('?vis=6').visibility).toBe(6);
    expect(readLink('?vis=x').visibility).toBeNull();
    expect(readLink('').visibility).toBeNull();
  });

  it('keeps month, hour and cloud inside their lists', () => {
    expect(readLink('?month=13&hour=30&clouds=99')).toMatchObject({ month: 12, hour: 23, clouds: 7 });
    expect(readLink('?month=0&hour=-3&clouds=-1')).toMatchObject({ month: 1, hour: 0, clouds: 0 });
    expect(readLink('?month=1.4&hour=13.6')).toMatchObject({ month: 1, hour: 14 });
    expect(readLink('?month=6&hour=14&clouds=2')).toMatchObject({ month: 6, hour: 14, clouds: 2 });
  });

  it('every visibility the page lists is read back unchanged', () => {
    for (const v of VISIBILITY_MILES) expect(readLink(`?vis=${v}`).visibility).toBe(v);
  });

  it('ignores a position off the globe', () => {
    expect(readLink('?lat=95&lon=10').start).toBeNull();
    expect(readLink('?lat=10&lon=-200').start).toBeNull();
    expect(readLink('?lat=63.85&lon=-148.95&alt=2000').start).toMatchObject({ lat: 63.85, altFt: 2000 });
  });
  it('starts on the field when alt is the field height (alt=439&elev=439), the same every time', () => {
    for (const q of ['alt=439&elev=439', 'alt=362&elev=362', 'alt=450&elev=439', 'elev=439']) {
      expect(readLink(`?lat=64.8&lon=-147.8&${q}`).start!.altFt, q).toBeUndefined();
    }
  });
  it('starts in the air when alt is clearly above the stated field height, or no field height is given', () => {
    expect(readLink('?lat=64.8&lon=-147.8&alt=620&elev=437').start!.altFt).toBe(620);
    expect(readLink('?lat=64.8&lon=-147.8&alt=900').start!.altFt).toBe(900);
    expect(readLink('?lat=64.8&lon=-147.8&alt=100&elev=439').start!.altFt).toBeUndefined();
  });
});

describe('a fixed date and moon, for pictures that can be taken again', () => {
  it('reads date=YYYY-MM-DD and refuses days that do not exist', () => {
    expect(readLink('?date=2027-02-14').date).toEqual({ year: 2027, month: 2, day: 14 });
    expect(readLink('?date=2027-02-30').date).toBeNull();
    expect(readLink('?date=tomorrow').date).toBeNull();
    expect(readLink('').date).toBeNull();
  });
  it('reads moon=phase,azimuth,elevation and keeps it in range', () => {
    expect(readLink('?moon=1,90,25').moon).toEqual({ lit: 1, azimuth: 90, elevation: 25, forced: true });
    expect(readLink('?moon=2,-90,120').moon).toEqual({ lit: 1, azimuth: 270, elevation: 90, forced: true });
    expect(readLink('?moon=1,90').moon).toBeNull();
    expect(readLink('?moon=a,b,c').moon).toBeNull();
    expect(readLink('?moon=1,,3').moon).toBeNull();
  });
});
