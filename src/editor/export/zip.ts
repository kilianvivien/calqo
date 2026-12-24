/** Minimal, dependency-free ZIP writer (STORE method — no compression).
 *
 * Calqo exports are PNG/JPEG/WebP (already compressed) or small SVG/HTML text,
 * so storing rather than deflating keeps the encoder tiny while producing valid
 * archives every reader accepts. Bundling a multi-artboard export into one ZIP
 * sidesteps the browser's block on multiple sequential programmatic downloads,
 * which is why "export all" previously only ever saved the first artboard. */

export interface ZipEntry {
  /** Path inside the archive, e.g. `my-post-page-2.png`. */
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** One stored file, as its headers describe it. */
export interface ZipRecord {
  name: string;
  size: number;
  crc: number;
  /** Where its local header starts. */
  offset: number;
}

type Bytes = Uint8Array<ArrayBuffer>;

export function zipLocalHeader({ name, size, crc }: ZipRecord): Bytes {
  const nameBytes = new TextEncoder().encode(name);
  const local = new Uint8Array(30 + nameBytes.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true); // signature
  lv.setUint16(4, 20, true); // version needed
  lv.setUint16(6, 0x0800, true); // flags: UTF-8 filename
  lv.setUint16(8, 0, true); // method: store
  lv.setUint16(10, 0, true); // mod time
  lv.setUint16(12, 0x21, true); // mod date (1980-01-01)
  lv.setUint32(14, crc, true);
  lv.setUint32(18, size, true); // compressed size
  lv.setUint32(22, size, true); // uncompressed size
  lv.setUint16(26, nameBytes.length, true);
  lv.setUint16(28, 0, true); // extra length
  local.set(nameBytes, 30);
  return local;
}

/** The central directory and end record that follow the files. */
export function zipDirectory(records: ZipRecord[], offset: number): Bytes {
  const names = records.map(({ name }) => new TextEncoder().encode(name));
  const centralSize = names.reduce((sum, name) => sum + 46 + name.length, 0);
  const out = new Uint8Array(centralSize + 22);
  let at = 0;
  records.forEach((record, i) => {
    const cv = new DataView(out.buffer, at);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // flags: UTF-8
    cv.setUint16(10, 0, true); // method
    cv.setUint16(12, 0, true); // mod time
    cv.setUint16(14, 0x21, true); // mod date
    cv.setUint32(16, record.crc, true);
    cv.setUint32(20, record.size, true);
    cv.setUint32(24, record.size, true);
    cv.setUint16(28, names[i].length, true);
    // Extra, comment, disk number and attributes stay zero.
    cv.setUint32(42, record.offset, true); // local header offset
    out.set(names[i], at + 46);
    at += 46 + names[i].length;
  });
  const ev = new DataView(out.buffer, at);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, records.length, true); // records on this disk
  ev.setUint16(10, records.length, true); // total records
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true); // central dir offset
  return out;
}

/** Build a valid ZIP archive (STORE method) as raw bytes. */
function zipChunks(entries: ZipEntry[]) {
  const parts: Uint8Array[] = [];
  const records: ZipRecord[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const record = { name, size: data.length, crc: crc32(data), offset };
    const local = zipLocalHeader(record);
    records.push(record);
    parts.push(local, data);
    offset += local.length + data.length;
  }
  return [...parts, zipDirectory(records, offset)];
}

export function zipBytes(entries: ZipEntry[]): Uint8Array<ArrayBuffer> {
  const chunks = zipChunks(entries);
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

/** Build a valid ZIP archive (STORE method) as a downloadable Blob. */
export function createZip(entries: ZipEntry[]): Blob {
  return new Blob(zipChunks(entries) as BlobPart[], { type: 'application/zip' });
}

/** Read a Blob into a Uint8Array — convenience for assembling {@link ZipEntry}. */
export async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}
