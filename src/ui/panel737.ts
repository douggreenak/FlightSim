import { angleDiff, wrap360 } from '../nav/geo';
import type { VorReading } from '../nav/vor';
import type { FlightState } from '../sim/fdm';
import { SHARP } from './panel';

const INK = '#e8e8e8', MAGENTA = '#f6f', GREEN = '#6f6', CYAN = '#5ee';

export interface Panel737Data {
  s: FlightState; headingMag: number; flapsDeg: number; bug: number | null; altBug: number | null; spdBug: number | null;
  nav: { reading: VorReading; obs: number; id: string; bearing: number | null }[];
  /** ADF bearing relative to the nose. */
  adf: number | null;
}

/** A scrolling vertical scale with the current value boxed in the middle. */
function tape(g: CanvasRenderingContext2D, x: number, value: number, step: number, pxPer: number, bug: number | null) {
  g.save();
  g.beginPath(); g.rect(x, 30, 56, 240); g.clip();
  g.fillStyle = '#333'; g.fillRect(x, 30, 56, 240);
  g.fillStyle = INK; g.font = '12px sans-serif'; g.textAlign = 'center';
  for (let v = Math.floor(value / step - 8) * step; v <= value + 8 * step; v += step) {
    if (v >= 0) g.fillText(String(v), x + 28, 150 - (v - value) * pxPer);
  }
  if (bug !== null) {
    g.fillStyle = MAGENTA;
    g.fillRect(x, Math.max(30, Math.min(266, 148 - (bug - value) * pxPer)), 8, 4);
  }
  g.fillStyle = '#000'; g.fillRect(x, 138, 56, 24);
  g.strokeStyle = INK; g.strokeRect(x, 138, 56, 24);
  g.fillStyle = INK; g.font = 'bold 15px sans-serif';
  g.fillText(String(Math.round(value)), x + 28, 150);
  g.restore();
}

function primaryDisplay(g: CanvasRenderingContext2D, d: Panel737Data) {
  const { s } = d;
  g.save(); g.beginPath(); g.rect(66, 30, 188, 240); g.clip();
  g.translate(160, 150); g.rotate((-s.roll * Math.PI) / 180); g.translate(0, s.pitch * 6);
  g.fillStyle = '#2f7fd0'; g.fillRect(-400, -600, 800, 600);
  g.fillStyle = '#8a5a2c'; g.fillRect(-400, 0, 800, 600);
  g.strokeStyle = g.fillStyle = INK; g.lineWidth = 1; g.font = '10px sans-serif'; g.textAlign = 'left';
  for (let p = -30; p <= 30; p += 5) {
    const w = p === 0 ? 120 : p % 10 ? 14 : 34;
    g.beginPath(); g.moveTo(-w, -p * 6); g.lineTo(w, -p * 6); g.stroke();
    if (p && p % 10 === 0) g.fillText(String(Math.abs(p)), w + 4, -p * 6);
  }
  g.restore();
  g.strokeStyle = '#000'; g.lineWidth = 7;
  for (const stroke of [7, 3]) {
    g.lineWidth = stroke; g.strokeStyle = stroke === 7 ? '#000' : '#fc0';
    g.beginPath(); g.moveTo(110, 150); g.lineTo(140, 150); g.lineTo(140, 160); g.moveTo(210, 150); g.lineTo(180, 150); g.lineTo(180, 160);
    g.moveTo(158, 150); g.lineTo(162, 150); g.stroke();
  }
  tape(g, 6, s.ias, 20, 2.4, d.spdBug);
  tape(g, 258, s.altFt, 200, 0.2, d.altBug);
  g.fillStyle = INK; g.font = '12px sans-serif'; g.textAlign = 'center';
  g.fillText('KT', 34, 18); g.fillText('FT', 286, 18);
  g.fillText(`V/S ${Math.round(s.vsFpm / 50) * 50}`, 286, 286);
  g.fillText(s.mach > 0.4 ? `M ${s.mach.toFixed(2)}` : `GS ${Math.round(s.groundKts)}`, 34, 286);
  g.fillText(`RA ${s.aglFt < 2500 ? Math.round(s.aglFt / 10) * 10 : '----'}`, 160, 286);
}

