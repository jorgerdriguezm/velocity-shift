// Binary glTF, read and written: just enough to regroup pieces without touching what is in them.
import { readFileSync } from 'node:fs';

export function readGlb(file) {
  const b = typeof file === 'string' ? readFileSync(file) : file;
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  const n = b.readUInt32LE(12);
  const json = JSON.parse(b.subarray(20, 20 + n).toString('utf8'));
  return { json, bin: b.subarray(28 + n), bytes: b.length };
}

export function writeGlb(json, bin) {
  const pad = (buf, fill) => (buf.length % 4 ? Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4), fill)]) : buf);
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const d = pad(bin, 0);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + j.length + d.length, 8);
  head.writeUInt32LE(j.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(d.length, 0);
  mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, j, mid, d]);
}

export const MESHOPT = 'EXT_meshopt_compression';

/** The bytes of one buffer view, as they are stored (packed, if it is a meshopt view). */
export const viewOf = ({ json, bin }, i) => {
  const v = json.bufferViews[i];
  const { byteOffset = 0, byteLength } = v.extensions?.[MESHOPT] ?? v;
  return bin.subarray(byteOffset, byteOffset + byteLength);
};
