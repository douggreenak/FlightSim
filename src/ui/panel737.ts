import { angleDiff, distanceNm, wrap360, type LatLon } from '../nav/geo';
import { hasAzimuth, isFrontLoc, type Navaid, type VorReading } from '../nav/vor';
import type { FlightState } from '../sim/fdm';
import { allMessages, engineFigures, wobble, type Message } from './engineDisplay';
import type { SysSnapshot } from '../sim/systems737';
import { flightDirector, vSpeeds } from '../sim/vspeeds';
import { SHARP } from './panel';
import { maxSpeed, stallSpeed, turnLoad } from '../sim/speeds';
import { peak, terrainClass, type TerrainGrid } from './terrainMap';

/**
 * The 737 MAX's large displays, laid out after the real ones: a primary flight
 * display, a navigation display and the engine display. Each is 448 by 344.
 *
 * The layout and several ideas (the three-column flight mode annunciator, the altitude alert, the
 * radio minimums, the terrain colours, the display switches of the navigation display) come from
 * the 737 displays of FlightGear (GPL-2.0, https://www.flightgear.org), whose authors are credited in
 * public/models/CREDITS.txt. The code here is written for this simulator.
 */
export const SCREEN_W = 448, SCREEN_H = 344;
export const STANDBY_W = 220, STANDBY_H = 240;

const INK = '#f0f0f0', MAGENTA = '#ff5cff', GREEN = '#35e03a', CYAN = '#30d8f0', AMBER = '#ffb400', RED = '#ff2a1a';
const GREY = '#4a4d52', FONT = '"B612", "Roboto Condensed", "Liberation Sans Narrow", Arial, sans-serif';
const RAD = Math.PI / 180;

export interface Panel737Data {
  s: FlightState; headingMag: number; flapsDeg: number; bug: number | null; altBug: number | null; spdBug: number | null;
  nav: { reading: VorReading; obs: number; id: string; bearing: number | null; dme?: number | null }[];
  /** ADF bearing relative to the nose. */
  adf: number | null;
  /** Autopilot lateral modes engaged. */
  vor: boolean; app: boolean;
  /** Total air temperature, °C. */
  tat: number;
  /** Altimeter setting, inches of mercury; 29.92 is shown as STD. */
  setting: number;
  /** What the altimeter shows. */
  altFt: number;
  /** The marker beacon overhead, while keyed on. */
  marker?: 'OM' | 'MM' | 'IM' | null;
  /** Seconds, for the drift in the engine figures. */
  t?: number;
  /** What the autopilot is steering for, in degrees of bank and pitch: the flight director bars follow it. */
  command?: { roll: number | null; pitch: number | null };
  /** What the navigation display's moving map draws. Without it the display stays in its VOR mode. */
  map?: NdMap;
  /** The autopilot's lateral mode is following the GPS route (LNAV) rather than a radio course. */
  lnav?: boolean;
  /** The altitude alert is on: how the altitude box is to be framed. */
  alert?: AltAlert;
  /** Decision height on the radio altimeter, feet; null when no minimums are set. */
  minimums?: number | null;
  /** The aircraft's systems: what has power, the pressures and quantities, and the messages they raise. Without it the displays are always powered. */
  sys?: { snap: SysSnapshot; messages: Message[] };
}

/** Which page the engine display shows: the engine figures, or the systems. */
export const eicas = { page: 'eng' as 'eng' | 'sys' };

/** The chart behind the navigation display's MAP mode. */
export interface NdMap {
  navaids: Navaid[];
  airports: { id: string; runways: { ends: LatLon[] }[] }[];
  /** The GPS route, as the legs being flown. */
  route: (LatLon & { id: string })[];
  /** Magnetic variation, degrees east. */
  variation: number;
  /** The wind the aircraft is in (from, degrees true, and knots); null while it is a secret. */
  wind: [number, number] | null;
  /** The course set on the first receiver, drawn through its station: degrees true. */
  course: (LatLon & { bearing: number; ils: boolean }) | null;
  /** The stations tuned on the two receivers. */
  tuned: [string | null, string | null];
  /** The leg being flown: the waypoint it ends at and the distance to it, nautical miles. */
  leg?: { to: string; nm: number } | null;
  /** Ground heights round the aircraft for the terrain overlay; null when it is switched off. */
  terrain?: TerrainGrid | null;
  /** Other aircraft in the air near enough to show, with the TFC switch. */
  traffic?: { lat: number; lon: number; altFt: number; climbFpm: number }[];
}

/** Ranges the navigation display's selector steps through, nautical miles to the edge of the arc. */
export const ND_RANGES = [5, 10, 20, 40, 80, 160, 320];

/**
 * The navigation display's switches: MAP or the centred VOR rose, the range, and what the map shows:
 * the terrain (TERR), the route's waypoints (WPT), airports (ARPT), radio stations (STA) and other aircraft (TFC).
 * Air traffic (TFC) is not here: there is none in this simulator to show.
 */
export const nd = { map: true, range: 3, terr: true, wpt: true, arpt: true, sta: true, tfc: true };
export type NdSwitch = 'terr' | 'wpt' | 'arpt' | 'sta' | 'tfc';
export const ND_SWITCHES: [NdSwitch, string][] = [['terr', 'TERR'], ['wpt', 'WPT'], ['arpt', 'ARPT'], ['sta', 'STA'], ['tfc', 'TFC']];
/** Where the four switch legends sit along the foot of the glass (centres, in display pixels). */
export const ND_SWITCH_Y = 336, ND_SWITCH_X = [142, 200, 258, 316, 84], ND_SWITCH_W = 54;
export const ndSwitch = (name: NdSwitch) => { nd[name] = !nd[name]; };
export const ndRange = () => ND_RANGES[nd.range];
export function ndStep(step: number) { nd.range = Math.max(0, Math.min(ND_RANGES.length - 1, nd.range + step)); }

type G = CanvasRenderingContext2D;

function text(g: G, s: string, x: number, y: number, size = 13, colour = INK, align: CanvasTextAlign = 'center') {
  g.fillStyle = colour;
  g.font = `${size}px ${FONT}`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(s, x, y);
}

function line(g: G, x1: number, y1: number, x2: number, y2: number, colour = INK, width = 1.3) {
  g.strokeStyle = colour; g.lineWidth = width;
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
}

function shape(g: G, points: number[][], fill: string | null, stroke: string | null = null, width = 1.5) {
  g.beginPath();
  for (const [x, y] of points) g.lineTo(x, y);
  g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.stroke(); }
}

const three = (deg: number) => String(Math.round(wrap360(deg)) % 360 || 360).padStart(3, '0');

/** A digit wheel: the last figures of a tape readout roll rather than jump. */
function roll(g: G, value: number, step: number, x: number, y: number, digits: number, size: number) {
  const at = value / step, below = Math.floor(at), part = at - below;
  g.save();
  g.beginPath(); g.rect(x - digits * size * 0.35, y - size * 0.65, digits * size * 0.7, size * 1.3); g.clip();
  for (let k = -1; k <= 2; k++) {
    const shown = (((below + k) * step) % 10 ** digits + 10 ** digits) % 10 ** digits;
    text(g, String(shown).padStart(digits, '0'), x, y - (k - part) * size * 1.15, size);
  }
  g.restore();
}

/** Radio altimeter reading: the height of the wheels, a little under that of the aircraft's datum. */
export const radioAltitude = (aglFt: number) => Math.max(0, aglFt - 3);

/** The radio minimums set on the PFD: the decision height, feet, or null for none. */
export const pfd = { dh: 200 as number | null, last: 200 };
/** Turns the minimums knob: ten feet a notch, fifty with Shift; from off it comes back at its last setting. */
export function stepMinimums(step: number, big = false) {
  if (pfd.dh === null) { pfd.dh = pfd.last; return; }
  pfd.dh = Math.max(0, Math.min(990, pfd.dh + Math.sign(step) * (big ? 50 : 10)));
  pfd.last = pfd.dh;
}
/** Presses the knob: the minimums off, or on again. */
export function toggleMinimums() {
  if (pfd.dh !== null) pfd.last = pfd.dh;
  pfd.dh = pfd.dh === null ? pfd.last : null;
}
/** For a click where there is no wheel: 100, 150 ... 300 feet, then off, then 100 again. */
export function cycleMinimums() {
  pfd.dh = pfd.dh === null ? 100 : pfd.dh >= 300 ? null : Math.floor(pfd.dh / 50) * 50 + 50;
  if (pfd.dh !== null) pfd.last = pfd.dh;
}
/** Where the radio minimums sit on the glass, for the hotspot and the click zone (display pixels). */
export const MINS_AT = { x: 36, y: 304, w: 64, h: 40 };

