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
 * Cuts a path into the stretches that lie off the runways: a taxiway the map draws on into a runway (to its middle) or across
 * it is cut at the runway's edges, and the stretch on the runway is dropped (the runway is there already: drawn on over it the
 * taxiway covered its markings with dark spikes). Each piece keeps the path's own points and ends at the edge; pieces under
 * 3 m are left out. A path that never touches a runway comes back as it is.
 */
export function splitAtRunways(path: Pt[], runways: RunwayRect[]): Pt[][] {
  if (!runways.length || path.length < 2) return [path.map(p => [...p] as Pt)];
  const frames = runways.map(frameOf);
  const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const parts: Pt[][] = [];
  let cur: Pt[] = [];
  const flush = () => {
    if (cur.length >= 2 && cur.reduce((sum, p, i) => sum + (i ? Math.hypot(...metresFrom(cur[i - 1], p)) : 0), 0) >= 3) parts.push(cur);
    cur = [];
  };
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1];
    // The stretches of this segment (as fractions of its length) that lie on a runway.
    const on: [number, number][] = [];
    frames.forEach(f => {
      const [m0, x0] = f.of(a), [m1, x1] = f.of(b), e = f.half - 0.3;
      let lo = 0, hi = 1;
      const slab = (p0: number, p1: number, min: number, max: number) => {
        const d = p1 - p0;
        if (Math.abs(d) < 1e-12) return p0 > min && p0 < max;
        let t0 = (min - p0) / d, t1 = (max - p0) / d;
        if (t0 > t1) [t0, t1] = [t1, t0];
        lo = Math.max(lo, t0);
        hi = Math.min(hi, t1);
        return lo < hi;
      };
      if (slab(m0, m1, -2, f.length + 2) && slab(x0, x1, -e, e)) on.push([lo, hi]);
    });
    on.sort((p, q) => p[0] - q[0]);
    // The rest of the segment, in order.
    const off: [number, number][] = [];
    let t = 0;
    for (const [lo, hi] of on) {
      if (lo > t) off.push([t, lo]);
      t = Math.max(t, hi);
    }
    if (t < 1) off.push([t, 1]);
    if (!off.length) { flush(); continue; }
    for (const [s, e] of off) {
      if (!cur.length) cur.push(lerp(a, b, s));
      else if (s > 1e-9) { flush(); cur.push(lerp(a, b, s)); }
      cur.push(lerp(a, b, e));
      if (e < 1 - 1e-9) flush();
    }
  }
  flush();
  return parts;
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
 * Adds points over the first or last stretch of a path, so that what changes there (a fillet's flare)
 * has points to follow: every `step` metres up to `span`, or at the given distances from the tip.
 */
export function finerEnds(path: Pt[], which: [boolean, boolean], step = 5, span = 25, stops?: number[]): Pt[] {
  const out = path.map(p => [...p] as Pt);
  const stretch = (from: Pt, to: Pt): Pt[] => {
    const [e, n] = metresFrom(from, to), len = Math.hypot(e, n);
    if (len <= step * 1.5) return [];
    const at = stops ? [...stops].sort((a, b) => a - b).filter(d => d > 0.01 && d < len - 1) : Array.from({ length: Math.floor(Math.min(span, len) / step) }, (_, i) => (i + 1) * step);
    return at.map(d => back(from, (e / len) * d, (n / len) * d));
  };
  // Work from the tip inwards at each end, then put the points in path order.
  const tail = which[1] && out.length > 1 ? stretch(out[out.length - 1], out[out.length - 2]).reverse() : [];
  const head = which[0] && out.length > 1 ? stretch(out[0], out[1]) : [];
  return [out[0], ...head, ...out.slice(1, -1), ...tail, out[out.length - 1]];
}

/**
 * A fillet is a circular arc of radius `r` that is tangent to the taxiway's edge and to the edge of the pavement it joins:
 * how much wider than the taxiway the pavement is at `s` metres from that edge (r where they meet, 0 from `r` metres on).
 */
export function filletWiden(s: number, r: number): number {
  if (s >= r) return 0;
  const k = r - Math.max(0, s);
  return r - Math.sqrt(r * r - k * k);
}

/** Distances from the tip at which to put points along a fillet of radius `r` whose arc starts `edge` metres from the tip: even steps of the arc's angle, plus the tip itself. */
export function filletStops(r: number, edge = 0, segments = 8): number[] {
  const stops: number[] = [];
  for (let k = 0; k <= segments; k++) stops.push(edge + r * (1 - Math.sin((k / segments) * (Math.PI / 2))));
  return edge > 0 ? [...stops, edge / 2] : stops;
}

/**
 * Rounds the corners of a closed outline (the last point repeating the first) with arcs of about `radius` metres,
 * leaving gentle bends alone. An apron drawn with sharp corners then has the rounded ones of real pavement.
 */
export function roundCorners(ring: Pt[], radius: number, segments = 5, minTurn = 0.35): Pt[] {
  const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring.slice();
  if (pts.length < 3) return ring;
  const origin = pts[0], flat = pts.map(p => metresFrom(origin, p));
  const out: Pt[] = [];
  flat.forEach((p, i) => {
    const a = flat[(i + flat.length - 1) % flat.length], b = flat[(i + 1) % flat.length];
    const e1: Pt = [a[0] - p[0], a[1] - p[1]], e2: Pt = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(...e1), l2 = Math.hypot(...e2);
    if (!l1 || !l2) return void out.push(pts[i]);
    const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, (e1[0] * e2[0] + e1[1] * e2[1]) / (l1 * l2))));
    const d = Math.min(radius * Math.tan(Math.min(turn, 2.2) / 2), l1 * 0.45, l2 * 0.45);
    if (turn < minTurn || d < 1) return void out.push(pts[i]);
    const s: Pt = [p[0] + (e1[0] / l1) * d, p[1] + (e1[1] / l1) * d], f: Pt = [p[0] + (e2[0] / l2) * d, p[1] + (e2[1] / l2) * d];
    for (let k = 0; k <= segments; k++) {
      const t = k / segments, u = 1 - t;
      out.push(back(origin, u * u * s[0] + 2 * u * t * p[0] + t * t * f[0], u * u * s[1] + 2 * u * t * p[1] + t * t * f[1]));
    }
  });
  return [...out, out[0]];
}

