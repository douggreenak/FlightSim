/** Power spectrum of an evenly sampled trace, by averaging Hann-windowed segments (Welch). */
export function spectrum(x: number[], rate: number, segment = 1024): { hz: number[]; power: number[] } {
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const power = new Array(segment / 2).fill(0);
  const window = Array.from({ length: segment }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (segment - 1)));
  const norm = window.reduce((a, w) => a + w * w, 0);
  let count = 0;
  for (let at = 0; at + segment <= x.length; at += segment / 2, count++) {
    for (let k = 0; k < segment / 2; k++) {
      let re = 0, im = 0;
      for (let i = 0; i < segment; i++) {
        const v = (x[at + i] - mean) * window[i], a = (2 * Math.PI * k * i) / segment;
        re += v * Math.cos(a);
        im -= v * Math.sin(a);
      }
      power[k] += (re * re + im * im) / norm;
    }
  }
  return { hz: power.map((_, k) => (k * rate) / segment), power: power.map(p => p / Math.max(1, count)) };
}

/** The share of the power (leaving out the steady part) that lies below a frequency. */
export function shareBelow(s: { hz: number[]; power: number[] }, hz: number): number {
  let low = 0, all = 0;
  s.hz.forEach((f, i) => { if (i === 0) return; all += s.power[i]; if (f < hz) low += s.power[i]; });
  return low / all;
}
