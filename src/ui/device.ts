import type { Hints } from '../quality';

/** What this browser says about the device, for the graphics tier to start on. Whatever it will not say is null. */
export function deviceHints(): Hints {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    touch: matchMedia('(pointer: coarse)').matches,
    shortSide: Math.min(screen.width || innerWidth, screen.height || innerHeight),
    cores: nav.hardwareConcurrency || null,
    memoryGb: nav.deviceMemory ?? null,
    gpu: graphicsChip(),
  };
}

/** The graphics chip's name, from a throwaway context that is let go straight away. Safari and Firefox may hide it. */
function graphicsChip(): string | null {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return null;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name || null;
  } catch {
    return null;
  }
}
