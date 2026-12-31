/**
 * B612 and B612 Mono, the typefaces Airbus and the Enac drew for cockpit displays (SIL OFL 1.1,
 * public/fonts/OFL.txt). Each display's canvas is drawn with them whether or not the visitor has
 * them installed, so a screen looks the same on every machine. Until they arrive the canvases
 * fall back to the system fonts, and `fontEpoch` changes so that cached text is drawn again.
 */
const FILES: [family: string, weight: string, file: string][] = [
  ['B612', '400', 'B612-Regular'], ['B612', '700', 'B612-Bold'],
  ['B612 Mono', '400', 'B612Mono-Regular'], ['B612 Mono', '700', 'B612Mono-Bold'],
];

let epoch = 0, started: Promise<void> | undefined;

/** Changes each time a font arrives: a display that kept its last text must redraw it. */
export const fontEpoch = () => epoch;

export function loadCockpitFonts(): Promise<void> {
  if (started) return started;
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return (started = Promise.resolve());
  const base = `${import.meta.env.BASE_URL}fonts/`;
  started = Promise.all(FILES.map(async ([family, weight, file]) => {
    try {
      const face = new FontFace(family, `url(${base}${file}.woff2) format("woff2")`, { weight });
      document.fonts.add(await face.load());
      epoch++;
    } catch { /* offline or blocked: the system fonts stay */ }
  })).then(() => undefined);
  return started;
}
