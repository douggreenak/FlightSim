import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
// @ts-expect-error The packer is a plain script.
import { woff2 } from '../tools/fonts.mjs';

const SOURCE = '.cache/fonts/b612/fonts/ttf/B612Mono-Bold.ttf';

describe('shipped cockpit fonts', () => {
  for (const name of ['B612-Regular', 'B612-Bold', 'B612Mono-Regular', 'B612Mono-Bold']) {
    it(`${name} is a WOFF2 file that is the size it says`, () => {
      const file = readFileSync(`public/fonts/${name}.woff2`);
      expect(file.toString('latin1', 0, 4)).toBe('wOF2');
      expect(file.readUInt32BE(8)).toBe(file.length);
      expect(file.length).toBeLessThan(80_000);
    });
  }
  it('ships its licence', () => {
    expect(readFileSync('public/fonts/OFL.txt', 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(readFileSync('public/fonts/CREDITS.txt', 'utf8')).toContain('B612');
  });
  it.skipIf(!existsSync(SOURCE))('packs a font so that Brotli gives back its tables', () => {
    const ttf = readFileSync(SOURCE), out: Buffer = woff2(ttf);
    const count = out.readUInt16BE(12), compressed = out.readUInt32BE(20);
    expect(count).toBe(ttf.readUInt16BE(4));
    // Directory: a flag byte (5 bits of tag number, or 63 and four letters), then the length as base-128.
    let at = 48, total = 0;
    for (let i = 0; i < count; i++) {
      const flag = out[at++];
      if ((flag & 63) === 63) at += 4;
      let n = 0, byte;
      do { byte = out[at++]; n = n * 128 + (byte & 127); } while (byte & 128);
      total += n;
    }
    expect(brotliDecompressSync(out.subarray(at, at + compressed)).length).toBe(total);
    expect(out.readUInt32BE(16)).toBeGreaterThan(total);
  });
});
