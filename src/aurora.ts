/**
 * The northern lights, tied to real space weather when it can be had.
 *
 * NOAA's Space Weather Prediction Center publishes the planetary Kp index (0 to 9, in thirds) as a small
 * public JSON file with open cross-origin access. It is a US government work: public domain.
 */
export const KP_URL = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';

/** Kp when nothing can be read (offline, blocked, or a changed file): a usual, mildly active night. */
export const DEFAULT_KP = 3;

/** The newest Kp in NOAA's list: rows of [time, Kp, ...] under a header row, or a list of objects. Null when it is not there. */
export function parseKp(data: unknown): number | null {
  if (!Array.isArray(data)) return null;
  for (let i = data.length - 1; i >= 0; i--) {
    const row = data[i];
    const raw = Array.isArray(row) ? row[1] : row && typeof row === 'object' ? (row as Record<string, unknown>).Kp ?? (row as Record<string, unknown>).kp_index : undefined;
    const kp = typeof raw === 'string' ? parseFloat(raw) : typeof raw === 'number' ? raw : NaN;
    if (Number.isFinite(kp) && kp >= 0 && kp <= 9) return kp;
  }
  return null;
}

/** Asks NOAA for the current Kp. Resolves to null on any failure, so that the sim carries on with its default. */
export async function fetchKp(timeoutMs = 6000, get: typeof fetch = fetch): Promise<number | null> {
  try {
    const reply = await get(KP_URL, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-cache' });
    return reply.ok ? parseKp(await reply.json()) : null;
  } catch {
    return null;
  }
}

export interface Aurora {
  /** How bright the show is, 0 (none) to about 1.4 (a storm). */
  strength: number;
  /** Kilometres from the observer to the main arc, along magnetic north: negative once the oval has moved south of him. */
  arcKm: number;
  /** How widely the curtains are spread about the main arc: 1 when quiet, up to 3 in a great storm, when they come overhead and fill the sky. */
  spread: number;
  /** How active the display is, 0 (a quiet, smooth arc) to 1 (a great storm: folds, rays, a pink hem, a red crown). */
  activity: number;
  /** Kilometres to the low northern curtain: the poleward part of the oval, far off, that stands in the windscreen of a cockpit looking north. */
  lowKm: number;
  /** How bright that low curtain is against the others: faint at Kp 3, full by Kp 7. */
  lowGain: number;
}

/**
 * How far the field lines lean from the vertical, as kilometres toward the magnetic south per kilometre up. The rays of the
 * aurora follow the field, so they do not meet at the zenith but at the magnetic zenith: at Fairbanks, where the field dips
 * 77 degrees, about 13 degrees south of it. For a dipole the dip I satisfies tan I = 2 tan(latitude), so the lean is 1 / tan I.
 */
export function fieldLean(latitude: number): number {
  const lat = Math.max(30, Math.min(85, Math.abs(latitude)));
  return 1 / (2 * Math.tan((lat * Math.PI) / 180));
}

/**
 * What an observer at a given latitude sees at a given Kp. The auroral oval's bright band lies near 68.5 degrees geomagnetic
 * latitude when it is quiet and moves about 0.8 of a degree toward the equator for each step of Kp. So from Fairbanks (65)
 * a quiet night shows a low arc in the north, Kp 3 an arc at about 30 degrees up, Kp 5 the oval overhead, and a storm
 * (Kp 7 to 9) an oval that has moved to the south with curtains all over the sky. Sources differ on the exact figures
 * (it is a plain approximation); interior Alaska's geomagnetic latitude is taken as its latitude.
 */
export function auroraFor(kp: number, latitude: number): Aurora {
  if (kp < 0) return { strength: 0, arcKm: 0, spread: 1, activity: 0, lowKm: 700, lowGain: 0 }; // Turned off.
  const k = Math.max(0, Math.min(9, kp));
  return {
    strength: 0.3 + 0.13 * k,
    arcKm: (68.5 - 0.8 * k - latitude) * 111.2,
    spread: 1 + 0.4 * Math.max(0, k - 4),
    activity: Math.max(0, Math.min(1, (k - 1) / 7)),
    // The oval is a band several degrees wide, and its poleward part lies some hundreds of kilometres north of the bright arc:
    // from a cockpit, whose windscreen shows only the lowest ten degrees of sky, it is the part that is seen. Its lower edge, at
    // 100 km, is a few degrees up once the curve of the Earth is allowed for; it creeps a little nearer as Kp rises.
    lowKm: 860 - 25 * Math.min(k, 6),
    lowGain: Math.max(0.08, Math.min(1, 0.32 + 0.19 * (k - 3))),
  };
}

/** How much a moon washes the faint lights out: none with no moon or a low one, about a third for a full moon high up. */
export function moonWash(lit: number, elevationDeg: number): number {
  return 1 - 0.35 * Math.max(0, Math.min(1, lit)) * Math.max(0, Math.min(1, elevationDeg / 40));
}
