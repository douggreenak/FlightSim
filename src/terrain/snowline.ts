/**
 * The seasonal snow line of the Alaska Range: the height (metres) above which the ground is still snow and ice in the
 * month asked for, and below which it has melted to rock, moraine, meltwater and the green of the valley bottoms.
 *
 * A table of mid-month heights for interior Alaska at about 63 N (the snow line there climbs from the valley floors in
 * April to about 1750 m in August and comes back down through September), read between months by the day, and
 * lowered a little the further north the ground is. Below 0 is clamped: in winter the whole range is white and the
 * shader's `snow` cover carries the valleys.
 */
const MID_MONTH_M = [0, 0, 0, 400, 950, 1400, 1700, 1750, 1100, 550, 0, 0];

/** Where the table is taken (degrees north) and how far the line falls for each degree further north. */
const REFERENCE_LAT = 63, FALL_PER_DEGREE_M = 110;

/**
 * Snow line in metres for a date (Alaska local time) at a latitude. `month` is 1 to 12 and `day` the day of the month,
 * so that the line moves through the month instead of jumping at its end.
 */
export function snowlineM(month: number, day: number, lat = REFERENCE_LAT): number {
  const m = (((month - 1) % 12) + 12) % 12;
  // Mid-month is the table's point; before the 15th the line is between last month's and this one's.
  const t = (Math.max(1, Math.min(31, day)) - 15) / 30;
  const other = (m + (t < 0 ? 11 : 1)) % 12;
  const base = MID_MONTH_M[m] + (MID_MONTH_M[other] - MID_MONTH_M[m]) * Math.abs(t);
  const north = Math.max(-2, Math.min(5, lat - REFERENCE_LAT));
  return Math.max(0, base - FALL_PER_DEGREE_M * north * (base > 0 ? 1 : 0));
}

/** The snow line for a moment in time: Alaska is nine hours behind UTC in winter and eight in summer; eight does for both here. */
export function snowlineAt(when: Date, lat = REFERENCE_LAT): number {
  const local = new Date(when.getTime() - 8 * 3600000);
  return snowlineM(local.getUTCMonth() + 1, local.getUTCDate(), lat);
}
