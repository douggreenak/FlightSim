import { KEYPAD_TEXTURE, KEY_CAPS, LSK_BAR, LSK_ROWS, type KeyCap, type KeypadTexture } from './cduModel';

const FONT = '"B612", "DejaVu Sans", Arial, sans-serif';

/** A rounded rectangle path (the canvas's own roundRect is newer than some browsers this runs on). */
function cap(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** The size, in pixels of the 2048-wide picture, that a legend is printed at. */
function legendSize(k: KeyCap, lines: number) {
  if (k.tex === 2) return k.legend.length > 1 ? 100 : 150;
  return lines > 1 ? 82 : k.legend.length > 3 ? 92 : 108;
}

/**
 * Draws one of the three pictures that lie on the keypad's decal quads: moulded dark caps with white
 * legends (mode keys, letters and figures) and the line select bars. Everything outside a cap is clear,
 * so that the black bezel under the decal shows between the keys. The legends are white on purpose:
 * the same picture is the unit's backlight, which lights the legends and barely the caps.
 * `g`'s canvas may be any size in proportion to the model's picture.
 */
export function paintKeypad(g: CanvasRenderingContext2D, which: KeypadTexture) {
  const { w: W } = KEYPAD_TEXTURE[which];
  const scale = g.canvas.width / W;
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.save();
  g.scale(scale, scale);
  const body = (x: number, y: number, w: number, h: number) => {
    const fill = g.createLinearGradient(0, y, 0, y + h);
    fill.addColorStop(0, '#45484e');
    fill.addColorStop(1, '#2b2d32');
    g.fillStyle = fill;
    cap(g, x, y, w, h, Math.min(w, h) * 0.12);
    g.fill();
    // A moulded edge: a lit rim along the top, a dark one below.
    g.lineWidth = Math.max(2, Math.min(w, h) * 0.03);
    g.strokeStyle = '#5d6168';
    g.beginPath();
    g.moveTo(x + w * 0.1, y + g.lineWidth / 2);
    g.lineTo(x + w * 0.9, y + g.lineWidth / 2);
    g.stroke();
    g.strokeStyle = '#17181b';
    g.beginPath();
    g.moveTo(x + w * 0.1, y + h - g.lineWidth / 2);
    g.lineTo(x + w * 0.9, y + h - g.lineWidth / 2);
    g.stroke();
  };
  if (which === 3) {
    // The line select bars run the whole width of the picture, which the model bends round the corner of the screen.
    for (const y of LSK_ROWS) body(0, y - LSK_BAR.h / 2, W, LSK_BAR.h);
  } else {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const k of KEY_CAPS) {
      if (k.tex !== which) continue;
      body(k.x - k.w / 2, k.y - k.h / 2, k.w, k.h);
      const lines = k.legend.split(' ');
      const size = legendSize(k, lines.length);
      g.font = `bold ${size}px ${FONT}`;
      g.fillStyle = '#f4f4ef';
      lines.forEach((text, i) => g.fillText(text, k.x, k.y + (i - (lines.length - 1) / 2) * size * 1.12 + size * 0.04, k.w * 0.92));
    }
  }
  g.restore();
}

/** The size a keypad picture is drawn at: the model's own, scaled to at most `cap` pixels along its long side. */
export function keypadSize(which: KeypadTexture, cap: number): [number, number] {
  const { w, h } = KEYPAD_TEXTURE[which], k = Math.min(1, cap / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}
