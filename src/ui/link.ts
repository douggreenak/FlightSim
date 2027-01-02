import type { Start } from '../sim/fdm';
import { parseDate } from '../sky';

/** The visibility choices in the page's list, miles. */
export const VISIBILITY_MILES = [50, 20, 10, 6, 3, 2, 1];
/** A link altitude this close above the stated field height (feet) is a start on the field. */
export const ON_FIELD_FT = 25;
/** How many cloud choices the page's list has. */
export const CLOUD_CHOICES = 8;

/** The listed value nearest to a number (vis=60 is Clear, vis=16 is 20 mi), so a select is never left empty. */
export function nearestChoice(value: number, choices: readonly number[]): number {
  return choices.reduce((best, c) => (Math.abs(c - value) < Math.abs(best - value) ? c : best));
}

/** The moon of a link, moon=phase,azimuth,elevation, or null when it is not three numbers. */
export function moonFromLink(text: string | null): { lit: number; azimuth: number; elevation: number; forced: true } | null {
  if (text === null) return null;
  const n = text.split(',').map(v => (v.trim() === '' ? NaN : Number(v)));
  if (n.length !== 3 || !n.every(Number.isFinite)) return null;
  return { lit: Math.min(1, Math.max(0, n[0])), azimuth: ((n[1] % 360) + 360) % 360, elevation: Math.min(90, Math.max(-90, n[2])), forced: true };
}

/**
 * A link can open the simulator at a chosen place and time, for sharing and for screenshots:
 * ?lat=64.8&lon=-147.8&alt=2000&hdg=90&aircraft=b738max&month=1&hour=13&clouds=2&view=outside&paused=1
 */