/** At or below the decision height while coming down (not on the climb out): the minimums are reached. */
export const atMinimums = (aglFt: number, dh: number | null, onGround: boolean, vsFpm: number) => dh !== null && !onGround && vsFpm < -50 && radioAltitude(aglFt) <= dh;

export type AltAlert = 'none' | 'approach' | 'deviation';

/**
 * The altitude alert, as on the real display: within 900 feet of the selected altitude and still on
 * the way to it the altitude box is framed in white; once the altitude has been held (within 100 ft),
 * wandering more than 200 ft off it frames the box in flashing amber. Choosing a different altitude
 * starts afresh.
 */
export function createAltAlert() {
  let held = false, chosen: number | null = null;
  return (altFt: number, selected: number | null): AltAlert => {
    if (selected === null) { held = false; chosen = null; return 'none'; }
    if (chosen === null || Math.abs(selected - chosen) > 200) held = false;
    chosen = selected;
    const off = Math.abs(selected - altFt);
    if (off <= 100) held = true;
    if (off <= 200) return 'none';
    return held ? 'deviation' : off < 900 ? 'approach' : 'none';
  };
}

/** The three columns of the flight mode annunciator: thrust, roll, pitch; and the autopilot status. */
export interface Fma { at: string; roll: string; pitch: string; ap: string }

/**
 * What the autopilot is doing, in the real display's words. The simulator's autopilot flies a
 * vertical speed towards the selected altitude, so far from it that is V/S, then ALT ACQ, then ALT HOLD.
 */
export function flightModes(d: Pick<Panel737Data, 'app' | 'vor' | 'lnav' | 'bug' | 'altBug' | 'spdBug'> & { nav: { reading: VorReading }[]; s: { altFt: number } }): Fma {
  const reading = d.nav[0].reading;
  const roll = d.app && isFrontLoc(reading) ? 'VOR/LOC' : d.vor ? (d.lnav ? 'LNAV' : 'VOR/LOC') : d.bug !== null ? 'HDG SEL' : '';
  let pitch = '';
  if (d.app && reading.glide != null) pitch = 'G/S';
  else if (d.altBug !== null) {
    const off = Math.abs(d.altBug - d.s.altFt);
    pitch = off <= 60 ? 'ALT HOLD' : off < 400 ? 'ALT ACQ' : 'V/S';
  }
  const at = d.spdBug !== null ? 'MCP SPD' : '';
  return { at, roll, pitch, ap: roll || pitch ? 'CMD' : at ? 'A/T' : '' };
}

/** Flight mode annunciations across the top. */
function modes(g: G, d: Panel737Data) {
  g.fillStyle = '#14161a'; g.fillRect(96, 4, 252, 22);
  line(g, 180, 4, 180, 26, GREY); line(g, 264, 4, 264, 26, GREY);
  const fma = flightModes(d);
  text(g, fma.at, 138, 15, 15, GREEN);
  text(g, fma.roll, 222, 15, 15, GREEN);
  text(g, fma.pitch, 306, 15, 15, GREEN);
  if (fma.ap) text(g, fma.ap, 222, 38, 16, GREEN);
}

const ADI = { x: 222, y: 148, w: 92, h: 90 };

function attitude(g: G, d: Panel737Data) {
  const { s } = d, ppd = 5.2, { x, y, w, h } = ADI;
  const frame = () => { g.beginPath(); g.roundRect(x - w, y - h, w * 2, h * 2, 34); };
  g.save(); frame(); g.clip();
  g.translate(x, y); g.rotate(-s.roll * RAD); g.translate(0, s.pitch * ppd);
  const sky = g.createLinearGradient(0, -200, 0, 0);
  sky.addColorStop(0, '#0f55b8'); sky.addColorStop(1, '#3d9be8');
  g.fillStyle = sky; g.fillRect(-500, -800, 1000, 800);
  g.fillStyle = '#8c5a24'; g.fillRect(-500, 0, 1000, 800);
  line(g, -300, 0, 300, 0, INK, 1.8);
  for (let p = -87.5; p <= 87.5; p += 2.5) {
    if (!p || Math.abs(p - s.pitch) > 19) continue;
    const major = p % 10 === 0, half = major ? 32 : p % 5 === 0 ? 17 : 8;
    line(g, -half, -p * ppd, half, -p * ppd, INK, 1.2);
    if (major) for (const side of [-1, 1]) text(g, String(Math.abs(p)), side * (half + 12), -p * ppd, 13);
  }
  g.restore();

  // Bank scale fixed to the case; the sky pointer and slip bar move with the horizon.
  g.save(); g.translate(x, y);
  const R = h - 4;
  for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
    const long = a % 30 === 0 ? 12 : 7, sin = Math.sin(a * RAD), cos = -Math.cos(a * RAD);
    line(g, sin * R, cos * R, sin * (R + long), cos * (R + long), INK, 1.4);
  }
  shape(g, [[0, -R], [-7, -R - 11], [7, -R - 11]], INK);
  g.rotate(-s.roll * RAD);
  const steep = Math.abs(s.roll) > 35 ? AMBER : null;
  shape(g, [[0, -R + 1], [-7, -R + 12], [7, -R + 12]], steep, steep ?? INK);
  const slip = Math.max(-14, Math.min(14, -s.slip * 60));
  shape(g, [[-9 + slip, -R + 14], [9 + slip, -R + 14], [9 + slip, -R + 18], [-9 + slip, -R + 18]], null, INK);
  g.restore();

  // Flight director: the bars show where to put the aeroplane symbol, as long as something is being steered for.
  const bars = d.command && flightDirector(d.command, s.roll, s.pitch);
  if (bars) {
    g.save(); frame(); g.clip(); g.translate(x, y);
    // Full travel is ten degrees of bank or eight of pitch.
    if (bars.roll !== null) { const dx = Math.max(-60, Math.min(60, bars.roll * 6)); line(g, dx, -66, dx, 66, MAGENTA, 3.5); }
    if (bars.pitch !== null) { const dy = Math.max(-50, Math.min(50, -bars.pitch * 6.5)); line(g, -80, dy, 80, dy, MAGENTA, 3.5); }
    g.restore();
  }

  // The aeroplane symbol: black wings edged in white.
  g.save(); g.translate(x, y);
  for (const side of [-1, 1]) {
    shape(g, [[side * 72, -3], [side * 32, -3], [side * 32, 14], [side * 38, 14], [side * 38, 3], [side * 72, 3]], '#000', INK);
  }
  shape(g, [[-3, -3], [3, -3], [3, 3], [-3, 3]], '#000', INK);
  g.restore();
}

/** Speed and height tapes either side of the attitude display. */
let trend = { at: 0, ias: 0, rate: 0 };

