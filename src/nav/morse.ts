const CODE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..',
  M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..',
};

/** Dots and dashes as printed on charts, one group per letter. */
export const morseText = (ident: string) => [...ident].map(c => CODE[c] ?? '').join(' ');

/** Tones as [start, length] in dot units: dash 3, gap 1 inside a letter and 3 between letters. */
export function morseTones(ident: string): [number, number][] {
  const out: [number, number][] = [];
  let t = 0;
  for (const letter of ident) {
    for (const mark of CODE[letter] ?? '') {
      const length = mark === '-' ? 3 : 1;
      out.push([t, length]);
      t += length + 1;
    }
    t += 2;
  }
  return out;
}
