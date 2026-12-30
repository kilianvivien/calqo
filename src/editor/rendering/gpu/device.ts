/** WebGPU usage flags. TypeScript types them but declares no values. */
export const USAGE = {
  copySrc: 0x01,
  copyDst: 0x02,
  sample: 0x04,
  render: 0x10,
  bufferRead: 0x01,
  bufferCopyDst: 0x08,
  uniform: 0x40,
  storage: 0x80,
} as const;

export interface Gpu {
  device: GPUDevice;
  /** Whether a 2D canvas can take over a WebGPU canvas. Some setups hand over an
   * empty picture without an error, which would put blank frames in a video. */
  canvasCopies: boolean;
  /** Why the GPU stopped answering, once it has. */
  lost: string | null;
}

let current: Promise<Gpu | null> | null = null;

/** The shared GPU connection, or null without usable WebGPU. After a loss, the
 * next call connects again. */
export function getGpu(): Promise<Gpu | null> {
  current ??= connect().catch(() => null);
  return current;
}

async function connect(): Promise<Gpu | null> {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  const gpu: Gpu = { device, canvasCopies: false, lost: null };
  void device.lost.then((info) => {
    gpu.lost = info.message || info.reason;
    current = null;
  });
  gpu.canvasCopies = canCopyCanvas(device);
  return gpu;
}

/** Fill a WebGPU canvas with white and see whether white arrives. */
function canCopyCanvas(device: GPUDevice): boolean {
  const source = document.createElement('canvas');
  const target = document.createElement('canvas');
  source.width = source.height = target.width = target.height = 4;
  const context = source.getContext('webgpu') as GPUCanvasContext | null;
  const reader = target.getContext('2d', { willReadFrequently: true });
  if (!context || !reader) return false;
  context.configure({ device, format: 'rgba8unorm', alphaMode: 'premultiplied' });
  const encoder = device.createCommandEncoder();
  encoder
    .beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          loadOp: 'clear',
          clearValue: [1, 1, 1, 1],
          storeOp: 'store',
        },
      ],
    })
    .end();
  device.queue.submit([encoder.finish()]);
  reader.drawImage(source, 0, 0);
  const works = reader.getImageData(1, 1, 1, 1).data[3] === 255;
  context.unconfigure();
  return works;
}