function tapes(g: G, d: Panel737Data) {
  const { s } = d, mid = ADI.y, top = 44, bottom = 252;
  const tape = (x: number, width: number) => { g.fillStyle = GREY; g.fillRect(x, top, width, bottom - top); g.save(); g.beginPath(); g.rect(x - 14, top, width + 38, bottom - top); g.clip(); };

  tape(52, 58);
  const ias = Math.max(45, s.ias);
  for (let v = Math.ceil((ias - 60) / 10) * 10; v <= ias + 60; v += 10) {
    if (v < 40) continue;
    const y = mid - (v - ias) * 2;
    line(g, 100, y, 110, y);
    if (v % 20 === 0) text(g, String(v), 82, y, 18);
  }
  // Stall warning and maximum speed barber poles, from the weight, the bank, the flaps and the height.
  // The red stops at the stick shaker, a little above the stall; amber marks the speed to keep for manoeuvring.
  const load = Math.max(turnLoad(s.roll), s.aglFt > 20 ? Math.min(Math.max(s.load, 1), 2.5) : 1);
  const vs = stallSpeed(s.weightLbs, s.flapsNorm, load);
  const shaker = vs * 1.07, manoeuvre = vs * 1.2;
  const pressureAlt = d.altFt + (29.92 - d.setting) * 1000;
  const limit = maxSpeed(pressureAlt, d.flapsDeg);
  for (const [from, to] of [[ias - 60, s.aglFt > 20 ? shaker : ias - 60], [limit, ias + 60]]) {
    for (let v = Math.max(from, ias - 60); v < Math.min(to, ias + 60); v += 4) {
      g.fillStyle = Math.floor(v / 4) % 2 ? RED : '#000';
      g.fillRect(110, mid - (v + 4 - ias) * 2, 7, 8.5);
    }
  }
  // Reference speeds from the weight: rotate and climb-out on the take-off roll, the approach speed once
  // the landing flaps are down, and in between the slowest speed to fly with each flap setting.
  const ref = vSpeeds(s.weightLbs);
  const marks: [number, string][] = s.onGround && s.ias < 160 && d.flapsDeg > 0 && d.flapsDeg <= 15
    ? [[ref.v1, 'V1'], [ref.vr, 'VR'], [ref.v2, 'V2']]
    : !s.onGround && d.flapsDeg >= 30 ? [[d.flapsDeg >= 40 ? ref.vref40 : ref.vref30, 'REF']]
    : !s.onGround ? ref.manoeuvre : [];
  for (const [at, name] of marks) {
    const y = mid - (at - ias) * 2;
    line(g, 104, y, 112, y, GREEN, 2);
    text(g, name, 114, y, 13, GREEN, 'left');
  }
  // Where the speed will be ten seconds from now.
  const now = performance.now(), dt = (now - trend.at) / 1000;
  if (dt > 0.2) {
    const rate = dt < 2 ? (s.ias - trend.ias) / dt : 0;
    trend = { at: now, ias: s.ias, rate: trend.rate * 0.6 + rate * 0.4 };
  }
  const ahead = Math.max(-40, Math.min(40, trend.rate * 10));
  if (Math.abs(ahead) > 4 && !s.onGround) {
    const tip = mid - ahead * 2;
    line(g, 98, mid, 98, tip, GREEN, 2);
    shape(g, [[94, tip + Math.sign(ahead) * 6], [98, tip], [102, tip + Math.sign(ahead) * 6]], null, GREEN, 2);
  }
  if (d.spdBug !== null) {
    const y = Math.max(top, Math.min(bottom, mid - (d.spdBug - ias) * 2));
    shape(g, [[110, y], [118, y - 8], [124, y - 8], [124, y + 8], [118, y + 8]], null, MAGENTA, 2);
  }
  g.restore();
  shape(g, [[50, mid - 18], [94, mid - 18], [94, mid - 6], [104, mid], [94, mid + 6], [94, mid + 18], [50, mid + 18]], '#000', INK);
  text(g, String(Math.floor(ias / 10)), 68, mid + 0.5, 19, INK, 'center');
  roll(g, ias, 1, 85, mid, 1, 19);
  if (d.spdBug !== null) text(g, String(Math.round(d.spdBug)), 84, top - 11, 17, MAGENTA);
  // Ground speed belongs to the navigation display beside this one.
  if (s.mach > 0.4) text(g, `.${Math.round(s.mach * 1000)}`, 82, bottom + 13, 16);

  tape(334, 64);
  for (let v = Math.floor(d.altFt / 100 - 6) * 100; v <= d.altFt + 600; v += 100) {
    const y = mid - (v - d.altFt) * 0.2;
    line(g, 334, y, 342, y);
    if (v % 200 === 0) text(g, String(v), 372, y, 16);
  }
  // The ground comes up from the bottom of the tape.
  if (s.aglFt < 700) {
    const y = mid + s.aglFt * 0.2;
    for (let x = 340; x < 400; x += 9) line(g, x, y, x - 14, y + 16, AMBER, 2);
    line(g, 326, y, 398, y, AMBER, 2);
  }
  if (d.altBug !== null) {
    const y = Math.max(top, Math.min(bottom, mid - (d.altBug - d.altFt) * 0.2));
    shape(g, [[334, y - 14], [344, y - 14], [344, y - 7], [336, y], [344, y + 7], [344, y + 14], [334, y + 14]], null, MAGENTA, 2);
  }
  g.restore();
  shape(g, [[336, mid], [346, mid - 7], [346, mid - 16], [406, mid - 16], [406, mid + 16], [346, mid + 16], [346, mid + 7]], '#000', INK);
  const alert = d.alert ?? 'none';
  if (alert === 'approach' || (alert === 'deviation' && Math.floor(performance.now() / 350) % 2 === 0)) {
    g.strokeStyle = alert === 'approach' ? INK : AMBER; g.lineWidth = 2.5;
    g.strokeRect(335, mid - 18, 73, 36);
  }
  const alt = Math.abs(d.altFt);
  text(g, String(Math.floor(alt / 1000) || ''), 370, mid, 18, INK, 'right');
  text(g, String(Math.floor((alt % 1000) / 100)), 378, mid, 15);
  roll(g, alt, 20, 393, mid, 2, 14);
  if (d.altBug !== null) text(g, String(Math.round(d.altBug)), 366, top - 11, 17, MAGENTA);
  text(g, d.setting === 29.92 ? 'STD' : `${d.setting.toFixed(2)} IN`, 366, bottom + 13, 16, GREEN);

  // Vertical speed, to the right.
  shape(g, [[412, 66], [428, 66], [440, 108], [440, 188], [428, 230], [412, 230]], '#2c2f34');
  const rise = (fpm: number) => {
    const a = Math.min(6000, Math.abs(fpm)) / 1000;
    return mid - Math.sign(fpm) * (a < 1 ? a * 38 : a < 2 ? 38 + (a - 1) * 22 : 60 + (a - 2) * 5);
  };
  for (const v of [-6, -2, -1, 0, 1, 2, 6]) {
    line(g, 414, rise(v * 1000), 420, rise(v * 1000));
    if (v) text(g, String(Math.abs(v)), 425, rise(v * 1000), 11);
  }
  g.save(); g.beginPath(); g.rect(412, 66, 28, 164); g.clip();
  line(g, 470, mid, 416, rise(s.vsFpm), INK, 2);
  g.restore();
  if (Math.abs(s.vsFpm) > 400) text(g, String(Math.round(Math.abs(s.vsFpm) / 50) * 50), 426, s.vsFpm > 0 ? 56 : 240, 14);
}

/** The arc of the compass along the bottom of the flight display. */
function headingArc(g: G, d: Panel737Data) {
  const cx = ADI.x, cy = 372, r = 100;
  g.save(); g.beginPath(); g.rect(110, 262, 224, 82); g.clip();
  g.fillStyle = GREY; g.beginPath(); g.arc(cx, cy, r + 4, 0, 7); g.fill();
  g.translate(cx, cy);
  for (let a = 0; a < 360; a += 5) {
    g.save(); g.rotate(angleDiff(a, d.headingMag) * RAD);
    line(g, 0, -r, 0, -r + (a % 10 ? 5 : 9));
    if (a % 30 === 0) text(g, String(a / 10), 0, -r + 20, 16);
    g.restore();
  }
  if (d.bug !== null) {
    g.save(); g.rotate(angleDiff(d.bug, d.headingMag) * RAD);
    shape(g, [[-9, -r], [-9, -r - 8], [-4, -r - 8], [0, -r - 1], [4, -r - 8], [9, -r - 8], [9, -r]], null, MAGENTA, 2);
    g.restore();
  }
  // Where the aircraft is really going over the ground: the heading less the drift of the wind.
  const drift = angleDiff(d.s.trackTrue, d.s.headingTrue);
  if (d.s.groundKts > 30 && Math.abs(drift) < 45) {
    g.save(); g.rotate(drift * RAD);
    shape(g, [[0, -r + 1], [5, -r + 7], [0, -r + 13], [-5, -r + 7]], null, INK, 1.6);
    g.restore();
  }
  g.restore();
  shape(g, [[cx, cy - r], [cx - 7, cy - r - 11], [cx + 7, cy - r - 11]], null, INK);
  // Beside the rose, clear of its figures.
  text(g, `${three(d.headingMag)}H`, cx - 134, 332, 17, GREEN);
  text(g, 'MAG', cx + 134, 332, 14, GREEN);
}

export function drawPfd(g: G, d: Panel737Data) {
  modes(g, d);
  attitude(g, d);
  tapes(g, d);
  headingArc(g, d);
  const { s } = d, reading = d.nav[0].reading;
  const ra = radioAltitude(s.aglFt), low = atMinimums(s.aglFt, d.minimums ?? null, s.onGround, s.vsFpm);
  if (ra < 2500) {
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(ADI.x - 22, ADI.y + ADI.h - 22, 44, 19);
    text(g, String(ra < 100 ? Math.round(ra / 2) * 2 : Math.round(ra / 10) * 10), ADI.x, ADI.y + ADI.h - 12, 17, low ? AMBER : INK);
  }
  // The decision height set on the radio altimeter, and its alert on reaching it.
  if (d.minimums != null) {
    text(g, 'RADIO', MINS_AT.x, MINS_AT.y - 8, 13, CYAN);
    text(g, String(d.minimums), MINS_AT.x, MINS_AT.y + 9, 19, GREEN);
    if (low && ra > 1) {
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(ADI.x - 40, ADI.y + ADI.h - 44, 80, 19);
      text(g, 'MINIMUMS', ADI.x, ADI.y + ADI.h - 34, 14, AMBER);
    }
  } else text(g, 'MINS', MINS_AT.x, MINS_AT.y, 13, GREY);
  if (reading.flag === 'LOC') {
    // Localizer below the attitude display, glide slope to its right.
    for (const k of [-2, -1, 1, 2]) { g.strokeStyle = INK; g.lineWidth = 1.2; g.beginPath(); g.arc(ADI.x + k * 28, 249, 3.5, 0, 7); g.stroke(); }
    const x = ADI.x + reading.needle * 56;
    line(g, ADI.x, 242, ADI.x, 256);
    shape(g, [[x - 8, 249], [x, 244], [x + 8, 249], [x, 254]], MAGENTA);
    if (reading.glide != null) {
      for (const k of [-2, -1, 1, 2]) { g.strokeStyle = INK; g.beginPath(); g.arc(323, ADI.y + k * 28, 3.5, 0, 7); g.stroke(); }
      const y = ADI.y - reading.glide * 56;
      line(g, 316, ADI.y, 330, ADI.y);
      shape(g, [[323, y - 8], [328, y], [323, y + 8], [318, y]], MAGENTA);
    }
    text(g, `${d.nav[0].id}/${three(d.nav[0].obs)}°`, 118, 40, 14, INK, 'left');
      if (d.nav[0].dme != null) text(g, `DME ${d.nav[0].dme.toFixed(1)}`, 118, 56, 14, INK, 'left');
  }
  if (d.marker) {
    // Named above the attitude display's right shoulder, flashing with the tone.
    const colour = { OM: '#5ad8ff', MM: '#ffb43a', IM: INK }[d.marker];
    g.strokeStyle = colour;
    g.lineWidth = 2;
    g.strokeRect(326, 50, 34, 22);
    text(g, d.marker, 343, 61, 14, colour);
  }
}