/** A named taxiway that a path ends on, and the way it runs there. */
export interface Crossing { name: string; /** Unit step east and north along the crossing taxiway, in the order it is drawn. */ dir: Pt; /** Whether it runs on in that direction past the crossing, and the opposite way. */ ahead: boolean; behind: boolean }

/** The named taxiway among `others` that passes within `reach` metres of `tip`, if any. */
export function crossingAt(tip: Pt, others: { path: Pt[]; name?: string }[], reach = 4, run = 15): Crossing | null {
  let best: (Crossing & { d: number }) | null = null;
  for (const { path, name } of others) {
    if (!name || path.length < 2) continue;
    const at = [0];
    for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(...metresFrom(path[i - 1], path[i])));
    for (let i = 0; i + 1 < path.length; i++) {
      const [ae, an] = metresFrom(tip, path[i]), [be, bn] = metresFrom(tip, path[i + 1]);
      const se = be - ae, sn = bn - an, size = se * se + sn * sn;
      if (!size) continue;
      const t = Math.max(0, Math.min(1, -(ae * se + an * sn) / size)), d = Math.hypot(ae + se * t, an + sn * t);
      if (d > reach || (best && d >= best.d)) continue;
      const here = at[i] + (at[i + 1] - at[i]) * t, length = Math.sqrt(size);
      best = { d, name, dir: [se / length, sn / length], ahead: at[at.length - 1] - here > run, behind: here > run };
    }
  }
  return best ? { name: best.name, dir: best.dir, ahead: best.ahead, behind: best.behind } : null;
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

/** Unit step (east, north) along the runway's or the nearest taxiway's line at a place, or null where there is none within `reach` metres. */
export function trackDirection(tip: Pt, runways: RunwayRect[], others: Pt[][], reach = 4): Pt | null {
  // A runway first, if the tip lies on its pavement.
  for (const r of runways) {
    const f = frameOf(r), [m, x] = f.of(tip);
    if (m < -5 || m > f.length + 5 || Math.abs(x) > f.half + reach) continue;
    const [e, n] = metresFrom(r.a, r.b);
    return [e / f.length, n / f.length];
  }
  let best: { d: number; dir: Pt } | null = null;
  for (const other of others) {
    for (let i = 0; i + 1 < other.length; i++) {
      const [ae, an] = metresFrom(tip, other[i]), [be, bn] = metresFrom(tip, other[i + 1]);
      const se = be - ae, sn = bn - an, size = se * se + sn * sn;
      if (!size) continue;
      const t = Math.max(0, Math.min(1, -(ae * se + an * sn) / size)), d = Math.hypot(ae + se * t, an + sn * t);
      if (d > reach || (best && d >= best.d)) continue;
      const length = Math.sqrt(size);
      best = { d, dir: [se / length, sn / length] };
    }
  }
  return best ? best.dir : null;
}