function navigationDisplay(g: CanvasRenderingContext2D, d: Panel737Data) {
  const [one, two] = d.nav, cx = 480, cy = 160, r = 118;
  g.save(); g.translate(cx, cy);
  g.strokeStyle = g.fillStyle = INK; g.font = '12px sans-serif'; g.textAlign = 'center';
  for (let a = 0; a < 360; a += 5) {
    g.save(); g.rotate(((a - d.headingMag) * Math.PI) / 180);
    g.lineWidth = 1; g.beginPath(); g.moveTo(0, -r); g.lineTo(0, -r + (a % 10 ? 4 : 8)); g.stroke();
    if (a % 30 === 0) g.fillText(String(a / 10), 0, -r + 18);
    g.restore();
  }
  const turned = (deg: number, draw: () => void) => { g.save(); g.rotate((angleDiff(deg, d.headingMag) * Math.PI) / 180); draw(); g.restore(); };
  if (d.bug !== null) turned(d.bug, () => { g.fillStyle = MAGENTA; g.fillRect(-7, -r - 4, 14, 6); });
  // HSI: course arrow and deviation bar for NAV 1.
  turned(one.obs, () => {
    g.strokeStyle = GREEN; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -r + 24); g.lineTo(0, -52); g.moveTo(-9, -r + 40); g.lineTo(0, -r + 24); g.lineTo(9, -r + 40);
    g.moveTo(0, 52); g.lineTo(0, r - 24); g.stroke();
    g.strokeStyle = INK; g.lineWidth = 1;
    for (const k of [-2, -1, 1, 2]) { g.beginPath(); g.arc(k * 22, 0, 3, 0, 7); g.stroke(); }
    if (one.reading.flag !== 'OFF') {
      g.strokeStyle = GREEN; g.lineWidth = 4;
      g.beginPath(); g.moveTo(one.reading.needle * 44, -48); g.lineTo(one.reading.needle * 44, 48); g.stroke();
      if (one.reading.flag !== 'LOC') {
        g.fillStyle = INK;
        const y = one.reading.flag === 'TO' ? -30 : 30, tip = one.reading.flag === 'TO' ? -12 : 12;
        g.beginPath(); g.moveTo(-9, y); g.lineTo(9, y); g.lineTo(0, y + tip); g.fill();
      }
    }
  });
  // RMI: needle pointing to the NAV 2 station.
  if (two.bearing !== null) {
    turned(two.bearing, () => {
      g.strokeStyle = CYAN; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, r - 6); g.lineTo(0, r - 34); g.moveTo(0, -r + 34); g.lineTo(0, -r + 6);
      g.moveTo(-7, -r + 16); g.lineTo(0, -r + 6); g.lineTo(7, -r + 16); g.stroke();
    });
  }
  if (d.adf !== null) {
    g.save(); g.rotate((d.adf * Math.PI) / 180);
    g.strokeStyle = '#fc0'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, r - 40); g.lineTo(0, r - 62); g.moveTo(0, -r + 62); g.lineTo(0, -r + 40);
    g.moveTo(-6, -r + 50); g.lineTo(0, -r + 40); g.lineTo(6, -r + 50); g.stroke();
    g.restore();
  }
  g.fillStyle = '#fc0'; g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 8); g.lineTo(-6, 8); g.fill();
  g.restore();

  g.strokeStyle = INK; g.lineWidth = 2; g.beginPath(); g.moveTo(cx, cy - r - 14); g.lineTo(cx, cy - r); g.stroke();
  g.font = 'bold 14px sans-serif'; g.textAlign = 'center'; g.fillStyle = INK;
  g.fillText(String(Math.round(wrap360(d.headingMag)) % 360).padStart(3, '0') + '°', cx, 18);
  g.font = '12px sans-serif';
  g.textAlign = 'left'; g.fillStyle = GREEN;
  g.fillText(`${one.reading.flag === 'LOC' ? 'ILS' : 'VOR1'} ${one.id}`, 340, 18); g.fillText(`CRS ${String(Math.round(one.obs)).padStart(3, '0')}`, 340, 34);
  g.fillText(one.reading.flag, 340, 50);
  g.textAlign = 'right'; g.fillStyle = CYAN; g.fillText(`VOR2 ${two.id}`, 634, 18);
}

export function drawPanel737(g: CanvasRenderingContext2D, d: Panel737Data) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.setTransform(SHARP, 0, 0, SHARP, 0, 0);
  g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, 640, 344);
  g.textBaseline = 'middle';
  primaryDisplay(g, d);
  navigationDisplay(g, d);
  const { s } = d;
  const glide = d.nav[0].reading.glide;
  if (glide != null) {
    // Glide slope scale beside the attitude display.
    g.strokeStyle = INK; g.lineWidth = 1;
    for (const k of [-2, -1, 1, 2]) { g.beginPath(); g.arc(244, 150 + k * 25, 3, 0, 7); g.stroke(); }
    g.fillStyle = MAGENTA; g.beginPath(); g.moveTo(244, 143 - glide * 50); g.lineTo(250, 150 - glide * 50); g.lineTo(244, 157 - glide * 50); g.lineTo(238, 150 - glide * 50); g.fill();
  }
  g.textAlign = 'left'; g.font = 'bold 13px sans-serif';
  g.fillStyle = INK; g.fillText(`N1 ${s.n1.toFixed(0)}%`, 8, 320);
  g.fillText(`FLAPS ${d.flapsDeg}`, 110, 320);
  g.fillStyle = s.gearPos > 0.99 ? GREEN : s.gearPos < 0.01 ? '#888' : '#fc0';
  g.fillText(s.gearPos > 0.99 ? 'GEAR DOWN' : s.gearPos < 0.01 ? 'GEAR UP' : 'GEAR ···', 210, 320);
  g.textBaseline = 'alphabetic';
}