export function readLink(search: string) {
  const q = new URLSearchParams(search);
  const num = (name: string) => {
    const v = q.get(name);
    return v === null || v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
  };
  /** A whole number inside a range, or null; month=13 and hour=-3 give the nearest end instead of an empty list. */
  const within = (name: string, lo: number, hi: number) => {
    const v = num(name);
    return v === null ? null : Math.min(hi, Math.max(lo, Math.round(v)));
  };
  const vis = num('vis');
  const lat = num('lat'), lon = num('lon'), alt = num('alt');
  const elev = num('elev');
  // An altitude at the field's own height (alt=439&elev=439) means standing on the field, not floating at ground level: the same
  // for every visit, whatever the elevation tile has said by then. Only altitudes clearly above it start in the air.
  const airborne = alt !== null && !(elev !== null && alt <= elev + ON_FIELD_FT);
  const start: Start | null = lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 ? null : {
    lat, lon, headingTrue: num('hdg') ?? 0, groundElevFt: elev ?? 439,
    ...(airborne && alt !== null ? { altFt: alt } : {}), ...(q.has('approach') ? { approach: true } : {}),
  };
  return {
    start,
    aircraft: q.get('aircraft'), month: within('month', 1, 12), hour: within('hour', 0, 23),
    /** Minutes past the hour, to look at the sky at an exact moment (sunset plus 15 minutes): minute=15 */
    minute: within('minute', 0, 59),
    /**
     * A calendar day, for a sky that is the same whenever the link is opened (the moon's phase and place, the haze's pattern): date=2027-02-14.
     * It sets the month as well; hour= and minute= still give the time of day. Without it the sky is today's.
     */
    date: parseDate(q.get('date')),
    /**
     * Puts the moon where asked, to photograph its glow and its glitter on water: moon=phase,azimuth,elevation, the phase as the lit share of
     * the face (0 new, 0.5 half, 1 full), azimuth degrees true, elevation degrees above the horizon: moon=1,90,25
     */
    moon: moonFromLink(q.get('moon')),
    clouds: within('clouds', 0, CLOUD_CHOICES - 1),
    visibility: vis === null ? null : nearestChoice(vis, VISIBILITY_MILES), air: q.get('air'), kp: num('kp'),
    /** The 737 starts cold and dark (ground starts only): cold=1 */
    cold: q.get('cold') !== null && q.get('cold') !== '0',
    /** With cold=battery or cold=apu: the cold and dark aircraft part way through its start, to look at it. */
    coldStage: (['battery', 'apu'] as const).find(v => v === q.get('cold')) ?? null,
    /** Lights every overhead annunciator and opens the systems page of the engine display, to look at them: lamps=all, eicas=sys */
    eicas: q.get('eicas') === 'sys',
    /** Reports the ground as drawn against the ground the aircraft stands on, in the page's data (a test and screenshot aid): probe=1 */
    /** Starts at a gate stand, nose toward the terminal, when no lat= and lon= are given: gate=4 (Fairbanks) or gate=ANC:B-5 (Anchorage). */
    gate: q.get('gate'),
    probe: q.has('probe'),
    /** Shows the numbers behind a crash (ground height, sink rate, attitude) with its reason, to diagnose one that should not have happened: crashinfo=1 (the T key toggles it after a crash) */
    crashInfo: q.has('crashinfo'),
    view: (['cockpit', 'panel', 'outside', 'flyby'] as const).find(v => v === q.get('view')) ?? null, paused: q.has('paused'), bare: q.has('bare'),
    /** radios=all lays every radio out at once in the cockpit view, as before the folding bar (the browser tests rely on it). */
    allRadios: q.get('radios') === 'all',
    /** How the controls show: ui=show keeps them up, ui=idle fades them as after a few quiet seconds, ui=hide removes them (bare=1 too). Otherwise they fade by themselves. */
    ui: q.get('ui'),
    /** The 737's flight and navigation displays filling the view: look=displays. The navigation display's range in nautical miles: ndrange=80. Its terrain switch off: terr=0 */
    look: q.get('look'), ndRange: num('ndrange'), terr: q.get('terr') !== '0',
    yaw: num('yaw'), pitch: num('pitch'), quality: q.get('quality'), paint: q.get('paint'),
    /** For close looks outside: how far off the camera is (1 is usual), how long its lens is (under 1 is longer), and the part aimed at, aim=right,up,aft in metres. */
    zoom: num('zoom'), lens: num('lens'),
    /** Field of view in degrees across on a 16:9 screen, for this visit only (the Settings slider keeps its own): fov=70 */
    fov: num('fov'), aim: q.get('aim')?.split(',').map(Number).filter(Number.isFinite) ?? null,
    /** Holds the windscreen's weather where asked, to look at it: glass=rain:0.8,ice:0.3,snow:0,dirt:0.4 */
    glass: Object.fromEntries((q.get('glass') ?? '').split(',').map(p => p.split(':')).filter(p => ['rain', 'snow', 'ice', 'dirt'].includes(p[0]) && Number.isFinite(Number(p[1]))).map(([k, v]) => [k, Number(v)])) as Partial<Record<'rain' | 'snow' | 'ice' | 'dirt', number>>,
    /** Holds the pavement wet (wet=1; puddles and all) or glazed with ice (ice=1), to look at it. */
    wet: num('wet') === null ? null : Math.min(1, Math.max(0, num('wet')!)), ice: num('ice') === null ? null : Math.min(1, Math.max(0, num('ice')!)),
    /** Looks out from the aircraft at a compass bearing and height, with the aircraft out of the picture, to look at the sky: sky=bearing,elevation in degrees. */
    sky: q.get('sky')?.split(',').map(Number).filter(Number.isFinite) ?? null,
    /** Holds moving parts where asked, to look at them: pose=flaps:1,aileron:-1 */
    pose: Object.fromEntries((q.get('pose') ?? '').split(',').map(p => p.split(':')).filter(p => Number.isFinite(Number(p[1]))).map(([k, v]) => [k, Number(v)])),
  };
}

/**
 * Which paint to wear: the link's own (paint=), else the one last chosen in the list, else the first. A scripted link (one that holds the
 * pause or names a view) ignores the remembered choice, so that the same link looks the same on every browser profile, as a screenshot
 * compared with another needs.
 */
export function pickPaint(ids: string[], linked: string | null, kept: string | null, scripted: boolean): string | undefined {
  return [linked, scripted ? null : kept].find(id => id && ids.includes(id)) ?? ids[0];
}
