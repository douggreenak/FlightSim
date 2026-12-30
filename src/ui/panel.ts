import type { FlightState } from '../sim/fdm';
import type { VorReading } from '../nav/vor';

const INK = '#e8e8e8';

function dial(g: CanvasRenderingContext2D, x: number, y: number, label: string) {
  g.save();
  g.translate(x, y);
  g.fillStyle = '#111';
  g.beginPath(); g.arc(0, 0, 74, 0, 7); g.fill();
  g.strokeStyle = '#555'; g.lineWidth = 3; g.stroke();
  g.fillStyle = '#999'; g.font = '11px sans-serif'; g.textAlign = 'center';
  g.fillText(label, 0, -30);
}

function needle(g: CanvasRenderingContext2D, angleDeg: number, length: number, width = 3) {
  g.save(); g.rotate((angleDeg * Math.PI) / 180);
  g.strokeStyle = INK; g.lineWidth = width;
  g.beginPath(); g.moveTo(0, 8); g.lineTo(0, -length); g.stroke();
  g.restore();
}

function pointer(g: CanvasRenderingContext2D, angleDeg: number, color: string) {
  g.save(); g.rotate((angleDeg * Math.PI) / 180);
  g.strokeStyle = color; g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, 46); g.lineTo(0, -46); g.moveTo(-8, -34); g.lineTo(0, -46); g.lineTo(8, -34); g.stroke();
  g.restore();
}

function scale(g: CanvasRenderingContext2D, marks: [number, string][]) {
  g.fillStyle = INK; g.font = '12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [angle, text] of marks) {
    const r = (angle * Math.PI) / 180;
    g.fillText(text, 58 * Math.sin(r), -58 * Math.cos(r));
  }
}

function compassCard(g: CanvasRenderingContext2D, heading: number) {
  g.save(); g.rotate((-heading * Math.PI) / 180);
  g.fillStyle = INK; g.strokeStyle = INK; g.font = '12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let a = 0; a < 360; a += 10) {
    g.save(); g.rotate((a * Math.PI) / 180);
    g.lineWidth = 1; g.beginPath(); g.moveTo(0, -72); g.lineTo(0, a % 30 ? -67 : -63); g.stroke();
    if (a % 30 === 0) g.fillText(a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10), 0, -53);
    g.restore();
  }
  g.restore();
}

export interface PanelData {
  s: FlightState; headingMag: number;
  nav: { reading: VorReading; obs: number }[];
  /** ADF bearing relative to the nose, and magnetic bearing to the NAV 2 station. */
  adf: number | null; vorBearing: number | null;
  hsi: boolean;
  /** What the altimeter shows, and the pressure dialled into it. */
  altFt: number; setting: number;
  /** What the heading gyro shows, which may have drifted from the compass. */
  gyroHeading: number;
}

/** The canvas holds the flight instruments, then a tachometer used by the 3D cockpit. */
export const PANEL_HEIGHT = 496;

