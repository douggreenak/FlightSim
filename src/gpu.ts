/**
 * Which graphics card the picture is drawn on, and what to tell a player whose computer has two.
 *
 * What a web page can and cannot do (checked against the WebGL and WebGPU specifications):
 *  - It cannot choose a card. The browser does. A page can only ASK: the WebGL context attribute
 *    `powerPreference: 'high-performance'` (three.js: the WebGLRenderer option of the same name) and, for WebGPU,
 *    `navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })`. The default is 'default', which on a
 *    laptop with two cards is usually the small one. The operating system may override the request (on Windows the
 *    browser's own entry in Settings > System > Display > Graphics wins).
 *  - It cannot use two cards at once. WebGL has no multi-GPU mode (no SLI or explicit multi-adapter), a WebGPU device
 *    belongs to exactly one adapter, resources cannot be shared between adapters, and OffscreenCanvas workers are
 *    drawn by the same GPU process on the same card. So the sim asks for the strong card and uses that one.
 *
 * Pure text in, text out, so that it can be tested; `src/ui/device.ts` and `main.ts` feed it what the browser says.
 */
import { cleanGpuName, rateGpu } from './hardware';

/** What the page asks the browser for, on every WebGL context it makes (the scene, and the throwaway ones that probe the card). */
export const POWER_PREFERENCE = 'high-performance' as const;

export type Platform = 'windows' | 'mac' | 'linux' | 'other';

/** The operating system, from what the browser says about itself (`navigator.userAgent`). */
export function platformOf(userAgent: string): Platform {
  if (/windows/i.test(userAgent)) return 'windows';
  if (/android|iphone|ipad|cros/i.test(userAgent)) return 'other';
  if (/macintosh|mac os/i.test(userAgent)) return 'mac';
  if (/linux|x11|bsd/i.test(userAgent)) return 'linux';
  return 'other';
}

/** A software renderer: the browser is drawing on the processor. */
const softwareName = (raw: string | null | undefined) => rateGpu(raw).kind === 'software';

/**
 * The line shown in Settings: `Graphics card: NVIDIA GeForce RTX 3060 (high-performance)`. The bracket is what the
 * sim asked the browser for; the browser may have answered with another card, which is why the name is read back from
 * the running context and not assumed.
 */
export function describeCard(renderer: string | null | undefined): string {
  if (!renderer || !cleanGpuName(renderer)) return 'Graphics card: not reported by this browser';
  const name = cleanGpuName(renderer);
  if (softwareName(renderer)) return `Graphics card: none, drawing on the processor (${name})`;
  return `Graphics card: ${name} (${POWER_PREFERENCE})`;
}

/** What is known, for deciding whether to show the tip. */
export interface CardFacts {
  /** The chip the running WebGL context reports (UNMASKED_RENDERER_WEBGL), or null. */
  renderer: string | null;
  /** navigator.hardwareConcurrency. */
  cores: number | null;
  /** The longer side of the screen, in CSS pixels. */
  screenLong: number;
  /** The name a WebGPU high-performance adapter gives (adapter.info), where WebGPU exists; null when unknown. */
  webgpu?: string | null;
  platform: Platform;
  /** The player closed the tip before. */
  dismissed?: boolean;
  /** The player opened it on purpose ("Wrong card?"): shown whatever the chip. */
  asked?: boolean;
}

/** True for a chip that is part of the processor (Intel HD/UHD/Iris, AMD Radeon Graphics or Vega, Intel Arc Graphics); Apple's are fine and not counted. */
export function looksIntegrated(raw: string | null | undefined): boolean {
  if (!raw || /apple/i.test(raw)) return false;
  const r = rateGpu(raw);
  return r.kind === 'integrated';
}

