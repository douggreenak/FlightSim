import type { Controls } from '../sim/fdm';

/** Where the small control indicator draws each control: percentages of its box (stick and rudder), of the bar's height (power). */
export function indicatorPose(c: Pick<Controls, 'aileron' | 'elevator' | 'rudder' | 'throttle'>) {
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return {
    // Stick back (negative elevator, the nose rising) is toward the bottom of the box, as the stick itself would lean.
    stickX: Math.round(50 + clamp(c.aileron) * 50),
    stickY: Math.round(50 - clamp(c.elevator) * 50),
    rudderX: Math.round(50 + clamp(c.rudder) * 50),
    power: Math.round(Math.max(0, Math.min(1, c.throttle)) * 100),
  };
}

/** The words beside the indicator: the settings that are not a deflection. */
export function indicatorWords(c: Pick<Controls, 'flaps' | 'trim' | 'gear' | 'brake' | 'speedbrake' | 'reverse' | 'mixture'>, flapsDeg: number, jet: boolean): string[] {
  const words = [`Flaps ${flapsDeg}°`, `Trim ${c.trim >= 0 ? '+' : '−'}${Math.abs(c.trim).toFixed(2)}`];
  if (jet) words.push(c.gear > 0.5 ? 'Gear down' : 'Gear up');
  else words.push(`Mixture ${Math.round(c.mixture * 100)}%`);
  if (c.brake > 0.05) words.push('Brakes');
  if (jet && c.speedbrake > 0.05) words.push('Speedbrake');
  if (jet && c.reverse > 0.5) words.push('Reverse');
  return words;
}

/** A small read-out of the controls: the stick, the rudder, the power and a line of words. Updated every frame, and only written to when it changes. */
export function createIndicator(box: HTMLElement) {
  box.innerHTML = `<div class="ind-stick" title="Stick and rudder"><i class="dot"></i><i class="rud"></i></div>
    <div class="ind-power" title="Power"><i></i></div><div class="ind-words"></div>`;
  const dot = box.querySelector<HTMLElement>('.dot')!, rud = box.querySelector<HTMLElement>('.rud')!, power = box.querySelector<HTMLElement>('.ind-power i')!;
  const words = box.querySelector<HTMLElement>('.ind-words')!;
  let last = '';
  return function update(c: Controls, flapsDeg: number, jet: boolean) {
    const p = indicatorPose(c), w = indicatorWords(c, flapsDeg, jet).join('\n');
    const key = `${p.stickX},${p.stickY},${p.rudderX},${p.power},${w}`;
    if (key === last) return;
    last = key;
    dot.style.left = `${p.stickX}%`;
    dot.style.top = `${p.stickY}%`;
    rud.style.left = `${p.rudderX}%`;
    power.style.height = `${p.power}%`;
    words.textContent = w;
  };
}
