/**
 * What lights a real runway carries, and where each lamp stands: plain numbers, no drawing, so that it can be tested.
 * Sources: FAA AC 150/5340-30 (airport visual aids) and AIM 2-1 (approach lighting), and the per-runway facts from the
 * FAA's published airport data (as listed on airnav.com) for the Alaska fields that have more than edge lamps.
 *
 * Distances along a runway are metres from the threshold that aircraft land over ("m"), lateral ones are metres right of
 * the centreline ("x"). Approach lights stand outside the threshold, so their `m` is the distance before it.
 */

const FT = 0.3048;

export type Approach = 'ALSF2' | 'ALSF1' | 'MALSR' | 'MALSF';

export interface EndLights {
  /** Approach lighting system leading in to this threshold. */
  approach?: Approach;
  /** Precision approach path indicator: which side of the runway, glide path in degrees, and lights in the row. */
  papi?: { side: 'L' | 'R'; deg: number; lamps?: 2 | 4 };
  /** Runway end identifier lights: two white strobes either side of the threshold. */
  reil?: boolean;
  /** Touchdown zone lights. */
  tdz?: boolean;
}

// Checked against the FAA facility data as airnav.com lists it (one column per runway end; where only one column has an entry, only that end has the system):
// FAI 2L ALSF-2 and 20R MALSR; ANC 7R ALSF-2, 7L MALSR, 15 MALSF (33 none), REIL on 33 only.
/** Facts per airport and runway end (the end's id as in the data). Ends and airports not listed have edge lamps only. */
export const FIELD_LIGHTS: Record<string, Record<string, EndLights>> = {
  FAI: {
    '02L': { approach: 'ALSF2', papi: { side: 'L', deg: 3 }, tdz: true },
    '20R': { approach: 'MALSR', papi: { side: 'L', deg: 3 } },
    '02R': { papi: { side: 'L', deg: 3 } },
    '20L': { papi: { side: 'L', deg: 3 }, reil: true },
  },
  ANC: {
    '07R': { approach: 'ALSF2', papi: { side: 'R', deg: 3 }, tdz: true },
    '25L': { papi: { side: 'L', deg: 3 } },
    '07L': { approach: 'MALSR', papi: { side: 'R', deg: 3 }, tdz: true },
    '25R': { papi: { side: 'L', deg: 3 } },
    '15': { approach: 'MALSF', papi: { side: 'R', deg: 3.2 } },
    '33': { papi: { side: 'R', deg: 3 }, reil: true },
  },
  MRI: {
    '08': { papi: { side: 'R', deg: 3.5 }, reil: true },
    '26': { papi: { side: 'L', deg: 3 }, reil: true },
    '17': { papi: { side: 'R', deg: 3, lamps: 2 }, reil: true },
    '35': { papi: { side: 'L', deg: 3, lamps: 2 }, reil: true },
  },
  EIL: {
    '14': { approach: 'ALSF1', papi: { side: 'L', deg: 2.7 } },
    '32': { approach: 'ALSF1', papi: { side: 'L', deg: 2.7 } },
  },
  EDF: {
    '06': { approach: 'ALSF1', papi: { side: 'L', deg: 3 }, tdz: true },
    '24': { papi: { side: 'L', deg: 3 } },
  },
  FBK: {
    '07': { approach: 'ALSF1', papi: { side: 'L', deg: 3 }, reil: true },
    '25': { approach: 'ALSF1', papi: { side: 'L', deg: 3.3 }, reil: true },
  },
};

/** Runways with centreline lights (the ones the lists give them to: instrument runways of the big and military fields). */
const CENTRELINE = new Set(['ANC', 'EIL', 'EDF', 'FBK']);
/** Runways of fields with centreline lights, plus Fairbanks' main runway. */
export function hasCentreline(airportId: string, runwayId: string, widthFt: number): boolean {
  return (CENTRELINE.has(airportId) && widthFt >= 150) || (airportId === 'FAI' && runwayId === '02L/20R');
}

