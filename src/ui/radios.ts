import { bearing3, distanceNm, wrap360 } from '../nav/geo';
import { morseText } from '../nav/morse';
import { readDme, receives, type Navaid, type Position } from '../nav/vor';
import { createIdent } from './audio';
import { hearsNdb, isNdb } from '../nav/adf';

/** The DME's window: miles to run, groundspeed and minutes to the station, from the first receiver. */
export function dmeFigures({ id, nm, kts }: { id: string; nm: number; kts: number | null }): string {
  if (!id) return '--.-  ---  --';
  const minutes = kts !== null && kts > 30 ? Math.min(99, Math.round((nm / kts) * 60)) : null;
  return `${nm.toFixed(1)}  ${kts === null ? '---' : Math.round(kts)}  ${minutes ?? '--'}`;
}

/** The station a frequency picks up: frequencies are shared far apart, so the nearest one. */
export function stationOn(navaids: Navaid[], freq: number, at: { lat: number; lon: number } | null): Navaid | undefined {
  const far = (n: Navaid) => (at ? distanceNm(at, n) : 0);
  return navaids.filter(n => n.freq !== null && Math.abs(n.freq - freq) < 0.001 && !n.type.startsWith('NDB')).sort((a, b) => far(a) - far(b))[0];
}

export interface Radio { freq: number; standby: number; obs: number; mystery: boolean }

