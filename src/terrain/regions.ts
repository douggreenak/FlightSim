import { distanceNm, type LatLon } from '../nav/geo';

/**
 * Extra scenery files, fetched only when the aircraft comes within `nm` of their middle. `kind` says what
 * the file holds: building boxes; roads (tracks and unclassified roads, over the whole area); or a city's
 * service roads and parking lots.
 */
export const REGIONS: { file: string; centre: LatLon; nm: number; kind: 'buildings' | 'roads' | 'city' }[] = [
  { file: 'data/buildings-anc.json', centre: { lat: 61.18, lon: -149.9 }, nm: 35, kind: 'buildings' },
  { file: 'data/roads-more.json', centre: { lat: 63.0, lon: -148.0 }, nm: 180, kind: 'roads' },
  { file: 'data/roads-fai.json', centre: { lat: 64.8, lon: -147.8 }, nm: 25, kind: 'city' },
  { file: 'data/roads-anc.json', centre: { lat: 61.18, lon: -149.9 }, nm: 25, kind: 'city' },
];

/** The files of the regions that `at` is close to and that are not in `have` yet. */
export function regionsWanted(at: LatLon, have: ReadonlySet<string>) {
  return REGIONS.filter(r => !have.has(r.file) && distanceNm(r.centre, at) < r.nm).map(r => r.file);
}

/** What a region's file holds. */
export function regionKind(file: string) {
  return REGIONS.find(r => r.file === file)?.kind;
}
