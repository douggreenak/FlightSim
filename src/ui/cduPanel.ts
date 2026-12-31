import type { Cdu } from './cdu';
import { paintCdu } from './cduDraw';
import { CDU_COLUMNS, CDU_KEYS, CDU_ROWS, keyFromEvent } from './cduKeys';

/**
 * A control display unit on the page: its screen and keys, for any view and for phones (the
 * keys in the cockpit are small). It opens from the Radios column, or by clicking a unit's screen
 * in the 737 cockpit. Typing on a computer keyboard works while the box under the screen has focus.
 */
export function createCduPanel(units: Cdu[]) {
  const box = document.createElement('section');
  box.id = 'cdu';
  box.hidden = true;
  box.setAttribute('aria-label', 'Control display unit');
  const lsk = (side: string) => `<div class="lsk">${[1, 2, 3, 4, 5, 6].map(n => `<button data-cdu="${side}${n}" aria-label="Line select ${side}${n}">${side === 'L' ? '◀' : '▶'}</button>`).join('')}</div>`;
  box.innerHTML = `<header><b>CDU</b> ${units.map((_, i) => `<button class="pick" data-unit="${i}" aria-pressed="false">${i + 1}</button>`).join('')}
      <input class="kb" aria-label="CDU keyboard: type here to use your keyboard" placeholder="keyboard" autocomplete="off" size="8">
      <button class="close" aria-label="Close CDU">✕</button></header>
    <div class="body">${lsk('L')}<canvas width="360" height="308"></canvas>${lsk('R')}</div>
    <div class="keys" style="grid-template-columns:repeat(${CDU_COLUMNS},1fr);grid-template-rows:repeat(${CDU_ROWS},auto)">${CDU_KEYS.map(k =>
      `<button data-cdu="${k.key}" class="${k.mode ? 'mode' : ''}" style="grid-column:${k.col + 1};grid-row:${k.row + 1}">${k.label}</button>`).join('')}</div>`;
  document.body.append(box);

  const canvas = box.querySelector('canvas')!, g = canvas.getContext('2d')!;
  const kb = box.querySelector<HTMLInputElement>('.kb')!;
  let current = 0, shown = '';
  const picks = [...box.querySelectorAll<HTMLButtonElement>('.pick')];

  const select = (i: number) => {
    current = i;
    picks.forEach((p, k) => p.setAttribute('aria-pressed', String(k === i)));
    shown = '';
    update();
  };
  picks.forEach((p, i) => (p.onclick = () => select(i)));
  box.addEventListener('click', e => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('[data-cdu]')?.dataset.cdu;
    if (key) {
      units[current].press(key);
      update();
    }
  });
  canvas.onclick = () => kb.focus();
  kb.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') return kb.blur();
    const key = keyFromEvent(e.key);
    if (!key) return;
    e.preventDefault();
    units[current].press(key);
    update();
  });
  box.querySelector<HTMLButtonElement>('.close')!.onclick = () => (box.hidden = true);

  /** Redraws the screen when it has changed. */
  function update() {
    if (box.hidden) return;
    const s = units[current].screen();
    const text = JSON.stringify(s);
    if (text === shown) return;
    shown = text;
    paintCdu(g, canvas.width, canvas.height, s);
    box.querySelector('[data-cdu="EXEC"]')!.classList.toggle('lit', s.exec);
  }
  select(0);

  return {
    box, update,
    open(unit = current) {
      box.hidden = false;
      select(unit);
    },
    toggle() {
      if (box.hidden) this.open();
      else box.hidden = true;
    },
    get isOpen() { return !box.hidden; },
  };
}
