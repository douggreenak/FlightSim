import { bearing3 } from '../nav/geo';
import type { FlightState } from '../sim/fdm';
import type { VorReading } from '../nav/vor';

const INK = '#f2f2ec', AMBER = '#ffb52e', FONT = '"Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", Arial, sans-serif';
const RAD = Math.PI / 180;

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
  /** Whether the first indicator is following the GPS rather than the radio. */
  gps?: boolean;
  /** The heading the autopilot is set to, magnetic. */
  bug?: number | null;
  /** The time of day in hours, and seconds flown since this flight began, for the flat panel's clock. */
  clock: number; flownS: number;
}

/** The canvas holds the flight instruments, then a tachometer used by the 3D cockpit. */
export const PANEL_HEIGHT = 496;
/** Canvas pixels to each unit of the layout, so markings stay sharp close up. */
export const SHARP = 2;

/** Where each instrument is drawn: its centre in layout units. Used for clicking on them too. */
export const DIALS = {
  asi: [80, 80], attitude: [240, 80], altimeter: [400, 80], vor1: [560, 80], adf: [720, 80],
  turn: [80, 240], heading: [240, 240], vsi: [400, 240], vor2: [560, 240], rmi: [720, 240], tach: [80, 400],
} as const;

type G = CanvasRenderingContext2D;

/** The black face of an instrument; leaves the origin at its centre. */
function face(g: G, [x, y]: readonly [number, number]) {
  g.save();
  g.translate(x, y);
  const shade = g.createRadialGradient(0, -20, 10, 0, 0, 76);
  shade.addColorStop(0, '#1c1d20');
  shade.addColorStop(1, '#0a0a0b');
  g.fillStyle = shade;
  g.beginPath(); g.arc(0, 0, 75, 0, 7); g.fill();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
}

/** Raised rim, the shadow it casts and a faint reflection in the glass. */
function close(g: G) {
  const inner = g.createRadialGradient(0, 0, 62, 0, 0, 75);
  inner.addColorStop(0, 'rgba(0,0,0,0)');
  inner.addColorStop(1, 'rgba(0,0,0,0.55)');
  g.fillStyle = inner;
  g.beginPath(); g.arc(0, 0, 75, 0, 7); g.fill();
  const glass = g.createLinearGradient(-50, -70, 20, 20);
  glass.addColorStop(0, 'rgba(210,225,255,0.13)');
  glass.addColorStop(0.55, 'rgba(210,225,255,0.02)');
  glass.addColorStop(1, 'rgba(210,225,255,0)');
  g.fillStyle = glass;
  g.beginPath(); g.arc(0, 0, 73, 0, 7); g.fill();
  const rim = g.createLinearGradient(-60, -60, 60, 60);
  rim.addColorStop(0, '#77797d');
  rim.addColorStop(0.5, '#34363a');
  rim.addColorStop(1, '#18191b');
  g.strokeStyle = rim;
  g.lineWidth = 3.5;
  g.beginPath(); g.arc(0, 0, 75.5, 0, 7); g.stroke();
  g.restore();
}

