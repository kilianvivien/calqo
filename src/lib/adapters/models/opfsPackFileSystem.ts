import type { InstalledMarker, PackFileSystem } from './packInstaller';

/** Browser pack storage in the Origin Private File System:
 *
 *   models/<packId>/<revision>/<artifact path>   staged then installed files
 *   models/<packId>/installed.json               marker, written last
 *
 * Staging writes straight into the revision directory; the marker is the only
 * thing that makes it count, so an interrupted install is simply not
 * installed and is cleared on the next install or removal. */

const ROOT = 'models';
const MARKER = 'installed.json';

type DirHandle = FileSystemDirectoryHandle;

function opfsAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  );
}

async function modelsRoot(): Promise<DirHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(ROOT, { create: true });
}

export async function readModelFile(
  id: string,
  revision: string,
  path: string,
) {
  const root = await modelsRoot();
  const pack = await root.getDirectoryHandle(id);
  const dir = await pack.getDirectoryHandle(revision);
  return (await dir.getFileHandle(path)).getFile();
}

async function dirAt(base: DirHandle, segments: string[]): Promise<DirHandle> {
  let dir = base;
  for (const segment of segments)
    dir = await dir.getDirectoryHandle(segment, { create: true });
  return dir;
}

async function removeEntry(dir: DirHandle, name: string): Promise<void> {
  try {
    await dir.removeEntry(name, { recursive: true });
  } catch (error) {
    if ((error as DOMException)?.name !== 'NotFoundError') throw error;
  }
}

export const opfsPackFileSystem: PackFileSystem = {
  supported: opfsAvailable,

  async beginStaging(packId, revision) {
    const packDir = await dirAt(await modelsRoot(), [packId]);
    // Re-installing the installed revision: drop the marker before touching
    // its files, so the pack never claims files that are being rewritten.
    const current = await opfsPackFileSystem.readMarker(packId);
    if (current?.revision === revision) await removeEntry(packDir, MARKER);
    // A previous interrupted attempt for this revision is discarded first.
    await removeEntry(packDir, revision);
    const revisionDir = await packDir.getDirectoryHandle(revision, {
      create: true,
    });
    return {
      async openWriter(path) {
        const segments = path.split('/');
        const fileName = segments.pop()!;
        const dir = await dirAt(revisionDir, segments);
        const file = await dir.getFileHandle(fileName, { create: true });
        const writable = await file.createWritable();
        return {
          write: (chunk) => writable.write(chunk as Uint8Array<ArrayBuffer>),
          close: () => writable.close(),
        };
      },
      async commit(marker) {
        // Older revisions are removed only once the new one is complete.
        for await (const name of (
          packDir as DirHandle & { keys(): AsyncIterable<string> }
        ).keys()) {
          if (name !== revision && name !== MARKER)
            await removeEntry(packDir, name);
        }
        const markerFile = await packDir.getFileHandle(MARKER, {
          create: true,
        });
        const writable = await markerFile.createWritable();
        await writable.write(JSON.stringify(marker));
        await writable.close();
      },
      async discard() {
        await removeEntry(packDir, revision);
      },
    };
  },

  async readMarker(packId) {
    try {
      const packDir = await (await modelsRoot()).getDirectoryHandle(packId);
      const file = await (await packDir.getFileHandle(MARKER)).getFile();
      return JSON.parse(await file.text()) as InstalledMarker;
    } catch {
      return null;
    }
  },

  async removePack(packId) {
    await removeEntry(await modelsRoot(), packId);
  },

  async freeBytes() {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate)
      return null;
    const { quota, usage } = await navigator.storage.estimate();
    if (typeof quota !== 'number' || typeof usage !== 'number') return null;
    return Math.max(0, quota - usage);
  },
};
