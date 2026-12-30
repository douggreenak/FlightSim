import { wrap360 } from '../nav/geo';
import { morseText } from '../nav/morse';
import { readDme, receives, type Navaid, type Position } from '../nav/vor';
import { createIdent } from './audio';

export interface Radio { freq: number; standby: number; obs: number; mystery: boolean }

/** The two NAV receivers: tuning, OBS, identifier audio and DME. */
export function createRadios(container: HTMLElement, navaids: Navaid[]) {
  const station = (freq: number) => navaids.find(n => n.freq !== null && Math.abs(n.freq - freq) < 0.001 && !n.type.startsWith('NDB'));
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
        <input class="obs" aria-label="OBS ${n}" type="number" min="0" max="359">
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
      show() {
        freq.value = radio.freq.toFixed(2);
        standby.value = radio.standby.toFixed(2);
        obs.value = String(radio.obs);
        freq.type = radio.mystery ? 'password' : 'number';
        standby.disabled = q<HTMLButtonElement>('.swap').disabled = radio.mystery;
        standby.type = radio.mystery ? 'password' : 'number';
        freq.disabled = radio.mystery;
      },
      turn(delta: number) {
        radio.obs = wrap360(radio.obs + delta);
        obs.value = String(radio.obs);
      },
    };
    freq.oninput = () => (radio.freq = +freq.value);
    standby.oninput = () => (radio.standby = +standby.value);
    obs.oninput = () => (radio.obs = wrap360(+obs.value || 0));
    q('.swap').onclick = () => {
      [radio.freq, radio.standby] = [radio.standby, radio.freq];
      unit.show();
    };
    box.querySelectorAll<HTMLButtonElement>('button[data-d]').forEach(b => (b.onclick = () => unit.turn(Number(b.dataset.d))));
    unit.ident.onclick = () => {
      listening = listening === i ? null : i;
      units.forEach((u, k) => u.ident.setAttribute('aria-pressed', String(k === listening)));
    };
    unit.show();
    return unit;
  });

  return {
    units,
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
        const key = u.radio.mystery ? '' : s?.id ?? '';
        if (key !== u.shown) {
          u.shown = key;
          u.summary.textContent = s ? `${s.id} ${s.name} ${morseText(s.id)}` : '';
          u.notes.textContent = s ? [`Aligned to ${s.declination}° (${s.declinationYear}).`, ...s.remarks].join(' · ') : '';
        }
        if (listening === i && s && receives(s, pos)) ident = s.id;
      });
      identAudio(ident);
    },
  };
}
