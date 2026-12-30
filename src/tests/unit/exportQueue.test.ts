import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProject, type CalqoProject } from '@/lib/schema';
import type {
  ExportBatchRecord,
  ExportJobRecord,
  ExportQueueAdapter,
} from '@/lib/adapters/exports/ExportQueueAdapter';

/** Storage that survives a "restart", which is a new copy of the module. */
const disk = vi.hoisted(() => ({
  jobs: new Map<string, unknown>(),
  batches: new Map<string, unknown>(),
  files: new Map<string, Blob>(),
  assets: new Set<string>(),
  full: false,
  saved: [] as string[],
}));

vi.mock('@/lib/adapters', () => {
  const clone = <T>(value: T) => structuredClone(value);
  const exportQueueStorage: ExportQueueAdapter = {
    list: async () =>
      (clone([...disk.jobs.values()]) as ExportJobRecord[]).sort(
        (a, b) => a.createdAt - b.createdAt,
      ),
    async add(batch, jobs) {
      if (disk.full) throw new DOMException('full', 'QuotaExceededError');
      disk.batches.set(batch.id, clone(batch));
      jobs.forEach((job) => disk.jobs.set(job.id, clone(job)));
    },
    getBatch: async (id) =>
      (disk.batches.get(id) as ExportBatchRecord | undefined) ?? null,
    async save(job, file) {
      if (disk.full) throw new DOMException('full', 'QuotaExceededError');
      if (file) disk.files.set(job.id, file);
      disk.jobs.set(job.id, clone(job));
    },
    getFile: async (id) => disk.files.get(id) ?? null,
    async remove(ids) {
      ids.forEach((id) => {
        disk.jobs.delete(id);
        disk.files.delete(id);
      });
    },
  };
  return {
    exportQueueStorage,
    assetStorage: {
      getAssetBlob: async (id: string) =>
        disk.assets.has(id) ? new Blob(['x']) : null,
    },
    files: {
      downloadBlob: async (_: Blob, name: string) => {
        disk.saved.push(name);
        return { cancelled: false, path: `/tmp/${name}` };
      },
    },
  };
});
const render = vi.hoisted(() => vi.fn());
vi.mock('@/editor/export/queue/renderJob', () => ({ renderJob: render }));

type Queue = typeof import('@/editor/export/queue/exportQueue');
let queue: Queue;
const restart = async () => {
  vi.resetModules();
  queue = await import('@/editor/export/queue/exportQueue');
};
const statuses = () =>
  queue.useExportQueue.getState().jobs.map(({ status }) => status);
const settled = (count: number) =>
  vi.waitFor(() => {
    expect(queue.useExportQueue.getState().current).toBeNull();
    expect(statuses().filter((s) => s !== 'waiting')).toHaveLength(count);
  });

let project: CalqoProject;
const request = () => ({
  formats: ['mp4', 'gif'] as const satisfies string[],
  targets: [project.artboards[0].id],
  locales: ['en', 'fr'],
});

