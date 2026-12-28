import { db } from '@/lib/db/dexie';
import { safeImportProject } from '@/lib/schema';
import type { VersionAdapter } from './VersionAdapter';

const tables = [db.versions, db.versionDocs];

export const dexieVersionAdapter: VersionAdapter = {
  async list(projectId) {
    const records = await db.versions
      .where('projectId')
      .equals(projectId)
      .toArray();
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async read(id) {
    const record = await db.versionDocs.get(id);
    if (!record) return null;
    const result = safeImportProject(record.project);
    if (!result.ok)
      throw new Error(
        `Stored version ${id} is invalid: ${result.issues?.join('; ') ?? result.error}`,
      );
    return result.project;
  },

  async save(record, project) {
    await db.transaction('rw', tables, async () => {
      await db.versionDocs.put({
        id: record.id,
        projectId: record.projectId,
        project,
      });
      await db.versions.put(record);
    });
  },

  async rename(id, name) {
    await db.versions.update(id, { name });
  },

  async remove(id) {
    await db.transaction('rw', tables, async () => {
      await db.versions.delete(id);
      await db.versionDocs.delete(id);
    });
  },
};
