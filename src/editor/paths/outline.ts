import { Text } from 'konva/lib/shapes/Text';
import type { TextLayer, PathSegment } from '@/lib/schema';
import { WarpText } from '@/editor/canvas/warpText';
import { shapedLayout } from '@/editor/typography/textEffectsRender';

// Trace the actual shaped glyphs, including fallback fonts and ligatures.
// Walk oriented pixel boundaries so counters remain separate contours.
export async function outlineText(layer: TextLayer, locale: string) {
  const { style } = layer;
  await document.fonts.ready;
  // Shaped text traces the glyphs where they are drawn, which may leave the box.
  const warp = shapedLayout(layer, locale);
  const region = warp
    ? new WarpText({
        width: layer.w,
        height: layer.h,
        glyphs: warp.glyphs,
        font: warp.font,
        fontSize: warp.fontSize,
        bounds: warp.bounds,
      }).getSelfRect()
    : { x: 0, y: 0, width: layer.w, height: layer.h };
  const ox = Math.floor(region.x),
    oy = Math.floor(region.y);
  const w = Math.ceil(region.x + region.width) - ox,
    h = Math.ceil(region.y + region.height) - oy;
  const scale = Math.min(
    4,
    4096 / Math.max(w, h),
    Math.sqrt(8_000_000 / (w * h)),
  );
  if (!Number.isFinite(scale) || scale < 0.5) throw Error('Outline budget');
  const text = warp
    ? new WarpText({
        width: layer.w,
        height: layer.h,
        glyphs: warp.glyphs,
        font: warp.font,
        fontSize: warp.fontSize,
        bounds: warp.bounds,
        fill: '#000',
      })
    : new Text({
        ...style,
        width: w,
        height: h,
        x: 0,
        y: 0,
        stroke: undefined,
        strokeWidth: 0,
        fill: '#000',
        text: layer.text[locale] ?? Object.values(layer.text)[0] ?? '',
      });
  const canvas = text.toCanvas({
    x: ox,
    y: oy,
    width: w,
    height: h,
    pixelRatio: scale,
  });
  text.destroy();
  const { width, height } = canvas,
    stride = width + 1;
  const alpha = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const ink = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < width &&
    y < height &&
    alpha[(y * width + x) * 4 + 3] >= 128;
  const edges = new Map<number, number[]>();
  function add(a: number, b: number) {
    const next = edges.get(a) ?? [];
    next.push(b);
    edges.set(a, next);
    if (edges.size > 200000) throw Error('Outline complexity');
  }
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!ink(x, y)) continue;
      const i = y * stride + x;
      if (!ink(x, y - 1)) add(i, i + 1);
      if (!ink(x + 1, y)) add(i + 1, i + stride + 1);
      if (!ink(x, y + 1)) add(i + stride + 1, i + stride);
      if (!ink(x - 1, y)) add(i + stride, i);
    }
  const paths: PathSegment[][] = [];
  for (const start of edges.keys()) {
    const path: PathSegment[] = [];
    let i = start,
      previous = 0;
    do {
      const next = edges.get(i)!;
      const j = next.pop()!;
      if (!next.length) edges.delete(i);
      if (j - i !== previous)
        path.push({
          x: ox + (i % stride) / scale,
          y: oy + Math.floor(i / stride) / scale,
        });
      previous = j - i;
      i = j;
    } while (i !== start);
    if (path.length > 2) {
      path[path.length - 1].close = true;
      paths.push(path);
    }
  }
  return paths;
}
