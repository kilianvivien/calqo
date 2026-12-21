import { db } from '@/lib/db/dexie';
import type { LibraryAdapter } from './LibraryAdapter';

export const dexieLibraryAdapter: LibraryAdapter = {
  async listItems() {
    return db.library.orderBy('updatedAt').reverse().toArray();
  },

  async getItem(id) {
    return (await db.library.get(id)) ?? null;
  },

  async saveItem(record) {
    await db.library.put(record);
  },

  async deleteItem(id) {
    await db.library.delete(id);
  },
};