/**
 * Could there be a stronger card this browser is not using? Yes when the chip in use is integrated and either the
 * machine is big for an integrated-only one (eight or more processor threads, or a screen 1920 pixels wide or more:
 * the usual gaming or workstation laptop that has both) or WebGPU names a different, stronger chip. It is a hint, not
 * a fact: a desktop with an integrated chip only looks the same, and the tip says "if you have".
 */
export function maybeSecondCard(f: CardFacts): boolean {
  if (!looksIntegrated(f.renderer)) return false;
  if (f.webgpu && cleanGpuName(f.webgpu) !== cleanGpuName(f.renderer) && rateGpu(f.webgpu).power > rateGpu(f.renderer).power) return true;
  return (f.cores ?? 0) >= 8 || f.screenLong >= 1920;
}

export interface GpuTip {
  /** One friendly sentence. */
  headline: string;
  /** Steps, one per line, for this operating system (all of them when it is not known). */
  steps: string[];
  /** Why the sim cannot use both cards, and what it does instead. */
  why: string;
}

export const WHY_NOT_BOTH =
  'A web page cannot pick a card or use two at once: the browser chooses, a page can only ask for the high-performance one (the sim does), and WebGL and WebGPU draw on a single card each. A second card therefore helps only by being the one the browser uses.';

const WINDOWS = [
  'Windows 10 or 11: open Settings > System > Display > Graphics, add your browser (Browse to its program file), open its Options and choose High performance, then restart the browser.',
  'In Chrome or Edge also check "Use graphics acceleration when available" (Settings > System) and, in chrome://flags (edge://flags), that "Choose ANGLE graphics backend" is Default or D3D11.',
];
const MAC = [
  'macOS: on a Mac with a separate Radeon, open System Settings > Battery (Energy Saver on older systems) and turn off "Automatic graphics switching", then restart the browser. Apple-silicon Macs have one card and need nothing.',
];
const LINUX = [
  'Linux: start the browser on the other card. With open drivers: DRI_PRIME=1 google-chrome (or chromium, firefox). With the NVIDIA driver: prime-run google-chrome, or __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia google-chrome.',
];

/**
 * The tip for a player whose picture is drawn on an integrated chip, or null when there is nothing to say (another
 * kind of chip, already dismissed, and the player has not asked). `asked` shows it whatever the chip, because a
 * player who says the wrong card is in use is believed.
 */
export function gpuTip(f: CardFacts): GpuTip | null {
  const unsure = softwareName(f.renderer) ? false : maybeSecondCard(f);
  if (!f.asked && (!unsure || f.dismissed)) return null;
  const other = f.webgpu && cleanGpuName(f.webgpu) !== cleanGpuName(f.renderer) ? ` Your browser also lists ${cleanGpuName(f.webgpu)}.` : '';
  const headline = softwareName(f.renderer)
    ? 'The picture is being drawn on the processor, not a graphics card. Turning graphics acceleration on in the browser will help a great deal.'
    : looksIntegrated(f.renderer) || f.asked
      ? `This browser is drawing on ${cleanGpuName(f.renderer) || 'a graphics chip'}. If the computer also has a stronger graphics card, a setting in the system will let the sim use it.${other}`
      : 'Choosing the strong card is a system setting, not something the sim can do for itself.';
  const steps = f.platform === 'windows' ? WINDOWS : f.platform === 'mac' ? MAC : f.platform === 'linux' ? LINUX : [...WINDOWS, ...MAC, ...LINUX];
  return { headline, steps, why: WHY_NOT_BOTH };
}

/**
 * The card the running context reports, if it differs from what the probe saw first (the probe is made before the
 * scene; both ask for high-performance, but the browser may have moved to another card in between, as Macs do). The
 * running context is the truth, because that is the card doing the drawing. null: nothing to change.
 */
export function cardInUse(probed: string | null, running: string | null): string | null {
  if (!running) return null;
  return cleanGpuName(running) === cleanGpuName(probed) ? null : running;
}

/** The storage key of the closed tip. */
export const TIP_KEY = 'gpu-tip-dismissed';
