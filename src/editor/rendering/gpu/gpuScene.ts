import { Container } from 'konva/lib/Container';
import type { Node as KonvaNode } from 'konva/lib/Node';
import type { CalqoLayer } from '@/lib/schema';
import {
  IDENTITY_OVERRIDE,
  type WrapperOverride,
} from '@/editor/animation/types';
import { usesSpace } from '@/editor/animation/compiler';
import {
  applyWrapperOverride,
  resetWrapper,
  wipeClipRect,
} from '@/editor/animation/wrapperNode';
import { blurCachePadding } from '@/editor/canvas/layerBlur';
import { overhang, usesBlendMode } from '@/editor/canvas/contentSurface';
import {
  buildKonvaScene,
  type OffscreenScene,
  type OffscreenSceneInput,
} from '../offscreenScene';
import {
  createCompositor,
  type Picture,
  type Rect,
  type Sprite,
} from './compositor';
import { getGpu } from './device';
import { layerHomography, unproject, type LayerTilt } from './plane';

/** Pictures are redrawn at up to this many times their size, so that a layer
 * that grows or tilts towards the viewer stays sharp. */
const MAX_DETAIL = 4;

export interface GpuScene extends OffscreenScene {
  /** Tilt layers in space. Layers that are not listed lie flat. */
  applyTilts(tilts: ReadonlyMap<string, LayerTilt>): void;
  /** Bytes of the pictures and surfaces this scene keeps on the GPU. */
  gpuBytes(): number;
  /** Which renderer drew the last frame. */
  readonly drawnBy: 'webgpu' | 'konva';
  /** Why Konva took over, if it did. */
  readonly failure: string | null;
}

interface LayerPicture {
  picture: Picture;
  rect: Rect;
  /** Texture pixels per board pixel. */
  detail: number;
  mips: boolean;
}

/** Draw one node by itself, in board coordinates. */
function rasterize(node: KonvaNode, rect: Rect, detail: number): HTMLCanvasElement {
  return node.toCanvas({ ...rect, pixelRatio: detail });
}

/** Whole board pixels around everything the node paints. At detail 1 every
 * texture pixel then falls exactly on an output pixel. */
function paintedRect(node: KonvaNode, room = 0): Rect {
  const own = node.getClientRect();
  const pad = overhang(node) + 1 + room;
  const x = Math.floor(own.x - pad);
  const y = Math.floor(own.y - pad);
  return {
    x,
    y,
    width: Math.max(1, Math.ceil(own.x + own.width + pad) - x),
    height: Math.max(1, Math.ceil(own.y + own.height + pad) - y),
  };
}

const sweeps = ({ animation }: CalqoLayer): boolean =>
  animation?.mode === 'custom'
    ? animation.windows.some((w) => w.tracks.some((t) => t.prop === 'shine'))
    : animation?.emphasis?.kind === 'shine';

/**
 * The same scene drawn by WebGPU. Konva draws each layer once into a picture,
 * with its text, path, mask and effect engines. The GPU then moves, fades,
 * blends and tilts those pictures.
 *
 * Frames are copied to the Konva scene's own canvas. An encoder can hold on to
 * that canvas, and Konva draws there itself when the GPU goes away.
 *
 * Throws when it cannot draw the board exactly. `createSceneRenderer` then uses
 * Konva.
 */
