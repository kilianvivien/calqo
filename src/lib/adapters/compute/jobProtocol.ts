import type { ComputeJobProgress } from './ComputeAdapter';

/** Message protocol between the compute host and its worker. */

export type ComputeWorkerRequest =
  | { type: 'run'; id: number; kind: string; input: unknown }
  | { type: 'cancel'; id: number };

export type ComputeWorkerResponse =
  | { type: 'progress'; id: number; progress: ComputeJobProgress }
  | { type: 'done'; id: number; output: unknown }
  | { type: 'error'; id: number; message: string; unknownKind?: boolean };

export interface ComputeJobContext {
  signal: AbortSignal;
  progress: (progress: ComputeJobProgress) => void;
}

export type ComputeJobHandler = (
  input: unknown,
  context: ComputeJobContext,
) => unknown | Promise<unknown>;

export type ComputeJobRegistry = Record<string, ComputeJobHandler>;

/** Worker-side dispatcher: run jobs from a registry, report progress, honour
 * cancel. Used by the worker entry and by the inline (no-Worker) host. */
export function createJobDispatcher(
  jobs: ComputeJobRegistry,
  post: (message: ComputeWorkerResponse, transfer?: Transferable[]) => void,
  collectTransfer: (output: unknown) => Transferable[] = () => [],
) {
  const running = new Map<number, AbortController>();
  return async (message: ComputeWorkerRequest): Promise<void> => {
    if (message.type === 'cancel') {
      running.get(message.id)?.abort();
      return;
    }
    const handler = jobs[message.kind];
    if (!handler) {
      post({
        type: 'error',
        id: message.id,
        message: `Unknown compute job "${message.kind}".`,
        unknownKind: true,
      });
      return;
    }
    const controller = new AbortController();
    running.set(message.id, controller);
    try {
      const output = await handler(message.input, {
        signal: controller.signal,
        progress: (progress) =>
          post({ type: 'progress', id: message.id, progress }),
      });
      if (controller.signal.aborted) return;
      post({ type: 'done', id: message.id, output }, collectTransfer(output));
    } catch (error) {
      if (controller.signal.aborted) return;
      post({
        type: 'error',
        id: message.id,
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      running.delete(message.id);
    }
  };
}
