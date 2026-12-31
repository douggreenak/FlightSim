/**
 * Speed limits for the 737's speed tape, worked out from the flight model's own numbers
 * and the standard atmosphere instead of looked up for a fixed weight.
 */

const SEA_LEVEL_RHO = 0.002377; // slug/ft3
const WING_AREA_FT2 = 1370; // metrics/Sw-sqft in 737max8.xml
const KT_PER_FPS = 1 / 1.68781;
const A0_KT = 661.47; // speed of sound at sea level
const VMO_KT = 340;
const MMO = 0.82;

/** Flap placard speeds (VFE) of the 737-800 family, knots, by flap setting in degrees. */
const VFE: [number, number][] = [[0, Infinity], [1, 250], [2, 250], [5, 250], [10, 210], [15, 200], [25, 190], [30, 175], [40, 162]];

/** Maximum lift coefficient of the flight model: 1.2 clean, and the flaps add 1.25 at full travel. */
export const maxLift = (flapNorm: number) => 1.2 + 1.25 * Math.max(0, Math.min(1, flapNorm));

/** Load factor in a steady turn. */
export const turnLoad = (rollDeg: number) => 1 / Math.cos(Math.min(Math.abs(rollDeg), 75) * Math.PI / 180);

/**
 * Speed at which the wing reaches its maximum lift, calibrated knots. It rises with the square
 * root of the weight and of the load factor, so a heavy aeroplane or a steep turn stalls faster.
 */
export function stallSpeed(weightLbs: number, flapNorm: number, load = 1): number {
  const fps = Math.sqrt((2 * weightLbs * Math.max(load, 0.1)) / (SEA_LEVEL_RHO * WING_AREA_FT2 * maxLift(flapNorm)));
  return fps * KT_PER_FPS;
}

/** Pressure as a fraction of the sea-level value at a pressure altitude, in the standard atmosphere. */
export function pressureRatio(pressureAltFt: number): number {
  return pressureAltFt <= 36089
    ? (1 - 6.8756e-6 * pressureAltFt) ** 5.2559
    : 0.22336 * Math.exp(-(pressureAltFt - 36089) / 20806.7);
}

/** Calibrated airspeed for a Mach number at a pressure altitude (compressible flow). */
export function machToCas(mach: number, pressureAltFt: number): number {
  const impact = pressureRatio(pressureAltFt) * ((1 + 0.2 * mach * mach) ** 3.5 - 1);
  return A0_KT * Math.sqrt(5 * ((impact + 1) ** (2 / 7) - 1));
}

/** The flap placard in force at a flap setting in degrees: the one for the nearest setting at or above it. */
export function flapLimit(flapDeg: number): number {
  for (const [deg, kt] of VFE) if (flapDeg <= deg) return kt;
  return VFE[VFE.length - 1][1];
}

/** Top of the speed tape: the lowest of Vmo, the speed for Mmo at this height, and the flap placard. */
export function maxSpeed(pressureAltFt: number, flapDeg: number): number {
  return Math.min(VMO_KT, machToCas(MMO, pressureAltFt), flapLimit(flapDeg));
}
