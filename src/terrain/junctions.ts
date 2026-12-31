/**
 * Where taxiways meet runways. The map draws a taxiway as a line that often stops a few
 * metres short of the runway, or runs through it; this finds the gaps to close and the
 * places where an aircraft must stop and wait for clearance.
 */
type Pt = [number, number]; // Latitude, longitude.

const M_PER_DEG = 111320;

/** A runway as a rectangle: its two ends, its width in metres and its name for the signs. */
export interface RunwayRect { name: string; a: Pt; b: Pt; widthM: number }

/** Where a taxiway must stop before a runway, and which way it is heading there. */
export interface HoldPoint { runway: string; at: Pt; /** Unit step towards the runway, east and north. */ toward: Pt; /** Metres of half-width of the runway. */ half: number }

/** Metres east and north of a point. */
const metresFrom = (o: Pt, p: Pt): Pt => [(p[1] - o[1]) * M_PER_DEG * Math.cos((o[0] * Math.PI) / 180), (p[0] - o[0]) * M_PER_DEG];
const back = (o: Pt, e: number, n: number): Pt => [o[0] + n / M_PER_DEG, o[1] + e / (M_PER_DEG * Math.cos((o[0] * Math.PI) / 180))];

/** A runway's own frame: metres along it, and across it (left positive). */
export function frameOf(r: RunwayRect) {
  const [e, n] = metresFrom(r.a, r.b), length = Math.hypot(e, n), u: Pt = [e / length, n / length], v: Pt = [-u[1], u[0]];
  return {
    length, half: r.widthM / 2,
    of(p: Pt): Pt {
      const [pe, pn] = metresFrom(r.a, p);
      return [pe * u[0] + pn * u[1], pe * v[0] + pn * v[1]];
    },
  };
}

/** How far from a runway's centreline a taxiway holds: clear of the safety area. */
export const holdDistance = (widthM: number) => Math.max(38, widthM / 2 + 25);

/**
 * Closes the gap between a taxiway's end and a runway it points at, within `reach` metres, by
 * running the end on to the runway's edge. The flags say which ends now meet a runway.
 */
export function joinEnds(path: Pt[], runways: RunwayRect[], reach = 45): { path: Pt[]; meets: [boolean, boolean] } {
  const out = path.map(p => [...p] as Pt), meets: [boolean, boolean] = [false, false];
  if (out.length < 2) return { path: out, meets };
  const frames = runways.map(r => ({ r, f: frameOf(r) }));
  [0, 1].forEach(end => {
    const last = end ? out.length - 1 : 0, inner = end ? last - 1 : 1;
    const tip = out[last];
    const [de, dn] = metresFrom(out[inner], tip), len = Math.hypot(de, dn);
    if (!len) return;
    let best: { t: number } | null = null;
    for (const { f } of frames) {
      const [m, x] = f.of(tip);
      if (m < -10 || m > f.length + 10) continue;
      if (Math.abs(x) <= f.half + 1) { meets[end] = true; best = null; break; }
      // One metre further on, to see which way the end is heading in the runway's frame.
      const [m2, x2] = f.of(back(tip, de / len, dn / len));
      const dx = x2 - x, side = Math.sign(x);
      if (dx * side >= -1e-6) continue; // Heading away.
      const t = (side * f.half - x) / dx;
      if (t > reach) continue;
      const along = m + (m2 - m) * t;
      if (along < -5 || along > f.length + 5) continue;
      if (!best || t < best.t) best = { t };
    }
    if (best) {
      out[last] = back(tip, (de / len) * best.t, (dn / len) * best.t);
      meets[end] = true;
    }
  });
  return { path: out, meets };
}

/**
 * Closes the gap between a taxiway's end and another taxiway it is heading for, within `reach`
 * metres, by running the end on to the other's centreline. An end already on one counts as meeting it.
 */
