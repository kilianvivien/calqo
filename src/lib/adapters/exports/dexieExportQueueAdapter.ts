import { db } from '@/lib/db/dexie';
import type { ExportQueueAdapter } from './ExportQueueAdapter';

const tables = [db.exportJobs, db.exportBatches, db.exportFiles];

export const dexieExportQueueAdapter: ExportQueueAdapter = {
  async list() {
    return (await db.exportJobs.toArray()).sort(
      (a, b) => a.createdAt - b.createdAt,
    );
  },

  async add(batch, jobs) {
    await db.transaction('rw', tables, async () => {
      await db.exportBatches.put(batch);
      await db.exportJobs.bulkPut(jobs);
    });
  },

  async getBatch(id) {
    return (await db.exportBatches.get(id)) ?? null;
  },

  async save(job, file) {
    await db.transaction('rw', tables, async () => {
      if (file) await db.exportFiles.put({ id: job.id, blob: file });
      await db.exportJobs.put(job);
    });
  },

  async getFile(id) {
    return (await db.exportFiles.get(id))?.blob ?? null;
  },

  async remove(ids) {
    await db.transaction('rw', tables, async () => {
      await db.exportJobs.bulkDelete(ids);
      await db.exportFiles.bulkDelete(ids);
      const used = await db.exportJobs.orderBy('batchId').uniqueKeys();
      await db.exportBatches
        .where('id')
        .noneOf(used as string[])
        .delete();
    });
  },
};
