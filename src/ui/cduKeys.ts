/** The keys of a 737 control display unit, in the grid the 3D keypad and the pop-up keypad both use. */
export interface CduKeyDef { key: string; label: string; col: number; row: number; /** Mode keys are drawn apart from letters and figures. */ mode?: boolean }

const MODE = ['INIT REF', 'RTE', 'DEP ARR', 'LEGS', 'PROG', 'DIR INTC', 'N1 LIMIT', 'FIX', 'EXEC'];
const ALPHA = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'SP', 'DEL', '/', 'CLR'];
const DIGITS = [...'123456789', '.', '0', '-'];

export const CDU_COLUMNS = 9, CDU_ROWS = 7;

export const CDU_KEYS: CduKeyDef[] = [
  ...MODE.map((key, col) => ({ key, label: key, col, row: 0, mode: true })),
  { key: 'MENU', label: 'MENU', col: 0, row: 1, mode: true },
  { key: 'NAV RAD', label: 'NAV RAD', col: 1, row: 1, mode: true },
  { key: 'PREV', label: 'PREV PAGE', col: 2, row: 1, mode: true },
  { key: 'NEXT', label: 'NEXT PAGE', col: 3, row: 1, mode: true },
  ...ALPHA.map((key, i) => ({ key, label: key, col: i % 6, row: 2 + Math.floor(i / 6) })),
  ...DIGITS.map((key, i) => ({ key, label: key === '-' ? '+/-' : key, col: 6 + (i % 3), row: 2 + Math.floor(i / 3) })),
];

/** The six line select keys on each side of the screen: 'L1' to 'L6' and 'R1' to 'R6'. */
export const LINE_KEYS = ['L', 'R'].flatMap(side => [1, 2, 3, 4, 5, 6].map(n => side + n));

/** A computer keyboard key as a CDU key, or null when it is not one. */
export function keyFromEvent(key: string): string | null {
  if (key.length === 1) {
    const k = key.toUpperCase();
    if (/^[A-Z0-9./]$/.test(k)) return k;
    if (k === '-' || k === '+') return '-';
    if (k === ' ') return 'SP';
  }
  return ({ Backspace: 'CLR', Delete: 'DEL', PageDown: 'NEXT', PageUp: 'PREV' } as Record<string, string>)[key] ?? null;
}
