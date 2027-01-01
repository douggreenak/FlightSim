import type { CrashReport } from './crash';
import { createCrashWatch } from './crash';
import { createGroundFeed } from './groundFeed';
import type { Start } from './fdm';
import type { Impact } from './crash';

/** Seconds after the aircraft is put back on the ground during which nothing counts as a crash. */
export const REST_S = 4;

/** The part of the flight model the guard uses. */
export interface GuardedFdm {
  setGround(elevFt: number): void;
  impact(): Impact;
  recover(groundFt: number): void;
  get(path: string): number;
}

/**
 * Everything between the terrain height the page reads and the verdict that the flight is over: the ground height given
 * to the flight model (steadied, see groundFeed) and the crash judgement (patient, see createCrashWatch). The page and the
 * tests both fly through this, so that what is tested is what runs.
 */
export function createFlightGuard(fdm: GuardedFdm, stepS: number) {
  const feed = createGroundFeed(), watch = createCrashWatch();
  let mapFt: number | null = null, water = false;
  return {
    feed,
    /** A new flight, or the aircraft put somewhere else. */
    reset(start: Pick<Start, 'groundElevFt'>) {
      feed.snap(start.groundElevFt);
      watch.reset();
      mapFt = null;
    },
    /** Once a frame, before the physics steps: the terrain height read under the aircraft, in feet, or null while its tile is missing. */
    frame(terrainFt: number | null, dt: number, onWater = false) {
      water = onWater;
      if (terrainFt !== null) mapFt = terrainFt;
      const applied = feed.update(terrainFt, dt, fdm.get('velocities/vg-fps'), !fdm.impact().onGround);
      if (applied !== null) fdm.setGround(applied);
    },
    /** After each physics step: why the flight has ended, with the numbers, or null. */
    step(): CrashReport | null {
      const i = fdm.impact();
      const altFt = fdm.get('position/h-sl-ft');
      return watch.step(i, stepS, {
        groundFt: altFt - i.aglFt, mapFt, altFt, unsure: feed.unsure, gs: fdm.get('velocities/vg-fps') / 1.68781, water,
      });
    },
    /**
     * The flight goes on after a crash, in the same place: level on the ground there, at rest (see the flight model's `recover`).
     * The ground used is the latest reading of the terrain under the aircraft, or what the flight model was given. Nothing counts as
     * a crash for the next few seconds, while it settles.
     */
    recover() {
      const ground = feed.read ?? feed.applied ?? fdm.get('position/h-sl-ft') - fdm.impact().aglFt;
      feed.snap(ground);
      fdm.recover(ground);
      watch.hold(REST_S);
    },
  };
}
