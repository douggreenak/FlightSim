import { describeCard, gpuTip, platformOf, TIP_KEY, type CardFacts } from '../gpu';
import { screenLong, webgpuCard } from './device';

/**
 * Settings' graphics-card line and its tip. The line always shows the chip the running picture uses. The tip opens by
 * itself only when that chip looks integrated on a machine that may have a second, stronger card (and was not closed
 * before); "Wrong card?" opens it on purpose.
 */
export function createGpuPanel(renderer: string | null, cores: number | null) {
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const name = $('gpuName'), tip = $('gpuTip'), wrong = $<HTMLButtonElement>('gpuWrong');
  let dismissed = false, hushed = false, asked = false, webgpu: string | null = null;
  try { dismissed = localStorage.getItem(TIP_KEY) === '1'; } catch { /* storage disabled */ }
  const facts = (): CardFacts => ({ renderer, cores, screenLong: screenLong(), webgpu, platform: platformOf(navigator.userAgent), dismissed: dismissed || hushed, asked });
  const show = () => {
    name.textContent = describeCard(renderer);
    const t = gpuTip(facts());
    tip.hidden = !t;
    wrong.setAttribute('aria-expanded', String(asked));
    document.body.dataset.gpuTip = t ? '1' : '0';
    if (!t) return;
    $('gpuHead').textContent = t.headline;
    $('gpuWhy').textContent = t.why;
    const list = $('gpuSteps');
    list.replaceChildren(...t.steps.map(step => Object.assign(document.createElement('li'), { textContent: step })));
  };
  // The button opens the tip, or closes it for this visit when it is already showing (the closing for good is "Got it").
  wrong.onclick = () => { if (tip.hidden) { asked = true; hushed = false; } else { asked = false; hushed = true; } show(); };
  $('gpuDone').onclick = () => {
    dismissed = true; asked = false;
    try { localStorage.setItem(TIP_KEY, '1'); } catch { /* storage disabled */ }
    show();
  };
  show();
  // Whether WebGPU knows of a stronger card arrives later; it only sharpens the tip.
  void webgpuCard().then(n => { webgpu = n; show(); });
  return { setRenderer(next: string | null) { renderer = next; show(); } };
}
