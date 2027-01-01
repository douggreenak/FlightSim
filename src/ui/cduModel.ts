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

/**
 * The keypad is drawn, not photographed (src/ui/cduKeypad.ts): three pictures laid on the model's
 * three decal quads in place of its hairline lettering. Sizes are those of the model's own pictures
 * (FlightGear's FMC-GLARE-1, -2 and -3), which the layout below is measured in; the drawing is
 * scaled to whatever size the tier allows.
 */
export const KEYPAD_TEXTURE = { 1: { w: 2048, h: 1146 }, 2: { w: 2048, h: 1759 }, 3: { w: 555, h: 2048 } } as const;
export type KeypadTexture = keyof typeof KEYPAD_TEXTURE;

/** One key: the centre of its cap in the picture's pixels, and the size of the cap. `legend` is printed on it (a space starts a second line). */
export interface KeyCap { key: string; legend: string; tex: KeypadTexture; x: number; y: number; w: number; h: number }

/** Where the line select bars sit down the picture (pixels from the top) and how tall each is. */
export const LSK_ROWS = [19, 427, 821, 1229, 1620, 2022];
export const LSK_BAR = { h: 190 };

const MODE_KEYS = [
  ['INIT REF', 'RTE', 'CLB', 'CRZ', 'DES'],
  ['MENU', 'LEGS', 'DEP ARR', 'HOLD', 'PROG', 'EXEC'],
  ['N1 LIMIT', 'FIX'],
  ['PREV', 'NEXT'],
];
const ALPHA_KEYS = ['ABCDE', 'FGHIJ', 'KLMNO', 'PQRST', 'UVWXY'];
const DIGIT_KEYS = ['123', '456', '789', ['.', '0', '-']];
const LEGENDS: Record<string, string> = { PREV: 'PREV PAGE', NEXT: 'NEXT PAGE', '-': '+/-' };

/**
 * Every cap on the mode and alpha pictures, in an even grid that keeps whole inside its picture (the
 * model's glyphs sit on the picture's edge, where a cap would be cut in half). Each click target is
 * the middle of its cap, so what is drawn is what is pressed.
 */
export const KEY_CAPS: KeyCap[] = (() => {
  const caps: KeyCap[] = [];
  const mode = { w: 270, h: 250, x0: 141, dx: 341, y0: 131, dy: 295, exec: 1907 };
  MODE_KEYS.forEach((row, r) => row.forEach((key, c) => caps.push({
    key, legend: LEGENDS[key] ?? key, tex: 1, x: key === 'EXEC' ? mode.exec : mode.x0 + c * mode.dx, y: mode.y0 + r * mode.dy, w: mode.w, h: mode.h,
  })));
  const alpha = { w: 222, h: 270, letters: 901, digits: 117, dx: 248, y0: 141, dy: 295 };
  ALPHA_KEYS.forEach((row, r) => [...row].forEach((key, c) => caps.push({ key, legend: key, tex: 2, x: alpha.letters + c * alpha.dx, y: alpha.y0 + r * alpha.dy, w: alpha.w, h: alpha.h })));
  DIGIT_KEYS.forEach((row, r) => [...row].forEach((key, c) => caps.push({ key, legend: LEGENDS[key] ?? key, tex: 2, x: alpha.digits + c * alpha.dx, y: alpha.y0 + (r + 2) * alpha.dy, w: alpha.w, h: alpha.h })));
  ['Z', 'SP', 'DEL', '/', 'CLR'].forEach((key, c) => caps.push({ key, legend: key, tex: 2, x: alpha.letters + c * alpha.dx, y: alpha.y0 + 5 * alpha.dy, w: alpha.w, h: alpha.h }));
  return caps;
})();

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
  const out: { key: string; at: [number, number, number] }[] = KEY_CAPS.map(k => ({ key: k.key, at: (k.tex === 1 ? mode : alpha)(k.x, k.y) }));
  // The six line select keys down each side of the screen.
  LSK_ROWS.forEach((Y, n) => {
    const z = -0.701 + (0.0533 * Y) / 2048, y = -0.2432 - (0.0219 * Y) / 2048 + lift;
    out.push({ key: `L${n + 1}`, at: [-0.2516 + dx, y, z] }, { key: `R${n + 1}`, at: [-0.1205 + dx, y, z] });
  });
  return out;
}

/** A name for a key as the tip shows it. */
export const keyName = (key: string) => (/^[LR][1-6]$/.test(key) ? `line select ${key}` : key === '-' ? '+/-' : key === 'PREV' ? 'PREV PAGE' : key === 'NEXT' ? 'NEXT PAGE' : key);
