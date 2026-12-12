import fs from 'node:fs';

// brarchive: 8-byte magic, u32 count, u32 version, count × 256-byte entries
// (u8 name length, name, …, u32 offset, u32 size at +248), then the data.
export function readArchive(file) {
  const d = fs.readFileSync(file);
  const count = d.readUInt32LE(8);
  const dataStart = 16 + count * 256;
  const out = {};
  for (let k = 0; k < count; k++) {
    const e = 16 + k * 256;
    const name = d.subarray(e + 1, e + 1 + d[e]).toString('utf8');
    const off = d.readUInt32LE(e + 248), size = d.readUInt32LE(e + 252);
    out[name] = d.subarray(dataStart + off, dataStart + off + size);
  }
  return out;
}