/** Wind speed and direction, with an arrow turned to show which way it blows past the nose. */
function windBox(g: G, d: Panel737Data, x: number, y: number) {
  const wind = d.map?.wind;
  if (!d.map) return;
  if (!wind || wind[1] < 1) {
    text(g, wind ? 'WIND CALM' : 'WIND ---', x, y, 15, INK, 'left');
    return;
  }
  const from = wrap360(wind[0] - d.map.variation);
  text(g, `${three(from)}°/${Math.round(wind[1])}`, x, y, 16, INK, 'left');
  // Points the way the air is going, relative to the nose.
  g.save(); g.translate(x + 14, y + 26); g.rotate(angleDiff(wind[0] + 180, d.s.headingTrue) * RAD);
  line(g, 0, 13, 0, -12, INK, 2);
  shape(g, [[0, -15], [-6, -5], [6, -5]], INK);
  g.restore();
}

/** The navigation display: a moving map, or the centred VOR rose. */
export function drawNd(g: G, d: Panel737Data) {
  if (nd.map && d.map) drawMap(g, d, d.map); else drawRose(g, d);
}

/** Nautical miles east and north of the aircraft, turned so that its heading is up. */
export function chartPoint(own: LatLon, headingTrue: number) {
  const cos = Math.cos(own.lat * RAD), a = headingTrue * RAD, sin = Math.sin(a), c = Math.cos(a);
  return (p: LatLon, scale: number): [number, number] => {
    const east = (p.lon - own.lon) * 60 * cos, north = (p.lat - own.lat) * 60;
    return [(east * c - north * sin) * scale, -(east * sin + north * c) * scale];
  };
}

