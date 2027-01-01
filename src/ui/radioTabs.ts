/**
 * On a phone held upright the autopilot and every radio cannot be shown at once, so one is shown at a time:
 * a row of tabs picks it. Wider screens never show the row (the style sheet hides it) and see everything.
 */
export interface TabPage { name: string; element: HTMLElement }

/**
 * `foldAfterMs` (with `mayFold`): an open page folds back to the row of tabs that long after the pointer and the keyboard have left the column, so that
 * a page left open does not stay over the cockpit's own radios (in the Cessna they are under the column's lower half).
 */
export function createRadioTabs(footer: HTMLElement, pages: TabPage[], first = 1, foldAfterMs = 0, mayFold: () => boolean = () => true): { select: (index: number) => void; bar: HTMLElement } {
  let current = -1;
  let fold: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(fold);
    if (!(foldAfterMs > 0) || current < 0) return;
    fold = setTimeout(() => {
      // Still in use (the pointer is over it, or a field in it has the focus): wait again.
      if (footer.matches(':hover, :focus-within')) { settle(); return; }
      if (mayFold() && current >= 0) select(-1);
    }, foldAfterMs);
  };
  if (foldAfterMs > 0) for (const type of ['pointerleave', 'focusout', 'pointerenter', 'focusin', 'keydown', 'wheel']) footer.addEventListener(type, settle);
  const bar = document.createElement('div');
  bar.id = 'radioTabs';
  bar.setAttribute('role', 'tablist');
  const buttons = pages.map((page, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = page.name;
    b.setAttribute('role', 'tab');
    b.onclick = () => {
      // The open tab again puts the page away, leaving only the row of tabs.
      if (current === i) { select(-1); return; }
      select(i);
      // The GPS is folded away on a wide screen; a tab of its own is for opening it.
      if (page.element instanceof HTMLDetailsElement) page.element.open = true;
    };
    bar.append(b);
    return b;
  });
  function select(index: number) {
    current = index;
    settle();
    footer.classList.toggle('folded', index < 0);
    pages.forEach((page, i) => {
      page.element.classList.toggle('tab-on', i === index);
      // NAV 2 and the ADF sit in a fold on a wide screen; the tab is what opens it.
      if (i === index) { const fold = page.element.closest('details.more'); if (fold) (fold as HTMLDetailsElement).open = true; }
      buttons[i].setAttribute('aria-selected', String(i === index));
    });
  }
  footer.prepend(bar);
  select(Math.min(first, pages.length - 1));
  return { select, bar };
}
