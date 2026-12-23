import { create } from 'zustand';
import { createId } from '@/lib/utils/ids';

/** Long-running work shown in the progress notice (common.json `progress`). */
export type ProgressKind = 'open' | 'save' | 'export' | 'image' | 'starter';

interface ProgressJob {
  id: string;
  kind: ProgressKind;
  cancel?: () => void;
}

export const useProgressStore = create<{
  jobs: ProgressJob[];
  /** Measured progress of a long export (0–1), or null when none runs. */
  fraction: number | null;
}>(() => ({
  jobs: [],
  fraction: null,
}));

export const setExportFraction = (fraction: number | null) =>
  useProgressStore.setState({ fraction });

/** Quick work finishes before the notice would appear. */
const SHOW_AFTER_MS = 400;

export const isAbort = (error: unknown): boolean =>
  (error as { name?: unknown } | null)?.name === 'AbortError';

/** Run a task and show the progress notice if it takes a moment. A cancellable
 * task gets a Cancel button and must check the signal; it rejects with an
 * AbortError when cancelled. `heavy` shows the notice before starting, for work
 * that blocks the window from the first moment. */
export async function withProgress<T>(
  kind: ProgressKind,
  task: (signal: AbortSignal) => Promise<T>,
  options: { cancellable?: boolean; heavy?: boolean } = {},
): Promise<T> {
  const controller = new AbortController();
  const id = createId('job');
  const show = () =>
    useProgressStore.setState(({ jobs }) => ({
      jobs: [
        ...jobs,
        {
          id,
          kind,
          ...(options.cancellable && { cancel: () => controller.abort() }),
        },
      ],
    }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (options.heavy) {
    show();
    // Two timers let the notice paint first.
    await new Promise((resolve) => setTimeout(() => setTimeout(resolve, 0), 16));
  } else timer = setTimeout(show, SHOW_AFTER_MS);
  try {
    controller.signal.throwIfAborted();
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
    useProgressStore.setState(({ jobs }) => ({
      jobs: jobs.filter((job) => job.id !== id),
    }));
  }
}
