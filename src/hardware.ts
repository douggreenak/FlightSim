/**
 * What a graphics chip's name tells about how much picture it can draw: a table of families and models, each with a
 * rough "power" number, in the units of `NEED` in quality.ts (a tier's cost at 1920x1080, one device pixel per pixel).
 * Pure text in, numbers out, so that it can be tested. The numbers are estimates from public benchmark rankings,
 * rounded, not measured on each chip: they only choose where Auto starts and how far it may climb; the frame rate
 * it then measures has the last word.
 */

export type GpuKind = 'software' | 'integrated' | 'discrete' | 'mobile' | 'unknown';

export interface GpuRating {
  /** A short readable name: the browser's string without its wrapper (`NVIDIA GeForce RTX 3060`). */
  name: string;
  kind: GpuKind;
  /** Relative power: about 15 for an Intel HD 530, 40 for Iris Xe, 75 for a GTX 1650, 190 for an RTX 3060, 600 for an RTX 4090. 0 for drawing on the processor. */
  power: number;
  /** False when the name matched no known family (the power is then a middling guess). */
  known: boolean;
}

/** What is assumed of a chip whose name is missing or not recognised: enough for Normal at 1080p, not for High. */
export const UNKNOWN_POWER = 55;

/** `ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)` becomes `NVIDIA GeForce RTX 3060`. */
export function cleanGpuName(raw: string | null | undefined): string {
  let s = (raw ?? '').trim();
  const angle = /^ANGLE \((.*)\)$/i.exec(s);
  if (angle) {
    // "vendor, renderer, backend": keep the renderer (the middle part), which may itself hold commas in a few drivers.
    const parts = angle[1].split(',').map(p => p.trim());
    s = parts.length >= 3 ? parts.slice(1, -1).join(', ') : parts[parts.length - 1] ?? s;
  }
  return s
    .replace(/\s+(Direct3D\d*\w*|OpenGL[^,)]*|Metal|Vulkan[^,)]*)(\s+vs_\S+)?(\s+ps_\S+)?/i, '')
    .replace(/^Mesa\s+(DRI\s+)?/i, '')
    .replace(/\s+\(0x[0-9a-f]+\)/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen|lavapipe/i;

/** Power by NVIDIA model number (the last three or four digits after RTX or GTX); a model between two is given the lower one's power. */
const NVIDIA: [number, number][] = [
  [5090, 700], [5080, 520], [5070, 390], [5060, 250], [5050, 190],
  [4090, 620], [4080, 470], [4070, 330], [4060, 220], [4050, 170],
  [3090, 400], [3080, 340], [3070, 270], [3060, 190], [3050, 120],
  [2080, 270], [2070, 200], [2060, 160],
  [1660, 105], [1650, 75], [1630, 50],
  [1080, 200], [1070, 160], [1060, 105], [1050, 55], [1030, 30],
  [980, 120], [970, 100], [960, 65], [950, 50], [780, 70], [760, 50], [750, 40], [730, 15],
].sort((a, b) => b[0] - a[0]) as [number, number][];

function nvidiaPower(model: number, ti: boolean): number {
  const row = NVIDIA.find(([n]) => n <= model) ?? NVIDIA[NVIDIA.length - 1];
  // A Ti or Super is a step above its plain card (about 15 percent), but not above the next model up.
  return row[1] * (ti && row[0] === model ? 1.15 : 1);
}

/** Power by AMD Radeon RX model; same rule. */
const AMD: [number, number][] = [
  [9070, 450], [9060, 300],
  [7900, 480], [7800, 340], [7700, 290], [7600, 190],
  [6950, 400], [6900, 380], [6800, 300], [6750, 260], [6700, 240], [6650, 180], [6600, 150], [6500, 90], [6400, 70],
  [5700, 190], [5600, 130], [5500, 90],
  [590, 110], [580, 100], [570, 85], [560, 40], [550, 30], [480, 100], [470, 85], [460, 40],
].sort((a, b) => b[0] - a[0]) as [number, number][];

const lookup = (table: [number, number][], model: number) => (table.find(([n]) => n <= model) ?? table[table.length - 1])[1];

/** Apple silicon: M1 at 130, each generation about 30 more; Pro, Max and Ultra are 1.6, 2.6 and 4 times the plain chip. */
function applePower(gen: number, grade: string): number {
  const base = 130 + 30 * (Math.max(1, gen) - 1);
  return base * ({ pro: 1.6, max: 2.6, ultra: 4 }[grade.toLowerCase() as 'pro'] ?? 1);
}

/** Rates a graphics chip from the name the browser reports (or null). */
export function rateGpu(raw: string | null | undefined): GpuRating {
  const name = cleanGpuName(raw);
  const rated = (kind: GpuKind, power: number, known = true): GpuRating => ({ name: name || 'unknown graphics chip', kind, power: Math.round(power), known });
  if (!name) return rated('unknown', UNKNOWN_POWER, false);
  if (SOFTWARE.test(name) || SOFTWARE.test(raw ?? '')) return rated('software', 0);

  // A laptop version of a card is clearly slower than the desktop card of the same number.
  const laptop = /laptop|max-?q|mobile/i.test(name) ? 0.75 : 1;
  let m: RegExpExecArray | null;

  if ((m = /apple\s+m(\d+)(?:\s+(pro|max|ultra))?/i.exec(name))) return rated('integrated', applePower(+m[1], m[2] ?? ''));
  // Safari hides the model: "Apple GPU" is an M-series chip on a Mac and an A-series on an iPad, and touch rules settle the latter.
  if (/^apple gpu$/i.test(name)) return rated('integrated', 90);

  if (/nvidia|geforce|quadro/i.test(name) || /\b(rtx|gtx)\b/i.test(name)) {
    if ((m = /\b(?:rtx|gtx|gt)\s*(\d{3,4})\s*(ti|super)?/i.exec(name)) || (m = /geforce\s+(\d{3,4})\s*(ti|super)?/i.exec(name))) return rated('discrete', nvidiaPower(+m[1], !!m[2]) * laptop);
    if (/\bMX\s*\d/i.test(name)) return rated('discrete', 30);
    if (/\bRTX\s*A?\d|\bRTX A\d/i.test(name)) return rated('discrete', 180 * laptop);
    if (/\bT\d{3,4}\b/.test(name)) return rated('discrete', 60);
    return rated('discrete', 90 * laptop, false);
  }

  if (/intel/i.test(name) || /\b(iris|uhd|hd graphics)\b/i.test(name)) {
    if ((m = /arc\s*\(?tm\)?\s*([ab])(\d{3})/i.exec(name))) {
      const n = +m[2];
      const table: Record<string, number> = { a770: 220, a750: 200, a580: 150, a380: 70, a310: 40, b580: 230, b570: 200 };
      return rated('discrete', (table[`${m[1].toLowerCase()}${n}`] ?? 100) * laptop);
    }
    if (/arc/i.test(name)) return rated('integrated', 70);                      // "Intel Arc Graphics" of Core Ultra processors
    if (/iris\s*\(?r?\)?\s*xe.*max/i.test(name)) return rated('integrated', 55);
    if (/iris\s*\(?r?\)?\s*xe/i.test(name)) return rated('integrated', 40);
    if (/iris\s*(plus|pro)/i.test(name)) return rated('integrated', 22);
    if ((m = /uhd\s*(?:graphics)?\s*(\d{3})/i.exec(name))) return rated('integrated', +m[1] >= 700 ? 35 : 20);
    if ((m = /hd\s*graphics\s*(\d{3,4})/i.exec(name))) return rated('integrated', +m[1] >= 500 ? 15 : 10);
    return rated('integrated', 20);
  }

  if (/amd|radeon|\bati\b/i.test(name)) {
    if ((m = /\brx\s*(\d{3,4})\s*(xtx|xt|gre)?/i.exec(name))) return rated('discrete', lookup(AMD, +m[1]) * (m[2] && /xt/i.test(m[2]) ? 1.1 : 1) * laptop);
    if ((m = /\b(\d{3})M\b/.exec(name))) return rated('integrated', +m[1] >= 780 ? 80 : +m[1] >= 680 ? 60 : 45);
    if (/vega\s*(56|64|vii)/i.test(name)) return rated('discrete', 140);
    if (/vega|radeon\(tm\) graphics|radeon graphics/i.test(name)) return rated('integrated', 35);
    if (/radeon\s*pro|firepro|r[579]\s*\d{3}|\bhd\s*\d{4}/i.test(name)) return rated('discrete', 50, false);
    return rated('integrated', 40, false);
  }

  // Phones, tablets, single-board computers: the touch rules decide for phones; a desktop browser on one of these is slow.
  if (/mali|adreno|powervr|videocore|vivante|tegra|immortalis|xclipse|qualcomm/i.test(name)) {
    if (/adreno\s*\(?tm\)?\s*x1|immortalis/i.test(name)) return rated('mobile', 110);
    if (/adreno\s*\(?tm\)?\s*[78]\d\d/i.test(name)) return rated('mobile', 45);
    if (/videocore|vivante|powervr/i.test(name)) return rated('mobile', 8);
    return rated('mobile', 20);
  }
  return rated('unknown', UNKNOWN_POWER, false);
}