function words(g: G, text: string, x: number, y: number, size = 10, colour = INK, bold = false) {
  g.fillStyle = colour;
  g.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`;
  g.fillText(text, x, y);
}

/** A radial mark at an angle clockwise from the top. */
function tick(g: G, angle: number, from: number, to: number, width = 1.2, colour = INK) {
  const s = Math.sin(angle * RAD), c = -Math.cos(angle * RAD);
  g.strokeStyle = colour; g.lineWidth = width;
  g.beginPath(); g.moveTo(s * from, c * from); g.lineTo(s * to, c * to); g.stroke();
}

function arc(g: G, from: number, to: number, radius: number, colour: string, width: number) {
  g.strokeStyle = colour; g.lineWidth = width;
  g.beginPath(); g.arc(0, 0, radius, (from - 90) * RAD, (to - 90) * RAD); g.stroke();
}

function around(g: G, angle: number, radius: number, text: string, size = 13) {
  words(g, text, radius * Math.sin(angle * RAD), -radius * Math.cos(angle * RAD), size, INK, true);
}

/** A tapered pointer with a counterweight, casting a small shadow on the face. */
function needle(g: G, angle: number, length: number, width = 3.2, colour = INK) {
  for (const [dx, dy, paint] of [[2, 3, 'rgba(0,0,0,0.45)'], [0, 0, colour]] as const) {
    g.save(); g.translate(dx, dy); g.rotate(angle * RAD);
    g.fillStyle = paint;
    g.beginPath();
    g.moveTo(-width / 2, 4); g.lineTo(-width * 0.18, -length); g.lineTo(width * 0.18, -length); g.lineTo(width / 2, 4);
    g.lineTo(width * 0.65, 18); g.lineTo(-width * 0.65, 18); g.closePath();
    g.fill();
    g.restore();
  }
}

function hub(g: G, radius = 6) {
  const cap = g.createRadialGradient(-2, -2, 1, 0, 0, radius);
  cap.addColorStop(0, '#6a6c70');
  cap.addColorStop(1, '#141416');
  g.fillStyle = cap;
  g.beginPath(); g.arc(0, 0, radius, 0, 7); g.fill();
}

/** A turning compass rose with the figure for each thirty degrees. */
/** `bearings` numbers the card all round, for a needle read from the nose rather than from north. */
function compassCard(g: G, heading: number, bearings = false) {
  g.save(); g.rotate(-heading * RAD);
  for (let a = 0; a < 360; a += 5) tick(g, a, a % 10 ? 66 : 63, 71, a % 30 ? 1 : 1.8);
  for (let a = 0; a < 360; a += 30) {
    g.save(); g.rotate(a * RAD);
    words(g, bearings ? String(a / 10) : a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10), 0, -53, a % 90 ? 12 : 15, INK, true);
    g.restore();
  }
  g.restore();
}

/** An arrow right across a card, as on an ADF or RMI. */
function arrow(g: G, angle: number, colour: string, double = false) {
  g.save(); g.rotate(angle * RAD);
  g.strokeStyle = g.fillStyle = colour; g.lineWidth = double ? 1.6 : 3.4;
  for (const x of double ? [-3, 3] : [0]) { g.beginPath(); g.moveTo(x, 48); g.lineTo(x, -40); g.stroke(); }
  g.beginPath(); g.moveTo(0, -56); g.lineTo(-8, -38); g.lineTo(8, -38); g.closePath(); g.fill();
  g.restore();
}

/** A small symbol of an aeroplane seen from behind or above. */
function plane(g: G, colour: string, scale = 1) {
  g.save(); g.scale(scale, scale);
  g.fillStyle = colour;
  g.beginPath();
  for (const [x, y] of [[0, -22], [3, -17], [3.5, -6], [24, 1], [24, 5], [3.5, 2], [2.5, 13], [10, 18], [10, 21], [0, 19]]) g.lineTo(x, y);
  for (const [x, y] of [[-10, 21], [-10, 18], [-2.5, 13], [-3.5, 2], [-24, 5], [-24, 1], [-3.5, -6], [-3, -17]]) g.lineTo(x, y);
  g.closePath(); g.fill();
  g.restore();
}

function airspeed(g: G, d: PanelData) {
  const at = (v: number) => (v - 20) * 2.02;
  face(g, DIALS.asi);
  // The 172P's limits: flaps down range, normal range, caution and never exceed.
  arc(g, at(33), at(85), 66, '#f4f4f0', 3.5);
  arc(g, at(44), at(127), 70.5, '#2fae46', 4);
  arc(g, at(127), at(158), 70.5, '#f2c01e', 4);
  tick(g, at(158), 62, 74, 3, '#e8322a');
  for (let v = 40; v <= 190; v += 5) tick(g, at(v), v % 10 ? 63 : 59, 69, v % 10 ? 1 : 1.8);
  for (let v = 40; v <= 180; v += 20) around(g, at(v), 47, String(v), 12);
  words(g, 'AIRSPEED', 0, -20, 9);
  words(g, 'KNOTS', 0, 24, 9);
  needle(g, at(Math.max(20, Math.min(195, d.s.ias))), 60);
  hub(g);
  close(g);
}

function attitude(g: G, d: PanelData) {
  const { s } = d, perDegree = 2.3;
  face(g, DIALS.attitude);
  g.save(); g.beginPath(); g.arc(0, 0, 68, 0, 7); g.clip();
  g.rotate(-s.roll * RAD); g.translate(0, s.pitch * perDegree);
  const sky = g.createLinearGradient(0, -110, 0, 0);
  sky.addColorStop(0, '#1c5fa8'); sky.addColorStop(1, '#69a9e0');
  g.fillStyle = sky; g.fillRect(-250, -400, 500, 400);
  const earth = g.createLinearGradient(0, 0, 0, 110);
  earth.addColorStop(0, '#8b5a2b'); earth.addColorStop(1, '#4e3017');
  g.fillStyle = earth; g.fillRect(-250, 0, 500, 400);
  g.strokeStyle = INK; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-200, 0); g.lineTo(200, 0); g.stroke();
  g.strokeStyle = 'rgba(242,242,236,0.5)'; g.lineWidth = 1;
  for (const x of [-90, -45, -18, 18, 45, 90]) { g.beginPath(); g.moveTo(x * 0.08, 0); g.lineTo(x, 70); g.stroke(); }
  g.strokeStyle = INK; g.lineWidth = 1.3;
  for (let p = -30; p <= 30; p += 5) {
    if (!p) continue;
    const w = p % 10 ? 8 : 18;
    g.beginPath(); g.moveTo(-w, -p * perDegree); g.lineTo(w, -p * perDegree); g.stroke();
    if (p % 10 === 0) for (const side of [-26, 26]) words(g, String(Math.abs(p)), side, -p * perDegree, 9);
  }
  g.restore();
  // Bank scale turns with the sky; the pointer stays with the aeroplane.
  g.save(); g.rotate(-s.roll * RAD);
  for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) tick(g, a, 60, a % 30 ? 67 : 71, a % 30 ? 1.3 : 2.2);
  g.fillStyle = INK; g.beginPath(); g.moveTo(0, -60); g.lineTo(-5, -69); g.lineTo(5, -69); g.fill();
  g.restore();
  g.fillStyle = AMBER; g.beginPath(); g.moveTo(0, -59); g.lineTo(-5, -48); g.lineTo(5, -48); g.fill();
  for (const [width, colour] of [[6, '#111'], [3, AMBER]] as const) {
    g.strokeStyle = colour; g.lineWidth = width;
    g.beginPath(); g.moveTo(-40, 0); g.lineTo(-14, 0); g.lineTo(-7, 7); g.moveTo(40, 0); g.lineTo(14, 0); g.lineTo(7, 7); g.stroke();
  }
  g.fillStyle = AMBER; g.beginPath(); g.arc(0, 0, 2.5, 0, 7); g.fill();
  words(g, 'VACUUM', 0, 57, 6.5, '#c8c9cc');
  close(g);
}

function altimeter(g: G, d: PanelData) {
  face(g, DIALS.altimeter);
  for (let i = 0; i < 50; i++) tick(g, i * 7.2, i % 5 ? 65 : 61, 71, i % 5 ? 1 : 2);
  for (let i = 0; i < 10; i++) around(g, i * 36, 50, String(i), 15);
  words(g, 'ALT', 0, -25, 10);
  words(g, '100 FEET', 0, -15, 7);
  // Kollsman window: the pressure scale turns past an index at three o'clock.
  g.save(); g.beginPath(); g.rect(23, -9, 19, 18); g.clip();
  g.fillStyle = '#000'; g.fillRect(23, -9, 19, 18);
  const inches = Math.floor(d.setting * 10);
  for (let k = -2; k <= 2; k++) words(g, ((inches + k) / 10).toFixed(1), 31.5, (k - (d.setting * 10 - inches)) * 9, 7.5);
  g.restore();
  tick(g, 90, 18, 21, 1.5);
  // Striped flag uncovered below ten thousand feet.
  if (d.altFt < 10000) {
    g.save(); g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 36, 68 * RAD, 112 * RAD); g.closePath(); g.clip();
    g.strokeStyle = INK; g.lineWidth = 3;
    for (let x = -60; x < 60; x += 8) { g.beginPath(); g.moveTo(x, 40); g.lineTo(x + 20, 10); g.stroke(); }
    g.restore();
  }
  // The ten thousand foot pointer is a thin hand with a wedge at its tip.
  needle(g, ((d.altFt % 100000) / 100000) * 360, 62, 1.6);
  g.save(); g.rotate(((d.altFt % 100000) / 100000) * 2 * Math.PI);
  g.fillStyle = INK; g.beginPath(); g.moveTo(0, -62); g.lineTo(-5, -71); g.lineTo(5, -71); g.fill();
  g.restore();
  needle(g, ((d.altFt % 10000) / 10000) * 360, 36, 8);
  needle(g, ((d.altFt % 1000) / 1000) * 360, 62, 3.4);
  hub(g);
  close(g);
}

function turnCoordinator(g: G, d: PanelData) {
  const { s } = d;
  face(g, DIALS.turn);
  words(g, 'TURN COORDINATOR', 0, -40, 8.5);
  // A standard rate turn of three degrees a second puts the wingtip on the L or R mark.
  for (const a of [-90, -70, 70, 90]) tick(g, a, 58, 70, 2.4);
  words(g, 'L', -52, 27, 11, INK, true);
  words(g, 'R', 52, 27, 11, INK, true);
  words(g, '2 MIN', 0, 55, 9);
  words(g, 'NO PITCH INFORMATION', 0, 65, 6);
  g.save(); g.rotate(Math.max(-32, Math.min(32, (s.yawRate / 3) * 20)) * RAD);
  g.fillStyle = INK;
  g.fillRect(-52, -2, 104, 3.5);
  g.fillRect(-16, -3, 32, 2);
  g.beginPath(); g.moveTo(-1.5, -14); g.lineTo(1.5, -14); g.lineTo(3, 0); g.lineTo(-3, 0); g.fill();
  g.beginPath(); g.arc(0, 0, 6, 0, 7); g.fill();
  g.restore();
  // The ball rolls in a curved tube.
  g.strokeStyle = '#e9e6d2'; g.lineWidth = 15; g.lineCap = 'round';
  g.beginPath(); g.arc(0, -70, 107, 77 * RAD, 103 * RAD); g.stroke();
  g.lineCap = 'butt';
  const ball = Math.max(-11.5, Math.min(11.5, -s.slip * 55));
  g.fillStyle = '#111'; g.beginPath(); g.arc(107 * Math.sin(ball * RAD), -70 + 107 * Math.cos(ball * RAD), 6.5, 0, 7); g.fill();
  g.strokeStyle = '#111'; g.lineWidth = 1.5;
  for (const x of [-8, 8]) { g.beginPath(); g.moveTo(x, 30); g.lineTo(x, 45); g.stroke(); }
  close(g);
}

function headingIndicator(g: G, d: PanelData) {
  face(g, DIALS.heading);
  compassCard(g, d.gyroHeading);
  for (const a of [45, 90, 135, 180, 225, 270, 315]) tick(g, a, 72, 75, 2.5);
  plane(g, 'rgba(242,242,236,0.9)');
  if (d.hsi) {
    const { obs, reading } = d.nav[0];
    g.save(); g.rotate((obs - d.gyroHeading) * RAD);
    g.strokeStyle = g.fillStyle = '#5ce06a'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -30); g.lineTo(0, -48); g.moveTo(0, 30); g.lineTo(0, 48); g.stroke();
    g.beginPath(); g.moveTo(0, -56); g.lineTo(-6, -45); g.lineTo(6, -45); g.fill();
    g.fillStyle = INK;
    for (const k of [-2, -1, 1, 2]) { g.beginPath(); g.arc(k * 13, 0, 2, 0, 7); g.fill(); }
    if (reading.flag !== 'OFF') { g.beginPath(); g.moveTo(reading.needle * 26, -27); g.lineTo(reading.needle * 26, 27); g.stroke(); }
    // Toward the station, or away from it.
    if (reading.flag === 'TO' || reading.flag === 'FROM') {
      const way = reading.flag === 'TO' ? -1 : 1;
      g.beginPath(); g.moveTo(-18, way * 17); g.lineTo(-6, way * 17); g.lineTo(-12, way * 28); g.fill();
    }
    g.restore();
    if (reading.flag === 'OFF') { g.fillStyle = '#e8322a'; g.fillRect(14, 16, 30, 14); words(g, 'NAV', 29, 23, 10, '#fff', true); }
    words(g, d.gps ? 'GPS' : 'NAV 1', -30, 30, 9, d.gps ? '#e858e8' : '#5ce06a', true);
    words(g, `CRS ${bearing3(obs)}`, 28, 31, 9, '#5ce06a', true);
    // Glide slope, down the right-hand side.
    if (reading.glide != null) {
      g.fillStyle = INK;
      for (const k of [-2, -1, 0, 1, 2]) { g.beginPath(); g.arc(55, k * 13, k ? 1.8 : 3, 0, 7); g.fill(); }
      const y = -reading.glide * 26;
      g.fillStyle = '#5ce06a'; g.beginPath(); g.moveTo(48, y); g.lineTo(55, y - 5); g.lineTo(62, y); g.lineTo(55, y + 5); g.fill();
    }
  }
  if (d.hsi && d.bug != null) {
    g.save(); g.rotate((d.bug - d.gyroHeading) * RAD);
    g.fillStyle = '#e858e8'; g.fillRect(-7, -75, 14, 6);
    g.restore();
  }
  g.fillStyle = AMBER; g.beginPath(); g.moveTo(0, -62); g.lineTo(-5, -74); g.lineTo(5, -74); g.fill();
  close(g);
}

function verticalSpeed(g: G, d: PanelData) {
  face(g, DIALS.vsi);
  const at = (fpm: number) => -90 + fpm * 0.09;
  for (let v = -1500; v <= 1500; v += 100) tick(g, at(v), v % 500 ? 64 : 59, 70, v % 500 ? 1 : 2);
  for (const [v, t] of [[0, '0'], [500, '5'], [1000, '10'], [1500, '15'], [-500, '5'], [-1000, '10'], [-1500, '15']] as const) {
    // Fifteen hundred up and down meet at the right-hand side, so it is written once.
    if (v !== -1500) around(g, at(v), 47, t, 13);
  }
  words(g, 'VERTICAL SPEED', 0, -22, 8);
  words(g, '100 FEET PER MIN', 0, 22, 7.5);
  words(g, 'UP', -34, -13, 9);
  words(g, 'DOWN', -34, 13, 9);
  needle(g, at(Math.max(-1500, Math.min(1500, d.s.vsFpm))), 60);
  hub(g);
  close(g);
}

function courseIndicator(g: G, d: PanelData, which: 0 | 1) {
  const { reading, obs } = d.nav[which];
  face(g, which ? DIALS.vor2 : DIALS.vor1);
  compassCard(g, obs);
  g.fillStyle = '#101113'; g.beginPath(); g.arc(0, 0, 43, 0, 7); g.fill();
  g.strokeStyle = '#2c2e31'; g.lineWidth = 1.5; g.stroke();
  g.fillStyle = AMBER; g.beginPath(); g.moveTo(-6, -74); g.lineTo(6, -74); g.lineTo(0, -62); g.fill();
  g.beginPath(); g.moveTo(-4, 74); g.lineTo(4, 74); g.lineTo(0, 66); g.fill();
  // Five dots each way; full deflection is ten degrees.
  g.strokeStyle = g.fillStyle = INK; g.lineWidth = 1.2;
  g.beginPath(); g.arc(0, 0, 4, 0, 7); g.stroke();
  for (let k = -5; k <= 5; k++) {
    if (!k) continue;
    g.beginPath(); g.arc(k * 7.6, 0, 1.6, 0, 7); g.fill();
    g.beginPath(); g.arc(0, k * 6.4, 1.6, 0, 7); g.fill();
  }
  words(g, `${bearing3(obs)}°`, 20, -27, 10, '#e8e8e8', true);
  const gps = which === 0 && !!d.gps;
  words(g, gps ? 'GPS' : `VOR ${which + 1}`, -19, -27, 9, gps ? '#e858e8' : '#b9bbc0', gps);
  // TO, FROM or the red warning flag.
  g.fillStyle = '#000'; g.fillRect(8, 9, 30, 17);
  if (reading.flag === 'OFF') {
    g.save(); g.beginPath(); g.rect(8, 9, 30, 17); g.clip();
    g.strokeStyle = '#e8322a'; g.lineWidth = 4;
    for (let x = -10; x < 50; x += 9) { g.beginPath(); g.moveTo(x, 26); g.lineTo(x + 17, 9); g.stroke(); }
    g.restore();
    words(g, 'NAV', 23, 17.5, 10, '#fff', true);
  } else {
    if (reading.flag === 'TO' || reading.flag === 'FROM') {
      const up = reading.flag === 'TO', y = up ? 11 : 24;
      g.fillStyle = INK; g.beginPath(); g.moveTo(11, y + (up ? 5 : -5)); g.lineTo(19, y + (up ? 5 : -5)); g.lineTo(15, y); g.fill();
    }
    words(g, reading.flag, reading.flag === 'LOC' ? 23 : 25, reading.flag === 'LOC' ? 17.5 : 19, 9, '#8ef08e', true);
  }
  const bar = (x1: number, y1: number, x2: number, y2: number) => {
    for (const [dx, colour] of [[1.5, 'rgba(0,0,0,0.5)'], [0, '#fff']] as const) {
      g.strokeStyle = colour; g.lineWidth = 2.6;
      g.beginPath(); g.moveTo(x1 + dx, y1 + dx); g.lineTo(x2 + dx, y2 + dx); g.stroke();
    }
  };
  bar(reading.needle * 38, -37, reading.needle * 38, 33);
  // Glide slope needle, shown only on an ILS.
  if (reading.glide != null) bar(-36, -reading.glide * 32, 33, -reading.glide * 32);
  if (reading.glide == null) words(g, 'GS', -23, 17, 9, '#77797e');
  // The knob that turns the course card.
  g.fillStyle = '#26282b'; g.beginPath(); g.arc(-51, 51, 11, 0, 7); g.fill();
  g.strokeStyle = '#66686c'; g.lineWidth = 1.5; g.stroke();
  for (let a = 0; a < 360; a += 30) {
    g.beginPath(); g.moveTo(-51 + 8 * Math.cos(a * RAD), 51 + 8 * Math.sin(a * RAD)); g.lineTo(-51 + 11 * Math.cos(a * RAD), 51 + 11 * Math.sin(a * RAD)); g.stroke();
  }
  words(g, 'OBS', -51, 51.5, 8, INK, true);
  close(g);
}

function adf(g: G, d: PanelData) {
  face(g, DIALS.adf);
  compassCard(g, 0, true);
  plane(g, '#5d6066', 0.9);
  words(g, 'ADF', 0, 30, 10);
  if (d.adf !== null) arrow(g, d.adf, AMBER);
  hub(g);
  close(g);
}

function radioMagnetic(g: G, d: PanelData) {
  face(g, DIALS.rmi);
  compassCard(g, d.headingMag);
  g.fillStyle = AMBER; g.beginPath(); g.moveTo(0, -64); g.lineTo(-5, -75); g.lineTo(5, -75); g.fill();
  words(g, 'RMI', 0, 30, 10);
  // Which needle is which.
  words(g, 'VOR 2', 0, -30, 9, '#4fe3ee', true);
  words(g, 'ADF', 0, -19, 9, AMBER, true);
  if (d.vorBearing !== null) arrow(g, d.vorBearing - d.headingMag, '#4fe3ee', true);
  if (d.adf !== null) arrow(g, d.adf, AMBER);
  hub(g);
  close(g);
}

function tachometer(g: G, d: PanelData) {
  const at = (rpm: number) => -135 + rpm * 0.09;
  face(g, DIALS.tach);
  arc(g, at(2100), at(2650), 68, '#2fae46', 5);
  tick(g, at(2700), 60, 74, 3, '#e8322a');
  for (let v = 0; v <= 3000; v += 100) tick(g, at(v), v % 500 ? 63 : 58, 68, v % 500 ? 1 : 2);
  for (let v = 0; v <= 3000; v += 500) around(g, at(v), 46, String(v / 100), 13);
  words(g, 'RPM', 0, -18, 11);
  words(g, '× 100', 0, 22, 9);
  // Hour meter in tenths, as fitted to the real tachometer.
  g.fillStyle = '#000'; g.fillRect(-19, 33, 38, 11);
  words(g, '1 2 8 4.6', 0, 39, 8);
  needle(g, at(Math.min(3000, d.s.rpm)), 58);
  hub(g);
  close(g);
}

/** The flat panel's extra column is this far along, in layout units. */
export const FLAT_WIDTH = 960;

/** A clock with a flight timer, for flying by time, over the two fuel gauges. */
function clockAndFuel(g: G, d: PanelData) {
  face(g, [880, 240]);
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  words(g, 'TIME', 0, -52, 9);
  words(g, `${two(d.clock % 24)}:${two((d.clock * 60) % 60)}`, 0, -37, 18, INK, true);
  words(g, 'FLOWN', 0, -19, 9);
  words(g, `${two(d.flownS / 60)}:${two(d.flownS % 60)}`, 0, -4, 18, '#5ce06a', true);
  // Each wing tank holds 26.5 gallons of gasoline at six pounds a gallon.
  const full = 26.5, gallons = d.s.fuelLbs / 12;
  words(g, 'FUEL US GAL', 0, 17, 9);
  for (const [x, name] of [[-22, 'L'], [22, 'R']] as const) {
    g.strokeStyle = INK; g.lineWidth = 1; g.strokeRect(x - 7, 25, 14, 30);
    const share = Math.max(0, Math.min(1, gallons / 2 / full));
    g.fillStyle = share < 0.15 ? AMBER : '#2fae46';
    g.fillRect(x - 6, 54 - 28 * share, 12, 28 * share);
    words(g, name, x - 13, 40, 9);
  }
  words(g, String(Math.round(gallons)), 0, 62, 13, INK, true);
  close(g);
}

export function drawPanel(g: G, d: PanelData) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.setTransform(SHARP, 0, 0, SHARP, 0, 0);
  airspeed(g, d);
  attitude(g, d);
  altimeter(g, d);
  turnCoordinator(g, d);
  headingIndicator(g, d);
  if (d.hsi) words(g, 'HSI', DIALS.heading[0], DIALS.heading[1] - 30, 9);
  verticalSpeed(g, d);
  courseIndicator(g, d, 0);
  courseIndicator(g, d, 1);
  adf(g, d);
  radioMagnetic(g, d);
  // The 3D cockpit takes its tachometer from below; the flat panel has a column of its own.
  if (g.canvas.height >= PANEL_HEIGHT * SHARP) tachometer(g, d);
  else if (g.canvas.width >= FLAT_WIDTH * SHARP) {
    g.save(); g.translate(880 - DIALS.tach[0], 80 - DIALS.tach[1]); tachometer(g, d); g.restore();
    clockAndFuel(g, d);
  }

  g.fillStyle = INK; g.font = `13px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText(`RPM ${Math.round(d.s.rpm)}`, 8, 336);
  g.fillText(`GS ${Math.round(d.s.groundKts)} kt`, 110, 336);
  g.fillText(`Compass ${bearing3(d.headingMag)}°`, 210, 336);
  g.fillText(`Altitude ${Math.round(d.altFt / 10) * 10} ft`, 350, 336);
  g.fillText(`Heading gyro ${bearing3(d.gyroHeading)}°`, 490, 336);
}
