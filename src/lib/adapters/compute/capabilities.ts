import type { ComputeBackend, ComputeCapabilities } from './ComputeAdapter';

/** Everything capability detection reads, injectable so tests (jsdom has no
 * WebGPU or Worker) and the Tauri adapter can supply their own. */
export interface ComputeEnvironment {
  gpu?: { requestAdapter: () => Promise<unknown> } | null;
  WebAssembly?: { validate: (bytes: BufferSource) => boolean } | null;
  Worker?: unknown;
  OffscreenCanvas?: unknown;
  native?: boolean;
}

/** Smallest module using a v128 SIMD instruction; `validate` accepts it only
 * where WASM SIMD is supported (same probe as wasm-feature-detect). */
const WASM_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11,
]);
/** Empty valid module. */
const WASM_BASE_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);

export function browserComputeEnvironment(): ComputeEnvironment {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return {
    gpu:
      (nav as (Navigator & { gpu?: ComputeEnvironment['gpu'] }) | undefined)
        ?.gpu ?? null,
    WebAssembly: typeof WebAssembly !== 'undefined' ? WebAssembly : null,
    Worker: typeof Worker !== 'undefined' ? Worker : undefined,
    OffscreenCanvas:
      typeof OffscreenCanvas !== 'undefined' ? OffscreenCanvas : undefined,
    native: false,
  };
}

function safeValidate(
  env: ComputeEnvironment,
  bytes: Uint8Array<ArrayBuffer>,
): boolean {
  try {
    return Boolean(env.WebAssembly?.validate(bytes));
  } catch {
    return false;
  }
}

function describeAdapter(adapter: unknown): string | undefined {
  const info = (
    adapter as { info?: { vendor?: string; architecture?: string } }
  )?.info;
  const parts = [info?.vendor, info?.architecture].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

/** Probe what this runtime can do. A WebGPU entry point without a usable
 * adapter (blocklisted GPU, older WebKit) counts as no WebGPU, so callers fall
 * back to WASM instead of failing later. */
export async function detectComputeCapabilities(
  env: ComputeEnvironment = browserComputeEnvironment(),
): Promise<ComputeCapabilities> {
  let webgpu = false;
  let gpuAdapter: string | undefined;
  if (env.gpu) {
    try {
      const adapter = await env.gpu.requestAdapter();
      webgpu = Boolean(adapter);
      if (adapter) gpuAdapter = describeAdapter(adapter);
    } catch {
      webgpu = false;
    }
  }
  const wasm = safeValidate(env, WASM_BASE_PROBE);
  const wasmSimd = wasm && safeValidate(env, WASM_SIMD_PROBE);
  const native = Boolean(env.native);
  const backend: ComputeBackend = native
    ? 'native'
    : webgpu
      ? 'webgpu'
      : wasmSimd
        ? 'wasm-simd'
        : wasm
          ? 'wasm'
          : 'js';
  return {
    backend,
    webgpu,
    ...(gpuAdapter ? { gpuAdapter } : {}),
    wasm,
    wasmSimd,
    worker: typeof env.Worker === 'function',
    offscreenCanvas: typeof env.OffscreenCanvas === 'function',
    native,
  };
}
