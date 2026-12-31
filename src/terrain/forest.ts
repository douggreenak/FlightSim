/** Trees are placed where the satellite picture looks like forest: dark, green and grainy. */
export const GRID = 40;

/**
 * Positions as fractions (u east, v south) of a tile, from a GRID x GRID copy of its imagery, top row north.
 * Wide tiles ask for `extra` more trees in each square, to keep their stands as thick as the close ones.
 */
export function treeSpots(rgba: Uint8ClampedArray, extra = 0): [number, number][] {
  const luma = (x: number, y: number) => {
    const i = (Math.max(0, Math.min(GRID - 1, y)) * GRID + Math.max(0, Math.min(GRID - 1, x))) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };
  const spots: [number, number][] = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const i = (y * GRID + x) * 4, [r, g, b] = [rgba[i], rgba[i + 1], rgba[i + 2]];
      const light = luma(x, y);
      if (g < r * 1.08 || g < b * 0.97 || light > 110 || light < 30) continue;
      // Grass and water are smooth; a canopy is not.
      const grain = [[1, 0], [-1, 0], [0, 1], [0, -1]].reduce((sum, [dx, dy]) => sum + Math.abs(luma(x + dx, y + dy) - light), 0) / 4;
      if (grain < 4) continue;
      // Shift each tree within its square so no rows show; the same every time.
      const jitter = (n: number) => {
        let k = Math.imul(x * 374761393 + y * 668265263 + n * 362437, 1274126177);
        k = Math.imul(k ^ (k >>> 15), 2246822519);
        return ((k ^ (k >>> 13)) >>> 0) / 4294967296;
      };
      const within = (v: number) => Math.max(0, Math.min(0.999, v));
      for (let e = 0; e <= extra; e++) spots.push([within((x + jitter(1 + 2 * e) * 1.8 - 0.4) / GRID), within((y + jitter(2 + 2 * e) * 1.8 - 0.4) / GRID)]);
      // Spruce grows in dense stands with gaps between, not evenly spaced: some patches get a second tree beside each.
      const stand = (() => {
        let k = Math.imul(Math.floor(x / 4) * 374761393 + Math.floor(y / 4) * 668265263, 1274126177);
        k = Math.imul(k ^ (k >>> 15), 2246822519);
        return ((k ^ (k >>> 13)) >>> 0) / 4294967296;
      })();
      if (jitter(6) < (stand > 0.45 ? 0.75 : 0.1)) for (let e = 0; e <= extra; e++) spots.push([within((x + jitter(7 + 2 * e) * 2.4 - 0.7) / GRID), within((y + jitter(8 + 2 * e) * 2.4 - 0.7) / GRID)]);
    }
  }
  return spots;
}
