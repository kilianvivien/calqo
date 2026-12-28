import { create } from 'zustand';
import {
  assetStorage,
  exportQueueStorage as storage,
  files,
} from '@/lib/adapters';
import type {
  ExportBatchRecord,
  ExportJobRecord,
} from '@/lib/adapters/exports/ExportQueueAdapter';
import type { CalqoProject, LocaleCode } from '@/lib/schema';
import { isAbort, setExportFraction } from '@/lib/state/progressStore';
import { createId } from '@/lib/utils/ids';
import { exportArchive } from '../exportArchive';
import { MOTION_FORMATS, type MotionFormat } from './motionFormats';
import type { renderJob } from './renderJob';
import { windowLink } from '@/lib/adapters/window/windowLink';

/**
 * The export queue (1.4). Files are drawn one after another from a copy of the
 * project, and kept until the user removes them. Their real size shows before
 * they are saved. After a restart the queue waits for the user to go on, and
 * only the file that was being drawn starts again.
 */

export type ExportJob = ExportJobRecord;

interface QueueState {
  jobs: ExportJob[];
  /** The file being drawn, and how far it is (0–1). */
  current: { id: string; fraction: number } | null;
  /** Waiting files stay until the user goes on. */
  paused: boolean;
}

export const useExportQueue = create<QueueState>(() => ({
  jobs: [],
  current: null,
  paused: false,
}));

const { getState: state, setState: set } = useExportQueue;

/** What storage could not take, for this session. */
const loose = new Map<string, Blob>();
const batches = new Map<string, ExportBatchRecord>();

/** A full disk must not stop an export: the queue goes on in memory. */
async function keep(write: Promise<void>): Promise<boolean> {
  try {
    await write;
    return true;
  } catch (error) {
    console.warn('[Calqo] the export queue could not be stored', error);
    return false;
  }
}

const update = (job: ExportJob) =>
  set(({ jobs }) => ({
    jobs: jobs.map((other) => (other.id === job.id ? job : other)),
  }));

const waiting = () => state().jobs.filter((job) => job.status === 'waiting');

async function missingAssets(project: CalqoProject): Promise<string[]> {
  const found = await Promise.all(
    project.assets.map(async ({ id }) =>
      (await assetStorage.getAssetBlob(id).catch(() => null)) ? null : id,
    ),
  );
  return found.filter((id) => id !== null);
}

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export interface ExportRequest {
  formats: MotionFormat[];
  /** Boards by id. `null` is the whole clip. */
  targets: (string | null)[];
  locales: LocaleCode[];
  /** Leave out the background where the format can. */
  transparent?: boolean;
}

/** The files of a request, with names that do not repeat. */
export function planJobs(
  project: CalqoProject,
  { formats, targets, locales, transparent }: ExportRequest,
  batchId = createId('batch'),
  now = Date.now(),
): ExportJob[] {
  const names = new Set<string>();
  const jobs: ExportJob[] = [];
  for (const locale of locales)
    for (const artboardId of targets)
      for (const format of formats) {
        const { alpha, extension } = MOTION_FORMATS[format];
        const board = project.artboards.find(({ id }) => id === artboardId);
        // A clip has no transparent background.
        if (artboardId === null ? alpha === 'always' : !board) continue;
        const stem = [
          slug(project.name) || 'calqo',
          board ? slug(board.name) || 'artboard' : 'clip',
          ...(locales.length > 1 ? [slug(locale)] : []),
        ].join('-');
        let name = `${stem}.${extension}`;
        for (let n = 2; names.has(name); n++)
          name = `${stem}-${n}.${extension}`;
        names.add(name);
        jobs.push({
          id: createId('export'),
          batchId,
          // Unique, so that the order survives a restart.
          createdAt: now + jobs.length / 1000,
          format,
          transparent:
            board !== undefined &&
            (alpha === 'always' || (alpha === 'optional' && !!transparent)),
          artboardId,
          locale,
          name,
          title: board?.name ?? project.name,
          projectName: project.name,
          status: 'waiting',
        });
      }
  return jobs;
}