export function joinToPaths(path: Pt[], others: Pt[][], reach = 30, meets: [boolean, boolean] = [false, false]): { path: Pt[]; meets: [boolean, boolean] } {
  const out = path.map(p => [...p] as Pt), found: [boolean, boolean] = [meets[0], meets[1]];
  if (out.length < 2) return { path: out, meets: found };
  [0, 1].forEach(end => {
    if (found[end]) return;
    const last = end ? out.length - 1 : 0, inner = end ? last - 1 : 1, tip = out[last];
    const [de, dn] = metresFrom(out[inner], tip), len = Math.hypot(de, dn);
    if (!len) return;
    let best: { d: number; at: Pt } | null = null;
    for (const other of others) {
      for (let i = 0; i + 1 < other.length; i++) {
        const [ae, an] = metresFrom(tip, other[i]), [be, bn] = metresFrom(tip, other[i + 1]);
        const se = be - ae, sn = bn - an, size = se * se + sn * sn;
        const t = size ? Math.max(0, Math.min(1, -(ae * se + an * sn) / size)) : 0;
        const pe = ae + se * t, pn = an + sn * t, d = Math.hypot(pe, pn);
        if (d > reach || (best && d >= best.d)) continue;
        // Already on it: nothing to extend.
        if (d < 1.5) { best = { d, at: tip }; continue; }
        // Only if the end is heading that way, within about 55 degrees.
        if ((pe * de + pn * dn) / (d * len) < 0.57) continue;
        best = { d, at: back(tip, pe, pn) };
      }
    }
    if (best) {
      out[last] = best.at;
      found[end] = true;
    }
  });
  return { path: out, meets: found };
}

/**
 * Adds points every few metres over the first or last stretch of a path, so that what changes
 * there (a fillet's flare) has points to follow.
 */
export function finerEnds(path: Pt[], which: [boolean, boolean], step = 5, span = 25): Pt[] {
  const out = path.map(p => [...p] as Pt);
  const stretch = (from: Pt, to: Pt): Pt[] => {
    const [e, n] = metresFrom(from, to), len = Math.hypot(e, n);
    if (len <= step * 1.5) return [];
    const k = Math.floor(Math.min(span, len) / step);
    return Array.from({ length: k }, (_, i) => back(from, (e / len) * (i + 1) * step, (n / len) * (i + 1) * step));
  };
  // Work from the tip inwards at each end, then put the points in path order.
  const tail = which[1] && out.length > 1 ? stretch(out[out.length - 1], out[out.length - 2]).reverse() : [];
  const head = which[0] && out.length > 1 ? stretch(out[0], out[1]) : [];
  return [out[0], ...head, ...out.slice(1, -1), ...tail, out[out.length - 1]];
}

/** The hold-short positions where a path leads to a runway, on whichever side it comes from. */
export function holdPoints(path: Pt[], runways: RunwayRect[]): HoldPoint[] {
  const found: HoldPoint[] = [];
  if (path.length < 2) return found;
  // Sample the path every 2 m.
  const samples: Pt[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const [e, n] = metresFrom(path[i], path[i + 1]), len = Math.hypot(e, n), k = Math.max(1, Math.ceil(len / 2));
    for (let s = 0; s < k; s++) samples.push(back(path[i], (e * s) / k, (n * s) / k));
  }
  samples.push(path[path.length - 1]);
  for (const r of runways) {
    const f = frameOf(r), hold = holdDistance(r.widthM);
    const frame = samples.map(p => f.of(p));
    const inside = frame.map(([m, x]) => m >= -5 && m <= f.length + 5 && Math.abs(x) <= f.half + 0.5);
    for (let i = 1; i < samples.length; i++) {
      if (inside[i] === inside[i - 1]) continue;
      // Walk away from the runway, on the outside, until clear of its protected area.
      const step = inside[i] ? -1 : 1, from = inside[i] ? i - 1 : i;
      let k = from;
      while (k >= 0 && k < samples.length && Math.abs(frame[k][1]) < hold && !inside[k]) k += step;
      if (k < 0 || k >= samples.length) continue; // A stub that ends before the hold line.
      if (inside[k]) continue; // Leads to another stretch of the runway.
      const aim = k - step >= 0 && k - step < samples.length ? samples[k - step] : samples[k];
      const [e, n] = metresFrom(samples[k], aim), len = Math.hypot(e, n);
      if (!len) continue;
      const at = samples[k];
      if (found.some(h => h.runway === r.name && Math.hypot(...metresFrom(h.at, at)) < 10)) continue;
      found.push({ runway: r.name, at, toward: [e / len, n / len], half: f.half });
    }
  }
  return found;
}

/** The four yellow lines of a holding position: where each lies, in metres towards the runway, and whether dashed. */
export const HOLD_LINES = [{ along: -1.6, dashed: false }, { along: -0.8, dashed: false }, { along: 0, dashed: true }, { along: 0.8, dashed: true }];
