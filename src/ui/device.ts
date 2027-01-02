import type { Hints } from '../quality';
import { POWER_PREFERENCE } from '../gpu';

/** Every throwaway context asks for the strong card too, so that it does not wake the small one (on a Mac a default request starts the integrated chip) and reports the chip the scene will use. */
const ASK: WebGLContextAttributes = { powerPreference: POWER_PREFERENCE };

/** What this browser says about the device, for the graphics tier to start on. Whatever it will not say is null. */
export function deviceHints(): Hints {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    touch: matchMedia('(pointer: coarse)').matches,
    shortSide: Math.min(screen.width || innerWidth, screen.height || innerHeight),
    cores: nav.hardwareConcurrency || null,
    memoryGb: nav.deviceMemory ?? null,
    width: innerWidth || screen.width,
    height: innerHeight || screen.height,
    dpr: devicePixelRatio || 1,
    ...probeGraphics(),
  };
}

/**
 * Asks a throwaway context, let go straight away, what the graphics chip is called and what it can do: the biggest
 * texture, the most multisampling, the most anisotropic filtering, and whether a half-float picture can be drawn into
 * (tested by making one, not just by looking at the extension list). Safari and Firefox may hide the chip's name.
 */
function probeGraphics(): Pick<Hints, 'gpu' | 'maxTexture' | 'maxSamples' | 'maxAniso' | 'floatTargets'> {
  const none = { gpu: null, maxTexture: null, maxSamples: null, maxAniso: null, floatTargets: null };
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', ASK);
    if (!gl) {
      // WebGL 1 only: the sim cannot draw High (no multisampled half-float picture) and the name is all there is to go on.
      const old = canvas.getContext('webgl', ASK) as WebGLRenderingContext | null;
      if (!old) return none;
      const info = old.getExtension('WEBGL_debug_renderer_info');
      const name = info ? String(old.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
      old.getExtension('WEBGL_lose_context')?.loseContext();
      return { ...none, gpu: name || null, floatTargets: false };
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || null : null;
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    const out = {
      gpu,
      maxTexture: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || null,
      maxSamples: Number(gl.getParameter(gl.MAX_SAMPLES)),
      maxAniso: aniso ? Number(gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || null : null,
      floatTargets: halfFloatTarget(gl),
    };
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return out;
  } catch {
    return none;
  }
}

/** Makes a small RGBA16F picture and a framebuffer for it: true when the browser calls it complete. */
function halfFloatTarget(gl: WebGL2RenderingContext): boolean {
  try {
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return false;
    const texture = gl.createTexture(), buffer = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(buffer);
    gl.deleteTexture(texture);
    return ok;
  } catch {
    return false;
  }
}

/** True when the computer runs on a battery that is under a quarter full and not charging. Gives up after a moment (the call is missing in Firefox and Safari). */
export async function lowBattery(): Promise<boolean> {
  try {
    const get = (navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean; level: number }> }).getBattery;
    if (!get) return false;
    const b = await Promise.race([get.call(navigator), new Promise<null>(done => setTimeout(() => done(null), 200))]);
    return !!b && !b.charging && b.level < 0.25;
  } catch {
    return false;
  }
}

/** The longer side of the screen, in CSS pixels. */
export const screenLong = (): number => Math.max(screen.width || 0, screen.height || 0, innerWidth || 0);

/**
 * What a WebGPU adapter asked for with high-performance is called (Chrome 121+ `adapter.info`), or null where WebGPU is
 * missing or slow to answer. Used only to tell a player that a stronger card exists; the sim draws with WebGL.
 */
export async function webgpuCard(): Promise<string | null> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(o?: object): Promise<{ info?: { vendor?: string; architecture?: string; device?: string; description?: string } } | null> } }).gpu;
    if (!gpu) return null;
    const adapter = await Promise.race([gpu.requestAdapter({ powerPreference: POWER_PREFERENCE }), new Promise<null>(done => setTimeout(() => done(null), 1500))]);
    const i = adapter?.info;
    if (!i) return null;
    return (i.description || [i.vendor, i.architecture, i.device].filter(Boolean).join(' ')).trim() || null;
  } catch {
    return null;
  }
}
