import type { SteerSpec } from './steering';
import { BRAKES_737, BRAKES_C172, type BrakeSpec } from './brakes';

export interface Aircraft {
  id: 'c172' | 'b738max';
  name: string;
  model: string;
  files: string[];
  engines: number;
  jet: boolean;
  /** Height of the reference point above the ground when parked, in feet. */
  groundHeightFt: number;
  /** How far out from the centreline the lowest wing point reaches (the wingtip or outboard engine), feet, and how high that point is above the ground when parked. */
  wingReachFt: number; wingClearFt: number;
  /** Wingspan in feet: the gusts shorter than this are averaged out across the wing. */
  spanFt: number;
  /** A sink faster than this (feet a minute) at touchdown breaks the aircraft: well above a firm or a bad landing (the Cessna's gear takes a drop). */
  hardFpm: number;
  /** Level-flight settings used for air starts. */
  air: { kts: number; throttle: number; trim: number };
  /** Settings used to start on an approach, flaps as a fraction. */
  approach: { kts: number; throttle: number; trim: number; flaps: number };
  /** Where the trim wheel is left for takeoff. */
  takeoffTrim: number;
  /** Flap positions, in degrees, from up to fully down. */
  flaps: number[];
  retractableGear: boolean;
  /** How the rudder steers the nose wheel on the ground. */
  steer: SteerSpec;
  /** The wheel brakes (brakes.ts). */
  brakes: BrakeSpec;
}

export const AIRCRAFT: Record<Aircraft['id'], Aircraft> = {
  c172: {
    id: 'c172', name: 'Cessna 172', model: 'c172p', engines: 1, jet: false, groundHeightFt: 4.5, wingReachFt: 18, wingClearFt: 6, spanFt: 36, hardFpm: 1800,
    files: ['aircraft/c172p/c172p.xml', 'engine/eng_io320.xml', 'engine/prop_75in2f.xml'],
    air: { kts: 100, throttle: 0.83, trim: 0.187 }, approach: { kts: 90, throttle: 0.748, trim: 0.131, flaps: 0 }, takeoffTrim: 0.05, flaps: [0, 10, 20, 30], retractableGear: false,
    steer: { maxDeg: 10, taxiDeg: 8.5, fullKts: 15, blendKts: 32, endKts: 60, keep: 0.15 },
    brakes: BRAKES_C172,
  },
  b738max: {
    id: 'b738max', name: 'Boeing 737 MAX 8', model: '737max8', engines: 2, jet: true, groundHeightFt: 3.6, wingReachFt: 59, wingClearFt: 14, spanFt: 118, hardFpm: 1500,
    files: ['aircraft/737max8/737max8.xml', 'engine/LEAP1B.xml', 'engine/direct.xml'],
    air: { kts: 250, throttle: 0.545, trim: -0.175 }, approach: { kts: 145, throttle: 0.656, trim: -0.043, flaps: 0.875 }, takeoffTrim: 0, flaps: [0, 1, 2, 5, 10, 15, 25, 30, 40], retractableGear: true,
    steer: { maxDeg: 35, taxiDeg: 25, fullKts: 18, blendKts: 40, endKts: 80, keep: 0.12 },
    brakes: BRAKES_737,
  },
};
