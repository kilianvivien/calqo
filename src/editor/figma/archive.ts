import { crc32, zipBytes } from '@/editor/export/zip';
import { DIGEST, manifestSchema, type FigManifest } from './format';
import { sha256 } from './hash';
import { PACKAGE_FORMAT, PACKAGE_VERSION } from './version';

/** Reads and writes the package file. The plugin's window uses this too. */

type Bytes = Uint8Array<ArrayBuffer>;
export interface FigPackage {
  manifest: FigManifest;
  /** By SHA-256. */
  images: Map<string, Bytes>;
  /** Reference picture of each page, where there is one. */
  renders: (Bytes | undefined)[];
}

/** `other` is a ZIP file of something else, `newer` one from a later version. */
export class PackageError extends Error {
  readonly code: 'other' | 'newer' | 'damaged' | 'tooLarge';
  constructor(code: PackageError['code']) {
    super(`Figma package: ${code}`);
    this.code = code;
  }
}

const NAME =
  /^(?:manifest\.json|images\/[0-9a-f]{64}|render\/(?:0|[1-9]\d{0,3})\.png)$/;

/** The files in the archive. Only names that a package has, stored without
 * compression, each once and with a matching checksum. */
function unzip(bytes: Bytes): Map<string, Bytes> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const damaged = () => new PackageError('damaged');
  let end = bytes.length - 22;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < first) throw damaged();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, Bytes>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw damaged();
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const crc = view.getUint32(at + 16, true);
      const packed = view.getUint32(at + 20, true);
      const size = view.getUint32(at + 24, true);
      const length = view.getUint16(at + 28, true);
      const extra = view.getUint16(at + 30, true);
      const comment = view.getUint16(at + 32, true);
      const start = view.getUint32(at + 42, true);
      const name = decoder.decode(bytes.subarray(at + 46, at + 46 + length));
      at += 46 + length + extra + comment;
      if (i === 0 && !NAME.test(name)) throw new PackageError('other');
      if (
        !NAME.test(name) ||
        files.has(name) ||
        flags & 1 ||
        method !== 0 ||
        packed !== size ||
        view.getUint32(start, true) !== 0x04034b50
      )
        throw damaged();
      const from =
        start +
        30 +
        view.getUint16(start + 26, true) +
        view.getUint16(start + 28, true);
      if (from + size > end) throw damaged();
      const data = bytes.subarray(from, from + size);
      if (crc32(data) !== crc) throw damaged();
      files.set(name, data);
    }
  } catch (error) {
    // Reading past the end or a name that is not UTF-8.
    throw error instanceof PackageError ? error : damaged();
  }
  return files;
}

export function readPackage(bytes: Bytes): FigPackage {
  const files = unzip(bytes);
  const text = files.get('manifest.json');
  if (!text) throw new PackageError('other');
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(text));
  } catch {
    throw new PackageError('damaged');
  }
  const head = raw as { format?: unknown; version?: unknown } | null;
  if (head?.format !== PACKAGE_FORMAT) throw new PackageError('other');
  if (typeof head.version === 'number' && head.version > PACKAGE_VERSION)
    throw new PackageError('newer');
  let result;
  try {
    result = manifestSchema.safeParse(raw);
  } catch {
    // Nested deeper than the stack allows.
    throw new PackageError('damaged');
  }
  if (!result.success) {
    console.error('[Calqo] Figma package is not valid', result.error.issues[0]);
    throw new PackageError('damaged');
  }
  const manifest = result.data;
  const images = new Map<string, Bytes>();
  for (const digest of Object.keys(manifest.images)) {
    const data = files.get(`images/${digest}`);
    if (!data || !DIGEST.test(digest) || sha256(data) !== digest)
      throw new PackageError('damaged');
    images.set(digest, data);
  }
  return {
    manifest,
    images,
    renders: manifest.pages.map((page, i) =>
      page.render ? files.get(`render/${i}.png`) : undefined,
    ),
  };
}

export function writePackage({ manifest, images, renders }: FigPackage): Bytes {
  const encode = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value)) as Bytes;
  return zipBytes([
    { name: 'manifest.json', data: encode(manifest) },
    ...renders.flatMap((data, i) =>
      data ? [{ name: `render/${i}.png`, data }] : [],
    ),
    ...[...images].map(([digest, data]) => ({
      name: `images/${digest}`,
      data,
    })),
  ]);
}