export async function createGpuScene(input: OffscreenSceneInput): Promise<GpuScene> {
  const gpu = await getGpu();
  if (!gpu) throw new Error('No usable WebGPU');
  // Konva draws layers in space with WebGL. The tilts here are for comparisons.
  if (input.artboard.camera || input.artboard.layers.some(usesSpace))
    throw new Error('A layer in space');
  const parts = await buildKonvaScene(input);
  const { scene, artboard, tree, topLevel } = parts;
  const { boxes, fragments } = tree;
  const wrappers = new Map(
    topLevel.map((id) => [id, tree.wrappers.get(id)!] as const),
  );
  const { width, height } = scene;
  const board = { x: 0, y: 0, width: artboard.width, height: artboard.height };
  const output = (scene.capture().source as HTMLCanvasElement).getContext('2d');

  const pictures = new Map<string, LayerPicture>();
  const blurred = new Map<string, Picture>();
  const blends = new Map<string, string>();
  /** The nodes Konva would hand to the backdrop, by layer. */
  const contents = new Map<string, KonvaNode>();
  let background: Picture | null = null;
  let compositor: ReturnType<typeof createCompositor> | null = null;

  const release = () => {
    for (const { picture } of pictures.values()) picture.destroy();
    for (const picture of blurred.values()) picture.destroy();
    pictures.clear();
    blurred.clear();
    background?.destroy();
    background = null;
    compositor?.dispose();
    compositor = null;
  };

  let overrides: ReadonlyMap<string, WrapperOverride> = new Map();
  let tilts: ReadonlyMap<string, LayerTilt> = new Map();
  let fragmentState = '';
  let fragmentsChanged = true;
  let drawnBy: 'webgpu' | 'konva' = 'webgpu';
  let failure: string | null = null;
  let disposed = false;

  /** Room a blur needs around each layer. It only grows, like the detail. */
  const rooms = new Map<string, number>();

  const draw = (id: string, detail: number, mips: boolean) => {
    const node = contents.get(id)!;
    const blend = node.globalCompositeOperation();
    // Letters fly in from anywhere, so their picture covers the whole board.
    const rect = fragments.has(id) ? board : paintedRect(node, rooms.get(id));
    const wrapper = wrappers.get(id)!;
    resetWrapper(wrapper);
    node.globalCompositeOperation('source-over');
    const canvas = rasterize(node, rect, detail);
    node.globalCompositeOperation(blend);
    pictures.get(id)?.picture.destroy();
    blurred.get(id)?.destroy();
    blurred.delete(id);
    pictures.set(id, {
      picture: compositor!.upload(canvas, mips),
      rect,
      detail,
      mips,
    });
    // Safari holds on to the memory of a canvas until it is emptied.
    canvas.width = canvas.height = 0;
  };

  try {
    // Pictures are drawn once, so what changes inside one is Konva's to draw.
    if (tree.wrappers.size > wrappers.size)
      throw new Error('A layer moves inside a group');
    if (artboard.layers.some((own) => own.animation?.paint))
      throw new Error('A layer changes its look over time');
    if (artboard.layers.some(sweeps))
      throw new Error('A light sweeps over a layer');
    for (const [id, wrapper] of wrappers) {
      const node = wrapper.getChildren()[0];
      if (
        node instanceof Container &&
        !node.isCached() &&
        node.getChildren().some(usesBlendMode)
      )
        throw new Error('A blend mode inside a group reads the board underneath');
      const blend = node.globalCompositeOperation();
      blends.set(id, blend === 'source-over' ? 'normal' : blend);
      contents.set(id, node);
    }
    compositor = createCompositor(gpu, width, height);
    if (parts.background.length) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(board.width);
      canvas.height = Math.ceil(board.height);
      const context = canvas.getContext('2d')!;
      for (const node of parts.background) {
        const drawn = rasterize(node, board, 1);
        context.drawImage(drawn, 0, 0);
        drawn.width = drawn.height = 0;
      }
      background = compositor.upload(canvas, false);
      canvas.width = canvas.height = 0;
    }
    for (const id of wrappers.keys()) draw(id, 1, false);
  } catch (error) {
    release();
    scene.dispose();
    throw error;
  }

  const poseOf = (id: string) => {
    const box = boxes.get(id)!;
    const override = overrides.get(id) ?? IDENTITY_OVERRIDE;
    const tilt = tilts.get(id);
    return { box, override, tilt, matrix: layerHomography(box, override, tilt) };
  };

  /** The picture without the padding that keeps its edges smooth, in texture
   * pixels. Konva blurs inside these bounds. */
  const blurBounds = (
    id: string,
    { rect, detail }: LayerPicture,
    pad: number,
  ): Rect => {
    const own = contents.get(id)!.getClientRect();
    const x = Math.floor((own.x - pad - rect.x) * detail);
    const y = Math.floor((own.y - pad - rect.y) * detail);
    return {
      x,
      y,
      width: Math.ceil((own.x + own.width + pad - rect.x) * detail) - x,
      height: Math.ceil((own.y + own.height + pad - rect.y) * detail) - y,
    };
  };

  const sprite = (id: string): Sprite | null => {
    const { box, override, tilt, matrix } = poseOf(id);
    if (override.opacity <= 0) return null;
    const scale = Math.max(Math.abs(override.scaleX), Math.abs(override.scaleY));
    const known = pictures.get(id)!;
    const grown = tilt ? scale * 2 : scale;
    const detail =
      grown <= 1.02 ? 1 : Math.min(MAX_DETAIL, 2 ** Math.ceil(Math.log2(grown)));
    const mips = detail > 1 || scale < 0.5;
    // Only ever go up. Redrawing on the way down would cost a frame for nothing.
    const pad = override.blur > 0 ? blurCachePadding(override.blur) : 0;
    const cramped = pad > (rooms.get(id) ?? 0);
    if (cramped) rooms.set(id, pad);
    if (detail > known.detail || (mips && !known.mips) || cramped)
      draw(id, Math.max(detail, known.detail), mips || known.mips);
    const { picture, rect, detail: drawn } = pictures.get(id)!;
    let shown = picture;
    if (override.blur > 0) {
      shown = compositor!.blur(
        picture,
        override.blur * drawn,
        blurBounds(id, pictures.get(id)!, pad),
        blurred.get(id),
      );
      blurred.set(id, shown);
    }
    return {
      picture: shown,
      rect,
      matrix,
      opacity: Math.min(1, override.opacity),
      blend: blends.get(id)!,
      clip: wipeClipRect(box, override.wipeProgress, override.wipeDirection),
    };
  };

  const drawWithGpu = () => {
    if (fragmentsChanged) {
      for (const id of fragments.keys())
        draw(id, pictures.get(id)!.detail, pictures.get(id)!.mips);
      fragmentsChanged = false;
    }
    const sprites: Sprite[] = [];
    if (background)
      sprites.push({
        picture: background,
        rect: board,
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        opacity: 1,
        blend: 'normal',
      });
    for (const id of wrappers.keys()) {
      const next = sprite(id);
      if (next) sprites.push(next);
    }
    compositor!.draw(sprites, board);
    return compositor!.copyTo(output!);
  };

  /** Konva cannot tilt, so a tilted layer lies flat until the GPU is back. */
  const drawWithKonva = (reason: unknown) => {
    failure ??= reason instanceof Error ? reason.message : String(reason);
    drawnBy = 'konva';
    release();
    for (const [id, wrapper] of wrappers) {
      const override = overrides.get(id);
      if (override) applyWrapperOverride(wrapper, override, boxes.get(id)!);
      else resetWrapper(wrapper);
    }
    return scene.render();
  };

  /** Whether the resting layer paints this point of the board. */
  const paints = (id: string, x: number, y: number): boolean => {
    const wrapper = wrappers.get(id)!;
    const shown = new Map<string, boolean>();
    for (const [other, node] of wrappers) {
      shown.set(other, node.visible());
      node.visible(other === id);
    }
    resetWrapper(wrapper);
    const hit = scene.hitTest(x, y) === id;
    for (const [other, node] of wrappers) node.visible(shown.get(other)!);
    return hit;
  };

  return {
    width,
    height,
    get drawnBy() {
      return drawnBy;
    },
    get failure() {
      return failure;
    },
    applyPaint: (values) => scene.applyPaint(values),
    applyOverrides(next) {
      overrides = next;
    },
    applyFragmentOverrides(next) {
      scene.applyFragmentOverrides(next);
      const state = JSON.stringify([...next]);
      fragmentsChanged ||= state !== fragmentState;
      fragmentState = state;
    },
    applyTilts(next) {
      tilts = next;
    },
    resetToIdentity() {
      overrides = new Map();
      tilts = new Map();
      scene.resetToIdentity();
      fragmentsChanged = true;
      fragmentState = '';
    },
    async render() {
      if (disposed) return;
      if (gpu.lost || !compositor || !output)
        return drawWithKonva(gpu.lost ?? 'No drawing surface');
      const { device } = gpu;
      let thrown: unknown = null;
      let copied: void | Promise<void> = undefined;
      device.pushErrorScope('validation');
      device.pushErrorScope('out-of-memory');
      try {
        copied = drawWithGpu();
      } catch (error) {
        thrown = error;
      }
      // A frame is only good once the GPU has finished it without a complaint.
      const problem = await Promise.all([
        device.popErrorScope(),
        device.popErrorScope(),
        device.queue.onSubmittedWorkDone(),
        copied,
      ]).then(
        ([memory, validation]) => memory ?? validation,
        (error: unknown) => error,
      );
      if (disposed) return;
      const reason = thrown ?? gpu.lost ?? problem;
      if (reason)
        return drawWithKonva(
          (reason as Partial<GPUError>).message ?? reason,
        );
    },
    hitTest(x, y) {
      if (x < 0 || y < 0 || x > board.width || y > board.height) return null;
      for (const id of [...wrappers.keys()].reverse()) {
        const { box, override, matrix } = poseOf(id);
        const at = unproject(matrix, x, y);
        if (!at || override.opacity <= 0) continue;
        const clip = wipeClipRect(box, override.wipeProgress, override.wipeDirection);
        const inside = (rect: Rect) =>
          at.x >= rect.x &&
          at.y >= rect.y &&
          at.x <= rect.x + rect.width &&
          at.y <= rect.y + rect.height;
        if (clip && !inside(clip)) continue;
        if (inside(paintedRect(contents.get(id)!)) && paints(id, at.x, at.y))
          return id;
      }
      return null;
    },
    capture: () => scene.capture(),
    gpuBytes() {
      let bytes = (compositor?.surfaceBytes() ?? 0) + (background?.bytes ?? 0);
      for (const { picture } of pictures.values()) bytes += picture.bytes;
      for (const picture of blurred.values()) bytes += picture.bytes;
      return bytes;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
      scene.dispose();
    },
  };
}
