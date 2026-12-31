#!/usr/bin/env node
// Packs the cockpit fonts as WOFF2 into public/fonts/.
//
//   git clone --depth 1 https://github.com/polarsys/b612 .cache/fonts/b612     (SIL OFL-1.1)
//   node tools/fonts.mjs
//
// B612 and B612 Mono were designed by Airbus and the Enac for cockpit displays; the licence
// (OFL.txt) is copied beside the files. There is no font tool on the development machines, so
// this writes the WOFF2 wrapper itself: the sfnt tables go through Brotli (built into Node)
// unchanged ("null transform", version 3 for glyf and loca, which every browser accepts).
import { brotliCompressSync, constants } from 'node:zlib';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const SOURCE = '.cache/fonts/b612';
const OUT = 'public/fonts';
const FILES = [['B612-Regular', 'B612-Regular'], ['B612-Bold', 'B612-Bold'], ['B612Mono-Regular', 'B612Mono-Regular'], ['B612Mono-Bold', 'B612Mono-Bold']];
const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];

/** A number in WOFF2's variable-length form: seven bits a byte, high bit set on all but the last. */
function base128(n) {
  const bytes = [n & 0x7f];
  for (n = Math.floor(n / 128); n > 0; n = Math.floor(n / 128)) bytes.unshift((n & 0x7f) | 0x80);
  return Buffer.from(bytes);
}

export function woff2(ttf) {
  const count = ttf.readUInt16BE(4);
  const tables = [];
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    const tag = ttf.toString('latin1', at, at + 4), offset = ttf.readUInt32BE(at + 8), length = ttf.readUInt32BE(at + 12);
    tables.push({ tag, data: ttf.subarray(offset, offset + length) });
  }
  // loca follows glyf directly in the directory.
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const loca = tables.findIndex(t => t.tag === 'loca'), glyf = tables.findIndex(t => t.tag === 'glyf');
  if (loca >= 0 && glyf >= 0) tables.splice(glyf + 1, 0, ...tables.splice(loca, 1));
  const directory = Buffer.concat(tables.map(({ tag, data }) => {
    const index = KNOWN.indexOf(tag);
    const flags = (index >= 0 ? index : 63) | (tag === 'glyf' || tag === 'loca' ? 3 << 6 : 0);
    return Buffer.concat([Buffer.from([flags]), index >= 0 ? Buffer.alloc(0) : Buffer.from(tag, 'latin1'), base128(data.length)]);
  }));
  const packed = brotliCompressSync(Buffer.concat(tables.map(t => t.data)), { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT } });
  const sfnt = 12 + 16 * tables.length + tables.reduce((n, t) => n + ((t.data.length + 3) & ~3), 0);
  const size = 48 + directory.length + ((packed.length + 3) & ~3);
  const header = Buffer.alloc(48);
  header.write('wOF2', 0, 'latin1');
  ttf.copy(header, 4, 0, 4);
  header.writeUInt32BE(size, 8);
  header.writeUInt16BE(tables.length, 12);
  header.writeUInt32BE(sfnt, 16);
  header.writeUInt32BE(packed.length, 20);
  header.writeUInt16BE(1, 24); // Font version, as the file's own.
  return Buffer.concat([header, directory, packed, Buffer.alloc(((packed.length + 3) & ~3) - packed.length)]);
}

if (process.argv[1]?.endsWith('fonts.mjs')) {
  if (!existsSync(SOURCE)) throw new Error(`Clone https://github.com/polarsys/b612 to ${SOURCE} first`);
  mkdirSync(OUT, { recursive: true });
  for (const [from, to] of FILES) {
    const out = woff2(readFileSync(`${SOURCE}/fonts/ttf/${from}.ttf`));
    writeFileSync(`${OUT}/${to}.woff2`, out);
    console.log(to, out.length);
  }
  copyFileSync(`${SOURCE}/OFL.txt`, `${OUT}/OFL.txt`);
  writeFileSync(`${OUT}/CREDITS.txt`, `B612 and B612 Mono
==================

Typefaces made for cockpit displays by Airbus, the Enac and the PolarSys / Eclipse
working group (Thierry Gonzalez, Nicolas Chauvin, Jean-Luc Vinot and others).
https://github.com/polarsys/b612 , https://b612-font.com

Licence: SIL Open Font License 1.1. The full text is in OFL.txt beside this file.
The files here are the originals repacked as WOFF2 (tools/fonts.mjs); the glyphs are not changed.
`);
}