/**
 * The lead-on line of a taxiway's centreline where it turns onto a runway's or another taxiway's centreline (which runs along `dir`, a unit step
 * east and north, in the direction the line is to turn): a smooth curve (a quadratic Bezier with its corner at `corner`, the place where the two
 * centrelines cross) with straight legs of about `radius` times the tangent of half the turn, at most `maxLeg` metres. Returns the points from the
 * taxiway side to the far side, and the distance from the corner back along the taxiway where the curve starts, or null when the turn is too slight
 * to need a curve. `heading` is the unit step along the taxiway towards the corner.
 */
export function leadOn(corner: Pt, heading: Pt, dir: Pt, radius = 22, maxLeg = 45, segments = 8): { points: Pt[]; leg: number } | null {
  const cos = heading[0] * dir[0] + heading[1] * dir[1];
  const turn = Math.acos(Math.max(-1, Math.min(1, cos)));
  if (turn < 0.2) return null;
  const leg = Math.max(4, Math.min(maxLeg, radius * Math.tan(Math.min(turn, 2.3) / 2)));
  const start: Pt = [-heading[0] * leg, -heading[1] * leg], end: Pt = [dir[0] * leg, dir[1] * leg];
  const points: Pt[] = [];
  for (let k = 0; k <= segments; k++) {
    const t = k / segments, u = 1 - t;
    points.push(back(corner, u * u * start[0] + t * t * end[0], u * u * start[1] + t * t * end[1]));
  }
  return { points, leg };
}

/** Where a line from `tip` along `heading` (unit east, north) crosses a runway's centreline, if it does ahead of the tip. */
export function crossRunwayCentre(tip: Pt, heading: Pt, runways: RunwayRect[]): Pt | null {
  for (const r of runways) {
    const f = frameOf(r), [m, x] = f.of(tip);
    if (m < -5 || m > f.length + 5 || Math.abs(x) > f.half + 4) continue;
    const [e, n] = metresFrom(r.a, r.b), u: Pt = [e / f.length, n / f.length], v: Pt = [-u[1], u[0]];
    const across = heading[0] * v[0] + heading[1] * v[1];
    if (Math.abs(across) < 0.05) return null;
    const t = -x / across;
    if (t < -1) return null;
    return back(tip, heading[0] * Math.max(0, t), heading[1] * Math.max(0, t));
  }
  return null;
}

/** One corner of a junction that the fillet fills: the outline of the fill, starting at the corner where the two edges would meet (latitude, longitude). */
export interface FilletWedge { side: 1 | -1; radius: number; outline: Pt[]; /** The arc alone, from the taxiway's edge to the other pavement's edge. */ arc: Pt[] }

/**
 * The two corners where a taxiway meets another pavement (a runway, or a crossing taxiway) that its end touches at `tip`, heading along `heading`
 * (a unit step, east and north), filled as one shape with the pavements: a circular arc of up to `radius` metres tangent to the taxiway's edge
 * and to the other pavement's near edge. The other pavement's edge is a straight line along `dir` (a unit step) that lies `edge` metres from `tip`,
 * measured to the left of `dir` (negative to its right). The pavement is never drawn wider than the taxiway itself: the fill lies entirely in the
 * corner, between the two edges and the arc, so the taxiway's edge stays straight right up to the arc (the old flare widened the strip itself and
 * showed as a saw-tooth edge, a spike and a wedge at sharp angles).
 *
 * The arc's radius is cut back so that it never starts more than `reach` metres from the corner, which keeps a shallow junction (a Y) a tidy small
 * wedge and not a long sliver; a corner sharper than about 20 degrees, or a taxiway that runs nearly alongside the other pavement, is left alone.
 * `half` is the taxiway's half width in metres.
 */