/** The MAP mode: the aircraft low on the display, heading up, with the route, stations and airports round it. */
function drawMap(g: G, d: Panel737Data, m: NdMap) {
  const cx = 224, cy = 306, r = 212, range = ndRange(), scale = r / range;
  const { s } = d, [one, two] = d.nav, at = chartPoint(s, s.headingTrue);
  const shown: [number, number][] = [];
  /** Writes a name beside a symbol, unless another name is already there. */
  const name = (word: string, x: number, y: number, colour: string) => {
    if (shown.some(([u, v]) => Math.abs(u - x) < 34 && Math.abs(v - y) < 14)) return;
    shown.push([x, y]);
    text(g, word, x + 8, y - 8, 14, colour, 'left');
  };
  g.save(); g.translate(cx, cy);
  g.beginPath(); g.arc(0, 0, r, Math.PI, 0); g.lineTo(r, 60); g.lineTo(-r, 60); g.closePath(); g.clip();

  // The ground, as dots coloured by how it stands against the aircraft's altitude.
  if (nd.terr && m.terrain) { drawRelief(g, d, m.terrain, at, scale); drawTerrain(g, d, m.terrain, at, scale); drawPeaks(g, d, m.terrain, at, scale, r); }

  // Half range, as a dashed ring.
  g.setLineDash([3, 7]); g.strokeStyle = '#8a8d92'; g.lineWidth = 1.2;
  g.beginPath(); g.arc(0, 0, r / 2, Math.PI, 0); g.stroke(); g.setLineDash([]);
  text(g, String(range / 2), -r / 2 - 14, -4, 13, '#a0a4aa');
  text(g, String(range / 2), r / 2 + 14, -4, 13, '#a0a4aa');

  // The course set on the first receiver, through its station.
  if (m.course) {
    const [x, y] = at(m.course, scale), a = (m.course.bearing - s.headingTrue) * RAD, far = r * 3;
    g.strokeStyle = m.course.ils ? MAGENTA : GREEN; g.lineWidth = 1.4; g.setLineDash([9, 6]);
    g.beginPath(); g.moveTo(x - Math.sin(a) * far, y + Math.cos(a) * far); g.lineTo(x + Math.sin(a) * far, y - Math.cos(a) * far); g.stroke();
    g.setLineDash([]);
  }

  // Airports, as the shape of their runways.
  g.lineCap = 'round';
  for (const airport of nd.arpt ? m.airports : []) {
    let drawn = false;
    for (const { ends: [a, b] } of airport.runways) {
      const [x0, y0] = at(a, scale), [x1, y1] = at(b, scale);
      if (Math.abs(x0) > r + 20 || y0 > 70 || y0 < -r - 20) continue;
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, length = Math.hypot(x1 - x0, y1 - y0), grow = Math.max(1, 7 / Math.max(0.1, length));
      g.strokeStyle = CYAN; g.lineWidth = 2.6;
      g.beginPath(); g.moveTo(mx - ((x1 - x0) / 2) * grow, my - ((y1 - y0) / 2) * grow); g.lineTo(mx + ((x1 - x0) / 2) * grow, my + ((y1 - y0) / 2) * grow); g.stroke();
      if (!drawn && range <= 80) { name(airport.id, mx, my, CYAN); drawn = true; }
    }
  }
  g.lineCap = 'butt';

  // Radio stations: a hexagon for a VOR, a dotted ring for a beacon; the tuned ones in colour.
  for (const n of m.navaids) {
    if (n.ils) continue;
    const [x, y] = at(n, scale);
    if (Math.abs(x) > r + 20 || y > 70 || y < -r - 20) continue;
    const mine = n.id === m.tuned[0] ? GREEN : n.id === m.tuned[1] ? CYAN : null;
    if (!mine && !(nd.sta && (range <= 80 || (range <= 160 && hasAzimuth(n))))) continue;
    const colour = mine ?? (hasAzimuth(n) ? '#6fcf72' : '#b0a070');
    g.strokeStyle = colour; g.lineWidth = mine ? 2 : 1.4;
    if (hasAzimuth(n)) {
      g.beginPath();
      for (let k = 0; k < 6; k++) g.lineTo(x + Math.sin(k * Math.PI / 3) * 6, y - Math.cos(k * Math.PI / 3) * 6);
      g.closePath(); g.stroke();
      g.fillStyle = colour; g.fillRect(x - 1, y - 1, 2, 2);
    } else {
      g.setLineDash([2, 2]); g.beginPath(); g.arc(x, y, 5, 0, 7); g.stroke(); g.setLineDash([]);
    }
    name(n.id, x, y, colour);
  }

  // The route, in magenta, a small star at each waypoint.
  if (m.route.length > 1) {
    // Over the terrain dots: a dark edge under the magenta keeps the line whole where the ground is stippled.
    const trace = () => { g.beginPath(); m.route.forEach((p, i) => (i ? g.lineTo(...at(p, scale)) : g.moveTo(...at(p, scale)))); g.stroke(); };
    if (nd.terr) { g.strokeStyle = '#000000b0'; g.lineWidth = 5; g.lineJoin = 'round'; trace(); }
    g.strokeStyle = MAGENTA; g.lineWidth = 2.2;
    trace();
    if (nd.wpt) m.route.forEach((p, i) => {
      if (!i && p.id === 'HERE') return;
      const [x, y] = at(p, scale);
      shape(g, [[x, y - 6], [x + 2, y - 2], [x + 6, y], [x + 2, y + 2], [x, y + 6], [x - 2, y + 2], [x - 6, y], [x - 2, y - 2]], null, MAGENTA, 1.6);
      name(p.id, x, y, MAGENTA);
    });
  }

  // Other aircraft, in the manner of a traffic display: an open diamond for what is far off, a filled one
  // when it is close in range and height, the height difference in hundreds of feet and an arrow for a climb or descent.
  if (nd.tfc) for (const t of m.traffic ?? []) {
    const [x, y] = at(t, scale), rel = Math.round((t.altFt - s.altFt) / 100);
    if (Math.abs(x) > r + 10 || y > 60 || y < -r - 10) continue;
    const near = distanceNm(s, t) < 6 && Math.abs(rel) < 12;
    shape(g, [[x, y - 7], [x + 5, y], [x, y + 7], [x - 5, y]], near ? INK : null, INK, 1.8);
    if (Math.abs(t.climbFpm) > 500) line(g, x + 9, y + (t.climbFpm > 0 ? 3 : -3), x + 9, y + (t.climbFpm > 0 ? -4 : 4), INK, 1.8);
    text(g, `${rel > 0 ? '+' : rel < 0 ? '-' : ''}${String(Math.abs(rel)).padStart(2, '0')}`, x, y + (rel >= 0 ? -15 : 17), 11, INK);
  }

  // The aircraft's own symbol and the line it is flying; the track over the ground beside it when the wind blows it off.
  g.setLineDash([8, 6]); line(g, 0, -12, 0, -r, INK, 1.2); g.setLineDash([]);
  const drift = angleDiff(s.trackTrue, s.headingTrue);
  if (s.groundKts > 30 && Math.abs(drift) > 0.7 && Math.abs(drift) < 80) {
    const a = drift * RAD;
    line(g, 0, 0, Math.sin(a) * r, -Math.cos(a) * r, INK, 1.4);
  }
  shape(g, [[0, -14], [3, -4], [15, 5], [15, 8], [3, 4], [2, 12], [7, 15], [7, 17], [0, 16], [-7, 17], [-7, 15], [-2, 12], [-3, 4], [-15, 8], [-15, 5], [-3, -4]], null, '#ffe14a', 1.8);
  g.restore();

  // The compass arc, ticks inside the edge of the map.
  g.save(); g.translate(cx, cy);
  g.strokeStyle = INK; g.lineWidth = 1.4;
  g.beginPath(); g.arc(0, 0, r, -Math.PI * 0.722, -Math.PI * 0.278); g.stroke();
  for (let a = 0; a < 360; a += 5) {
    const off = angleDiff(a, d.headingMag);
    if (Math.abs(off) > 38) continue;
    g.save(); g.rotate(off * RAD);
    line(g, 0, -r, 0, -r + (a % 10 ? 5 : 10));
    if (a % 10 === 0 && a % 30) text(g, String(a / 10), 0, -r + 19, 14);
    if (a % 30 === 0) text(g, String(a / 10), 0, -r + 21, 18);
    g.restore();
  }
  if (d.bug !== null && Math.abs(angleDiff(d.bug, d.headingMag)) < 40) {
    g.save(); g.rotate(angleDiff(d.bug, d.headingMag) * RAD);
    shape(g, [[-10, -r], [-10, -r - 9], [-4, -r - 9], [0, -r - 1], [4, -r - 9], [10, -r - 9], [10, -r]], null, MAGENTA, 2);
    g.restore();
  }
  g.restore();
  shape(g, [[cx, cy - r - 2], [cx - 7, cy - r - 13], [cx + 7, cy - r - 13]], null, INK);

  // Top line, left column and the tuned radios, after the real display.
  g.strokeStyle = INK; g.lineWidth = 1.2; g.strokeRect(cx - 27, 16, 54, 23);
  text(g, three(d.headingMag), cx, 28, 19);
  text(g, 'HDG', cx - 48, 28, 13, GREEN);
  text(g, 'MAG', cx + 48, 28, 13, GREEN);
  text(g, `GS ${Math.round(s.groundKts)}`, 8, 14, 16, INK, 'left');
  windBox(g, d, 8, 34);
  text(g, 'MAP', 8, 90, 15, GREEN, 'left');
  text(g, `${range} NM`, 8, 107, 15, CYAN, 'left');
  if (nd.terr) {
    const ok = !!m.terrain && m.terrain.known > 0.5;
    text(g, 'TERR', 8, 125, 15, ok ? GREEN : AMBER, 'left');
    text(g, ok ? String(Math.round(peak(m.terrain!) / 100) * 100) : 'NO DATA', 8, 142, 14, ok ? CYAN : AMBER, 'left');
  }
  if (m.leg) {
    text(g, m.leg.to, 440, 108, 16, MAGENTA, 'right');
    text(g, `${m.leg.nm.toFixed(1)} NM`, 440, 125, 15, MAGENTA, 'right');
    if (s.groundKts > 40) text(g, `${Math.round((m.leg.nm / s.groundKts) * 60)} MIN`, 440, 142, 15, MAGENTA, 'right');
  }
  // The display switches along the foot of the glass.
  g.fillStyle = 'rgba(5,6,7,0.75)'; g.fillRect(Math.min(...ND_SWITCH_X) - 32, ND_SWITCH_Y - 10, Math.max(...ND_SWITCH_X) - Math.min(...ND_SWITCH_X) + 62, 20);
  for (const [i, [key, label]] of ND_SWITCHES.entries()) {
    const x = ND_SWITCH_X[i], on = nd[key];
    g.strokeStyle = on ? GREEN : GREY; g.lineWidth = 1.2; g.strokeRect(x - ND_SWITCH_W / 2, ND_SWITCH_Y - 8, ND_SWITCH_W - 4, 16);
    text(g, label, x - 2, ND_SWITCH_Y, 12, on ? GREEN : '#9a9ea4');
  }
  const course = one.reading.flag === 'LOC' ? 'ILS' : 'VOR 1';
  text(g, course, 440, 14, 16, GREEN, 'right');
  text(g, one.id, 440, 32, 16, INK, 'right');
  text(g, `CRS ${three(one.obs)}`, 440, 50, 16, INK, 'right');
  text(g, one.reading.flag, 440, 68, 16, one.reading.flag === 'OFF' ? AMBER : GREEN, 'right');
  if (one.dme != null) text(g, `DME ${one.dme.toFixed(1)}`, 440, 86, 16, INK, 'right');
  text(g, 'VOR 1', 8, 312, 14, GREEN, 'left');
  text(g, one.id || '-----', 8, 329, 14, GREEN, 'left');
  text(g, 'VOR 2', 440, 312, 14, CYAN, 'right');
  text(g, two.id || '-----', 440, 329, 14, CYAN, 'right');
}

/** How far from the aircraft, in nautical miles, ground near or above its level is marked yellow or red: what it covers in about two minutes (3 to 20). */
export const terrainAlertNm = (groundKts: number) => Math.max(3, Math.min(20, (groundKts || 0) / 30));

/**
 * The terrain overlay: a sparse, faint stipple of fine dots, as the ground proximity display of a real 737 draws it,
 * so that the map, the route and the track stay legible through it. Ground well below the aircraft is a few dim green
 * dots. Yellow and red are kept for terrain that is near (within `terrainAlertNm` of the aircraft) and near its level or
 * above it; the same ground further off is only a faint olive stipple, so that a range full of mountains is not a wall
 * of warning colours. The colours are the classes of `terrainClass`.
 */
export function drawTerrain(g: G, d: Panel737Data, grid: TerrainGrid, at: (p: LatLon, scale: number) => [number, number], scale: number) {
  const gear = d.s.gearPos > 0.5, altFt = d.s.altFt, here = { lat: 0, lon: 0 };
  const alert = terrainAlertNm(d.s.groundKts) * scale;
  const colours = ['', '#1f9a33', '#3ccf4c', '#ffd21a', '#ff3b2f'], faint = '#8a8a5a';
  // Each kind of dot: its colour, its alpha, and the dots a cell holds (corner offsets in pixels; neighbours use the other diagonal).
  const corner = 1.5, dotSize = 1.7;
  const spots: [number, number][] = [[-corner, -corner], [corner, corner], [corner, -corner], [-corner, corner]];
  const lists: Record<string, number[]> = {};
  for (let i = 0; i < grid.count; i++) {
    const ft = grid.ft[i];
    if (ft !== ft) continue;
    const cls = terrainClass(ft, altFt, gear);
    if (!cls) continue;
    here.lat = grid.lat[i]; here.lon = grid.lon[i];
    const [x, y] = at(here, scale);
    const near = Math.hypot(x, y) <= alert;
    // Far below: one dot in every other cell. The near green: one dot a cell. Far ground at or above the aircraft: a faint olive dot in every other cell.
    // Near and level with the aircraft: two dots; near and well above it: three (yellow) or four (red).
    let kind: string, count: number;
    if (cls === 1) { if (i & 1) continue; kind = 'a'; count = 1; }
    else if (cls === 2) { kind = 'b'; count = 1; }
    else if (!near) { if (i & 1) continue; kind = 'f'; count = 1; }
    else { kind = cls === 3 ? 'y' : 'r'; count = cls === 4 ? 3 : Math.abs(ft - altFt) < 500 ? 2 : 3; }
    (lists[`${kind}:${count}:${i & 1}`] ??= []).push(x, y);
  }
  const style: Record<string, [string, number]> = { a: [colours[1], 0.5], b: [colours[2], 0.55], f: [faint, 0.4], y: [colours[3], 0.85], r: [colours[4], 0.9] };
  g.save();
  for (const [key, list] of Object.entries(lists)) {
    const [kind, count, parity] = key.split(':');
    const [colour, alpha] = style[kind];
    g.fillStyle = colour;
    g.globalAlpha = alpha;
    const first = Number(parity) ? 2 : 0;
    for (let k = 0; k < list.length; k += 2) {
      for (let n = 0; n < Number(count); n++) {
        const [dx, dy] = spots[(first + n) % 4];
        g.fillRect(list[k] + dx - dotSize / 2, list[k + 1] + dy - dotSize / 2, dotSize, dotSize);
      }
    }
  }
  g.restore();
}

