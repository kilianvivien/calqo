import type { ImageFilters } from '@/lib/schema';
import { compileColor, type Cube } from '@/editor/canvas/colorCube';
import { USAGE } from './device';
import { PHOTO } from './shaders';

export interface PhotoAdjuster {
  /** Draw the photo with these adjustments onto the adjuster's canvas. */
  render(filters: ImageFilters, lut?: Cube): void;
  readonly canvas: HTMLCanvasElement;
  dispose(): void;
}

/**
 * Photo adjustments that stay on the GPU. The photo is uploaded once, and each
 * change sends only the color table. The current WebGL path (`photoFilter.ts`)
 * sends every pixel there and back, because Konva filters work on CPU memory.
 */
export function createPhotoAdjuster(
  device: GPUDevice,
  photo: ImageBitmap | HTMLCanvasElement | HTMLImageElement,
  width: number,
  height: number,
): PhotoAdjuster {
  const format = 'rgba8unorm';
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('webgpu') as GPUCanvasContext | null;
  if (!context) throw new Error('No WebGPU canvas');
  context.configure({ device, format, alphaMode: 'premultiplied' });

  const source = device.createTexture({
    size: [width, height],
    format,
    usage: USAGE.copyDst | USAGE.sample | USAGE.render,
  });
  device.queue.copyExternalImageToTexture(
    { source: photo },
    { texture: source, premultipliedAlpha: false },
    [width, height],
  );
  const table = device.createTexture({
    size: [33, 33, 33],
    dimension: '3d',
    format,
    usage: USAGE.copyDst | USAGE.sample,
  });
  const amount = device.createBuffer({
    size: 16,
    usage: USAGE.uniform | USAGE.bufferCopyDst,
  });
  const module = device.createShaderModule({ code: PHOTO });
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module },
    fragment: { module, targets: [{ format }] },
  });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: source.createView() },
      { binding: 1, resource: table.createView() },
      {
        binding: 2,
        resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
      },
      { binding: 3, resource: { buffer: amount } },
    ],
  });
  const rgba = new Uint8Array(33 ** 3 * 4).fill(255);

  return {
    canvas,
    render(filters, lut) {
      const { data } = compileColor(filters, lut);
      for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
        rgba[j] = data[i];
        rgba[j + 1] = data[i + 1];
        rgba[j + 2] = data[i + 2];
      }
      device.queue.writeTexture(
        { texture: table },
        rgba,
        { bytesPerRow: 33 * 4, rowsPerImage: 33 },
        [33, 33, 33],
      );
      device.queue.writeBuffer(
        amount,
        0,
        new Float32Array([
          (filters.sharpen ?? 0) / 50,
          (filters.clarity ?? 0) / 125,
          (filters.vignette ?? 0) / 100,
          (filters.grain ?? 0) / 300,
        ]),
      );
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context.getCurrentTexture().createView(),
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      source.destroy();
      table.destroy();
      amount.destroy();
      context.unconfigure();
      canvas.width = canvas.height = 0;
    },
  };
}
