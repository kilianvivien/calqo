import type { Homography } from './plane';
import { USAGE, type Gpu } from './device';
import { BLUR, blendIndex, SHRINK, SPRITES } from './shaders';

const FORMAT = 'rgba8unorm';
const FLOATS = 28;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A layer's picture on the GPU. */
export interface Picture {
  texture: GPUTexture;
  group: GPUBindGroup;
  bytes: number;
  destroy(): void;
}

export interface Sprite {
  picture: Picture;
  /** What the picture covers on the resting board. */
  rect: Rect;
  matrix: Homography;
  opacity: number;
  blend: string;
  /** Part of the resting board that shows, for a wipe. */
  clip?: Rect | null;
}

export interface Compositor {
  upload(source: HTMLCanvasElement, mips: boolean): Picture;
  /** A blurred copy. `bounds` is in texture pixels. */
  blur(source: Picture, radius: number, bounds: Rect, reuse?: Picture): Picture;
  /** Draw sprites bottom to top, limited to the board. */
  draw(sprites: Sprite[], board: { width: number; height: number }): void;
  /** Replace what is on a 2D canvas with the board that was just drawn. */
  copyTo(output: CanvasRenderingContext2D): void | Promise<void>;
  /** Texture and drawing surface bytes that do not belong to a layer. */
  surfaceBytes(): number;
  dispose(): void;
}