export async function enqueueExports(
  project: CalqoProject,
  request: ExportRequest,
): Promise<void> {
  const jobs = planJobs(project, request);
  if (!jobs.length) return;
  const batch = {
    id: jobs[0].batchId,
    project,
    missing: await missingAssets(project),
  };
  batches.set(batch.id, batch);
  await hold(batch.id);
  await keep(storage.add(batch, jobs));
  set((s) => ({ jobs: [...s.jobs, ...jobs], paused: false }));
  void run();
}

/** Each export belongs to the window that asked for it, until that closes. */
const owned = new Map<string, () => void>();
const batchLock = (id: string) => `calqo-batch-${id}`;
async function hold(batchId: string): Promise<boolean> {
  if (owned.has(batchId)) return true;
  const release = await windowLink.hold(batchLock(batchId));
  if (release) owned.set(batchId, release);
  return release !== null;
}
function letGo(used: Set<string>) {
  for (const [id, release] of owned)
    if (!used.has(id)) {
      release();
      owned.delete(id);
      batches.delete(id);
    }
}

/** This window closes: another one shows what is left. */
export function leaveExports(): void {
  if (!state().jobs.some((job) => !job.savedAt)) return;
  pauseExports();
  letGo(new Set());
  windowLink.send({ type: 'exportsLeft' });
}

/** What the last session or a closed window left. It waits for the user. */
export async function loadExportQueue(): Promise<void> {
  const known = new Set(state().jobs.map(({ id }) => id));
  const jobs: ExportJob[] = [];
  for (const job of await storage.list())
    if (!known.has(job.id) && (await hold(job.batchId))) jobs.push(job);
  // What was saved before is not needed again.
  const old = jobs.filter((job) => job.savedAt);
  if (old.length) await keep(storage.remove(old.map(({ id }) => id)));
  const left = jobs.filter((job) => !job.savedAt);
  if (left.length)
    set((s) => ({
      jobs: [...left, ...s.jobs],
      paused:
        s.paused ||
        (left.some((job) => job.status === 'waiting') &&
          !s.current &&
          !waiting().length),
    }));
}

const LOCK = 'calqo-exports';
/** Windows take turns, because two exports at once are slower than one. */
const alone = (task: () => Promise<void>): Promise<unknown> =>
  navigator.locks ? navigator.locks.request(LOCK, task) : task();

let running = false;
let stop: AbortController | null = null;

export interface RunHooks {
  /** Some time into a run that is still going. */
  onLong?: () => void;
  onEnd?: (result: { done: number; failed: number; ms: number }) => void;
}
let hooks: RunHooks = {};
export const setExportHooks = (next: RunHooks) => {
  hooks = next;
};

const LONG_MS = 15_000;

async function run(): Promise<void> {
  if (running) return;
  running = true;
  const started = performance.now();
  const results = { done: 0, failed: 0 };
  const timer = setTimeout(() => hooks.onLong?.(), LONG_MS);
  try {
    await alone(async () => {
      // Drawing needs a lot of code, so it loads with the first export.
      const { renderJob } = await import('./renderJob');
      while (!state().paused) {
        const [job] = waiting();
        if (!job) return;
        await work(job, renderJob, results);
      }
    });
  } finally {
    clearTimeout(timer);
    running = false;
    set({ current: null });
    setExportFraction(null);
  }
  // Something may have been added in the last moment.
  if (!state().paused && waiting().length) return run();
  if (results.done + results.failed)
    hooks.onEnd?.({ ...results, ms: performance.now() - started });
}

async function work(
  job: ExportJob,
  render: typeof renderJob,
  results: { done: number; failed: number },
): Promise<void> {
  const { signal } = (stop = new AbortController());
  const progress = (fraction: number) => {
    set({ current: { id: job.id, fraction } });
    const finished = results.done + results.failed;
    setExportFraction(
      (finished + fraction) / (finished + Math.max(1, waiting().length)),
    );
  };
  progress(0);
  try {
    const batch =
      batches.get(job.batchId) ?? (await storage.getBatch(job.batchId));
    if (!batch) throw new Error('The project of this export is gone.');
    batches.set(batch.id, batch);
    const missing = await missingAssets(batch.project);
    if (missing.some((id) => !batch.missing.includes(id)))
      return await fail(job, 'asset', results);
    const { blob, width, height } = await render(
      job,
      batch,
      signal,
      (n, total) => progress(n / total),
    );
    signal.throwIfAborted();
    const done: ExportJob = {
      ...job,
      status: 'done',
      width,
      height,
      bytes: blob.size,
    };
    // Without room for it, the file lives until the app closes.
    if (!(await keep(storage.save(done, blob)))) loose.set(job.id, blob);
    // Removed while it was being stored.
    if (!state().jobs.some(({ id }) => id === job.id)) {
      loose.delete(job.id);
      await keep(storage.remove([job.id]));
      return;
    }
    update(done);
    results.done += 1;
  } catch (error) {
    // Paused or removed.
    if (signal.aborted || isAbort(error)) return;
    console.error(`[Calqo] ${job.name} failed`, error);
    await fail(
      job,
      error instanceof Error && error.name === 'UnavailableError'
        ? 'unavailable'
        : 'failed',
      results,
    );
  }
}

