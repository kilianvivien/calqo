import {
  blurAlpha,
  effectPadding,
  renderEffectStack,
} from '@/editor/canvas/layerEffects';
import { pathData } from '@/editor/paths/geometry';
import { canvasOf } from './raster';
import type { Box, Clip } from './model';
import type { PsdLayer, PsdPart, PsdPixels } from './psdDecode';
import {
  blendOf,
  styleOf,
  type ColorReader,
  type LayerStyle,
} from './psdStyle';

/** Draws Photoshop layers from their stored pixels, for the parts that Calqo
 * cannot keep as layers. */

type Adjustment = NonNullable<PsdLayer['adjustment']>;
type Curve = Uint8Array;

/** Adjustments with a public definition, so the result can be trusted. */
export const canAdjust = (adjustment: Adjustment) =>
  ['invert', 'levels', 'curves', 'threshold', 'posterize'].includes(
    adjustment.type,
  );

function table(map: (value: number) => number): Curve {
  return Uint8Array.from({ length: 256 }, (_, v) =>
    Math.round(Math.min(255, Math.max(0, map(v)))),
  );
}
/** A natural cubic spline through the points, as the Curves dialog draws. */
function spline(points: { input: number; output: number }[]): Curve {
  const p = [...points]
    .sort((a, b) => a.input - b.input)
    .filter((q, i, all) => !i || q.input > all[i - 1].input);
  if (p.length < 2) return table((v) => p[0]?.output ?? v);
  const n = p.length;
  const second = new Array<number>(n).fill(0);
  const work = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const before = p[i].input - p[i - 1].input;
    const after = p[i + 1].input - p[i].input;
    const ratio = before / (before + after);
    const pivot = ratio * second[i - 1] + 2;
    second[i] = (ratio - 1) / pivot;
    const bend =
      (p[i + 1].output - p[i].output) / after -
      (p[i].output - p[i - 1].output) / before;
    work[i] = ((6 * bend) / (before + after) - ratio * work[i - 1]) / pivot;
  }
  for (let i = n - 2; i >= 0; i--)
    second[i] = second[i] * second[i + 1] + work[i];
  return table((v) => {
    if (v <= p[0].input) return p[0].output;
    if (v >= p[n - 1].input) return p[n - 1].output;
    const i = p.findIndex((q) => q.input > v);
    const [a, b] = [p[i - 1], p[i]];
    const width = b.input - a.input;
    const s = (b.input - v) / width;
    const t = 1 - s;
    return (
      s * a.output +
      t * b.output +
      (((s ** 3 - s) * second[i - 1] + (t ** 3 - t) * second[i]) * width ** 2) /
        6
    );
  });
}

/** One table for each of red, green and blue. */
export function adjustmentCurves(adjustment: Adjustment): Curve[] | null {
  const same = table((v) => v);
  /** The channel's own curve first, then the one for all channels. */
  const stack = (curves: (Curve | undefined)[]) =>
    [1, 2, 3].map((channel) =>
      table((v) => (curves[0] ?? same)[(curves[channel] ?? same)[v]]),
    );
  switch (adjustment.type) {
    case 'invert':
      return stack([table((v) => 255 - v)]);
    case 'posterize': {
      const levels = Math.min(255, Math.max(2, adjustment.levels ?? 4));
      return stack([
        table((v) => (Math.floor((v * levels) / 256) * 255) / (levels - 1)),
      ]);
    }
    case 'levels':
      return stack(
        [0, 1, 2, 3].map((i) => {
          const c = adjustment.channels?.[i];
          if (!c) return undefined;
          const span = Math.max(1, c.highlightInput - c.shadowInput);
          return table((v) => {
            const t = Math.min(1, Math.max(0, (v - c.shadowInput) / span));
            return (
              c.shadowOutput +
              t ** (1 / Math.max(0.01, c.midtoneInput || 1)) *
                (c.highlightOutput - c.shadowOutput)
            );
          });
        }),
      );
    case 'curves':
      return stack(
        [0, 1, 2, 3].map((i) => {
          const drawn = adjustment.values?.[i];
          if (drawn?.length === 256) return table((v) => drawn[v]);
          const points = adjustment.channels?.[i];
          return points && points.length > 1 ? spline(points) : undefined;
        }),
      );
    default:
      return null;
  }
}

