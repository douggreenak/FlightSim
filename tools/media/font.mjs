/**
 * ffmpeg's drawtext cannot read WOFF2, and the repo ships B612 (SIL OFL) only as WOFF2 in public/fonts, written by
 * tools/fonts.mjs without any table transform. This unwraps one into a plain TrueType file for the film's title cards.
 */
import { brotliDecompressSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];

/** A WOFF2 file (tables not transformed, as tools/fonts.mjs writes them) as a TrueType/OpenType file. */
export function woff2ToSfnt(woff) {
  if (woff.toString('latin1', 0, 4) !== 'wOF2') throw new Error('not a WOFF2 file');
  const count = woff.readUInt16BE(12), packedSize = woff.readUInt32BE(20);
  let at = 48;
  const tables = [];
  for (let i = 0; i < count; i++) {
    const flag = woff[at++], index = flag & 63, transform = flag >> 6;
    let tag;
    if (index === 63) { tag = woff.toString('latin1', at, at + 4); at += 4; } else tag = KNOWN[index];
    // glyf and loca: transform version 3 means "not transformed"; every other table: version 0.
    const plain = tag === 'glyf' || tag === 'loca' ? transform === 3 : transform === 0;
    if (!plain) throw new Error(`table ${tag} is transformed: only files from tools/fonts.mjs can be unwrapped`);
    let length = 0;
    for (;;) {
      const b = woff[at++];
      length = length * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    tables.push({ tag, length });
  }
  const data = brotliDecompressSync(woff.subarray(at, at + packedSize));
  const sorted = [];
  let cursor = 0;
  for (const t of tables) { sorted.push({ ...t, bytes: data.subarray(cursor, cursor + t.length) }); cursor += t.length; }
  sorted.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const n = sorted.length;
  const header = Buffer.alloc(12 + 16 * n);
  woff.copy(header, 0, 4, 8); // the font's own sfnt version
  header.writeUInt16BE(n, 4);
  const pow = 2 ** Math.floor(Math.log2(n));
  header.writeUInt16BE(pow * 16, 6);
  header.writeUInt16BE(Math.log2(pow), 8);
  header.writeUInt16BE(n * 16 - pow * 16, 10);
  const parts = [header];
  let offset = header.length;
  sorted.forEach((t, i) => {
    const e = 12 + 16 * i;
    header.write(t.tag, e, 'latin1');
    header.writeUInt32BE(0, e + 4); // checksums are not checked by FreeType
    header.writeUInt32BE(offset, e + 8);
    header.writeUInt32BE(t.length, e + 12);
    const pad = (4 - (t.length % 4)) % 4;
    parts.push(t.bytes, Buffer.alloc(pad));
    offset += t.length + pad;
  });
  return Buffer.concat(parts);
}

/** Writes a TrueType copy of a shipped WOFF2 font and returns its path. */
export function fontFile(woffPath, out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, woff2ToSfnt(readFileSync(woffPath)));
  return out;
}