/**
 * The ground more than 2000 ft below the aircraft, which the proximity colours leave out: a very faint stipple, every other cell,
 * darker for the valleys and paler for the high country, so that the ridges of a range can be seen from well above them.
 * It never uses the warning colours, and the route and the track are drawn over it.
 */
export function drawRelief(g: G, d: Panel737Data, grid: TerrainGrid, at: (p: LatLon, scale: number) => [number, number], scale: number) {
  const gear = d.s.gearPos > 0.5, altFt = d.s.altFt, here = { lat: 0, lon: 0 };
  const tones = ['#2a5a44', '#3f7a52', '#6f9a6a', '#a8b890'], lists: number[][] = [[], [], [], []];
  for (let i = 0; i < grid.count; i += 1) {
    const ft = grid.ft[i];
    if (ft !== ft || i & 1 || terrainClass(ft, altFt, gear) || !(ft > 1)) continue;
    here.lat = grid.lat[i]; here.lon = grid.lon[i];
    const [x, y] = at(here, scale);
    lists[ft < 1500 ? 0 : ft < 3500 ? 1 : ft < 6000 ? 2 : 3].push(x, y);
  }
  g.save();
  g.globalAlpha = 0.5;
  lists.forEach((list, tone) => {
    g.fillStyle = tones[tone];
    for (let k = 0; k < list.length; k += 2) g.fillRect(list[k] - 0.9, list[k + 1] - 0.9, 1.8, 1.8);
  });
  g.restore();
}

/** The summits found in the grid, each a small triangle with its height in feet, coloured by how it stands against the aircraft. */
export function drawPeaks(g: G, d: Panel737Data, grid: TerrainGrid, at: (p: LatLon, scale: number) => [number, number], scale: number, radius: number) {
  const gear = d.s.gearPos > 0.5;
  for (const p of grid.peaks ?? []) {
    const [x, y] = at(p, scale);
    if (Math.hypot(x, y) > radius - 16 || y > 0) continue;
    const cls = terrainClass(p.ft, d.s.altFt, gear);
    const colour = cls === 4 ? RED : cls === 3 ? AMBER : cls ? '#7fe890' : '#9fdcea';
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(x - 17, y + 2, 34, 15);
    shape(g, [[x, y - 6], [x + 5, y + 2], [x - 5, y + 2]], colour, '#000000', 1);
    text(g, String(Math.round(p.ft / 100) * 100), x, y + 10, 12, colour);
  }
}

/** The centred VOR mode: the full rose with the course through it. */
function drawRose(g: G, d: Panel737Data) {
  const [one, two] = d.nav, cx = 224, cy = 190, r = 132;
  g.save(); g.translate(cx, cy);
  for (let a = 0; a < 360; a += 5) {
    g.save(); g.rotate(angleDiff(a, d.headingMag) * RAD);
    line(g, 0, -r, 0, -r + (a % 10 ? 5 : 10));
    if (a % 30 === 0) text(g, String(a / 10), 0, -r + 21, 18);
    g.restore();
  }
  for (let a = 45; a < 360; a += 45) {
    g.save(); g.rotate(a * RAD); line(g, 0, -r - 1, 0, -r - 9); g.restore();
  }
  const turned = (deg: number, draw: () => void) => { g.save(); g.rotate(angleDiff(deg, d.headingMag) * RAD); draw(); g.restore(); };
  if (d.bug !== null) turned(d.bug, () => {
    shape(g, [[-10, -r], [-10, -r - 9], [-4, -r - 9], [0, -r - 1], [4, -r - 9], [10, -r - 9], [10, -r]], null, MAGENTA, 2);
    g.setLineDash([6, 6]); line(g, 0, 0, 0, -r, MAGENTA); g.setLineDash([]);
  });
  turned(one.obs, () => {
    const colour = one.reading.flag === 'LOC' ? MAGENTA : GREEN;
    shape(g, [[0, -r + 24], [-9, -r + 42], [-3, -r + 42], [-3, -58], [3, -58], [3, -r + 42], [9, -r + 42]], null, colour, 2);
    shape(g, [[-3, 58], [3, 58], [3, r - 24], [-3, r - 24]], null, colour, 2);
    for (const k of [-2, -1, 1, 2]) { g.strokeStyle = INK; g.lineWidth = 1.3; g.beginPath(); g.arc(k * 28, 0, 4, 0, 7); g.stroke(); }
    if (one.reading.flag === 'OFF') return;
    line(g, one.reading.needle * 56, -55, one.reading.needle * 56, 55, colour, 5);
    if (one.reading.flag !== 'LOC') {
      const up = one.reading.flag === 'TO' ? -1 : 1;
      shape(g, [[31, up * 36], [41, up * 36], [36, up * 46]], colour);
      text(g, one.reading.flag, 36, up * 24, 12, colour);
    }
  });
  if (two.bearing !== null) turned(two.bearing, () => {
    shape(g, [[0, -r + 4], [-8, -r + 22], [-3, -r + 22], [-3, -r + 46], [3, -r + 46], [3, -r + 22], [8, -r + 22]], null, CYAN, 1.6);
    line(g, 0, r - 46, 0, r - 4, CYAN, 3);
  });
  if (d.adf !== null) {
    g.save(); g.rotate(d.adf * RAD);
    line(g, -3, -r + 44, -3, -68, CYAN, 1.5); line(g, 3, -r + 44, 3, -68, CYAN, 1.5);
    shape(g, [[0, -r + 30], [-8, -r + 46], [8, -r + 46]], null, CYAN, 1.5);
    g.restore();
  }
  shape(g, [[0, -11], [8, 11], [-8, 11]], null, INK, 2);
  g.restore();

  shape(g, [[cx, cy - r - 2], [cx - 7, cy - r - 13], [cx + 7, cy - r - 13]], null, INK);
  g.strokeStyle = INK; g.lineWidth = 1.2; g.strokeRect(cx - 27, 16, 54, 23);
  text(g, three(d.headingMag), cx, 28, 19);
  text(g, 'HDG', cx - 48, 28, 13, GREEN);
  text(g, 'MAG', cx + 48, 28, 13, GREEN);
  text(g, `GS ${Math.round(d.s.groundKts)}`, 8, 14, 16, INK, 'left');
  windBox(g, d, 8, 34);
  if (d.map) { text(g, 'VOR', 8, 90, 14, GREEN, 'left'); }

  const course = one.reading.flag === 'LOC' ? (one.reading.back ? 'LOC BC' : 'ILS') : 'VOR 1';
  text(g, course, 440, 14, 16, GREEN, 'right');
  text(g, one.id, 440, 32, 16, INK, 'right');
  text(g, `CRS ${three(one.obs)}`, 440, 50, 16, INK, 'right');
  if (one.dme != null) text(g, `DME ${one.dme.toFixed(1)}`, 440, 86, 16, INK, 'right');
  text(g, one.reading.flag, 440, 68, 16, one.reading.flag === 'OFF' ? AMBER : GREEN, 'right');
  const station = (x: number, align: CanvasTextAlign, colour: string, name: string, n: typeof one) => {
    text(g, name, x, 312, 14, colour, align);
    text(g, n.id || '-----', x, 329, 14, colour, align);
  };
  station(8, 'left', GREEN, 'VOR 1', one);
  station(440, 'right', CYAN, 'VOR 2', two);
}

