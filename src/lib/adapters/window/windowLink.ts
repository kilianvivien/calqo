import { windowId } from '@/lib/platform/windowSession';

/**
 * How Calqo's windows agree with each other (1.4). A lock gives each project
 * one owner, and ends with its window even after a crash. A channel carries
 * messages. Both work between browser tabs and between windows of the Mac app.
 */

/** A project on its way to another window, with what storage does not keep. */
export interface ProjectHandoff {
  past: unknown[];
  future: unknown[];
  file?: unknown;
  mode?: string;
}

export type WindowMessage = { from: string } & (
  | { type: 'show'; projectId: string }
  | { type: 'showFile'; path: string }
  /** A new window is ready to receive this project. */
  | { type: 'want'; projectId: string }
  | { type: 'handoff'; projectId: string; to: string; kept: ProjectHandoff }
  /** A window saved this app setting. */
  | { type: 'setting'; key: string }
  /** A window closed while it still had exports in the queue. */
  | { type: 'exportsLeft' }
);
type Outgoing = WindowMessage extends infer M
  ? M extends WindowMessage
    ? Omit<M, 'from'>
    : never
  : never;

const supported = () =>
  typeof BroadcastChannel !== 'undefined' &&
  typeof navigator !== 'undefined' &&
  !!navigator.locks;

let channel: BroadcastChannel | null = null;
const bus = () => {
  if (!supported()) return null;
  return (channel ??= new BroadcastChannel('calqo-windows'));
};

export const windowLink = {
  /** Without locks, Calqo stays in one window as before 1.4. */
  get supported() {
    return supported();
  },

  /** Hold a name until the returned function is called, or this window ends.
   * Null when another window holds it for longer than `waitMs`. */
  hold(name: string, waitMs = 0): Promise<(() => void) | null> {
    if (!supported()) return Promise.resolve(() => {});
    return new Promise((resolve) => {
      const keep = (lock: Lock | null) => {
        if (!lock) {
          resolve(null);
          return undefined;
        }
        return new Promise<void>((release) => resolve(release));
      };
      const request = waitMs
        ? navigator.locks.request(
            name,
            { signal: AbortSignal.timeout(waitMs) },
            keep,
          )
        : navigator.locks.request(name, { ifAvailable: true }, keep);
      request.catch(() => resolve(null));
    });
  },

  async held(): Promise<Set<string>> {
    if (!supported()) return new Set();
    const { held = [] } = await navigator.locks.query();
    return new Set(held.flatMap(({ name }) => name ?? []));
  },

  /** Do a job in one window at a time: now, or when the one that does it
   * closes. */
  whenFirst(job: string, run: () => () => void): () => void {
    if (!supported()) return run();
    const ended = new AbortController();
    let stop: (() => void) | null = null;
    navigator.locks
      .request(`calqo-first-${job}`, { signal: ended.signal }, () => {
        if (ended.signal.aborted) return undefined;
        stop = run();
        return new Promise<void>((release) =>
          ended.signal.addEventListener('abort', () => release()),
        );
      })
      .catch(() => {});
    return () => {
      ended.abort();
      stop?.();
    };
  },

  send(message: Outgoing): void {
    bus()?.postMessage({ ...message, from: windowId() });
  },

  listen(run: (message: WindowMessage) => void): () => void {
    const target = bus();
    if (!target) return () => {};
    const receive = ({ data }: MessageEvent<WindowMessage>) => run(data);
    target.addEventListener('message', receive);
    return () => target.removeEventListener('message', receive);
  },
};
