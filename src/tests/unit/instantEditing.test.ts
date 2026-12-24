import 'fake-indexeddb/auto';
import { produce } from 'immer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storage } from '@/lib/adapters';
import { db } from '@/lib/db/dexie';
import {
  createDefaultProject,
} from '@/lib/schema/defaults';
import { isAbort, useProgressStore, withProgress } from '@/lib/state/progressStore';
import { isInteracting, whenSettled } from '@/lib/utils/interaction';
import type { CalqoProject } from '@/lib/schema';

function threeBoards(): CalqoProject {
  const project = createDefaultProject();
  return produce(project, (draft) => {
    for (const id of ['b2', 'b3'])
      draft.artboards.push({ ...structuredClone(project.artboards[0]), id, name: id });
  });
}
const rename = (project: CalqoProject, board: number, name: string) =>
  produce(project, (draft) => {
    draft.artboards[board].name = name;
  });
const revisions = async (id: string) =>
  (await db.projects.get(id))!.boards!.map((board) => board.revision);

describe('saving only the artboards that changed', () => {
  beforeEach(async () => {
    await Promise.all([db.projects.clear(), db.boards.clear()]);
  });

  it('keeps unchanged artboards and round-trips the document', async () => {
    const project = threeBoards();
    await storage.saveProject(project);
    const before = await revisions(project.id);
    const edited = rename(project, 1, 'Edited');
    const put = vi.spyOn(db.boards, 'bulkPut');
    await storage.saveProject(edited);
    expect(put.mock.calls[0][0]).toHaveLength(1);
    put.mockRestore();
    const after = await revisions(project.id);
    expect([after[0], after[2]]).toEqual([before[0], before[2]]);
    expect(after[1]).not.toBe(before[1]);
    expect(await storage.getProject(project.id)).toEqual(edited);
  });

  it('follows reordered and removed artboards', async () => {
    const project = threeBoards();
    await storage.saveProject(project);
    const next = produce(project, (draft) => {
      draft.artboards.shift();
      draft.artboards.reverse();
    });
    await storage.saveProject(next);
    expect((await storage.getProject(project.id))!.artboards.map((b) => b.id)).toEqual(['b3', 'b2']);
    expect(await db.boards.count()).toBe(2);
  });

  it('writes everything again when another window saved in between', async () => {
    const project = threeBoards();
    await storage.saveProject(project);
    // Another window has its own copies of the artboards.
    await storage.saveProject(rename(structuredClone(project) as CalqoProject, 0, 'Theirs'));
    const ours = rename(project, 2, 'Ours');
    await storage.saveProject(ours);
    expect(await storage.getProject(project.id)).toEqual(ours);
  });

  it('opens projects saved by 1.2 and moves them over on save', async () => {
    const project = threeBoards();
    const { id, name, schemaVersion, createdAt, updatedAt } = project;
    await db.projects.put({ id, name, schemaVersion, createdAt, updatedAt, project });
    expect(await storage.getProject(id)).toEqual(project);
    await storage.saveProject(project);
    expect(await db.boards.count()).toBe(3);
    expect(await storage.getProject(id)).toEqual(project);
  });

  it('recovers the last complete save when autosave crashes after writing boards', async () => {
    const project = threeBoards();
    await storage.saveProject(project);
    const put = vi.spyOn(db.projects, 'put').mockRejectedValueOnce(new Error('crash'));
    const edited = rename(project, 0, 'Lost');
    await expect(storage.saveProject(edited)).rejects.toThrow('crash');
    put.mockRestore();
    expect(await storage.getProject(project.id)).toEqual(project);
    await storage.saveProject(edited);
    expect(await storage.getProject(project.id)).toEqual(edited);
  });

  it('keeps a document whose artboards share an id whole', async () => {
    const project = produce(threeBoards(), (draft) => {
      draft.artboards[2].id = 'b2';
    });
    await storage.saveProject(project);
    expect((await storage.getProject(project.id))!.artboards).toHaveLength(3);
  });

  it('removes the artboards of a deleted project', async () => {
    const project = threeBoards();
    await storage.saveProject(project);
    await storage.deleteProject(project.id);
    expect(await db.boards.count()).toBe(0);
  });
});

describe('waiting for a pause', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.advanceTimersByTime(1000);
  });
  afterEach(() => {
    window.dispatchEvent(new Event('pointerup'));
    vi.useRealTimers();
  });

  it('holds work back while the pointer is down', () => {
    const task = vi.fn();
    window.dispatchEvent(new Event('pointerdown'));
    whenSettled(task);
    vi.advanceTimersByTime(3000);
    expect(isInteracting()).toBe(true);
    expect(task).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerup'));
    vi.advanceTimersByTime(100);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('runs anyway if the release is never seen, and can be cancelled', () => {
    const task = vi.fn();
    const cancelled = vi.fn();
    window.dispatchEvent(new Event('pointerdown'));
    whenSettled(task);
    whenSettled(cancelled)();
    vi.advanceTimersByTime(8200);
    expect(task).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
  });
});

describe('progress', () => {
  it('appears only for slow work and cancels it', async () => {
    vi.useFakeTimers();
    const job = withProgress(
      'open',
      (signal) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
      { cancellable: true },
    ).catch((error: unknown) => error);
    expect(useProgressStore.getState().jobs).toHaveLength(0);
    vi.advanceTimersByTime(500);
    useProgressStore.getState().jobs[0].cancel!();
    expect(isAbort(await job)).toBe(true);
    expect(useProgressStore.getState().jobs).toHaveLength(0);
    vi.useRealTimers();
  });
});
