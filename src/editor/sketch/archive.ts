import { crc32, zipBytes } from '@/editor/export/zip';
import { DesignReadError } from '@/editor/interchange/model';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { readAll, zipEntries } from '@/lib/utils/unzip';
import { NEWEST_VERSION, OLDEST_VERSION } from './version';

/** Opens and packs the ZIP file that a Sketch document is. */

type Bytes = Uint8Array<ArrayBuffer>;
export type Json = Record<string, unknown>;

export interface SketchFile {
  meta: Json;
  document: Json;
  /** In the order of the document. */
  pages: Json[];
  /** Embedded pictures by their path. */
  images: Map<string, Bytes>;
}

/** What Calqo reads. Previews, fonts and shared libraries stay packed. */
const WANTED = /^(?:(?:document|meta)\.json|pages\/[^/]+\.json|images\/[^/]+)$/;

const isObject = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export async function readSketch(bytes: Bytes): Promise<SketchFile> {
  const files = new Map<string, Bytes>();
  let left = LIMITS.expandedBytes;
  try {
    for (const { name, locked, method, crc, data } of zipEntries(bytes)) {
      if (!WANTED.test(name)) continue;
      if (locked || files.has(name) || (method !== 0 && method !== 8))
        throw new DesignReadError('damaged');
      const content =
        method === 0
          ? data
          : await readAll(
              new Blob([data])
                .stream()
                .pipeThrough(new DecompressionStream('deflate-raw')),
              left,
            );
      if (!content || content.length > left)
        throw new DesignReadError('tooLarge');
      if (crc32(content) !== crc) throw new DesignReadError('damaged');
      left -= content.length;
      files.set(name, content);
    }
  } catch (error) {
    throw error instanceof DesignReadError
      ? error
      : new DesignReadError('damaged');
  }
  const parse = (name: string): Json => {
    const data = files.get(name);
    try {
      const value: unknown = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(data!),
      );
      if (isObject(value)) return value;
    } catch {
      // Reported below.
    }
    throw new DesignReadError('damaged');
  };
  const meta = parse('meta.json');
  const version = meta.version;
  if (typeof version !== 'number') throw new DesignReadError('damaged');
  if (version < OLDEST_VERSION || version > NEWEST_VERSION)
    throw new DesignReadError('sketchVersion');
  const document = parse('document.json');
  const list = Array.isArray(document.pages) ? document.pages : [];
  return {
    meta,
    document,
    pages: list.map((page) => {
      const ref = isObject(page) ? page._ref : null;
      if (typeof ref !== 'string') throw new DesignReadError('damaged');
      return parse(`${ref}.json`);
    }),
    images: new Map([...files].filter(([name]) => name.startsWith('images/'))),
  };
}

export function writeSketch(
  { meta, document, pages, images }: SketchFile,
  user: Json,
  preview: Bytes | undefined,
): Bytes {
  const encode = (value: Json) =>
    new TextEncoder().encode(JSON.stringify(value)) as Bytes;
  return zipBytes([
    { name: 'document.json', data: encode(document) },
    ...pages.map((page) => ({
      name: `pages/${page.do_objectID as string}.json`,
      data: encode(page),
    })),
    ...[...images].map(([name, data]) => ({ name, data })),
    ...(preview ? [{ name: 'previews/preview.png', data: preview }] : []),
    { name: 'user.json', data: encode(user) },
    { name: 'meta.json', data: encode(meta) },
  ]);
}
