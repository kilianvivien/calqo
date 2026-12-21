import type { LibraryAsset, LibraryItemRecord } from '@/lib/db/dexie';

export type { LibraryAsset, LibraryItemRecord };

/** Persistence boundary for the local cross-project library (1.2): saved
 * components and assets. Templates live in the starter library. Items carry
 * their asset bytes, so inserting one never depends on another project. */
export interface LibraryAdapter {
  listItems(): Promise<LibraryItemRecord[]>;
  getItem(id: string): Promise<LibraryItemRecord | null>;
  saveItem(record: LibraryItemRecord): Promise<void>;
  deleteItem(id: string): Promise<void>;
}
