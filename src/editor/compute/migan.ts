import { ort } from './onnx';
import type { ComputeJobContext } from '@/lib/adapters/compute/jobProtocol';

export interface InferenceInput {
  model: ArrayBuffer;
  pixels: ImageData;
  mask: Uint8Array;
  gpu: boolean;
}

// MI-GAN pipeline v2 includes its own ROI selection and 512px resampling.
export async function infer(
  { model, pixels, mask, gpu }: InferenceInput,
  { signal, progress }: ComputeJobContext,
) {
  const { width: w, height: h, data } = pixels,
    n = w * h;
  if (mask.length !== n || !mask.includes(0) || !mask.includes(255))
    throw Error('Invalid erase region');
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) rgb[c * n + i] = data[i * 4 + c];
  async function run(executionProviders: string[]) {
    signal.throwIfAborted();
    const session = await ort.InferenceSession.create(new Uint8Array(model), {
      executionProviders,
    });
    try {
      signal.throwIfAborted();
      progress({ fraction: 0.5 });
      const result = await session.run({
        image: new ort.Tensor('uint8', rgb, [1, 3, h, w]),
        mask: new ort.Tensor('uint8', mask, [1, 1, h, w]),
      });
      const values = result[session.outputNames[0]].data;
      if (!(values instanceof Uint8Array) || values.length !== n * 3)
        throw Error('Invalid patch');
      const output = new ImageData(w, h);
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < 3; c++) output.data[i * 4 + c] = values[c * n + i];
        output.data[i * 4 + 3] = 255;
      }
      return output;
    } finally {
      await session.release();
    }
  }
  if (gpu)
    try {
      return await run(['webgpu', 'wasm']);
    } catch {
      signal.throwIfAborted();
    }
  return run(['wasm']);
}
