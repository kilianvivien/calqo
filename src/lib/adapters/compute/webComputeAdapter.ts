import type {
  ComputeAdapter,
  ComputeCapabilities,
  ComputeJobOptions,
} from './ComputeAdapter';
import {
  detectComputeCapabilities,
  type ComputeEnvironment,
} from './capabilities';
import {
  createJobDispatcher,
  type ComputeJobRegistry,
  type ComputeWorkerRequest,
  type ComputeWorkerResponse,
} from './jobProtocol';

/** Minimal worker surface the host needs (a real `Worker` satisfies it). */
export interface ComputeWorkerLike {
  postMessage(message: ComputeWorkerRequest, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<ComputeWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

export interface WebComputeAdapterOptions {
  /** Spawns the compute worker. Omit (or return null) to run jobs inline. */
  createWorker?: () => ComputeWorkerLike | null;
  /** Job handlers for the inline host (the worker registers its own). */
  inlineJobs?: ComputeJobRegistry;
  environment?: () => ComputeEnvironment;
  /** Mark capabilities as native-accelerated (Tauri, once a native path ships). */
  native?: boolean;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: ComputeJobOptions['onProgress'];
  cleanup: () => void;
}

function abortError(): DOMException {
  return new DOMException('The compute job was cancelled.', 'AbortError');
}

export function createWebComputeAdapter(
  options: WebComputeAdapterOptions = {},
): ComputeAdapter {
  let capabilities: Promise<ComputeCapabilities> | null = null;
  let worker: ComputeWorkerLike | null | undefined;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const settle = (message: ComputeWorkerResponse) => {
    const job = pending.get(message.id);
    if (!job) return;
    if (message.type === 'progress') {
      job.onProgress?.(message.progress);
      return;
    }
    pending.delete(message.id);
    job.cleanup();
    if (message.type === 'done') job.resolve(message.output);
    else job.reject(new Error(message.message));
  };

  const inlineDispatch = createJobDispatcher(
    options.inlineJobs ?? {},
    (message) =>
      // Deliver asynchronously, like a worker would.
      queueMicrotask(() => settle(message)),
  );

  const failAll = (error: Error) => {
    for (const [id, job] of pending) {
      pending.delete(id);
      job.cleanup();
      job.reject(error);
    }
  };

  const ensureWorker = (): ComputeWorkerLike | null => {
    if (worker !== undefined) return worker;
    try {
      worker = options.createWorker?.() ?? null;
    } catch (error) {
      console.warn('[Calqo] compute worker unavailable, running inline', error);
      worker = null;
    }
    if (worker) {
      worker.onmessage = (event) => settle(event.data);
      worker.onerror = (event) => {
        failAll(new Error(event.message || 'The compute worker crashed.'));
        worker?.terminate();
        worker = undefined; // respawn on next job
      };
    }
    return worker;
  };

  return {
    capabilities() {
      capabilities ??= detectComputeCapabilities(options.environment?.()).then(
        (caps) =>
          options.native
            ? { ...caps, native: true, backend: 'native' as const }
            : caps,
      );
      return capabilities;
    },

    run<TInput, TOutput>(
      kind: string,
      input: TInput,
      { signal, onProgress, transfer }: ComputeJobOptions = {},
    ): Promise<TOutput> {
      if (signal?.aborted) return Promise.reject(abortError());
      const id = nextId++;
      const host = ensureWorker();
      const send = (message: ComputeWorkerRequest, list?: Transferable[]) => {
        if (host) host.postMessage(message, list ?? []);
        else void inlineDispatch(message);
      };
      return new Promise<TOutput>((resolve, reject) => {
        const onAbort = () => {
          pending.delete(id);
          send({ type: 'cancel', id });
          reject(abortError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        pending.set(id, {
          resolve: resolve as (value: unknown) => void,
          reject,
          onProgress,
          cleanup: () => signal?.removeEventListener('abort', onAbort),
        });
        send({ type: 'run', id, kind, input }, transfer);
      });
    },
  };
}
