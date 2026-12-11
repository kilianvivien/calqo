/** Compute adapter (roadmap-1.0 §4.2): where heavy pixel and inference work
 * runs. Web: WebGPU first, WASM (SIMD) fallback, inside a Web Worker. Tauri:
 * reuses the web path; an optional native (Core ML / Metal) path may be added
 * when a spike shows it is measurably faster. Callers read capabilities, never
 * platform names, and the UI reports the backend honestly. */

/** Best backend available, in preference order. `js` means plain JavaScript on
 * the CPU (no WebAssembly). */
export type ComputeBackend = 'native' | 'webgpu' | 'wasm-simd' | 'wasm' | 'js';

export interface ComputeCapabilities {
  backend: ComputeBackend;
  webgpu: boolean;
  /** WebGPU adapter description when available (vendor/architecture). */
  gpuAdapter?: string;
  wasm: boolean;
  wasmSimd: boolean;
  worker: boolean;
  offscreenCanvas: boolean;
  /** Linked-in native acceleration (Tauri only; none ships yet). */
  native: boolean;
}

export interface ComputeJobProgress {
  /** 0–1 when known. */
  fraction?: number;
  message?: string;
}

export interface ComputeJobOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ComputeJobProgress) => void;
  /** Buffers to transfer (not copy) to the worker. */
  transfer?: Transferable[];
}

export interface ComputeAdapter {
  capabilities(): Promise<ComputeCapabilities>;
  /** Run a registered job by kind. Rejects with an `AbortError` DOMException
   * when the signal aborts. */
  run<TInput, TOutput>(
    kind: string,
    input: TInput,
    options?: ComputeJobOptions,
  ): Promise<TOutput>;
}

export function isGpuBackend(backend: ComputeBackend): boolean {
  return backend === 'webgpu' || backend === 'native';
}