export const endLights = (airportId: string, endId: string): EndLights | undefined => FIELD_LIGHTS[airportId]?.[endId];

/** One lamp of a pattern. `colour` is a name from `LAMP_COLOURS`. */
export interface Lamp { m: number; x: number; colour: LampColour; /** Position in a sequenced run of flashers, 0 for the outermost, and how many there are. */ flash?: [number, number] }
export type LampColour = 'white' | 'red' | 'green' | 'yellow' | 'blue' | 'sodium';

/** Colours as aviation lamps give them (filtered, so the white of a runway lamp is a little warm). */
export const LAMP_COLOURS: Record<LampColour, string> = {
  white: '#fff3dc', red: '#ff2a16', green: '#1cff6a', yellow: '#ffb81c', blue: '#2f5cff', sodium: '#ffa348',
};

/** A run of `n` lamps spaced `gap` apart, centred on `x`. */
const row = (m: number, x: number, n: number, gap: number, colour: LampColour): Lamp[] =>
  Array.from({ length: n }, (_, i) => ({ m, x: x + (i - (n - 1) / 2) * gap, colour }));

/** Spacing of the lamps in a centreline bar (a "barrette": five lamps across 14 ft). */
export const BAR_GAP = 14 * FT / 4;

/**
 * The lamps of an approach lighting system, for the threshold it leads to. Lamps are steady white, except the red side rows
 * of ALSF-2, the green threshold wing bars, and the sequenced flashers, which run from the outermost in to the threshold.
 */
export function approachLamps(kind: Approach): Lamp[] {
  const out: Lamp[] = [];
  const station = (ft: number) => ft * FT;
  // Green wing bars just outside the threshold lamps are part of every system.
  const wings = (m: number, half: number) => {
    for (const s of [-1, 1]) out.push(...row(m, s * (half + 1.5 + BAR_GAP * 2), 5, BAR_GAP, 'green'));
  };
  wings(1, 0);
  if (kind === 'ALSF2' || kind === 'ALSF1') {
    for (let ft = 100; ft <= 2400; ft += 100) {
      const m = station(ft);
      out.push(...row(m, 0, 5, BAR_GAP, 'white'));
      // The red side rows flank the centreline bars over the last 900 ft.
      if (kind === 'ALSF2' && ft <= 900) for (const s of [-1, 1]) out.push(...row(m, s * 4.6, 3, BAR_GAP, 'red'));
    }
    // Crossbars: 1000 ft out, and for Category II and III a second one at 500 ft.
    for (const s of [-1, 1]) {
      for (let k = 0; k < 10; k++) out.push({ m: station(1000), x: s * (3.4 + k * BAR_GAP), colour: 'white' });
      if (kind === 'ALSF2') for (let k = 0; k < 5; k++) out.push({ m: station(500), x: s * (3.4 + k * BAR_GAP), colour: 'white' });
    }
    // Fifteen flashers from 2400 ft in to 1000 ft, beside the bars.
    for (let ft = 2400, i = 0; ft >= 1000; ft -= 100, i++) out.push({ m: station(ft), x: 0, colour: 'white', flash: [i, 15] });
  } else {
    // MALSR and MALSF: a bar every 200 ft to 1000 ft, single lamps beyond, a crossbar at 1000 ft.
    for (let ft = 200; ft <= 1400; ft += 200) out.push(...(ft <= 1000 ? row(station(ft), 0, 5, BAR_GAP, 'white') : [{ m: station(ft), x: 0, colour: 'white' as LampColour }]));
    for (const s of [-1, 1]) for (let k = 0; k < 3; k++) out.push({ m: station(1000), x: s * (3.4 + k * BAR_GAP * 1.5), colour: 'white' });
    const flashers = kind === 'MALSR' ? [2400, 2200, 2000, 1800, 1600] : [1400, 1200, 1000];
    flashers.forEach((ft, i) => out.push({ m: station(ft), x: 0, colour: 'white', flash: [i, flashers.length] }));
  }
  return out;
}

