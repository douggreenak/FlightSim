/**
 * Runway distance-remaining boards: black, with a white numeral for the thousands of feet left.
 * Pure arithmetic, so that it can be tested; airport.ts draws them.
 */
export const FOOT = 0.3048;

/** A board at `m` metres from the runway's first end, for pilots running towards the other end, showing `n`. */
export interface Board { m: number; n: number }

/**
 * Where the boards go for a take-off or landing roll from the first end to the second: one at each
 * thousand feet left, from 9 down to 1, leaving out any in the first 300 m (past the numbers, where
 * nobody is yet reading them) and in the last 150 m.
 */
export function remainingBoards(lengthM: number): Board[] {
  const found: Board[] = [];
  for (let n = 9; n >= 1; n--) {
    const m = lengthM - n * 1000 * FOOT;
    if (m >= 300 && m <= lengthM - 150) found.push({ m, n });
  }
  return found;
}

/** The same for a roll the other way: positions are still measured from the first end. */
export function remainingBoardsBack(lengthM: number): Board[] {
  return remainingBoards(lengthM).map(({ m, n }) => ({ m: lengthM - m, n }));
}
