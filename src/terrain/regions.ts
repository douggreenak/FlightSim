import { distanceNm, type LatLon } from '../nav/geo';

/** Extra building files, fetched only when the aircraft comes within `nm` of their middle. */
export const REGIONS: { file: string; centre: LatLon; nm: number }[] = [
  { file: 'data/buildings-anc.json', centre: { lat: 61.18, lon: -149.9 }, nm: 35 },
];

/** The files of the regions that `at` is close to and that are not in `have` yet. */
export function regionsWanted(at: LatLon, have: ReadonlySet<string>) {
  return REGIONS.filter(r => !have.has(r.file) && distanceNm(r.centre, at) < r.nm).map(r => r.file);
}
