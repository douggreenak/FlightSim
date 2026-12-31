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
  /** How widely the curtains are spread about the main arc: 1 when quiet, up to 4 in a great storm, when they come overhead and fill the sky. */
  spread: number;
}

/**
 * What an observer at a given latitude sees at a given Kp. The auroral oval's bright band lies near 69 degrees
 * geomagnetic latitude when it is quiet and moves about a degree toward the equator for each step of Kp (so it is
 * overhead at Fairbanks, 65 degrees, around Kp 4, and in the southern sky above it). Sources differ on the exact
 * figures, so this is a plain approximation; interior Alaska's geomagnetic latitude is taken as its latitude.
 */
export function auroraFor(kp: number, latitude: number): Aurora {
  if (kp < 0) return { strength: 0, arcKm: 0, spread: 1 }; // Turned off.
  const k = Math.max(0, Math.min(9, kp));
  return { strength: 0.3 + 0.13 * k, arcKm: (69 - k - latitude) * 111.2, spread: 1 + 0.6 * Math.max(0, k - 4) };
}