beforeEach(async () => {
  disk.jobs.clear();
  disk.batches.clear();
  disk.files.clear();
  disk.assets.clear();
  disk.saved = [];
  disk.full = false;
  project = createDefaultProject();
  render.mockReset().mockImplementation(async (job: ExportJobRecord) => ({
    blob: new Blob([job.name]),
    width: 10,
    height: 20,
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await restart();
});
afterEach(() => vi.restoreAllMocks());

describe('export queue', () => {
  it('plans one file per language, board and format, with its own name', () => {
    const second = { ...project.artboards[0], id: 'second' };
    const jobs = queue.planJobs(
      { ...project, name: 'Été', artboards: [project.artboards[0], second] },
      { ...request(), targets: [project.artboards[0].id, 'second'] },
    );
    expect(jobs).toHaveLength(8);
    expect(new Set(jobs.map(({ name }) => name)).size).toBe(8);
    expect(jobs[0].name).toMatch(/^ete-.*-en\.mp4$/);
  });

  it('keeps transparency to the formats and boards that have it', () => {
    const plan = (targets: (string | null)[]) =>
      queue
        .planJobs(project, {
          formats: ['mp4', 'webp', 'prores'],
          targets,
          locales: ['en'],
          transparent: true,
        })
        .map(({ format, transparent }) => [format, transparent]);
    expect(plan([project.artboards[0].id])).toEqual([
      ['mp4', false],
      ['webp', true],
      ['prores', true],
    ]);
    expect(plan([null])).toEqual([
      ['mp4', false],
      ['webp', false],
    ]);
  });

  it('draws every file and knows its real size', async () => {
    await queue.enqueueExports(project, request());
    await settled(4);
    const { jobs } = queue.useExportQueue.getState();
    expect(jobs.map(({ bytes, name }) => [bytes, name])).toEqual(
      jobs.map(({ name }) => [name.length, name]),
    );
    expect(disk.files.size).toBe(4);
  });

  it('goes on after a restart with only the files that are left', async () => {
    let quit!: () => void;
    const drawing = new Promise<void>((resolve) => (quit = resolve));
    render
      .mockImplementationOnce(async () => ({
        blob: new Blob(['first']),
        width: 1,
        height: 1,
      }))
      // The app closes during the second file, so it never ends.
      .mockImplementationOnce(() => {
        quit();
        return new Promise(() => undefined);
      });
    await queue.enqueueExports(project, request());
    await drawing;
    const before = [...disk.jobs.keys()];

    await restart();
    await queue.loadExportQueue();
    expect(queue.useExportQueue.getState().paused).toBe(true);
    expect(statuses()).toEqual(['done', 'waiting', 'waiting', 'waiting']);
    expect(render).toHaveBeenCalledTimes(2);

    queue.resumeExports();
    await settled(4);
    expect(render).toHaveBeenCalledTimes(5);
    expect(queue.useExportQueue.getState().jobs.map(({ id }) => id)).toEqual(
      before,
    );
    expect(await disk.files.get(before[0])!.text()).toBe('first');
  });

  it('starts a paused file again', async () => {
    render.mockImplementationOnce(
      (_: unknown, __: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
    );
    await queue.enqueueExports(project, request());
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    queue.pauseExports();
    await settled(0);
    queue.resumeExports();
    await settled(4);
    expect(statuses()).toEqual(['done', 'done', 'done', 'done']);
  });

  it('goes on past a file that fails, and tries it again', async () => {
    render.mockRejectedValueOnce(new Error('no'));
    await queue.enqueueExports(project, request());
    await settled(4);
    expect(statuses()).toEqual(['failed', 'done', 'done', 'done']);
    await queue.retryExport(queue.useExportQueue.getState().jobs[0].id);
    await settled(4);
    expect(statuses()[0]).toBe('done');
  });

  it('fails when an image was deleted since, but not if it was missing', async () => {
    const asset = (id: string) =>
      ({ id, kind: 'raster', name: id }) as CalqoProject['assets'][number];
    project = { ...project, assets: [asset('there'), asset('missing')] };
    disk.assets.add('there');
    render.mockImplementationOnce(async () => {
      disk.assets.delete('there');
      return { blob: new Blob(['1']), width: 1, height: 1 };
    });
    await queue.enqueueExports(project, request());
    await settled(4);
    const { jobs } = queue.useExportQueue.getState();
    expect(jobs[0].status).toBe('done');
    expect(jobs[1]).toMatchObject({ status: 'failed', error: 'asset' });
  });

  it('works without room on the disk', async () => {
    disk.full = true;
    await queue.enqueueExports(project, request());
    await settled(4);
    const [first] = queue.useExportQueue.getState().jobs;
    const options = {
      signal: new AbortController().signal,
      beforePart: async () => undefined,
    };
    await queue.saveExports([first], options);
    expect(disk.saved).toEqual([first.name]);
    expect(queue.useExportQueue.getState().jobs[0].savedPath).toBeTruthy();
  });

  it('forgets saved files at the next start', async () => {
    await queue.enqueueExports(project, request());
    await settled(4);
    const [first] = queue.useExportQueue.getState().jobs;
    await queue.saveExports([first], {
      signal: new AbortController().signal,
      beforePart: async () => undefined,
    });
    await restart();
    await queue.loadExportQueue();
    expect(statuses()).toEqual(['done', 'done', 'done']);
    expect(queue.useExportQueue.getState().paused).toBe(false);
    expect(disk.files.has(first.id)).toBe(false);
  });

  it('removes a file while it is being drawn', async () => {
    render.mockImplementationOnce(
      (_: unknown, __: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
    );
    await queue.enqueueExports(project, request());
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    await queue.removeExports([queue.useExportQueue.getState().jobs[0].id]);
    await settled(3);
    expect(statuses()).toEqual(['done', 'done', 'done']);
  });
});