/** A round engine gauge: a two-thirds arc, pointer and boxed figure. */
function dial(g: G, x: number, y: number, r: number, value: number, max: number, limit: number, shown: string) {
  const at = (v: number) => (Math.max(0, Math.min(max, v)) / max) * 200 * RAD;
  g.fillStyle = '#33363c';
  g.beginPath(); g.moveTo(x, y); g.arc(x, y, r, 0, at(value)); g.fill();
  g.strokeStyle = INK; g.lineWidth = 1.6; g.beginPath(); g.arc(x, y, r, 0, at(max)); g.stroke();
  const mark = (v: number, colour: string, from: number, to: number) => line(g, x + Math.cos(at(v)) * from, y + Math.sin(at(v)) * from, x + Math.cos(at(v)) * to, y + Math.sin(at(v)) * to, colour, 2.5);
  mark(limit, RED, r - 2, r + 7);
  mark(value, INK, 0, r);
  g.strokeStyle = GREY; g.lineWidth = 1.2; g.strokeRect(x - 2, y - 24, r + 12, 20);
  text(g, shown, x + r + 7, y - 14, 16, INK, 'right');
}

export const toggleEicas = () => { eicas.page = eicas.page === 'eng' ? 'sys' : 'eng'; };
/** The page button at the top of the engine display (display pixels). */
export const EICAS_AT = { x: 196, y: 14, w: 52, h: 20 };
function eicasButton(g: G) {
  g.strokeStyle = GREY; g.lineWidth = 1.2; g.strokeRect(EICAS_AT.x - EICAS_AT.w / 2, EICAS_AT.y - EICAS_AT.h / 2, EICAS_AT.w, EICAS_AT.h);
  text(g, eicas.page === 'eng' ? 'SYS' : 'ENG', EICAS_AT.x, EICAS_AT.y, 12, CYAN);
}

export function drawEngines(g: G, d: Panel737Data) {
  eicasButton(g);
  if (eicas.page === 'sys' && d.sys) return drawSystems(g, d, d.sys);
  const { s } = d, t = d.t ?? 0;
  text(g, `TAT ${d.tat > 0 ? '+' : ''}${Math.round(d.tat)}c`, 8, 14, 13, CYAN, 'left');
  text(g, d.s.onGround ? 'TO' : d.s.vsFpm > 500 ? 'CLB' : 'CRZ', 112, 14, 14, GREEN);
  const columns = [62, 172];
  // Oil, vibration and fuel flow are estimates; EGT comes from the flight model. A running engine's last digits never settle.
  s.engines.forEach((e, i) => {
    const x = columns[i], live = e.n2 > 10;
    const jitter = (seed: number, amount: number) => (live ? wobble(t, seed + i * 3.1, amount) : 0);
    const n1 = e.n1 + jitter(1, 0.06), n2 = e.n2 + jitter(2, 0.05), f = engineFigures(e.n1, e.n2);
    const egt = e.egtC + jitter(3, 1.4);
    dial(g, x, 70, 34, n1, 110, 104, n1.toFixed(1));
    dial(g, x, 150, 34, egt, 1100, 950, String(Math.round(egt)));
    dial(g, x, 222, 24, n2, 120, 118, n2.toFixed(1));
    text(g, ((e.fuelPph + jitter(4, 5)) / 1000).toFixed(2), x + 16, 264, 16);
    text(g, String(Math.round(f.oilPsi + jitter(5, 0.5))), x + 16, 281, 13, f.oilPsi > 0 && f.oilPsi < 13 ? RED : INK);
    text(g, String(Math.round(f.oilC + jitter(6, 0.4))), x + 16, 295, 13);
    text(g, (f.vib + jitter(7, 0.03)).toFixed(1), x + 16, 309, 13);
  });
  text(g, 'N1', 117, 70, 13, CYAN);
  text(g, 'EGT', 117, 150, 13, CYAN);
  text(g, 'N2', 117, 222, 13, CYAN);
  text(g, 'FF', 117, 264, 13, CYAN);
  text(g, 'OIL P', 117, 281, 12, CYAN);
  text(g, 'OIL T', 117, 295, 12, CYAN);
  text(g, 'VIB', 117, 309, 12, CYAN);
  text(g, `FUEL  ${(s.fuelLbs / 1000).toFixed(1)}   LBS x 1000`, 117, 332, 14);

  // Landing gear lights.
  const down = s.gearPos > 0.99, moving = !down && s.gearPos > 0.01;
  text(g, 'LANDING GEAR', 340, 20, 13, CYAN);
  [['NOSE', 340, 40], ['LEFT', 296, 70], ['RIGHT', 384, 70]].forEach(([name, x, y]) => {
    g.strokeStyle = down ? GREEN : moving ? RED : GREY; g.lineWidth = 2;
    g.strokeRect((x as number) - 30, (y as number) - 11, 60, 22);
    if (down || moving) text(g, down ? String(name) : 'GEAR', x as number, y as number, 12, down ? GREEN : RED);
  });
  text(g, down ? 'DOWN' : moving ? 'IN TRANSIT' : 'UP', 340, 98, 14, down ? GREEN : moving ? AMBER : INK);

  // Flap position gauge.
  const detents = [0, 1, 2, 5, 10, 15, 25, 30, 40];
  const at = (deg: number) => {
    let i = detents.findIndex(v => v >= deg);
    if (i <= 0) return -90;
    return -90 + (i - 1 + (deg - detents[i - 1]) / (detents[i] - detents[i - 1])) * 30;
  };
  const cx = 340, cy = 200, r = 56;
  g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, r, -180 * RAD, 60 * RAD); g.stroke();
  for (const deg of detents) {
    const a = (at(deg) - 90) * RAD;
    line(g, cx + Math.cos(a) * r, cy + Math.sin(a) * r, cx + Math.cos(a) * (r + 6), cy + Math.sin(a) * (r + 6));
    text(g, deg ? String(deg) : 'UP', cx + Math.cos(a) * (r + 17), cy + Math.sin(a) * (r + 17), 11);
  }
  const needle = (at(s.flapsNorm >= 1 ? 40 : detents[Math.floor(s.flapsNorm * 8)] + (s.flapsNorm * 8 % 1) * (detents[Math.floor(s.flapsNorm * 8) + 1] - detents[Math.floor(s.flapsNorm * 8)])) - 90) * RAD;
  line(g, cx, cy, cx + Math.cos(needle) * (r - 6), cy + Math.sin(needle) * (r - 6), INK, 4);
  g.fillStyle = GREY; g.beginPath(); g.arc(cx, cy, 6, 0, 7); g.fill();
  text(g, 'FLAPS', cx, cy + 28, 13, CYAN);
  text(g, String(d.flapsDeg), cx, cy + 48, 18, GREEN);

  // Hydraulic systems A and B, each driven by its own engine, then the messages.
  const hyd = d.sys ? d.sys.snap.hyd.map(p => Math.round(p / 10) * 10) : s.engines.map(e => engineFigures(e.n1, e.n2).hydPsi);
  text(g, `HYD A ${hyd[0]}  B ${hyd[1]} PSI`, 340, 276, 12, hyd.every(p => p > 2000) ? GREEN : AMBER);
  allMessages(s, d.sys?.messages).slice(0, 4).forEach(({ text: line, level }, i) => text(g, line, 340, 292 + i * 15, 13, level === 'advisory' ? CYAN : level === 'caution' ? AMBER : RED));
}

