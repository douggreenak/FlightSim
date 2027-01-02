/**
 * A stand-in for a canvas 2D context that keeps the current transform, and remembers where each shape's points land
 * on the canvas, so that a test can find out which way an instrument moved without rendering it.
 */
export interface Call { name: string; args: number[]; /** Canvas position of the first point, when the call has one. */ at?: [number, number]; /** Where the transform then put any point (x, y) of the shape. */ map: (x: number, y: number) => [number, number] }

export function recorder() {
  type M = [number, number, number, number, number, number];
  let m: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const calls: Call[] = [];
  const mul = (a: M, b: M): M => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const map = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const points = new Set(['moveTo', 'lineTo', 'arc', 'fillRect', 'strokeRect', 'rect', 'fillText']);
  const gradient = { addColorStop() { /* nothing to keep */ } };
  const target: Record<string, unknown> = { canvas: { width: 3000, height: 1200 } };
  const g = new Proxy(target, {
    get(t, key: string) {
      if (key in t) return t[key];
      switch (key) {
        case 'save': return () => stack.push(m);
        case 'restore': return () => { m = stack.pop() ?? m; };
        case 'translate': return (x: number, y: number) => { m = mul(m, [1, 0, 0, 1, x, y]); };
        case 'scale': return (x: number, y: number) => { m = mul(m, [x, 0, 0, y, 0, 0]); };
        case 'rotate': return (a: number) => { m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); };
        case 'setTransform': return (a: number, b: number, c: number, d: number, e: number, f: number) => { m = [a, b, c, d, e, f]; };
        case 'createLinearGradient': case 'createRadialGradient': return () => gradient;
        case 'measureText': return () => ({ width: 10 });
        default:
          return (...args: number[]) => {
            const snap = m;
            const call: Call = { name: key, args, map: (x, y) => [snap[0] * x + snap[2] * y + snap[4], snap[1] * x + snap[3] * y + snap[5]] };
            if (points.has(key) && typeof args[0] === 'number') call.at = map(args[0], args[1]);
            calls.push(call);
          };
      }
    },
    set(t, key: string, value) { t[key] = value; return true; },
  });
  return { g: g as unknown as CanvasRenderingContext2D, calls, reset() { calls.length = 0; m = [1, 0, 0, 1, 0, 0]; stack.length = 0; } };
}
