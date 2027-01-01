import type { CduScreen, Tone } from './cdu';

const FONT = '"B612 Mono", "DejaVu Sans Mono", monospace';
const COLOURS: Record<Tone, string> = { w: '#f2f4f0', m: '#ff6cf2', g: '#4cf06a' };
/** The screen is 24 characters wide and 14 lines high: a title, six pairs of label and value, and the scratchpad. */
export const CDU_CHARS = 24, CDU_LINES = 14;

/** Draws a unit's screen on a canvas of any size. */
export function paintCdu(g: CanvasRenderingContext2D, w: number, h: number, s: CduScreen) {
  g.fillStyle = '#040605';
  g.fillRect(0, 0, w, h);
  const pitch = h / CDU_LINES;
  const big = pitch * 0.84, small = big * 0.68;
  // The real unit's characters are about 0.7 as wide as they are tall, so that 24 of them fill the glass: the text is stretched to the width.
  const cell = (w - 8) / CDU_CHARS;
  const stretch = (size: number) => Math.min(1.6, Math.max(0.6, (cell * (size === small ? 0.8 : 1)) / (0.6 * size)));
  const pad = w * 0.02;
  g.textBaseline = 'middle';
  const text = (t: string | undefined, x: number, y: number, size: number, tone: Tone | 'dim', align: CanvasTextAlign) => {
    if (!t) return;
    g.font = `${size === small ? '' : 'bold '}${size}px ${FONT}`;
    g.fillStyle = tone === 'dim' ? '#b9c3b5' : COLOURS[tone];
    g.textAlign = align;
    const sx = stretch(size);
    g.save();
    g.translate(x, y);
    g.scale(sx, 1);
    g.fillText(t, 0, 0, (align === 'center' ? w * 0.96 : w * 0.62) / sx);
    g.restore();
  };
  text(s.title, w / 2, pitch * 0.5, big, 'w', 'center');
  text(s.page, w - pad, pitch * 0.5, small, 'dim', 'right');
  s.rows.forEach((row, k) => {
    const label = pitch * (1.5 + 2 * k) + pitch * 0.12, data = pitch * (2.5 + 2 * k) - pitch * 0.06;
    text(row.ll, pad, label, small, 'dim', 'left');
    text(row.rl, w - pad, label, small, 'dim', 'right');
    text(row.l, pad, data, big, row.lt ?? 'w', 'left');
    text(row.r, w - pad, data, big, row.rt ?? 'w', 'right');
  });
  // The scratchpad: a message replaces what is typed until cleared.
  text(s.message || s.scratch || '', pad, pitch * 13.5, big, s.message ? 'w' : 'w', 'left');
  if (!s.message && !s.scratch) {
    g.fillStyle = '#6a7a66';
    g.fillRect(pad, pitch * 13.5 + big * 0.4, big * 0.6 * 3, 2);
  }
  // The EXEC light: lit while a change waits to be made.
  if (s.exec) {
    g.fillStyle = '#4cf06a';
    g.fillRect(w - pad - big * 0.6 * 4, pitch * 13.5 - big * 0.4, big * 0.6 * 4, big * 0.8);
    g.fillStyle = '#041006';
    g.font = `bold ${small}px ${FONT}`;
    g.textAlign = 'center';
    g.fillText('EXEC', w - pad - big * 0.6 * 2, pitch * 13.5);
  }
}
