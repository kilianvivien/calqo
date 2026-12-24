import type { Psd } from 'ag-psd';
import { DesignReadError } from './model';
import type { PsdRequest, PsdResponse } from './psd.worker';
import type { PsdDocument, PsdPart, PsdPixels } from './psdDecode';

/** The Photoshop codec, in a worker where there are any. */

/** An open file. */
export interface Codec {
  document: PsdDocument;
  composite(): Promise<PsdPixels | null>;
  pixels(index: number, part: PsdPart): Promise<PsdPixels | null>;
  close(): void;
}

type Call<T> = T extends unknown ? Omit<T, 'id'> : never;

function startWorker() {
  const worker = new Worker(new URL('./psd.worker.ts', import.meta.url), {
    type: 'module',
  });
  const waiting = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (reason: unknown) => void }
  >();
  let count = 0;
  let ended: { reason: unknown } | undefined;
  const stop = (reason: unknown) => {
    ended ??= { reason };
    worker.terminate();
    for (const { reject } of waiting.values()) reject(reason);
    waiting.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<PsdResponse>) => {
    const call = waiting.get(data.id);
    waiting.delete(data.id);
    if ('code' in data)
      call?.reject(new DesignReadError(data.code as 'damaged'));
    else call?.resolve(data.result);
  };
  // Running out of memory ends the worker without a message of its own.
  worker.onerror = () => stop(new DesignReadError('tooLarge'));
  const ask = <T>(request: Call<PsdRequest>, transfer: Transferable[] = []) =>
    new Promise<T>((resolve, reject) => {
      if (ended) return reject(ended.reason);
      const id = ++count;
      waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
      worker.postMessage({ ...request, id }, transfer);
    });
  return { ask, stop };
}

/** Run one step, and end the worker when the user cancels it. */
async function stoppable<T>(
  signal: AbortSignal,
  stop: (reason: unknown) => void,
  step: () => Promise<T>,
): Promise<T> {
  const cancel = () => stop(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    return await step();
  } catch (error) {
    stop(error);
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export async function openCodec(
  bytes: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
): Promise<Codec> {
  if (typeof Worker === 'undefined') {
    const { PsdError, PsdFile } = await import('./psdDecode');
    try {
      const file = new PsdFile(bytes);
      return {
        document: file.document,
        composite: async () => file.composite(),
        pixels: async (index, part) => file.pixels(index, part),
        close: () => undefined,
      };
    } catch (error) {
      throw error instanceof PsdError ? new DesignReadError(error.code) : error;
    }
  }
  const { ask, stop } = startWorker();
  const document = await stoppable(signal, stop, () =>
    ask<PsdDocument>({ op: 'open', bytes }, [bytes.buffer]),
  );
  return {
    document,
    composite: () => ask({ op: 'composite' }),
    pixels: (index, part) => ask({ op: 'pixels', index, part }),
    close: () => stop(new DOMException('Closed', 'AbortError')),
  };
}

/** Pack a document. Its pixels are handed over and cannot be used again. */
export async function encodePsd(
  psd: Psd,
  pixels: ArrayBuffer[],
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof Worker === 'undefined')
    return (await import('./psdDecode')).packPsd(psd);
  const { ask, stop } = startWorker();
  const bytes = await stoppable(signal, stop, () =>
    ask<Uint8Array<ArrayBuffer>>({ op: 'pack', psd }, pixels),
  );
  stop(new DOMException('Closed', 'AbortError'));
  return bytes;
}
