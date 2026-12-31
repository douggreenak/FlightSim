import { distanceNm, type LatLon } from '../nav/geo';

/**
 * Extra scenery files, fetched only when the aircraft comes within `nm` of their middle. `kind` says what
 * the file holds: building boxes; roads (tracks and unclassified roads, over the whole area); or a city's
 * service roads and parking lots. Building files come from `tools/import_overture.py`, which has the box of
 * each: keep the two lists together. The Fairbanks file is loaded at the start and is not listed. Buildings
 * show from 5.5 NM, so `nm` is a little over that plus the half-size of the box.
 */
export const REGIONS: { file: string; centre: LatLon; nm: number; kind: 'buildings' | 'roads' | 'city' }[] = [
  { file: 'data/buildings-anc.json', centre: { lat: 61.25, lon: -149.75 }, nm: 35, kind: 'buildings' },
  { file: 'data/buildings-matsu.json', centre: { lat: 61.6, lon: -149.28 }, nm: 28, kind: 'buildings' },
  { file: 'data/buildings-nenana.json', centre: { lat: 64.55, lon: -149.1 }, nm: 12, kind: 'buildings' },
  { file: 'data/buildings-delta.json', centre: { lat: 64.02, lon: -145.72 }, nm: 14, kind: 'buildings' },
  { file: 'data/buildings-healy.json', centre: { lat: 63.85, lon: -149.0 }, nm: 24, kind: 'buildings' },
  { file: 'data/buildings-talkeetna.json', centre: { lat: 62.32, lon: -150.08 }, nm: 12, kind: 'buildings' },
  { file: 'data/buildings-yukon.json', centre: { lat: 66.56, lon: -145.25 }, nm: 12, kind: 'buildings' },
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