export function drawPanel(g: CanvasRenderingContext2D, d: PanelData) {
  const { s } = d;
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);

  dial(g, 80, 80, 'KT');
  scale(g, [40, 60, 80, 100, 120, 140, 160].map(v => [(v - 20) * 2.2, String(v)]));
  needle(g, (Math.max(20, s.ias) - 20) * 2.2, 52);
  g.restore();

  dial(g, 240, 80, '');
  g.save(); g.beginPath(); g.arc(0, 0, 70, 0, 7); g.clip();
  g.rotate((-s.roll * Math.PI) / 180); g.translate(0, s.pitch * 2.5);
  g.fillStyle = '#3d7fc4'; g.fillRect(-200, -300, 400, 300);
  g.fillStyle = '#7a5230'; g.fillRect(-200, 0, 400, 300);
  g.strokeStyle = INK; g.lineWidth = 1;
  for (const p of [-20, -10, 0, 10, 20]) {
    const w = p === 0 ? 70 : 20;
    g.beginPath(); g.moveTo(-w, -p * 2.5); g.lineTo(w, -p * 2.5); g.stroke();
  }
  g.restore();
  g.strokeStyle = '#fc0'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(-34, 0); g.lineTo(-10, 0); g.lineTo(0, 8); g.lineTo(10, 0); g.lineTo(34, 0); g.stroke();
  g.restore();

  dial(g, 400, 80, 'FT');
  scale(g, Array.from({ length: 10 }, (_, i) => [i * 36, String(i)] as [number, string]));
  needle(g, ((d.altFt % 10000) / 10000) * 360, 34, 6);
  needle(g, ((d.altFt % 1000) / 1000) * 360, 52);
  g.fillStyle = '#000'; g.fillRect(-24, 16, 48, 17);
  g.fillStyle = INK; g.fillText(String(Math.round(d.altFt / 10) * 10), 0, 25);
  g.font = '10px sans-serif'; g.fillText(d.setting.toFixed(2), 0, -16);
  g.restore();

  dial(g, 80, 240, 'TURN');
  g.strokeStyle = INK; g.lineWidth = 2;
  for (const a of [-90, -70, 70, 90]) { g.save(); g.rotate((a * Math.PI) / 180); g.beginPath(); g.moveTo(0, -70); g.lineTo(0, -60); g.stroke(); g.restore(); }
  g.save(); g.rotate((Math.max(-30, Math.min(30, (s.yawRate / 3) * 20)) * Math.PI) / 180);
  g.lineWidth = 4; g.beginPath(); g.moveTo(-50, 0); g.lineTo(50, 0); g.moveTo(0, 0); g.lineTo(0, -12); g.stroke(); g.restore();
  g.strokeRect(-30, 20, 60, 14);
  g.fillStyle = INK; g.beginPath(); g.arc(Math.max(-23, Math.min(23, -s.slip * 120)), 27, 6, 0, 7); g.fill();
  g.restore();

  dial(g, 240, 240, d.hsi ? 'HSI' : 'HDG');
  compassCard(g, d.gyroHeading);
  if (d.hsi) {
    const { obs, reading } = d.nav[0];
    g.save(); g.rotate(((obs - d.gyroHeading) * Math.PI) / 180);
    g.strokeStyle = '#6f6'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -48); g.lineTo(0, -28); g.moveTo(-6, -38); g.lineTo(0, -48); g.lineTo(6, -38); g.moveTo(0, 28); g.lineTo(0, 46); g.stroke();
    if (reading.flag !== 'OFF') {
      g.beginPath(); g.moveTo(reading.needle * 30, -24); g.lineTo(reading.needle * 30, 24); g.stroke();
    }
    g.restore();
  }
  g.strokeStyle = '#fc0'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -74); g.lineTo(0, -30); g.stroke();
  g.fillStyle = INK; g.font = '14px sans-serif';
  g.fillText(String(Math.round(d.gyroHeading) % 360).padStart(3, '0') + '°', 0, 8);
  g.restore();

  dial(g, 400, 240, '×100 FPM');
  scale(g, [[-90, '0'], [-45, '5'], [0, '10'], [-135, '5'], [-180, '10'], [45, '15']]);
  needle(g, -90 + Math.max(-1350, Math.min(1350, s.vsFpm)) * 0.09, 52);
  g.restore();

  d.nav.forEach((n, i) => {
    dial(g, 560, 80 + i * 160, `VOR ${i + 1}`);
    compassCard(g, n.obs);
    g.fillStyle = '#fc0'; g.beginPath(); g.moveTo(-6, -74); g.lineTo(6, -74); g.lineTo(0, -64); g.fill();
    g.fillStyle = INK;
    for (let k = -5; k <= 5; k++) { g.beginPath(); g.arc(k * 8, 0, k ? 1.5 : 4, 0, 7); g.fill(); }
    g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(n.reading.needle * 40, -38); g.lineTo(n.reading.needle * 40, 34); g.stroke();
    // Glide slope needle, shown only on an ILS.
    if (n.reading.glide != null) {
      g.beginPath(); g.moveTo(-38, -n.reading.glide * 34); g.lineTo(34, -n.reading.glide * 34); g.stroke();
    }
    g.font = 'bold 13px sans-serif';
    g.fillStyle = n.reading.flag === 'OFF' ? '#f55' : '#7f7';
    g.fillText(n.reading.flag, 26, 20);
    g.restore();
  });

  dial(g, 720, 80, 'ADF');
  compassCard(g, 0);
  if (d.adf !== null) pointer(g, d.adf, '#fc0');
  g.restore();

  dial(g, 720, 240, 'RMI');
  compassCard(g, d.headingMag);
  g.strokeStyle = '#fc0'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -74); g.lineTo(0, -62); g.stroke();
  if (d.vorBearing !== null) pointer(g, d.vorBearing - d.headingMag, '#5ee');
  if (d.adf !== null) pointer(g, d.adf, '#fc0');
  g.restore();

  dial(g, 80, 400, 'RPM');
  scale(g, [0, 5, 10, 15, 20, 25, 30].map(v => [-135 + v * 9, String(v)]));
  g.strokeStyle = '#3c6'; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, 70, (79 - 90) * Math.PI / 180, (128 - 90) * Math.PI / 180); g.stroke();
  needle(g, -135 + (Math.min(3000, s.rpm) / 100) * 9, 52);
  g.fillStyle = INK; g.font = '11px sans-serif'; g.textAlign = 'center'; g.fillText('×100', 0, 28);
  g.restore();

  g.fillStyle = INK; g.font = '13px sans-serif'; g.textAlign = 'left';
  g.fillText(`RPM ${Math.round(s.rpm)}`, 8, 336);
  g.fillText(`GS ${Math.round(s.groundKts)} kt`, 110, 336);
  g.fillText(`Compass ${String(Math.round(d.headingMag) % 360).padStart(3, '0')}°`, 210, 336);
}