/** The engine display's second page: electrics, fuel, hydraulics and air at a glance. */
function drawSystems(g: G, d: Panel737Data, sys: NonNullable<Panel737Data['sys']>) {
  const { snap } = sys, s = d.s;
  const sw = snap.switches;
  text(g, 'SYSTEMS', 110, 14, 14, CYAN);
  const heading = (name: string, x: number, y: number) => { text(g, name, x, y, 12, CYAN, 'left'); line(g, x, y + 9, x + 200, y + 9, GREY, 1); };
  const lamp = (ok: boolean, name: string, x: number, y: number, bad = AMBER) => text(g, name, x, y, 12, ok ? GREEN : bad, 'left');
  // Electrics.
  heading('ELEC', 12, 38);
  text(g, `BAT ${Math.round(snap.battery.pct)}%  ${snap.battery.volts.toFixed(1)}V`, 12, 58, 13, !sw.battery ? GREY : snap.battery.pct < 25 ? AMBER : INK, 'left');
  const src = (i: number) => (snap.buses.ac[i] ? (sw.gen[i] && snap.engines[i].state === 'run' && snap.engines[i].n2 >= 50 ? `GEN ${i + 1}` : sw.extPower ? 'EXT' : 'APU') : '---');
  text(g, `AC 1 ${src(0)}`, 12, 76, 13, snap.buses.ac[0] ? GREEN : AMBER, 'left');
  text(g, `AC 2 ${src(1)}`, 112, 76, 13, snap.buses.ac[1] ? GREEN : AMBER, 'left');
  text(g, `STBY ${snap.buses.standby ? 'ON' : 'OFF'}`, 12, 94, 13, snap.buses.standby ? GREEN : AMBER, 'left');
  text(g, `APU ${snap.apu.running || snap.apu.rpm > 5 ? Math.round(snap.apu.rpm) + '%' : 'OFF'}${snap.apu.rpm > 5 ? '  EGT ' + Math.round(snap.apu.egtC) : ''}`, 112, 94, 13, snap.apu.ready ? GREEN : snap.apu.rpm > 5 ? AMBER : GREY, 'left');
  // Hydraulics.
  heading('HYD', 232, 38);
  snap.hyd.forEach((psi, i) => {
    const y = 58 + i * 18;
    text(g, i ? 'B' : 'A', 232, y, 13, INK, 'left');
    g.fillStyle = '#1c1f24'; g.fillRect(250, y - 6, 120, 12);
    g.fillStyle = psi > 2500 ? GREEN : psi > 1200 ? AMBER : RED; g.fillRect(250, y - 6, 120 * Math.min(1, psi / 3000), 12);
    text(g, String(Math.round(psi / 10) * 10), 440, y, 13, psi > 2500 ? INK : AMBER, 'right');
  });
  // Fuel: the three tanks, the pumps and the crossfeed.
  heading('FUEL', 12, 124);
  const tanks = s.tanks;
  const caps = [10200, 10200, 15000];
  // Left, centre, right, as on the panel (the flight model counts left, right, centre).
  const order = [0, 2, 1] as const;
  order.forEach((tank, k) => {
    const x = 12 + k * 72, label = ['L', 'R', 'CTR'][tank];
    const h = 70, v = Math.max(0, Math.min(1, tanks[tank] / caps[tank]));
    g.strokeStyle = GREY; g.lineWidth = 1.2; g.strokeRect(x, 150, 56, h);
    g.fillStyle = '#1e5fa8'; g.fillRect(x + 1, 150 + h - v * h + 1, 54, v * h - 1);
    text(g, label, x + 28, 143, 12, CYAN);
    text(g, (tanks[tank] / 1000).toFixed(1), x + 28, 150 + h / 2, 14, INK);
  });
  text(g, 'x1000 LBS', 12, 232, 11, CYAN, 'left');
  const pumps = snap.fuel.pumps;
  const names = ['L FWD', 'L AFT', 'R FWD', 'R AFT', 'CTR L', 'CTR R'];
  names.forEach((n, i) => {
    const x = 232 + (i % 2) * 100, y = 142 + Math.floor(i / 2) * 18;
    text(g, `${n} ${pumps[i] ? 'ON' : sw.pumps[i] ? 'LOW' : 'OFF'}`, x, y, 12, pumps[i] ? GREEN : sw.pumps[i] ? AMBER : GREY, 'left');
  });
  text(g, `X-FEED ${sw.crossfeed ? 'OPEN' : 'CLOSED'}`, 232, 198, 12, sw.crossfeed ? AMBER : INK, 'left');
  text(g, `FEED  ENG 1 ${snap.fuel.fed[0] ? 'OK' : '--'}   ENG 2 ${snap.fuel.fed[1] ? 'OK' : '--'}`, 232, 216, 12, snap.fuel.fed.every(Boolean) ? GREEN : AMBER, 'left');
  // Air.
  heading('AIR', 12, 252);
  text(g, `DUCT L ${Math.round(snap.bleed.duct[0])}  R ${Math.round(snap.bleed.duct[1])} PSI`, 12, 272, 13, INK, 'left');
  lamp(snap.bleed.packs[0], 'PACK 1', 12, 290);
  lamp(snap.bleed.packs[1], 'PACK 2', 80, 290);
  text(g, `APU BLD ${snap.bleed.apu ? 'ON' : 'OFF'}`, 140, 290, 12, snap.bleed.apu ? GREEN : GREY, 'left');
  heading('CABIN', 232, 252);
  text(g, `ALT ${Math.round(snap.cab.altFt / 10) * 10} FT`, 232, 272, 13, snap.cab.altFt >= 10000 ? RED : GREEN, 'left');
  text(g, `DIFF ${snap.cab.diffPsi.toFixed(1)} PSI`, 232, 290, 13, INK, 'left');
  text(g, `RATE ${Math.round(snap.cab.rateFpm / 50) * 50} FPM`, 340, 290, 13, INK, 'left');
  allMessages(s, sys.messages).slice(0, 3).forEach(({ text: line, level }, i) => text(g, line, 12, 316 + i * 14, 12, level === 'advisory' ? CYAN : level === 'caution' ? AMBER : RED, 'left'));
}

/** Lays the displays side by side on one canvas, as many as it has room for. */
export function drawPanel737(g: G, d: Panel737Data) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#050607';
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  // With no power on the transfer buses the three large displays are dark.
  const lit = !d.sys || d.sys.snap.power.main;
  [drawPfd, drawNd, drawEngines].forEach((draw, i) => {
    if (!lit || (i + 1) * SCREEN_W * SHARP > g.canvas.width) return;
    g.setTransform(SHARP, 0, 0, SHARP, i * SCREEN_W * SHARP, 0);
    g.save(); draw(g, d); g.restore();
  });
  // The standby instrument is painted to the right of the three large displays, when there is room.
  if (g.canvas.width >= (3 * SCREEN_W + STANDBY_W) * SHARP && (!d.sys || d.sys.snap.power.standby)) {
    g.setTransform(SHARP, 0, 0, SHARP, 3 * SCREEN_W * SHARP, 0);
    g.save(); drawStandby(g, d); g.restore();
  }
}

/** The small standby instrument: attitude, speed and height, for when the large displays fail. */
function drawStandby(g: G, d: Panel737Data) {
  const { s, setting } = d;
  const mid = STANDBY_H / 2, cx = 106, ppd = 3.6;
  g.save();
  g.beginPath(); g.rect(0, 0, STANDBY_W, STANDBY_H); g.clip();
  g.save();
  g.translate(cx, mid); g.rotate(-s.roll * RAD); g.translate(0, s.pitch * ppd);
  g.fillStyle = '#1f6cc4'; g.fillRect(-400, -600, 800, 600);
  g.fillStyle = '#8c5a24'; g.fillRect(-400, 0, 800, 600);
  line(g, -300, 0, 300, 0, INK, 1.6);
  for (let p = -80; p <= 80; p += 5) {
    if (!p || Math.abs(p - s.pitch) > 17) continue;
    const half = p % 10 ? 10 : 24;
    line(g, -half, -p * ppd, half, -p * ppd);
    if (p % 10 === 0) text(g, String(Math.abs(p)), half + 9, -p * ppd, 10);
  }
  g.restore();
  g.save(); g.translate(cx, mid);
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const sin = Math.sin(a * RAD), cos = -Math.cos(a * RAD), out = a % 30 ? 90 : 95;
    line(g, sin * 84, cos * 84, sin * out, cos * out);
  }
  g.rotate(-s.roll * RAD);
  shape(g, [[0, -83], [-6, -73], [6, -73]], INK);
  g.restore();
  for (const side of [-1, 1]) line(g, cx + side * 46, mid, cx + side * 18, mid, '#ffd21a', 4);
  shape(g, [[cx - 3, mid - 3], [cx + 3, mid - 3], [cx + 3, mid + 3], [cx - 3, mid + 3]], '#ffd21a');

  g.fillStyle = '#000000a0';
  g.fillRect(0, 26, 44, STANDBY_H - 52);
  g.fillRect(STANDBY_W - 56, 26, 56, STANDBY_H - 52);
  const ias = Math.max(30, s.ias);
  for (let v = Math.ceil((ias - 45) / 20) * 20; v <= ias + 45; v += 20) {
    if (v >= 40) text(g, String(v), 22, mid - (v - ias) * 2, 13);
  }
  for (let v = Math.ceil((d.altFt - 450) / 200) * 200; v <= d.altFt + 450; v += 200) text(g, String(v), STANDBY_W - 28, mid - (v - d.altFt) * 0.2, 11);
  const box = (x: number, width: number, value: number) => {
    shape(g, [[x, mid - 12], [x + width, mid - 12], [x + width, mid + 12], [x, mid + 12]], '#000', INK);
    text(g, String(Math.round(value)), x + width / 2, mid + 1, 16);
  };
  box(2, 42, ias);
  box(STANDBY_W - 58, 56, Math.round(d.altFt / 20) * 20);
  g.fillStyle = '#000';
  g.fillRect(0, STANDBY_H - 24, STANDBY_W, 24);
  g.fillRect(0, 0, STANDBY_W, 22);
  text(g, setting === 29.92 ? 'STD' : `${setting.toFixed(2)} IN`, cx, STANDBY_H - 12, 14, GREEN);
  text(g, `.${String(Math.round(s.mach * 1000)).padStart(3, '0')}`, 24, STANDBY_H - 12, 13);
  g.restore();
}
