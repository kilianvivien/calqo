import { compute, files, type FileSink, type SavedFile } from '@/lib/adapters';
import { isPhoneLayout } from '@/lib/hooks/useResponsiveMode';
import { isTauri } from '@/lib/platform/runtime';
import { crc32, zipDirectory, zipLocalHeader, type ZipRecord } from './zip';

/**
 * ZIP export that never holds a whole batch in memory. Files are rendered one
 * at a time. They go straight to disk where the app or browser can write to a
 * chosen file. Elsewhere they are saved as numbered archives of a bounded
 * size, each released before the next one starts.
 */

/** ZIP without the 64-bit extension ends at 4 GB and 65,535 files. */
const FORMAT_BYTES = 3.9 * 1024 ** 3;
const FORMAT_FILES = 65_000;

export function archivePartBytes(phone = isPhoneLayout()): number {
  return (phone ? 48 : 192) * 1024 ** 2;
}

/** Large files are read in the worker. Each finishes before the next starts. */
async function checksum(blob: Blob): Promise<number> {
  return blob.size > 1024 ** 2
    ? compute.run<Blob, number>('zip.checksum', blob)
    : crc32(new Uint8Array(await blob.arrayBuffer()));
}

/** Collects one archive as references to its files, without copying them. */
function createArchive(sink: FileSink | null) {
  const parts: BlobPart[] = [];
  const records: ZipRecord[] = [];
  const names = new Set<string>();
  let size = 0;
  const write = async (data: Uint8Array<ArrayBuffer> | Blob) => {
    if (sink) await sink.write(data);
    else parts.push(data);
    size += data instanceof Blob ? data.size : data.length;
  };
  return {
    get size() {
      return size;
    },
    get count() {
      return records.length;
    },
    async add(name: string, blob: Blob) {
      if (names.has(name)) throw new Error(`Duplicate file name: ${name}`);
      names.add(name);
      const record = {
        name,
        size: blob.size,
        crc: await checksum(blob),
        offset: size,
      };
      await write(zipLocalHeader(record));
      await write(blob);
      records.push(record);
    },
    async finish(): Promise<Blob> {
      await write(zipDirectory(records, size));
      return new Blob(parts, { type: 'application/zip' });
    },
  };
}

export interface ArchiveOptions {
  /** Each renders one file, in order. */
  files: (() => Promise<{ name: string; blob: Blob }>)[];
  /** Archive name, ending in `.zip`. */
  name: string;
  /** Rough total. A browser asks where to save only for a large batch. */
  expectedBytes?: number;
  signal: AbortSignal;
  onProgress?: (done: number) => void;
  /** Saves one numbered part. Resolves once the user has it. */
  savePart: (
    blob: Blob,
    name: string,
    part: number,
  ) => Promise<SavedFile | void>;
  /** Tests set these; the defaults follow the device. */
  partBytes?: number;
  openSink?: typeof files.openSink;
}

export interface ArchiveResult {
  parts: number;
  path: string | null;
}

/** Call it directly from the click, so the browser may ask for a file. */
export async function exportArchive({
  files: jobs,
  name,
  expectedBytes = 0,
  signal,
  onProgress,
  savePart,
  partBytes = archivePartBytes(),
  openSink = files.openSink?.bind(files),
}: ArchiveOptions): Promise<ArchiveResult> {
  const direct = isTauri || expectedBytes > partBytes;
  const sink = (direct && (await openSink?.(name))) || null;
  const limit = sink ? FORMAT_BYTES : partBytes;
  let archive = createArchive(sink);
  let parts = 0;
  let path: string | null = null;
  const save = async (last: boolean) => {
    const blob = await archive.finish();
    signal.throwIfAborted();
    parts++;
    const saved = sink
      ? await sink.close()
      : await savePart(
          blob,
          last && parts === 1 ? name : name.replace(/\.zip$/, `-${parts}.zip`),
          parts,
        );
    path = saved?.path ?? path;
    archive = createArchive(null);
  };
  try {
    signal.throwIfAborted();
    for (const [i, render] of jobs.entries()) {
      const { name: file, blob } = await render();
      signal.throwIfAborted();
      if (
        archive.count &&
        (archive.size + blob.size > limit || archive.count >= FORMAT_FILES)
      ) {
        if (sink) throw new Error('The archive would exceed 4 GB.');
        await save(false);
      }
      await archive.add(file, blob);
      signal.throwIfAborted();
      onProgress?.(i + 1);
    }
    await save(true);
    return { parts, path };
  } catch (error) {
    await sink?.abort();
    throw error;
  }
}
