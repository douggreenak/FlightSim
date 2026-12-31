/**
 * Where the keys of the 737 model's own control display units are, in cockpit metres. The model
 * draws the keys as lettering decals on flat quads, so a key's place follows from where its
 * glyph sits in the decal's picture and the quad's corners (read from public/models/max-cockpit.glb).
 * Pixel positions are those of FlightGear's FMC-GLARE-1 (mode keys, 2048 x 1146), -2 (letters and
 * figures, 2048 x 1759) and -3 (the line select bars, 555 x 2048) pictures.
 */

/** Left unit's centre and the right unit's: the right is the same shape set 0.358 m across. */
export const CDU_UNIT_X = [-0.186, 0.172];

/** The screen glass: where its middle is (z, from the black face) and how big, along the slope. */
export const CDU_SCREEN = { width: 0.104, height: 0.0842, z: -0.679 };

const LEFT = -0.186;

const MODE: [string, number, number][] = [
  ['INIT REF', 72, 75], ['RTE', 443, 75], ['CLB', 796, 83], ['CRZ', 1161, 78], ['DES', 1506, 79],
  ['MENU', 78, 404], ['LEGS', 447, 407], ['DEP ARR', 788, 401], ['HOLD', 1158, 403], ['PROG', 1502, 401], ['EXEC', 1971, 438],
  ['N1 LIMIT', 80, 753], ['FIX', 447, 735], ['PREV', 76, 1064], ['NEXT', 443, 1063],
];
const COLS = [890, 1165, 1430, 1703, 1970], DIGIT_COLS = [41, 316, 590], ROWS = [92, 415, 720, 1045, 1360, 1690];
const LETTER_ROWS = ['ABCDE', 'FGHIJ', 'KLMNO', 'PQRST', 'UVWXY'];
const DIGIT_ROWS = ['123', '456', '789', ['.', '0', '-']];

/** The keys of one unit as a list of key name and place. `-` is the +/- key. */
export function cduKeyPlaces(unitX: number): { key: string; at: [number, number, number] }[] {
  const dx = unitX - LEFT, lift = 0.003;
  const mode = (X: number, Y: number): [number, number, number] => {
    const z = -0.6218 + (0.0451 * Y) / 1146;
    return [-0.2396 + (0.1075 * X) / 2048 + dx, -0.2736 - (0.0186 * Y) / 1146 + lift, z];
  };
  const alpha = (X: number, Y: number): [number, number, number] => {
    const z = -0.5974 + (0.0718 * Y) / 1759;
    return [-0.2412 + (0.1121 * X) / 2048 + dx, -0.2866 - (0.0295 * Y) / 1759 + lift, z];
  };
  const out: { key: string; at: [number, number, number] }[] = MODE.map(([key, X, Y]) => ({ key, at: mode(X, Y) }));
  LETTER_ROWS.forEach((row, r) => [...row].forEach((key, c) => out.push({ key, at: alpha(COLS[c], ROWS[r]) })));
  DIGIT_ROWS.forEach((row, r) => [...row].forEach((key, c) => out.push({ key, at: alpha(DIGIT_COLS[c], ROWS[r + 2]) })));
  ['Z', 'SP', 'DEL', '/', 'CLR'].forEach((key, c) => out.push({ key, at: alpha(COLS[c], ROWS[5]) }));
  // The six line select keys down each side of the screen.
  [19, 427, 821, 1229, 1620, 2022].forEach((Y, n) => {
    const z = -0.701 + (0.0533 * Y) / 2048, y = -0.2432 - (0.0219 * Y) / 2048 + lift;
    out.push({ key: `L${n + 1}`, at: [-0.2516 + dx, y, z] }, { key: `R${n + 1}`, at: [-0.1205 + dx, y, z] });
  });
  return out;
}

/** A name for a key as the tip shows it. */
export const keyName = (key: string) => (/^[LR][1-6]$/.test(key) ? `line select ${key}` : key === '-' ? '+/-' : key === 'PREV' ? 'PREV PAGE' : key === 'NEXT' ? 'NEXT PAGE' : key);
