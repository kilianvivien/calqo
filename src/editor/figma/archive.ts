import { crc32, zipBytes } from '@/editor/export/zip';
import { zipEntries } from '@/lib/utils/unzip';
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
  /** From an app that cannot follow a design over time, so frames are only ever
   * copied. */
  copies?: true;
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
  const files = new Map<string, Bytes>();
  try {
    for (const { name, locked, method, crc, size, data } of zipEntries(bytes)) {
      if (!files.size && !NAME.test(name)) throw new PackageError('other');
      if (
        !NAME.test(name) ||
        files.has(name) ||
        locked ||
        method !== 0 ||
        data.length !== size ||
        crc32(data) !== crc
      )
        throw new PackageError('damaged');
      files.set(name, data);
    }
  } catch (error) {
    throw error instanceof PackageError ? error : new PackageError('damaged');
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
