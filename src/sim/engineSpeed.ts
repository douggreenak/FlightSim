/**
 * What engine speed looks and sounds like, from the speed the flight model reports.
 *
 * The flight model gives the Cessna's propeller speed in rpm and the 737's fan speed N1 in percent. The drawn
 * propeller and fan, and the engine sound, follow those numbers here, so that the gauges, the 3D models and the
 * sound all agree. These are pure functions of the speed: none depends on the frame rate.
 */

/** A Lycoming IO-360-L2A (172S) runs from idle at about 650 to 700 rpm to 2700 at the limit; static full power is about 2300 to 2400. */
export const PROP_IDLE_RPM = 650, PROP_MAX_RPM = 2700;
/** Fan speed at 100% N1 of a LEAP-1B (rpm), and its blade count. */
export const FAN_RPM_AT_100 = 3856, FAN_BLADES = 18;
/** The 737 MAX 8's ground idle and take-off fan speeds, percent N1 (for checks and for the dial). */
export const N1_IDLE = 22, N1_TAKEOFF = 95.5;

/**
 * How fast the airstream turns a Cessna's propeller when the engine is stopped, rpm: nothing below about 50 knots,
 * then 500 at 80, 800 at 100 and up to 1400 in a dive. JSBSim lets a stopped propeller come to rest whatever the
 * airspeed, so the gauge, the drawn propeller and the sound take this as a floor.
 */
export const windmillRpm = (iasKt: number) => Math.max(0, Math.min(1400, (iasKt - 50) * 16));

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Fan speed in rpm from N1 in percent. */
export const fanRpm = (n1: number) => (Math.max(0, n1) / 100) * FAN_RPM_AT_100;

/** The fan's blades are 20 degrees apart (18 of them); drawn, a picture must turn it by well under half of that. */
export const FAN_DRAWN_MAX_RPM = 90;

/**
 * The speed at which the fan is drawn turning, rpm. A screen shows 60 pictures a second: the real 850 rpm at idle
 * is a turn every four pictures, so the blades would seem to stand still or run backwards, and at take-off
 * (3700 rpm) it is a jumble. Up to 60 rpm the fan is drawn at its true speed (a windmilling fan); above that it
 * speeds up gently to 90 rpm at take-off N1. 90 rpm is 9 degrees a picture at 60 Hz, under half of the 20 degree
 * gap between two blades (the limit of 100 rpm), so the blades always seem to turn the right way; idle is about
 * 66 rpm, a little slower.
 */
export function fanDrawnRpm(n1: number) {
  const n = Math.max(0, n1);
  if (fanRpm(n) <= 60) return fanRpm(n);
  const knee = (60 / FAN_RPM_AT_100) * 100;
  return Math.min(FAN_DRAWN_MAX_RPM, 60 + (FAN_DRAWN_MAX_RPM - 60) * ((n - knee) / (N1_TAKEOFF - knee)));
}

/**
 * How much of the fan is drawn as a motion blur, 0 to 1: the eighteen blades are crisp while the fan idles or windmills, and
 * a translucent disc with slow, broad arms comes in over them from about 20% N1 and is nearly solid by 65%, so that at
 * take-off power the fan is a turning blur and not eighteen blades that seem to stand still.
 */
export function fanBlur(n1: number) {
  const t = Math.max(0, Math.min(1, (n1 - 18) / 47));
  return t * t * (3 - 2 * t);
}

/**
 * How fast the blur's arms are drawn turning, rpm. There are three arms 120 degrees apart, so up to 300 rpm is 30 degrees a
 * picture at 60 Hz, a quarter of the gap: the arms always seem to turn the right way, and nothing flickers.
 */
export const FAN_BLUR_MAX_RPM = 240;
export function fanBlurRpm(n1: number) {
  return Math.min(FAN_BLUR_MAX_RPM, fanDrawnRpm(n1) * 2.7);
}

/** Blade passing frequency of the fan in Hz: the tone of the fan's whine. 18 blades at 64 turns a second is the take-off buzz. */
export const fanBladePassHz = (n1: number) => (FAN_BLADES * fanRpm(n1)) / 60;

/** How the propeller is drawn at this speed: the blades as such, or the blur of a disc (opacity as a share of the disc's full value). */
export function propLook(rpm: number) {
  const r = Math.max(0, rpm);
  return {
    /** Blades are drawn while slow enough to see them, and gone by the time the blur is solid. */
    blades: r < 320,
    /** The disc's blur comes in over 120 to 420 rpm, and is solid above. */
    disc: smooth(120, 420, r),
  };
}

/**
 * The angle the propeller is drawn at after a picture lasting dt seconds, radians, turning clockwise as the
 * pilot sees it (the positive direction is the opposite, as the model's axis points at the pilot). The step is
 * kept under 80 degrees so that a slow picture rate cannot make two blades seem to turn backwards.
 */
export function propAngle(angle: number, rpm: number, dt: number) {
  const step = Math.min(Math.max(0, rpm) / 60 * Math.PI * 2 * Math.max(0, dt), (80 * Math.PI) / 180);
  return (angle + step) % (Math.PI * 2);
}

export interface EngineSoundIn {
  /** Propeller rpm (piston) or N1 percent (jet). */
  rpm: number; jet: boolean;
}

/**
 * The engine's voices, 0 to about 1 each, from its speed. Nothing sounds when the engine is stopped, and a stopped
 * engine that windmills only whistles and hisses a little.
 */
export function engineVoices({ rpm, jet }: EngineSoundIn) {
  if (jet) {
    const n1 = Math.max(0, rpm);
    // Loudness follows the fan speed from about 8% (starter and windmill) to idle at 22% and on to take-off.
    const run = smooth(5, 24, n1), power = Math.max(0, Math.min(1, n1 / N1_TAKEOFF));
    return {
      /** Fan whine frequency, Hz (blade passing, as heard: the lowest harmonic). */
      whineHz: Math.max(40, fanBladePassHz(n1)),
      whine: (0.004 + power * power * 0.025) * run,
      roar: (0.12 * run + 0.9 * power ** 1.5) * smooth(3, 14, n1),
      roarHz: 250 + power * 600,
      engine: 0, prop: 0, firingHz: 0, filterHz: 0,
    };
  }
  const r = Math.max(0, rpm), power = Math.max(0, Math.min(1, r / PROP_MAX_RPM));
  const alive = smooth(30, 200, r);
  return {
    // Four cylinders fire twice a turn; a two-blade propeller beats at the turn rate.
    firingHz: Math.max(1, r / 30),
    engine: (0.08 + power * 0.14) * alive,
    prop: power * 0.12 * alive,
    filterHz: 200 + power * 700,
    whineHz: 0, whine: 0,
    roar: power * 0.5 * alive, roarHz: 300,
  };
}
