import { bearing3 } from '../nav/geo';
import { createGps, parseRoute, type GpsData } from '../nav/gps';
import type { LatLon } from '../nav/geo';

/** Flight plan entry and readout under the radios. */
export function createGpsBox(container: HTMLElement, find: (id: string) => LatLon | undefined, here: () => LatLon, onCrowded?: () => void) {
  const gps = createGps();
  // Folded away until wanted, so the radios fit beside the instruments.
  const box = document.createElement('details');
  box.className = 'radio';
  box.innerHTML = `<summary><b>GPS</b></summary><form><input class="route" aria-label="GPS route" placeholder="ENN or FAI ENN" autocomplete="off"> <button>Go</button> <button type="button" class="clear">✕</button></form>
    <div class="out"></div><label><input type="checkbox"> Needle and autopilot follow GPS</label>`;
  container.append(box);
  box.ontoggle = () => {
    // On a short screen the column scrolls. Fold NAV 2 and the ADF away first, so that NAV 1 stays in sight above the GPS.
    const column = box.closest('footer');
    if (box.open && column && column.scrollHeight > column.clientHeight) onCrowded?.();
    box.scrollIntoView({ block: 'nearest' });
  };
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
    box,
    get following() { return follow.checked && gps.route.length > 1; },
    /** A route made on a control display unit: the box shows its waypoints and the needle and autopilot follow it. */
    adopt(on: boolean) {
      message = '';
      input.value = gps.route.filter(p => p.id !== 'HERE').map(p => p.id).join(' ');
      follow.checked = on && gps.route.length > 1;
    },
    show(data: GpsData | null, groundKts: number, variation: number) {
      if (!data) {
        out.textContent = message || 'No route';
        return;
      }
      const degrees = (t: number) => bearing3(t - variation) + '°';
      const time = groundKts > 30 ? ` · ${Math.round((data.distanceNm / groundKts) * 60)} min` : '';
      out.textContent = message || `→ ${data.to} ${data.distanceNm.toFixed(1)} NM${time} · DTK ${degrees(data.track)} · ` +
        `${Math.abs(data.xtkNm).toFixed(2)} NM ${data.xtkNm > 0 ? 'right' : 'left'} of course`;
    },
  };
}