async function fail(
  job: ExportJob,
  error: ExportJob['error'],
  results: { failed: number },
) {
  results.failed += 1;
  const failed: ExportJob = { ...job, status: 'failed', error };
  update(failed);
  await keep(storage.save(failed));
}

/** Stops now. The file being drawn starts again later. */
export function pauseExports(): void {
  set({ paused: true });
  stop?.abort(new DOMException('Paused', 'AbortError'));
}

export function resumeExports(): void {
  set({ paused: false });
  void run();
}

export async function retryExport(id: string): Promise<void> {
  const job = state().jobs.find((other) => other.id === id);
  if (!job) return;
  const again: ExportJob = { ...job, status: 'waiting', error: undefined };
  update(again);
  await keep(storage.save(again));
  resumeExports();
}

export async function removeExports(ids: string[]): Promise<void> {
  const gone = new Set(ids);
  const drawn = state().current;
  set(({ jobs }) => ({ jobs: jobs.filter(({ id }) => !gone.has(id)) }));
  if (drawn && gone.has(drawn.id))
    stop?.abort(new DOMException('Removed', 'AbortError'));
  ids.forEach((id) => loose.delete(id));
  await keep(storage.remove(ids));
  letGo(new Set(state().jobs.map(({ batchId }) => batchId)));
}

async function fileOf({ id }: ExportJob): Promise<Blob> {
  const file = loose.get(id) ?? (await storage.getFile(id));
  if (!file) throw new Error('The exported file is gone.');
  return file;
}

/** Save finished files: one as it is, several as an archive with a folder per
 * language. Call it from the click, so that a browser may ask where. */
export async function saveExports(
  jobs: ExportJob[],
  {
    signal,
    beforePart,
  }: {
    signal: AbortSignal;
    /** Waits for a click before each further archive. */
    beforePart: (part: number) => Promise<void>;
  },
): Promise<void> {
  const save = async (blob: Blob, name: string) => {
    const saved = await files.downloadBlob(blob, name);
    if (saved?.cancelled) throw new DOMException('Cancelled', 'AbortError');
    return saved;
  };
  let path: string | null;
  if (jobs.length === 1)
    path = (await save(await fileOf(jobs[0]), jobs[0].name))?.path ?? null;
  else {
    const folders = new Set(jobs.map(({ locale }) => locale)).size > 1;
    const names = new Set<string>();
    const result = await exportArchive({
      name: `${slug(jobs[0].projectName) || 'calqo'}.zip`,
      expectedBytes: jobs.reduce((sum, { bytes = 0 }) => sum + bytes, 0),
      signal,
      files: jobs.map((job) => {
        const dir = folders ? `${job.locale}/` : '';
        const [, stem, extension] = /^(.*)(\.\w+)$/.exec(job.name)!;
        let name = `${dir}${job.name}`;
        // Exports of different days may have the same name.
        for (let n = 2; names.has(name); n++)
          name = `${dir}${stem}-${n}${extension}`;
        names.add(name);
        return async () => ({ name, blob: await fileOf(job) });
      }),
      async savePart(blob, name, part) {
        if (part > 1) await beforePart(part);
        return (await save(blob, name)) ?? undefined;
      },
    });
    path = result.path;
  }
  for (const job of jobs) {
    const saved = { ...job, savedAt: Date.now(), savedPath: path ?? undefined };
    update(saved);
    if (!loose.has(job.id)) await keep(storage.save(saved));
  }
}
