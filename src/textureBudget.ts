/**
 * How big the aircraft's pictures may be on each graphics tier. A 4096 pixel paint with its mipmaps takes 85 MB of
 * graphics memory, and the 737 and the Cessna together hold some 400 MB of pictures at their file sizes: more than a
 * phone or a school laptop's shared memory can spare. Low and Medium so draw the pictures smaller (the browser
 * scales them as it decodes, and the full-size copy is let go). Pure logic only, so that it can be tested.
 */
import type { Tier } from './quality';

/** The longest side, in pixels, a picture may be drawn at. */
export const TEXTURE_CAP: Record<Tier, number> = { low: 1024, medium: 2048, normal: 4096, high: 4096 };

/** The size to draw a picture at: its own if it fits, otherwise scaled down evenly so that the longer side is `cap`. */
export function fitSize(width: number, height: number, cap: number): [number, number] {
  const longest = Math.max(width, height);
  if (!(longest > cap) || !(cap >= 1)) return [width, height];
  const k = cap / longest;
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}

/** Graphics memory a picture takes as plain 8-bit colour, with the full chain of mipmaps (a third more) unless `mips` is false. */
export const textureBytes = (width: number, height: number, mips = true) => Math.round(width * height * 4 * (mips ? 4 / 3 : 1));

/** Pictures of a flight deck or cabin are seen from a metre or two away and never need more than this, whatever the tier. */
export const INTERIOR_CAP = 2048;
const INTERIOR = /(^|[/-])(Cockpit|Interior|interior|cabin|panel|Panel|yoke|pedal)/;

/** The Cessna cabin's baked glow pictures (how the lining and panel light up at night): soft light, nothing sharp in them, and three of them at 1024 take 16 MB. */
export const GLOW_CAP = 512;
const GLOW = /^c172p-Models-[\w-]*glow\.webp$/;

/** The longest side to draw the picture in file `url` at: the tier's cap, and for a cabin or flight deck picture no more than `INTERIOR_CAP`. */
export function capFor(url: string, cap: number): number {
  const name = url.slice(url.lastIndexOf('/') + 1);
  if (GLOW.test(name)) return Math.min(cap, GLOW_CAP);
  return INTERIOR.test(name) ? Math.min(cap, INTERIOR_CAP) : cap;
}