export function adjustPixels(
  data: Uint8ClampedArray,
  adjustment: Adjustment,
  /** How much applies to each pixel, from 0 to 1. */
  amount: (pixel: number) => number,
) {
  const curves = adjustmentCurves(adjustment);
  const level =
    adjustment.type === 'threshold' ? (adjustment.level ?? 128) : null;
  if (!curves && level === null) return;
  for (let i = 0; i < data.length; i += 4) {
    const k = amount(i / 4);
    if (!data[i + 3] || !k) continue;
    const light =
      level !== null &&
      0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] >= level
        ? 255
        : 0;
    for (let c = 0; c < 3; c++) {
      const next = curves ? curves[c][data[i + c]] : light;
      data[i + c] += (next - data[i + c]) * k;
    }
  }
}

/** A line around whatever is painted, drawn on the same canvas. */
export function drawOutline(
  canvas: HTMLCanvasElement,
  { color, opacity, width, position }: NonNullable<LayerStyle['outline']>,
) {
  const { width: w, height: h } = canvas;
  const context = canvas.getContext('2d')!;
  const spread = (source: CanvasImageSource, radius: number) => {
    const out = canvasOf(w, h);
    const target = out.getContext('2d')!;
    const steps = Math.max(16, Math.min(64, Math.ceil(radius * 4)));
    target.drawImage(source, 0, 0);
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      target.drawImage(
        source,
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
      );
    }
    return out;
  };
  const paint = (mask: HTMLCanvasElement) => {
    const ink = mask.getContext('2d')!;
    ink.globalCompositeOperation = 'source-in';
    ink.fillStyle = color;
    ink.fillRect(0, 0, w, h);
    return mask;
  };
  const outside =
    position === 'outside' ? width : position === 'center' ? width / 2 : 0;
  const inside = width - outside;
  const outer = outside ? paint(spread(canvas, outside)) : null;
  if (inside) {
    // What is near the outside, within the shape.
    const hole = canvasOf(w, h);
    const cut = hole.getContext('2d')!;
    cut.fillRect(0, 0, w, h);
    cut.globalCompositeOperation = 'destination-out';
    cut.drawImage(canvas, 0, 0);
    const edge = paint(spread(hole, inside));
    context.globalCompositeOperation = 'source-atop';
    context.globalAlpha = opacity;
    context.drawImage(edge, 0, 0);
  }
  if (outer) {
    context.globalCompositeOperation = 'destination-over';
    context.globalAlpha = opacity;
    context.drawImage(outer, 0, 0);
  }
  context.globalCompositeOperation = 'source-over';
  context.globalAlpha = 1;
}

export function pixelCanvas(pixels: PsdPixels): HTMLCanvasElement {
  const canvas = canvasOf(pixels.width, pixels.height);
  canvas
    .getContext('2d')!
    .putImageData(
      new ImageData(pixels.data, pixels.width, pixels.height),
      0,
      0,
    );
  return canvas;
}

export interface PaintSource {
  pixels(index: number, part: PsdPart): Promise<PsdPixels | null>;
  color: ColorReader;
  clip(layer: PsdLayer): Clip | null;
  signal: AbortSignal;
}

/** A pixel mask over a region, as the opacity of a canvas. */
export async function maskCanvas(
  layer: PsdLayer,
  region: Box,
  source: PaintSource,
): Promise<HTMLCanvasElement> {
  const { box, outside, density, feather } = layer.mask!;
  const canvas = canvasOf(region.w, region.h);
  const context = canvas.getContext('2d')!;
  const { width, height } = canvas;
  const levels = new Uint8Array(width * height).fill(Math.round(outside * 255));
  const pixels = await source.pixels(layer.index, 'mask');
  if (pixels)
    for (let y = 0; y < pixels.height; y++) {
      const row = Math.round(box.y - region.y) + y;
      if (row < 0 || row >= height) continue;
      for (let x = 0; x < pixels.width; x++) {
        const column = Math.round(box.x - region.x) + x;
        if (column >= 0 && column < width)
          levels[row * width + column] =
            pixels.data[(y * pixels.width + x) * 4];
      }
    }
  const soft = feather
    ? blurAlpha(levels, width, height, Math.round(feather * 1.2))
    : levels;
  const image = context.createImageData(width, height);
  for (let i = 0; i < soft.length; i++)
    image.data[i * 4 + 3] = 255 * (1 - density) + soft[i] * density;
  context.putImageData(image, 0, 0);
  return canvas;
}

