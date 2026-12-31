import type { Switches, Systems737 } from '../sim/systems737';
import { eicas } from './panel737';

/**
 * The 737's systems on the page: the overhead and pedestal switches that matter for starting, as buttons, for
 * any view and for phones. It opens from the Radios column (button "Systems"). The ordinary start leaves
 * everything on; the cold and dark start needs the battery, the APU and the start switches, or the Autostart
 * button, which does it all. A line at the top says what to do next.
 */
type Row = { label: string; title?: string; get: (s: Switches) => boolean; set: (s: Systems737, on: boolean) => void; action?: (s: Systems737) => void };

const pair = <K extends 'gen' | 'bleed' | 'pack' | 'lever' | 'hydEng' | 'hydElec'>(name: K, i: number) => (s: Switches) => s[name][i];
const put = <K extends 'gen' | 'bleed' | 'pack' | 'lever' | 'hydEng' | 'hydElec'>(name: K, i: number) => (sys: Systems737, on: boolean) => sys.setAt(name, i, on);

const GROUPS: { name: string; rows: Row[] }[] = [
  { name: 'Electrics', rows: [
    { label: 'Battery', get: s => s.battery, set: (sys, on) => sys.set('battery', on) },
    { label: 'Ground power', title: 'Ground power cart, on the ground with the engines stopped', get: s => s.extPower, set: (sys, on) => sys.set('extPower', on) },
    { label: 'Generator 1', get: pair('gen', 0), set: put('gen', 0) },
    { label: 'Generator 2', get: pair('gen', 1), set: put('gen', 1) },
  ] },
  { name: 'APU', rows: [
    { label: 'APU start', title: 'Master on, then start: takes about half a minute', get: s => s.apu, set: (sys, on) => (on ? sys.apuStart() : sys.set('apu', false)) },
    { label: 'APU generator', get: s => s.apuGen, set: (sys, on) => sys.set('apuGen', on) },
    { label: 'APU bleed', get: s => s.apuBleed, set: (sys, on) => sys.set('apuBleed', on) },
  ] },
  { name: 'Engines', rows: [
    { label: 'Start 2 (GRD)', title: 'Starter on engine 2: needs bleed air. Raise the fuel lever at about 25% N2', get: s => s.start[1], set: (sys, on) => (on ? sys.startEngine(1) : sys.setAt('start', 1, false)) },
    { label: 'Start 1 (GRD)', get: s => s.start[0], set: (sys, on) => (on ? sys.startEngine(0) : sys.setAt('start', 0, false)) },
    { label: 'Fuel lever 2', title: 'Idle (on) or cutoff', get: pair('lever', 1), set: put('lever', 1) },
    { label: 'Fuel lever 1', get: pair('lever', 0), set: put('lever', 0) },
  ] },
  { name: 'Fuel', rows: [
    { label: 'Pumps left', get: s => s.pumps[0] && s.pumps[1], set: (sys, on) => { sys.setAt('pumps', 0, on); sys.setAt('pumps', 1, on); } },
    { label: 'Pumps right', get: s => s.pumps[2] && s.pumps[3], set: (sys, on) => { sys.setAt('pumps', 2, on); sys.setAt('pumps', 3, on); } },
    { label: 'Pumps centre', get: s => s.pumps[4] && s.pumps[5], set: (sys, on) => { sys.setAt('pumps', 4, on); sys.setAt('pumps', 5, on); } },
    { label: 'Crossfeed', get: s => s.crossfeed, set: (sys, on) => sys.set('crossfeed', on) },
  ] },
  { name: 'Hydraulics', rows: [
    { label: 'Engine pump 1', get: pair('hydEng', 0), set: put('hydEng', 0) },
    { label: 'Engine pump 2', get: pair('hydEng', 1), set: put('hydEng', 1) },
    { label: 'Electric pump 1', get: pair('hydElec', 0), set: put('hydElec', 0) },
    { label: 'Electric pump 2', get: pair('hydElec', 1), set: put('hydElec', 1) },
  ] },
  { name: 'Air', rows: [
    { label: 'Bleed 1', get: pair('bleed', 0), set: put('bleed', 0) },
    { label: 'Bleed 2', get: pair('bleed', 1), set: put('bleed', 1) },
    { label: 'Pack 1', get: pair('pack', 0), set: put('pack', 0) },
    { label: 'Pack 2', get: pair('pack', 1), set: put('pack', 1) },
  ] },
];

