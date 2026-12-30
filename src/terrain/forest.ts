/** Trees are placed where the satellite picture looks like forest: dark, green and grainy. */
export const GRID = 40;

/** Positions as fractions (u east, v south) of a tile, from a GRID x GRID copy of its imagery, top row north. */
export function treeSpots(rgba: Uint8ClampedArray): [number, number][] {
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
      const jitter = (n: number) => (Math.abs(Math.sin((x * 127.1 + y * 311.7 + n) * 43758.5453)) % 1);
      spots.push([(x + jitter(1)) / GRID, (y + jitter(2)) / GRID]);
    }
  }
  return spots;
}