/** Layers with the ones clipped to them. */
export function clippingRuns(
  layers: PsdLayer[],
): { base: PsdLayer; clipped: PsdLayer[] }[] {
  const runs: { base: PsdLayer; clipped: PsdLayer[] }[] = [];
  for (const layer of layers)
    if (layer.clipping && runs.length) runs.at(-1)!.clipped.push(layer);
    else runs.push({ base: layer, clipped: [] });
  return runs;
}

/** One layer on its own, with its mask and style but without its opacity. */
async function paintOne(
  layer: PsdLayer,
  region: Box,
  source: PaintSource,
): Promise<HTMLCanvasElement> {
  const canvas = canvasOf(region.w, region.h);
  const context = canvas.getContext('2d')!;
  if (layer.children) await paintLayers(layer.children, canvas, region, source);
  else {
    const pixels = await source.pixels(layer.index, 'layer');
    if (pixels)
      context.drawImage(
        pixelCanvas(pixels),
        layer.box.x - region.x,
        layer.box.y - region.y,
      );
  }
  context.globalCompositeOperation = 'destination-in';
  const clip = source.clip(layer);
  if (clip) {
    const path = new Path2D(pathData(clip.nodes));
    context.save();
    context.translate(-region.x, -region.y);
    context.fill(path, clip.rule);
    context.restore();
  }
  if (layer.mask)
    context.drawImage(await maskCanvas(layer, region, source), 0, 0);
  context.globalCompositeOperation = 'source-over';
  const { stack, outline } = styleOf(layer, source.color);
  if (stack.length) {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    renderEffectStack(image, stack, effectPadding(stack));
    context.putImageData(image, 0, 0);
  }
  if (outline?.width) drawOutline(canvas, outline);
  return canvas;
}

/** Paint a list of layers, bottom first. */
export async function paintLayers(
  layers: PsdLayer[],
  target: HTMLCanvasElement,
  region: Box,
  source: PaintSource,
): Promise<void> {
  const context = target.getContext('2d')!;
  for (const { base, clipped } of clippingRuns(layers)) {
    source.signal.throwIfAborted();
    if (base.hidden) continue;
    const opacity = (base.opacity ?? 1) * (base.fillOpacity ?? 1);
    if (base.adjustment) {
      if (!canAdjust(base.adjustment)) continue;
      const mask = base.mask ? await maskCanvas(base, region, source) : null;
      const levels = mask
        ?.getContext('2d')!
        .getImageData(0, 0, target.width, target.height).data;
      const image = context.getImageData(0, 0, target.width, target.height);
      adjustPixels(image.data, base.adjustment, (i) =>
        levels ? (opacity * levels[i * 4 + 3]) / 255 : opacity,
      );
      context.putImageData(image, 0, 0);
      continue;
    }
    if (
      base.children &&
      base.blendMode === 'pass through' &&
      opacity === 1 &&
      !base.mask &&
      !base.vectorMask &&
      !clipped.length
    ) {
      await paintLayers(base.children, target, region, source);
      continue;
    }
    const own = await paintOne(base, region, source);
    if (clipped.length) {
      const shape = canvasOf(region.w, region.h);
      shape.getContext('2d')!.drawImage(own, 0, 0);
      const inner = own.getContext('2d')!;
      for (const layer of clipped) {
        if (layer.hidden) continue;
        if (layer.adjustment) {
          await paintLayers(
            [{ ...layer, clipping: false }],
            own,
            region,
            source,
          );
          continue;
        }
        const over = await paintOne(layer, region, source);
        const cut = over.getContext('2d')!;
        cut.globalCompositeOperation = 'destination-in';
        cut.drawImage(shape, 0, 0);
        inner.globalAlpha = (layer.opacity ?? 1) * (layer.fillOpacity ?? 1);
        inner.globalCompositeOperation =
          blendOf(layer.blendMode).blend ?? 'source-over';
        inner.drawImage(over, 0, 0);
      }
    }
    context.globalAlpha = opacity;
    context.globalCompositeOperation =
      blendOf(base.blendMode).blend ?? 'source-over';
    context.drawImage(own, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
  }
}