export function createSystemsPanel(systems: () => Systems737, hooks: { cold: () => boolean; setCold: (on: boolean) => void }) {
  const box = document.createElement('section');
  box.id = 'systems';
  box.hidden = true;
  box.setAttribute('aria-label', 'Aircraft systems');
  box.innerHTML = `<header><b>Systems</b>
      <button class="auto" title="Does the whole start: battery, APU, both engines, generators and packs">Autostart</button>
      <button class="down" title="Fuel levers to cutoff and the APU off">Shut down</button>
      <button class="page" title="The engine display shows the engines, or the systems" aria-pressed="false">Display: systems</button>
      <button class="close" aria-label="Close systems">✕</button></header>
    <p class="hint" aria-live="polite"></p>
    <p class="read"></p>
    <div class="groups">${GROUPS.map((g, gi) => `<fieldset><legend>${g.name}</legend>${g.rows.map((r, ri) =>
      `<button data-row="${gi}:${ri}" title="${r.title ?? ''}" aria-pressed="false">${r.label}</button>`).join('')}</fieldset>`).join('')}</div>
    <label class="cold" title="Applies when the 737 is next restarted on the ground"><input type="checkbox"> Cold and dark at the next restart</label>`;
  document.body.append(box);

  const hint = box.querySelector<HTMLElement>('.hint')!, read = box.querySelector<HTMLElement>('.read')!;
  const cold = box.querySelector<HTMLInputElement>('.cold input')!;
  const rows = new Map<string, Row>(GROUPS.flatMap((g, gi) => g.rows.map((r, ri) => [`${gi}:${ri}`, r] as [string, Row])));
  const buttons = [...box.querySelectorAll<HTMLButtonElement>('[data-row]')];
  box.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-row]');
    if (!b) return;
    const row = rows.get(b.dataset.row!)!, on = !row.get(systems().switches);
    row.set(systems(), on);
    update();
  });
  box.querySelector<HTMLButtonElement>('.auto')!.onclick = () => { systems().autostart(); update(); };
  box.querySelector<HTMLButtonElement>('.down')!.onclick = () => { systems().shutdown(); update(); };
  const page = box.querySelector<HTMLButtonElement>('.page')!;
  page.onclick = () => { eicas.page = eicas.page === 'eng' ? 'sys' : 'eng'; update(); };
  box.querySelector<HTMLButtonElement>('.close')!.onclick = () => (box.hidden = true);
  cold.onchange = () => hooks.setCold(cold.checked);

  let shown = '';
  /** Refreshes the buttons and the readout when something has changed. */
  function update() {
    if (box.hidden) return;
    const sys = systems(), sw = sys.switches, st = sys.state();
    const text = JSON.stringify([sw, st.engines.map(e => [e.state, Math.round(e.n2)]), Math.round(st.apu.rpm), st.autostart, eicas.page, Math.round(st.battery.pct), sys.nextStep(), st.buses.ac]);
    if (text === shown) return;
    shown = text;
    buttons.forEach(b => b.setAttribute('aria-pressed', String(rows.get(b.dataset.row!)!.get(sw))));
    page.setAttribute('aria-pressed', String(eicas.page === 'sys'));
    page.textContent = eicas.page === 'sys' ? 'Display: engines' : 'Display: systems';
    const word = (i: number) => ({ off: 'stopped', crank: 'cranking', start: 'starting', run: 'running', down: 'running down' }[st.engines[i].state]);
    hint.textContent = st.autostart ? 'Autostart is under way…' : sys.nextStep() || 'Both engines are running.';
    read.textContent = `Battery ${Math.round(st.battery.pct)}% · AC ${st.buses.ac[0] ? '1' : '-'}${st.buses.ac[1] ? '2' : '-'} · APU ${Math.round(st.apu.rpm)}% · ENG 1 ${word(0)} (N2 ${Math.round(st.engines[0].n2)}) · ENG 2 ${word(1)} (N2 ${Math.round(st.engines[1].n2)})`;
    cold.checked = hooks.cold();
  }

  return {
    box, update,
    open() { box.hidden = false; shown = ''; cold.checked = hooks.cold(); update(); },
    toggle() { if (box.hidden) this.open(); else box.hidden = true; },
    get isOpen() { return !box.hidden; },
  };
}
