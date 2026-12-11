import * as ort from 'onnxruntime-web/webgpu';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import type { ComputeJobContext } from '@/lib/adapters/compute/jobProtocol';

export interface InferenceInput {
  model: ArrayBuffer;
  pixels: ImageData;
  gpu: boolean;
}

// The JS glue is bundled in the webgpu entry. Both execution providers use
// this same local binary. A single thread also works without cross-origin isolation.
ort.env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href };
ort.env.wasm.numThreads = 1;

export async function infer(
  { model, pixels, gpu }: InferenceInput,
  { signal, progress }: ComputeJobContext,
) {
  const size = 320,
    n = size * size;
  const rgb = new Float32Array(3 * n);
  const mean = [0.485, 0.456, 0.406],
    std = [0.229, 0.224, 0.225];
  for (let y = 0; y < pixels.height; y++)
    for (let x = 0; x < pixels.width; x++) {
      const i = (y * pixels.width + x) * 4;
      for (let c = 0; c < 3; c++)
        rgb[c * n + y * size + x] =
          (pixels.data[i + c] / 255 - mean[c]) / std[c];
    }
  async function run(backend: 'webgpu' | 'wasm') {
    signal.throwIfAborted();
    const session = await ort.InferenceSession.create(new Uint8Array(model), {
      executionProviders: backend === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
    });
    try {
      signal.throwIfAborted();
      progress({ fraction: 0.5 });
      const output = session.outputNames[0];
      const result = await session.run(
        {
          [session.inputNames[0]]: new ort.Tensor('float32', rgb, [
            1,
            3,
            size,
            size,
          ]),
        },
        [output],
      );
      const values = result[output].data;
      if (!(values instanceof Float32Array) || values.length !== n)
        throw Error('Invalid segmentation');
      const mask = new ImageData(pixels.width, pixels.height);
      let lo = Infinity,
        hi = -Infinity;
      for (let y = 0; y < mask.height; y++)
        for (let x = 0; x < mask.width; x++) {
          const v = values[y * size + x];
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      if (!(hi - lo > 0.001)) throw Error('No subject');
      for (let y = 0; y < mask.height; y++)
        for (let x = 0; x < mask.width; x++) {
          const i = 4 * (y * mask.width + x);
          mask.data[i] = mask.data[i + 1] = mask.data[i + 2] = 255;
          mask.data[i + 3] = (255 * (values[y * size + x] - lo)) / (hi - lo);
        }
      return mask;
    } finally {
      await session.release();
    }
  }
  progress({ fraction: 0.2 });
  if (gpu) {
    try {
      return await run('webgpu');
    } catch {
      signal.throwIfAborted();
    }
  }
  return run('wasm');
}
