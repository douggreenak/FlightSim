/**
 * Exhaust gas temperature of a turbofan, in degrees C.
 *
 * JSBSim's turbine model has no exhaust temperature (its property reads zero),
 * so it is worked out from what the model does report. Gas temperature follows
 * the fuel burned per unit of air through the core, and the air follows core
 * speed and air density: a core turning at the same speed burns hotter high up,
 * where the air is thin, and hotter again when fuel is added faster than the
 * core can speed up. Fitted to a LEAP-1B: about 420 at ground idle and
 * 900 at take-off thrust in warm air, and 700 or so at a cruise at 35 000 ft.
 */
const IDLE_FA = 0.568;
const PER_FA = 171.5;
const IDLE_RISE = 406;
export const EGT_REDLINE_C = 1050;

/** Air density relative to sea level in the standard atmosphere (troposphere form, good enough up to the ceiling). */
export function densityRatio(altFt: number) {
  const h = Math.max(0, Math.min(altFt, 60000));
  return h < 36089 ? (1 - 6.8756e-6 * h) ** 4.2559 : 0.2971 * Math.exp(-(h - 36089) / 20806);
}

/**
 * @param n2 core speed, percent
 * @param fuelPps fuel flow of this engine, pounds per second
 * @param altFt pressure altitude
 * @param tatC total air temperature
 */
export function egtC(n2: number, fuelPps: number, altFt: number, tatC: number) {
  const air = Math.max(n2, 1) / 100 * densityRatio(altFt);
  const hot = tatC + IDLE_RISE + PER_FA * (Math.max(0, fuelPps) / air - IDLE_FA);
  // Below self-sustaining speed there is no flame, only air through the engine.
  const lit = Math.max(0, Math.min(1, n2 / 45));
  return Math.max(tatC, Math.min(EGT_REDLINE_C + 100, tatC + (hot - tatC) * lit));
}
