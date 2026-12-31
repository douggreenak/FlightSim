import { describe, expect, it } from 'vitest';
import { readWeather, type Observation } from '../src/weather';

// A report from Fairbanks on a cold December night.
const calm: Observation = {
  timestamp: '2026-12-30T11:40:00+00:00', textDescription: 'Mostly Cloudy',
  windDirection: { value: 0 }, windSpeed: { unitCode: 'wmoUnit:km_h-1', value: 0 },
  visibility: { value: 16093.44 }, barometricPressure: { value: 99525.96 }, temperature: { value: -28 },
  cloudLayers: [{ base: { value: 243.84 }, amount: 'BKN' }, { base: { value: 1524 }, amount: 'BKN' }], presentWeather: [],
};

describe('live weather', () => {
  it('reads a calm, broken-cloud night', () => {
    const w = readWeather(calm);
    expect(w.wind).toEqual([0, 0]);
    expect(w.visibility).toBe(50);
    expect(w.cloud).toEqual({ value: '0.75 1239 3739', label: 'broken at 800 ft' });
    expect(w.inHg).toBeCloseTo(29.87, 1);
    expect(w.summary).toBe('Mostly Cloudy, -28 °C, calm');
  });

  it('reads wind, poor visibility and falling snow', () => {
    const w = readWeather({
      ...calm, windDirection: { value: 250 }, windSpeed: { value: 22.2 }, visibility: { value: 3218 },
      presentWeather: [{ weather: 'snow' }], cloudLayers: [{ base: { value: 600 }, amount: 'OVC' }],
    });
    expect(w.wind).toEqual([250, 12]);
    expect(w.visibility).toBe(3);
    expect(w.cloud!.value).toBe('1 2439 4939 1');
  });

  it('copes with a report that leaves things out', () => {
    const w = readWeather({ timestamp: calm.timestamp });
    expect(w).toMatchObject({ wind: [0, 0], visibility: 50, cloud: null, inHg: null });
  });

  it('picks out smoke and ice fog from the report', () => {
    expect(readWeather(calm).air).toBe('auto');
    expect(readWeather({ ...calm, presentWeather: [{ weather: 'smoke' }] }).air).toBe('smoke');
    expect(readWeather({ ...calm, presentWeather: [{ weather: 'freezing_fog' }] }).air).toBe('fog');
    expect(readWeather({ ...calm, presentWeather: [], textDescription: 'Fog/Mist' }).air).toBe('fog');
    expect(readWeather({ ...calm, presentWeather: [{ weather: 'snow' }] }).air).toBe('auto');
  });
});
