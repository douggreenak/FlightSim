import { wrap360 } from '../nav/geo';
import { createGps, parseRoute, type GpsData } from '../nav/gps';
import type { LatLon } from '../nav/geo';

/** Flight plan entry and readout under the radios. */
export function createGpsBox(container: HTMLElement, find: (id: string) => LatLon | undefined, here: () => LatLon) {
  const gps = createGps();
  // Folded away until wanted, so the radios fit beside the instruments.
  const box = document.createElement('details');
  box.className = 'radio';
  box.innerHTML = `<summary><b>GPS</b></summary><form><input class="route" aria-label="GPS route" placeholder="ENN or FAI ENN" autocomplete="off"> <button>Go</button> <button type="button" class="clear">✕</button></form>
    <div class="out"></div><label><input type="checkbox"> Needle and autopilot follow GPS</label>`;
  container.append(box);
  box.ontoggle = () => box.scrollIntoView({ block: 'nearest' });
  const q = <T extends HTMLElement>(s: string) => box.querySelector(s) as T;
  const input = q<HTMLInputElement>('.route'), out = q('.out'), follow = q<HTMLInputElement>('input[type=checkbox]');
  let message = '';

  q<HTMLFormElement>('form').onsubmit = e => {
    e.preventDefault();
    const route = parseRoute(input.value, find);
    message = typeof route === 'string' ? route : '';
    if (typeof route !== 'string') {
      if (route.length) gps.load(route, here());
      follow.checked = route.length > 0;
    }
    input.blur();
  };
  q('.clear').onclick = () => {
    gps.clear();
    input.value = message = '';
    follow.checked = false;
  };
  follow.onchange = () => follow.blur();

  return {
    gps,
    get following() { return follow.checked && gps.route.length > 1; },
    show(data: GpsData | null, groundKts: number, variation: number) {
      if (!data) {
        out.textContent = message || 'No route';
        return;
      }
      const degrees = (t: number) => String(Math.round(wrap360(t - variation)) % 360).padStart(3, '0') + '°';
      const time = groundKts > 30 ? ` · ${Math.round((data.distanceNm / groundKts) * 60)} min` : '';
      out.textContent = message || `→ ${data.to} ${data.distanceNm.toFixed(1)} NM${time} · DTK ${degrees(data.track)} · ` +
        `${Math.abs(data.xtkNm).toFixed(2)} ${data.xtkNm > 0 ? 'right' : 'left'}`;
    },
  };
}
