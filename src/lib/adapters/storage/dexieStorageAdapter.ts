import { db } from '@/lib/db/dexie';
import {
  safeImportProject,
  type CalqoArtboard,
  type CalqoProject,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import type { ProjectSummary, StorageAdapter } from './StorageAdapter';

/** The stored revision of each artboard this window has written. Artboards never
 * change in place, so the same object is the same content. */
const revisions = new WeakMap<CalqoArtboard, string>();

export const dexieStorageAdapter: StorageAdapter = {
  async listProjects(): Promise<ProjectSummary[]> {
    const records = await db.projects.orderBy('updatedAt').reverse().toArray();
    return records.map((r) => ({
      id: r.id,
      name: r.name,
      updatedAt: r.updatedAt,
      createdAt: r.createdAt,
    }));
  },

  async getProject(id): Promise<CalqoProject | null> {
    const record = await db.transaction('r', db.projects, db.boards, async () => {
      const found = await db.projects.get(id);
      if (!found?.boards) return found;
      const boards = await db.boards.bulkGet(
        found.boards.map((board) => [id, board.id] as [string, string]),
      );
      if (boards.some((board) => !board))
        throw new Error(`Stored project ${id} is missing an artboard.`);
      return {
        ...found,
        project: { ...found.project, artboards: boards.map((b) => b!.board) },
      };
    });
    if (!record) return null;
    // Validate/migrate on read so a stale or hand-edited record can't poison the
    // running app; a hard failure surfaces rather than silently corrupting state.
    const result = safeImportProject(record.project);
    if (!result.ok) {
      throw new Error(
        `Stored project ${id} is invalid: ${result.issues?.join('; ') ?? result.error}`,
      );
    }
    return result.project;
  },

  async saveProject(project): Promise<void> {
    const { id, artboards } = project;
    const written: [CalqoArtboard, string][] = [];
    // Boards are stored by id. A damaged file could repeat one; keep it whole.
    const split = new Set(artboards.map((b) => b.id)).size === artboards.length;
    // One transaction, so a crash keeps the last complete save.
    await db.transaction('rw', db.projects, db.boards, async () => {
      const stored = (await db.projects.get(id))?.boards ?? [];
      const storedRevision = new Map(stored.map((b) => [b.id, b.revision]));
      const boards = (split ? artboards : []).map((board) => {
        const known = Object.isFrozen(board) && revisions.get(board);
        // Another window may have saved since: compare with what is stored.
        if (known && storedRevision.get(board.id) === known)
          return { id: board.id, revision: known };
        const revision = createId('rev');
        written.push([board, revision]);
        return { id: board.id, revision };
      });
      const kept = new Set(boards.map((board) => board.id));
      await db.boards.bulkDelete(
        stored
          .filter((board) => !kept.has(board.id))
          .map((board) => [id, board.id] as [string, string]),
      );
      await db.boards.bulkPut(
        written.map(([board, revision]) => ({
          projectId: id,
          id: board.id,
          revision,
          board,
        })),
      );
      await db.projects.put({
        id,
        name: project.name,
        schemaVersion: project.schemaVersion,
        updatedAt: project.updatedAt,
        createdAt: project.createdAt,
        project: split ? { ...project, artboards: [] } : project,
        ...(split && { boards }),
      });
    });
    for (const [board, revision] of written) revisions.set(board, revision);
  },

  async deleteProject(id): Promise<void> {
    await db.transaction(
      'rw',
      [
        db.projects,
        db.boards,
        db.assets,
        db.agentChats,
        db.versions,
        db.versionDocs,
      ],
      async () => {
        await db.agentChats.where('projectId').equals(id).delete();
        await db.projects.delete(id);
        await db.boards.where('projectId').equals(id).delete();
        await db.assets.where('projectId').equals(id).delete();
        await db.versions.where('projectId').equals(id).delete();
        await db.versionDocs.where('projectId').equals(id).delete();
      },
    );
  },
};
