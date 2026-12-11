import { describe, expect, it, vi } from 'vitest';
import { detectComputeCapabilities } from '@/lib/adapters/compute/capabilities';
import {
  createWebComputeAdapter,
  type ComputeWorkerLike,
} from '@/lib/adapters/compute/webComputeAdapter';
import {
  createJobDispatcher,
  type ComputeJobRegistry,
  type ComputeWorkerRequest,
  type ComputeWorkerResponse,
} from '@/lib/adapters/compute/jobProtocol';

const realWasm = {
  validate: (bytes: BufferSource) => WebAssembly.validate(bytes),
};

describe('compute capability detection', () => {
  it('prefers WebGPU when an adapter is granted', async () => {
    const caps = await detectComputeCapabilities({
      gpu: {
        requestAdapter: async () => ({
          info: { vendor: 'apple', architecture: 'm3' },
        }),
      },
      WebAssembly: realWasm,
      Worker: class {},
      OffscreenCanvas: class {},
    });
    expect(caps).toMatchObject({
      backend: 'webgpu',
      webgpu: true,
      gpuAdapter: 'apple m3',
      worker: true,
      offscreenCanvas: true,
      native: false,
    });
  });

  it('treats a WebGPU entry point with no adapter as no WebGPU', async () => {
    const caps = await detectComputeCapabilities({
      gpu: { requestAdapter: async () => null },
      WebAssembly: realWasm,
    });
    expect(caps.webgpu).toBe(false);
    // Node's real WebAssembly supports SIMD: this also checks the probe bytes.
    expect(caps.wasmSimd).toBe(true);
    expect(caps.backend).toBe('wasm-simd');
  });

  it('survives a throwing requestAdapter and falls back through wasm to js', async () => {
    const noSimd = {
      validate: (bytes: BufferSource) => (bytes as Uint8Array).length === 8, // only the empty module
    };
    expect(
      (
        await detectComputeCapabilities({
          gpu: { requestAdapter: () => Promise.reject(new Error('blocked')) },
          WebAssembly: noSimd,
        })
      ).backend,
    ).toBe('wasm');
    expect((await detectComputeCapabilities({})).backend).toBe('js');
  });

  it('reports native acceleration first when the runtime provides it', async () => {
    expect((await detectComputeCapabilities({ native: true })).backend).toBe(
      'native',
    );
  });
});

const jobs: ComputeJobRegistry = {
  double: (input) => (input as number) * 2,
  slow: async (_input, { signal, progress }) => {
    progress({ fraction: 0.5 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (signal.aborted) throw new Error('aborted');
    return 'finished';
  },
  boom: () => {
    throw new Error('kaput');
  },
};

describe('inline compute host', () => {
  const adapter = createWebComputeAdapter({ inlineJobs: jobs });

  it('runs a job', async () => {
    await expect(adapter.run<number, number>('double', 21)).resolves.toBe(42);
  });

  it('reports progress', async () => {
    const onProgress = vi.fn();
    await expect(adapter.run('slow', null, { onProgress })).resolves.toBe(
      'finished',
    );
    expect(onProgress).toHaveBeenCalledWith({ fraction: 0.5 });
  });

  it('rejects with AbortError on cancel', async () => {
    const controller = new AbortController();
    const running = adapter.run('slow', null, { signal: controller.signal });
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      adapter.run('double', 1, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('surfaces job errors and unknown kinds', async () => {
    await expect(adapter.run('boom', null)).rejects.toThrow('kaput');
    await expect(adapter.run('nope', null)).rejects.toThrow(
      /Unknown compute job/,
    );
  });
});

describe('worker compute host', () => {
  /** A fake worker wired to the real dispatcher, as the worker entry is. */
  function fakeWorker(): ComputeWorkerLike & { sent: ComputeWorkerRequest[] } {
    const worker = {
      sent: [] as ComputeWorkerRequest[],
      onmessage: null as ComputeWorkerLike['onmessage'],
      onerror: null as ComputeWorkerLike['onerror'],
      terminate: vi.fn(),
      postMessage(message: ComputeWorkerRequest) {
        worker.sent.push(message);
        void dispatch(message);
      },
    };
    const dispatch = createJobDispatcher(
      jobs,
      (message: ComputeWorkerResponse) =>
        setTimeout(() =>
          worker.onmessage?.({
            data: message,
          } as MessageEvent<ComputeWorkerResponse>),
        ),
    );
    return worker;
  }

  it('routes jobs through the worker and forwards cancel', async () => {
    const worker = fakeWorker();
    const adapter = createWebComputeAdapter({ createWorker: () => worker });
    await expect(adapter.run('double', 4)).resolves.toBe(8);

    const controller = new AbortController();
    const running = adapter.run('slow', null, { signal: controller.signal });
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.sent.some((m) => m.type === 'cancel')).toBe(true);
  });

  it('fails pending jobs when the worker crashes, then respawns', async () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const adapter = createWebComputeAdapter({
      createWorker: () => {
        const w = fakeWorker();
        workers.push(w);
        return w;
      },
    });
    const running = adapter.run('slow', null);
    workers[0].onerror?.({ message: 'crash' } as ErrorEvent);
    await expect(running).rejects.toThrow('crash');
    expect(workers[0].terminate).toHaveBeenCalled();
    await expect(adapter.run('double', 5)).resolves.toBe(10);
    expect(workers).toHaveLength(2);
  });
});
