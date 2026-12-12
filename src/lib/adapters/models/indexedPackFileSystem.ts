import Dexie, { type Table } from 'dexie';
import type { InstalledMarker, PackFileSystem } from './packInstaller';
import { opfsPackFileSystem } from './opfsPackFileSystem';

// WebKit can expose OPFS but deny access to its root in private contexts.
// Keep weights outside Calqo's project and backup database. A marker lookup
// never needs to bring a model into memory.
class PackDatabase extends Dexie {
  markers!: Table<InstalledMarker, string>;
  weights!: Table<
    { packId: string; files: Map<string, Uint8Array<ArrayBuffer>[]> },
    string
  >;

  constructor() {
    super('calqo-models');
    this.version(1).stores({ markers: 'packId', weights: 'packId' });
  }
}

const db = new PackDatabase();

export const indexedPackFileSystem: PackFileSystem = {
  supported: () => typeof indexedDB !== 'undefined',
  freeBytes: opfsPackFileSystem.freeBytes,
  async readMarker(id) {
    return (await db.markers.get(id)) ?? null;
  },
  async beginStaging(packId) {
    const files = new Map<string, Uint8Array<ArrayBuffer>[]>();
    let bytes = 0;
    return {
      async openWriter(path) {
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        files.set(path, chunks);
        return {
          async write(chunk) {
            bytes += chunk.byteLength;
            if (bytes > 32 * 1024 ** 2)
              throw Error('Model too large for browser storage');
            chunks.push(chunk.slice());
          },
          async close() {},
        };
      },
      async commit(marker) {
        await db.transaction('rw', db.weights, db.markers, async () => {
          await db.weights.put({ packId, files });
          await db.markers.put(marker);
        });
      },
      async discard() {
        files.clear();
      },
    };
  },
  async removePack(id) {
    await db.transaction('rw', db.weights, db.markers, async () => {
      await db.weights.delete(id);
      await db.markers.delete(id);
    });
  },
};

export async function readIndexedModelFile(id: string, path: string) {
  const chunks = (await db.weights.get(id))?.files.get(path);
  if (!chunks) throw Error('Missing model data');
  return new Blob(chunks);
}
