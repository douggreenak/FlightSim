/**
 * Today's weather at Fairbanks International, from the US National Weather Service's
 * free service, turned into the simulator's own settings.
 */
export const OBSERVATION_URL = 'https://api.weather.gov/stations/PAFA/observations/latest';
const FIELD_FT = 439, FIELD_M = 134;

interface Measure { unitCode?: string; value: number | null }
export interface Observation {
  timestamp: string;
  textDescription?: string;
  windDirection?: Measure;
  windSpeed?: Measure;
  windGust?: Measure;
  visibility?: Measure;
  barometricPressure?: Measure;
  temperature?: Measure;
  cloudLayers?: { base: Measure; amount: string }[] | null;
  presentWeather?: { weather: string | null }[] | null;
}

export interface LiveWeather {
  /** Degrees true the wind blows from, and knots. */
  wind: [number, number];
  /** Knots in the gusts, 0 when none are reported. */
  gustKts: number;
  tempC: number | null;
  /** One of the visibility choices: 50 (clear), 10, 3 or 1 statute miles. */
  visibility: 50 | 10 | 3 | 1;
  /** Wildfire smoke or ice fog where the report says so; otherwise the usual air, with haze following the visibility. */
  air: 'auto' | 'smoke' | 'fog';
  /** Cover, base and top in feet above sea level, and whether snow or rain is falling (see parseClouds in sky.ts, which reads the value); null for a clear sky. */
  cloud: { value: string; label: string } | null;
  /** The altimeter setting in inches of mercury, when the report has a pressure. */
  inHg: number | null;
  summary: string;
  at: Date;
}

/** The altimeter setting that goes with the pressure measured at the field. */
function altimeter(pascals: number) {
  const hPa = (pascals / 100 - 0.3) ** 0.190284 + 8.4228807e-5 * FIELD_M;
  return Math.round((hPa ** (1 / 0.190284) / 33.8639) * 100) / 100;
}

const COVER: Record<string, [number, string]> = {
  FEW: [0.2, 'Few'], SCT: [0.4, 'Scattered'], BKN: [0.75, 'Broken'], OVC: [1, 'Overcast'], VV: [1, 'Sky hidden'],
};

export function readWeather(o: Observation): LiveWeather {
  const inKnots = (m?: Measure) => Math.round((m?.value ?? 0) * (m?.unitCode?.includes('m_s') ? 1.94384 : 0.539957));
  const knots = inKnots(o.windSpeed), gustKts = inKnots(o.windGust);
  const miles = (o.visibility?.value ?? 16093) / 1609.34;
  const falling = !!o.presentWeather?.some(w => /snow|rain|drizzle|ice_pellets/.test(w.weather ?? ''));
  // The lowest layer that makes a ceiling matters most; failing that, the lowest of any.
  const layers = (o.cloudLayers ?? []).filter(l => COVER[l.amount] && l.base.value !== null).sort((a, b) => a.base.value! - b.base.value!);
  const layer = layers.find(l => COVER[l.amount][0] > 0.5) ?? layers[0];
  let cloud: LiveWeather['cloud'] = null;
  if (layer) {
    const feet = (l: typeof layer) => Math.round((l.base.value! * 3.28084) / 100) * 100;
    const [cover, word] = COVER[layer.amount];
    const agl = feet(layer), base = agl + FIELD_FT;
    // The other layers the report gives, up to two, are drawn too: one above, or a few clouds beneath.
    const more = layers.filter(l => l !== layer).slice(0, 2);
    const extra = more.map(l => `${COVER[l.amount][0]} ${feet(l) + FIELD_FT} ${feet(l) + FIELD_FT + 2500}`);
    cloud = {
      value: [`${falling ? 1 : cover} ${base} ${base + 2500}${falling ? ' 1' : ''}`, ...extra].join(';'),
      label: [`${falling ? 'Snow or rain, ' : ''}${word.toLowerCase()} at ${agl.toLocaleString('en-US')} ft`,
        ...more.map(l => `${COVER[l.amount][1].toLowerCase()} at ${feet(l).toLocaleString('en-US')} ft`)].join(', '),
    };
  }
  const words = [...(o.presentWeather ?? []).map(w => w.weather ?? ''), o.textDescription ?? ''].join(' ').toLowerCase();
  const air: LiveWeather['air'] = /smoke/.test(words) ? 'smoke' : /freezing[ _]fog|ice[ _](crystals|fog)|\bfog\b/.test(words) ? 'fog' : 'auto';
  const temperature = o.temperature?.value;
  const summary = [
    o.textDescription,
    typeof temperature === 'number' ? `${Math.round(temperature)} °C` : null,
    knots ? `wind ${String(o.windDirection?.value ?? 0).padStart(3, '0')}° at ${knots} kt` : 'calm',
  ].filter(Boolean).join(', ');
  return {
    wind: [knots ? Math.round(o.windDirection?.value ?? 0) % 360 : 0, knots],
    gustKts,
    tempC: typeof temperature === 'number' ? temperature : null,
    visibility: miles >= 9.5 ? 50 : miles >= 4.5 ? 10 : miles >= 1.9 ? 3 : 1,
    air,
    cloud,
    inHg: o.barometricPressure?.value ? altimeter(o.barometricPressure.value) : null,
    summary,
    at: new Date(o.timestamp),
  };
}

let held: { got: number; weather: LiveWeather } | null = null;

/** Asks at most once in ten minutes. */
export async function fetchWeather(): Promise<LiveWeather> {
  if (held && Date.now() - held.got < 600_000) return held.weather;
  const reply = await fetch(OBSERVATION_URL, { signal: AbortSignal.timeout(15000) });
  if (!reply.ok) throw new Error(`Weather service answered ${reply.status}`);
  const weather = readWeather((await reply.json()).properties as Observation);
  held = { got: Date.now(), weather };
  return weather;
}
