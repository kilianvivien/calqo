/** Walks the directory of a ZIP file, without unpacking anything. */

type Bytes = Uint8Array<ArrayBuffer>;
export interface ZipEntry {
  name: string;
  /** Set when the entry is encrypted. */
  locked: boolean;
  /** 0 is stored, 8 is deflated. */
  method: number;
  crc: number;
  /** Size after unpacking, as the file claims. */
  size: number;
  /** As stored in the file. */
  data: Bytes;
}

/** Throws a plain error when the file is damaged. */
export function* zipEntries(bytes: Bytes): Generator<ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const damaged = () => new Error('Damaged ZIP file');
  let end = bytes.length - 22;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < first) throw damaged();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw damaged();
    const packed = view.getUint32(at + 20, true);
    const length = view.getUint16(at + 28, true);
    const start = view.getUint32(at + 42, true);
    if (view.getUint32(start, true) !== 0x04034b50) throw damaged();
    const from =
      start +
      30 +
      view.getUint16(start + 26, true) +
      view.getUint16(start + 28, true);
    if (from + packed > end) throw damaged();
    yield {
      name: decoder.decode(bytes.subarray(at + 46, at + 46 + length)),
      locked: (view.getUint16(at + 8, true) & 1) === 1,
      method: view.getUint16(at + 10, true),
      crc: view.getUint32(at + 16, true),
      size: view.getUint32(at + 24, true),
      data: bytes.subarray(from, from + packed),
    };
    at +=
      46 +
      length +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
  }
}

/** Reads a stream to its end, unless it grows past `most` bytes. */
export async function readAll(
  stream: ReadableStream<Uint8Array<ArrayBuffer>>,
  most: number,
): Promise<Bytes | null> {
  const reader = stream.getReader();
  const chunks: Bytes[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > most) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
