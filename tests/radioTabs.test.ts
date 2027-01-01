import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRadioTabs } from '../src/ui/radioTabs';

/** The few parts of an element that the tabs use. */
function fake() {
  const classes = new Set<string>(), listeners = new Map<string, (() => void)[]>();
  const el = {
    id: '', type: '', textContent: '', onclick: null as null | (() => void), hover: false, focus: false,
    classList: { toggle: (name: string, on?: boolean) => { if (on ?? !classes.has(name)) classes.add(name); else classes.delete(name); }, contains: (name: string) => classes.has(name) },
    setAttribute: () => undefined, append: () => undefined, prepend: () => undefined, closest: () => null,
    addEventListener: (type: string, fn: () => void) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    matches: () => el.hover || el.focus,
    fire: (type: string) => listeners.get(type)?.forEach(fn => fn()),
  };
  return el;
}

describe('the radios column tabs', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('document', { createElement: () => fake() }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const build = (foldAfterMs: number, mayFold = () => true) => {
    const footer = fake(), pages = ['AP', 'NAV 1'].map(name => ({ name, element: fake() }));
    const tabs = createRadioTabs(footer as unknown as HTMLElement, pages as never, -1, foldAfterMs, mayFold);
    return { footer, pages, tabs };
  };

  it('folds an open page after the time given once the pointer has left', () => {
    const { footer, pages, tabs } = build(10000);
    tabs.select(1);
    expect(pages[1].element.classList.contains('tab-on')).toBe(true);
    vi.advanceTimersByTime(9000);
    expect(footer.classList.contains('folded')).toBe(false);
    vi.advanceTimersByTime(1500);
    expect(footer.classList.contains('folded')).toBe(true);
    expect(pages[1].element.classList.contains('tab-on')).toBe(false);
  });

  it('waits while the pointer is over the column or a field in it has the focus', () => {
    const { footer, tabs } = build(10000);
    tabs.select(0);
    footer.hover = true;
    vi.advanceTimersByTime(30000);
    expect(footer.classList.contains('folded')).toBe(false);
    footer.hover = false;
    footer.fire('pointerleave');
    vi.advanceTimersByTime(10500);
    expect(footer.classList.contains('folded')).toBe(true);
  });

  it('does not fold where it may not (other views, radios=all), and never when no time is given', () => {
    const a = build(10000, () => false);
    a.tabs.select(1);
    vi.advanceTimersByTime(60000);
    expect(a.footer.classList.contains('folded')).toBe(false);
    const b = build(0);
    b.tabs.select(1);
    vi.advanceTimersByTime(60000);
    expect(b.footer.classList.contains('folded')).toBe(false);
  });
});