/** How far out an approach system reaches, in metres. */
export const approachReach = (kind: Approach) => (kind === 'MALSR' ? 2400 : kind === 'MALSF' ? 1400 : 2400) * FT;

/**
 * Edge lamps of a runway: stations down the length, every 200 ft. Each lamp shows white, except that the last 2000 ft
 * (or half the runway if shorter) show yellow to a pilot rolling toward that end. So each has a colour for a viewer on the
 * side of the near end (`from0`) and one for a viewer on the far side (`from1`).
 */
export function edgeStations(length: number): { m: number; from0: LampColour; from1: LampColour }[] {
  const n = Math.max(1, Math.round(length / (200 * FT)));
  const caution = Math.min(2000 * FT, length / 2);
  return Array.from({ length: n + 1 }, (_, i) => {
    const m = (length * i) / n;
    return { m, from0: m > length - caution - 1 ? 'yellow' : 'white', from1: m < caution + 1 ? 'yellow' : 'white' };
  });
}

/**
 * Centreline lamps: white every 50 ft; alternate red and white for the last 3000 ft and all red for the last 1000 ft, as seen
 * from the side the pilot rolls from. The colours for a viewer on the near side and for one on the far side.
 */
export function centreStations(length: number): { m: number; from0: LampColour; from1: LampColour }[] {
  const n = Math.round(length / (50 * FT));
  const colourAt = (toEnd: number, i: number): LampColour => toEnd < 1000 * FT ? 'red' : toEnd < 3000 * FT && i % 2 ? 'red' : 'white';
  return Array.from({ length: n + 1 }, (_, i) => {
    const m = (length * i) / n;
    return { m, from0: colourAt(length - m, i), from1: colourAt(m, n - i) };
  });
}

/** Touchdown zone lamps: pairs of three-lamp bars every 100 ft from 100 ft to 3000 ft (or half the runway). */
export function touchdownLamps(length: number): Lamp[] {
  const out: Lamp[] = [];
  const last = Math.min(3000 * FT, length / 2 - 50);
  for (let k = 1; k * 100 * FT <= last + 1e-6; k++) for (const s of [-1, 1]) out.push(...row(k * 100 * FT, s * 5.2, 3, BAR_GAP / 2.5, 'white'));
  return out;
}

/** Threshold and end lamps across the runway: green toward an approaching aircraft, red toward one rolling out. */
export function thresholdXs(width: number): number[] {
  const half = width / 2, n = Math.max(2, Math.round(width / 3));
  return Array.from({ length: n + 1 }, (_, i) => -half + (width * i) / n);
}

/**
 * How many of a PAPI's lamps show red from a given angle above its glide path. Four lamps divide the path into bands of
 * 20 arc-minutes each side of the path; two-lamp rows show one red on the path.
 */
export function papiRedCount(angleDeg: number, glide = 3, lamps: 2 | 4 = 4): number {
  const limits = lamps === 4 ? [0.5, 0.167, -0.167, -0.5] : [0.3, -0.3];
  return limits.filter(l => angleDeg < glide + l).length;
}

/** The sequenced flasher ("rabbit") pattern: where in its two-per-second cycle lamp `i` of `n` flashes, 0 to 1, outermost first. */
export const flashPhase = (i: number, n: number) => (i / n) * 0.45;

/** Whether a sequenced flasher is lit at time `t` seconds: a 60 ms flash twice a second, running inward. */
export function flasherOn(t: number, i: number, n: number): boolean {
  const cycle = (t * 2) % 1;
  const start = flashPhase(i, n);
  return cycle >= start && cycle < start + 0.06 * 2;
}

/** The aircraft strobe: a double flash about every 1.2 seconds. */
export function doubleFlash(ms: number, period = 1200): boolean {
  const t = ms % period;
  return t < 60 || (t >= 200 && t < 260);
}