/** Draws textured planes. It knows nothing about Calqo layers. */
export function createCompositor(
  { device, canvasCopies }: Gpu,
  width: number,
  height: number,
): Compositor {
  const limit = device.limits.maxTextureDimension2D;
  if (width > limit || height > limit) throw new Error('Board too large for the GPU');
  const canvas = canvasCopies ? document.createElement('canvas') : null;
  let context: GPUCanvasContext | null = null;
  /** Without a usable WebGPU canvas, draw here and read the pixels back. */
  let hidden: GPUTexture | null = null;
  if (canvas) {
    canvas.width = width;
    canvas.height = height;
    context = canvas.getContext('webgpu') as GPUCanvasContext | null;
    if (!context) throw new Error('No WebGPU canvas');
    context.configure({
      device,
      format: FORMAT,
      alphaMode: 'premultiplied',
      usage: USAGE.render | USAGE.copySrc,
    });
  } else
    hidden = device.createTexture({
      size: [width, height],
      format: FORMAT,
      usage: USAGE.render | USAGE.copySrc,
    });

  const planes = device.createShaderModule({ code: SPRITES });
  const visible = { vertex: 1, fragment: 2 };
  const shared = device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: visible.vertex | visible.fragment,
        buffer: { type: 'read-only-storage' },
      },
      { binding: 1, visibility: visible.fragment, sampler: {} },
    ],
  });
  const image = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: visible.fragment, texture: {} }],
  });
  const add = (operation: GPUBlendFactor): GPUBlendComponent => ({
    srcFactor: 'one',
    dstFactor: operation,
  });
  const over = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [shared, image] }),
    vertex: { module: planes, entryPoint: 'plane' },
    fragment: {
      module: planes,
      entryPoint: 'over',
      targets: [
        {
          format: FORMAT,
          blend: { color: add('one-minus-src-alpha'), alpha: add('one-minus-src-alpha') },
        },
      ],
    },
    primitive: { topology: 'triangle-strip' },
  });
  const blended = device.createRenderPipeline({
    layout: device.createPipelineLayout({
      bindGroupLayouts: [shared, image, image],
    }),
    vertex: { module: planes, entryPoint: 'plane' },
    fragment: { module: planes, entryPoint: 'blended', targets: [{ format: FORMAT }] },
    primitive: { topology: 'triangle-strip' },
  });
  const fullPass = (code: string) => {
    const module = device.createShaderModule({ code });
    return device.createRenderPipeline({
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [{ format: FORMAT }] },
    });
  };
  const shrink = fullPass(SHRINK);
  const spread = fullPass(BLUR);
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    maxAnisotropy: 8,
  });

  let buffer: GPUBuffer | null = null;
  let sharedGroup: GPUBindGroup | null = null;
  let backdrop: { texture: GPUTexture; group: GPUBindGroup } | null = null;

  const picture = (texture: GPUTexture): Picture => {
    let bytes = 0;
    for (let level = 0; level < texture.mipLevelCount; level++)
      bytes +=
        4 * Math.max(1, texture.width >> level) * Math.max(1, texture.height >> level);
    return {
      texture,
      bytes,
      group: device.createBindGroup({
        layout: image,
        entries: [{ binding: 0, resource: texture.createView() }],
      }),
      destroy: () => texture.destroy(),
    };
  };

  const cover = (
    encoder: GPUCommandEncoder,
    pipeline: GPURenderPipeline,
    view: GPUTextureView,
    entries: GPUBindGroupEntry[],
  ) => {
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }),
    );
    pass.draw(3);
    pass.end();
  };

  return {
    upload(source, mips) {
      const size = [source.width, source.height];
      if (Math.max(...size) > limit) throw new Error('Layer too large for the GPU');
      const levels = mips ? 1 + Math.floor(Math.log2(Math.max(...size))) : 1;
      const texture = device.createTexture({
        size,
        format: FORMAT,
        mipLevelCount: levels,
        usage: USAGE.copyDst | USAGE.sample | USAGE.render,
      });
      device.queue.copyExternalImageToTexture(
        { source },
        { texture, premultipliedAlpha: true },
        size,
      );
      if (levels > 1) {
        const encoder = device.createCommandEncoder();
        const view = (level: number) =>
          texture.createView({ baseMipLevel: level, mipLevelCount: 1 });
        for (let level = 1; level < levels; level++)
          cover(encoder, shrink, view(level), [
            { binding: 0, resource: view(level - 1) },
          ]);
        device.queue.submit([encoder.finish()]);
      }
      return picture(texture);
    },

    blur(source, radius, bounds, reuse) {
      const size = [source.texture.width, source.texture.height];
      const surface = () =>
        device.createTexture({
          size,
          format: FORMAT,
          usage: USAGE.sample | USAGE.render,
        });
      const half = surface();
      const target = reuse ?? picture(surface());
      const encoder = device.createCommandEncoder();
      const buffers = [
        [1, 0],
        [0, 1],
      ].map((step) => {
        const uniform = device.createBuffer({
          size: 32,
          usage: USAGE.uniform | USAGE.bufferCopyDst,
        });
        device.queue.writeBuffer(
          uniform,
          0,
          new Int32Array([
            bounds.x,
            bounds.y,
            bounds.x + bounds.width,
            bounds.y + bounds.height,
            ...step,
            Math.round(radius),
            0,
          ]),
        );
        return uniform;
      });
      cover(encoder, spread, half.createView(), [
        { binding: 0, resource: source.texture.createView({ mipLevelCount: 1 }) },
        { binding: 1, resource: { buffer: buffers[0] } },
      ]);
      cover(encoder, spread, target.texture.createView(), [
        { binding: 0, resource: half.createView() },
        { binding: 1, resource: { buffer: buffers[1] } },
      ]);
      device.queue.submit([encoder.finish()]);
      half.destroy();
      buffers.forEach((uniform) => uniform.destroy());
      return target;
    },

    draw(sprites, board) {
      const data = new Float32Array(Math.max(1, sprites.length) * FLOATS);
      sprites.forEach(({ matrix: m, rect, clip, opacity, blend }, i) => {
        data.set(
          [
            m[0], m[1], m[2], 0,
            m[3], m[4], m[5], 0,
            m[6], m[7], m[8], 0,
            rect.x, rect.y, rect.width, rect.height,
            clip?.x ?? 0,
            clip?.y ?? 0,
            clip ? clip.x + clip.width : 0,
            clip ? clip.y + clip.height : 0,
            opacity, blendIndex(blend), clip ? 1 : 0, 0,
            width, height, 0, 0,
          ],
          i * FLOATS,
        );
      });
      if (!buffer || !sharedGroup || buffer.size < data.byteLength) {
        buffer?.destroy();
        buffer = device.createBuffer({
          size: data.byteLength,
          usage: USAGE.storage | USAGE.bufferCopyDst,
        });
        sharedGroup = device.createBindGroup({
          layout: shared,
          entries: [
            { binding: 0, resource: { buffer } },
            { binding: 1, resource: sampler },
          ],
        });
      }
      device.queue.writeBuffer(buffer, 0, data);

      const target = context?.getCurrentTexture() ?? hidden!;
      const view = target.createView();
      const encoder = device.createCommandEncoder();
      const begin = (loadOp: GPULoadOp) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view, loadOp, storeOp: 'store' }],
        });
        pass.setBindGroup(0, sharedGroup);
        pass.setScissorRect(
          0,
          0,
          Math.min(width, Math.ceil(board.width)),
          Math.min(height, Math.ceil(board.height)),
        );
        return pass;
      };
      let pass = begin('clear');
      let pipeline: GPURenderPipeline | null = null;
      sprites.forEach((sprite, i) => {
        const special = sprite.blend !== 'normal';
        if (special) {
          // This layer reads what is underneath, so hand it a copy.
          pass.end();
          if (!backdrop) {
            const texture = device.createTexture({
              size: [width, height],
              format: FORMAT,
              usage: USAGE.copyDst | USAGE.sample,
            });
            backdrop = { texture, group: picture(texture).group };
          }
          encoder.copyTextureToTexture(
            { texture: target },
            { texture: backdrop.texture },
            [width, height],
          );
          pass = begin('load');
          pass.setBindGroup(2, backdrop.group);
          pipeline = null;
        }
        const wanted = special ? blended : over;
        if (pipeline !== wanted) pass.setPipeline((pipeline = wanted));
        pass.setBindGroup(1, sprite.picture.group);
        pass.draw(4, 1, 0, i);
      });
      pass.end();
      device.queue.submit([encoder.finish()]);
    },

    copyTo(output) {
      const replace = (draw: () => void) => {
        output.save();
        output.setTransform(1, 0, 0, 1, 0, 0);
        output.globalCompositeOperation = 'copy';
        draw();
        output.restore();
      };
      if (canvas) return replace(() => output.drawImage(canvas, 0, 0));
      return readTexture(device, hidden!).then((pixels) =>
        output.putImageData(pixels, 0, 0),
      );
    },

    surfaceBytes: () => width * height * 4 * (backdrop ? 2 : 1),

    dispose() {
      buffer?.destroy();
      backdrop?.texture.destroy();
      hidden?.destroy();
      context?.unconfigure();
      if (canvas) canvas.width = canvas.height = 0;
    },
  };
}

async function readTexture(
  device: GPUDevice,
  texture: GPUTexture,
): Promise<ImageData> {
  const { width, height } = texture;
  const row = Math.ceil((width * 4) / 256) * 256;
  const buffer = device.createBuffer({
    size: row * height,
    usage: USAGE.bufferRead | USAGE.bufferCopyDst,
  });
  const encoder = device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [
    width,
    height,
  ]);
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(1);
  const bytes = new Uint8Array(buffer.getMappedRange());
  const image = new ImageData(width, height);
  for (let y = 0; y < height; y++)
    image.data.set(bytes.subarray(y * row, y * row + width * 4), y * width * 4);
  buffer.destroy();
  // A 2D canvas takes its colors without the alpha mixed in.
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha && alpha < 255)
      for (let c = i; c < i + 3; c++) data[c] = (data[c] * 255) / alpha;
  }
  return image;
}