/** The two NAV receivers: tuning, OBS, identifier audio and DME. */
export function createRadios(container: HTMLElement, navaids: Navaid[]) {
  let here: Position | null = null;
  const station = (freq: number) => stationOn(navaids, freq, here);
  const identAudio = createIdent();
  let listening: number | null = null;

  const units = [0, 1].map(i => {
    const radio: Radio = { freq: 108.6, standby: 115.8, obs: 0, mystery: false };
    const box = document.createElement('div');
    box.className = 'radio';
    const n = i + 1;
    box.innerHTML = `<div><b>NAV ${n}</b> <input class="freq" aria-label="NAV ${n} frequency" type="number" step="0.05" min="108" max="117.95">
        <button class="swap" title="Swap with standby">⇄</button> <input class="standby" aria-label="NAV ${n} standby" type="number" step="0.05" min="108" max="117.95"></div>
      <div>OBS <button data-d="-10">«</button><button data-d="-1">‹</button>
        <input class="obs" aria-label="OBS ${n}" type="number" min="0" max="360">
        <button data-d="1">›</button><button data-d="10">»</button> <button class="ident" aria-pressed="false">Ident</button></div>
      <div class="dme"></div>
      <details><summary></summary><div class="notes"></div></details>`;
    container.append(box);
    const q = <T extends HTMLElement>(s: string) => box.querySelector(s) as T;
    const freq = q<HTMLInputElement>('.freq'), standby = q<HTMLInputElement>('.standby'), obs = q<HTMLInputElement>('.obs');
    const unit = {
      radio, box, dme: q('.dme'), summary: q('summary'), notes: q('.notes'), details: q('details'), ident: q<HTMLButtonElement>('.ident'),
      /** Distance history for DME groundspeed. */
      sample: { nm: 0, seconds: 0, kts: null as number | null, id: '' },
      shown: '',
      /** The station whose identifier has been listened to. */
      heard: '',
      show() {
        freq.value = radio.freq.toFixed(2);
        standby.value = radio.standby.toFixed(2);
        obs.value = bearing3(radio.obs);
        freq.type = radio.mystery ? 'password' : 'number';
        standby.disabled = q<HTMLButtonElement>('.swap').disabled = radio.mystery;
        standby.type = radio.mystery ? 'password' : 'number';
        freq.disabled = radio.mystery;
      },
      turn(delta: number) {
        radio.obs = wrap360(radio.obs + delta);
        obs.value = bearing3(radio.obs);
      },
      /** Turns the standby frequency, in whole megahertz or in 50 kHz steps, within the VOR band. */
      tune(step: number, whole: boolean) {
        const mhz = Math.floor(radio.standby), khz = Math.round((radio.standby - mhz) * 20);
        const [m, k] = whole ? [108 + ((mhz - 108 + step + 10) % 10), khz] : [mhz, (khz + step + 20) % 20];
        radio.standby = m + k / 20;
        unit.show();
      },
      swap() {
        q<HTMLButtonElement>('.swap').click();
      },
    };
    freq.oninput = () => (radio.freq = +freq.value);
    // On leaving a box, what was typed is brought to something the radio can show.
    const channel = (v: number) => Math.round(Math.max(108, Math.min(117.95, v || 108)) * 20) / 20;
    for (const [box, key] of [[freq, 'freq'], [standby, 'standby']] as const) box.addEventListener('change', () => { radio[key] = channel(+box.value); unit.show(); });
    obs.addEventListener('change', () => unit.show());
    standby.oninput = () => (radio.standby = +standby.value);
    obs.oninput = () => (radio.obs = wrap360(+obs.value || 0));
    q('.swap').onclick = () => {
      [radio.freq, radio.standby] = [radio.standby, radio.freq];
      unit.show();
    };
    box.querySelectorAll<HTMLButtonElement>('button[data-d]').forEach(b => (b.onclick = () => unit.turn(Number(b.dataset.d))));
    unit.ident.onclick = () => {
      listening = listening === i ? null : i;
      adf.listen = false;
      adfIdent.setAttribute('aria-pressed', 'false');
      units.forEach((u, k) => u.ident.setAttribute('aria-pressed', String(k === listening)));
    };
    unit.show();
    return unit;
  });

  // The ADF receiver, tuned in kilohertz.
  const adf = { freq: 257, listen: false };
  const adfBox = document.createElement('div');
  adfBox.className = 'radio';
  adfBox.innerHTML = `<b>ADF</b> <input aria-label="ADF frequency" type="number" step="1" min="190" max="535" value="${adf.freq}">
    <button class="ident" aria-pressed="false">Ident</button> <span></span>`;
  // NAV 2 and the ADF are folded into one line until wanted, so the whole stack fits a laptop screen.
  const more = document.createElement('details');
  more.className = 'more';
  more.innerHTML = '<summary></summary>';
  container.append(more);
  more.append(units[1].box, adfBox);
  const moreSummary = more.querySelector('summary')!;
  const adfIdent = adfBox.querySelector('button')!;
  const ndb = () => navaids.find(n => isNdb(n) && n.freq === adf.freq);
  const adfInput = adfBox.querySelector('input')!;
  adfInput.oninput = () => (adf.freq = +adfInput.value);
  adfInput.onchange = () => { adf.freq = Math.round(Math.max(190, Math.min(535, +adfInput.value || 190))); adfInput.value = String(adf.freq); };
  adfIdent.onclick = () => {
    adf.listen = !adf.listen;
    listening = null;
    units.forEach(u => u.ident.setAttribute('aria-pressed', 'false'));
    adfIdent.setAttribute('aria-pressed', String(adf.listen));
    adfIdent.blur();
  };

  return {
    units,
    adfBox,
    ndb,
    /** Opens or folds the box holding NAV 2 and the ADF. */
    showSecond(open: boolean) {
      more.open = open;
    },
    /** What the receivers' windows show: each frequency in use and standing by. */
    windows: () => ({
      nav: units.map(u => (u.radio.mystery ? ['---.--', '---.--'] : [u.radio.freq.toFixed(2), u.radio.standby.toFixed(2)])),
      adf: String(adf.freq).padStart(4, '0'),
      dme: dmeFigures(units[0].sample),
    }),
    tuned: () => units.map(u => ({ station: station(u.radio.freq), obs: u.radio.obs, mystery: u.radio.mystery })),
    set(index: number, values: Partial<Radio>) {
      Object.assign(units[index].radio, { mystery: false }, values);
      units[index].show();
    },
    /** Forget DME history after the aircraft is moved. */
    reset() {
      for (const u of units) u.sample.id = '';
    },
    /** dt is simulated time, so DME groundspeed stays right and pauses with the sim. */
    update(pos: Position, dt: number) {
      here = pos;
      let ident = '';
      units.forEach((u, i) => {
        const s = station(u.radio.freq);
        const dme = readDme(s, pos);
        const sample = u.sample;
        if (dme === null || s!.id !== sample.id) {
          Object.assign(sample, { nm: dme ?? 0, seconds: 0, kts: null, id: dme === null ? '' : s!.id });
        } else if ((sample.seconds += dt) >= 2) {
          sample.kts = (Math.abs(dme - sample.nm) / sample.seconds) * 3600;
          sample.nm = dme;
          sample.seconds = 0;
        }
        let text = dme === null ? 'DME --.- NM' : `DME ${dme.toFixed(1)} NM`;
        if (dme !== null && sample.kts !== null) {
          text += ` · ${Math.round(sample.kts)} kt`;
          if (sample.kts > 30) text += ` · ${Math.round((dme / sample.kts) * 60)} min`;
        }
        u.dme.textContent = text;

        u.details.hidden = u.radio.mystery || !s;
        // As in an aircraft, a frequency is only a number until its identifier has been heard.
        if (listening === i && s && receives(s, pos)) u.heard = s.id;
        const known = !!s && u.heard === s.id;
        const key = u.radio.mystery ? '' : `${s?.id ?? ''} ${known}`;
        if (key !== u.shown) {
          u.shown = key;
          u.summary.textContent = !s ? '' : known ? `${s.id} ${s.name} ${morseText(s.id.replace('-', ''))}` : 'Press Ident to identify';
          u.notes.textContent = !s || !known ? '' : s.ils
            ? `Localizer front course ${Math.round((s.ils.course - (s.declination ?? 0) + 360) % 360)}°${s.ils.glide ? `, ${s.ils.glide.angle}° glide slope` : ''}. Behind the antenna it also has a back course: reversed needle, no glide slope, and the autopilot will not capture it.`
            : [`Aligned to ${s.declination}° (${s.declinationYear}).`, ...s.remarks].join(' · ');
        }
        if (listening === i && s && receives(s, pos)) ident = s.id.replace('-', '');
      });
      const text = `NAV 2 ${units[1].radio.mystery ? '---.--' : units[1].radio.freq.toFixed(2)} · ADF ${adf.freq}`;
      if (moreSummary.textContent !== text) moreSummary.textContent = text;
      const beacon = ndb();
      adfBox.querySelector('span')!.textContent = beacon ? beacon.id : 'no station';
      if (adf.listen && beacon && hearsNdb(beacon, pos)) ident = beacon.id;
      identAudio(ident);
    },
  };
}