export function filletWedges(tip: Pt, heading: Pt, dir: Pt, edge: number, half: number, radius: number, reach = 28, segments = 8): FilletWedge[] {
  const m: Pt = [-dir[1], dir[0]], n: Pt = [-heading[1], heading[0]];
  const hm = heading[0] * m[0] + heading[1] * m[1];
  if (Math.abs(hm) < 0.3) return [];
  const wedges: FilletWedge[] = [];
  for (const side of [1, -1] as const) {
    // The taxiway's edge, side * half to its left, meets the other edge `t` metres on along the heading.
    const t = (edge - side * half * (n[0] * m[0] + n[1] * m[1])) / hm;
    const corner: Pt = [side * half * n[0] + t * heading[0], side * half * n[1] + t * heading[1]];
    // A corner far from the tip means a shallow junction whose edges meet a long way off: no fillet (the two pavements already overlap there).
    if (Math.hypot(...corner) > 30) continue;
    // Away from the corner along the taxiway's edge (back the way it came), and along the other edge to the side that the taxiway's side faces.
    const a: Pt = [-heading[0], -heading[1]];
    const sign = Math.sign(side * (n[0] * dir[0] + n[1] * dir[1])) || 1;
    const b: Pt = [dir[0] * sign, dir[1] * sign];
    const cosTheta = a[0] * b[0] + a[1] * b[1], theta = Math.acos(Math.max(-1, Math.min(1, cosTheta)));
    if (theta < 0.35 || theta > 3.0) continue;
    const tan = Math.tan(theta / 2), r = Math.min(radius, reach * tan);
    if (r < 2) continue;
    const d = r / tan;
    const p1: Pt = [corner[0] + a[0] * d, corner[1] + a[1] * d], p2: Pt = [corner[0] + b[0] * d, corner[1] + b[1] * d];
    // The arc's centre lies on the bisector of the corner, r / sin(theta / 2) from it.
    const bis: Pt = [a[0] + b[0], a[1] + b[1]], bl = Math.hypot(...bis);
    const centre: Pt = [corner[0] + (bis[0] / bl) * (r / Math.sin(theta / 2)), corner[1] + (bis[1] / bl) * (r / Math.sin(theta / 2))];
    const from = Math.atan2(p1[1] - centre[1], p1[0] - centre[0]);
    let sweep = Math.atan2(p2[1] - centre[1], p2[0] - centre[0]) - from;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    const arc: Pt[] = [];
    for (let k = 0; k <= segments; k++) {
      const ang = from + (sweep * k) / segments;
      arc.push([centre[0] + r * Math.cos(ang), centre[1] + r * Math.sin(ang)]);
    }
    arc[0] = p1;
    arc[segments] = p2;
    const place = (p: Pt) => back(tip, p[0], p[1]);
    wedges.push({ side, radius: r, outline: [place(corner), ...arc.map(place)], arc: arc.map(place) });
  }
  return wedges;
}

/** The pavement a taxiway's end meets: the way it runs, and where its near edge lies (`edge` metres to the left of `dir` from the tip, as `filletWedges` takes it). */
export interface JoinTarget { dir: Pt; edge: number }

/**
 * What the end `tip` of a taxiway heading `heading` (a unit step, east and north) touches: the runway it lies on, or else the nearest other taxiway
 * within `reach` metres (`half` is its half width), or null. The near edge is the one on the side the taxiway comes from.
 */
export function joinTarget(tip: Pt, heading: Pt, runways: RunwayRect[], others: Pt[][], half = 8, reach = 4): JoinTarget | null {
  for (const r of runways) {
    const f = frameOf(r), [m, x] = f.of(tip);
    if (m < -5 || m > f.length + 5 || Math.abs(x) > f.half + reach) continue;
    const [e, n] = metresFrom(r.a, r.b), u: Pt = [e / f.length, n / f.length], v: Pt = [-u[1], u[0]];
    const side = heading[0] * v[0] + heading[1] * v[1] > 0 ? -1 : 1;
    return { dir: u, edge: side * f.half - x };
  }
  const dir = trackDirection(tip, [], others, reach);
  if (!dir) return null;
  const v: Pt = [-dir[1], dir[0]];
  return { dir, edge: (heading[0] * v[0] + heading[1] * v[1] > 0 ? -1 : 1) * half };
}
