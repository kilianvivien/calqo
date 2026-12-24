import { Text } from 'konva/lib/shapes/Text';
import paper from 'paper/dist/paper-core';
import type { TextLayer, PathSegment } from '@/lib/schema';
import { WarpText } from '@/editor/canvas/warpText';
import { anchors } from './combine';
import { shapedLayout } from '@/editor/typography/textEffectsRender';
import { webFontsReady } from '@/lib/utils/webFonts';

type Point = { x: number; y: number };

/** Fit curves through a traced contour. Corners split it first, because a fit
 * across them would round them off and bend the stems. Points are in pixels. */
export function fitContour(points: Point[]): PathSegment[] {
  const n = points.length;
  const at = (i: number) => points[((i % n) + n) % n];
  const reach = 5;
  const turn = points.map((p, i) => {
    const a = at(i - reach);
    const b = at(i + reach);
    const angle =
      Math.atan2(b.y - p.y, b.x - p.x) - Math.atan2(p.y - a.y, p.x - a.x);
    return Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
  });
  const corners: number[] = [];
  if (n > reach * 4)
    for (let i = 0; i < n; i++) {
      if (turn[i] < 0.6) continue;
      let peak = true;
      for (let k = 1; k <= reach && peak; k++)
        peak = turn[i] > turn[(i + k) % n] && turn[i] >= turn[(i - k + n) % n];
      if (peak) corners.push(i);
    }
  if (!corners.length) corners.push(0);
  const nodes: PathSegment[] = [];
  corners.forEach((from, c) => {
    const to = c + 1 < corners.length ? corners[c + 1] : corners[0] + n;
    const piece: Point[] = [];
    for (let i = from; i <= to; i++) piece.push(at(i));
    const [a, b] = [piece[0], piece[piece.length - 1]];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const straight =
      length > 0 &&
      piece.every(
        (p) =>
          Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) <
          0.5 * length,
      );
    let fitted: PathSegment[];
    if (straight) fitted = [a, b].map(({ x, y }) => ({ x, y }));
    else {
      const path = new paper.Path(piece.map((p) => new paper.Point(p.x, p.y)));
      path.simplify(0.5);
      fitted = anchors(path);
    }
    // A corner belongs to the pieces on both sides.
    const last = nodes.at(-1);
    if (last) {
      const [first, ...rest] = fitted;
      last.outX = first.outX;
      last.outY = first.outY;
      nodes.push(...rest);
    } else nodes.push(...fitted);
  });
  // The contour ends where it began.
  const end = nodes.pop()!;
  nodes[0].inX = end.inX;
  nodes[0].inY = end.inY;
  nodes[nodes.length - 1].close = true;
  return nodes.map(({ move: _, ...node }) => node);
}

// Trace the actual shaped glyphs, including fallback fonts and ligatures.
// Walk oriented pixel boundaries so counters remain separate contours.
export async function outlineText(layer: TextLayer, locale: string) {
  const { style } = layer;
  await webFontsReady();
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
    8,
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
  const cover = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height
      ? alpha[(y * width + x) * 4 + 3]
      : 0;
  const ink = (x: number, y: number) => cover(x, y) >= 128;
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
    const points: Point[] = [];
    let i = start;
    do {
      const next = edges.get(i)!;
      const j = next.pop()!;
      if (!next.length) edges.delete(i);
      // Place the point between the two pixels where coverage crosses half.
      const x = i % stride;
      const y = Math.floor(i / stride);
      const [inside, outside] =
        j - i === 1
          ? [
              [x, y],
              [x, y - 1],
            ]
          : j - i === stride
            ? [
                [x - 1, y],
                [x, y],
              ]
            : j - i === -1
              ? [
                  [x - 1, y - 1],
                  [x - 1, y],
                ]
              : [
                  [x, y - 1],
                  [x - 1, y - 1],
                ];
      const full = cover(inside[0], inside[1]);
      const share = (full - 127.5) / (full - cover(outside[0], outside[1]));
      points.push({
        x: inside[0] + 0.5 + (outside[0] - inside[0]) * share,
        y: inside[1] + 0.5 + (outside[1] - inside[1]) * share,
      });
      i = j;
    } while (i !== start);
    // Specks of a few pixels are noise.
    if (points.length > 6)
      paths.push(
        fitContour(points).map((node) => ({
          x: ox + node.x / scale,
          y: oy + node.y / scale,
          inX: (node.inX ?? 0) / scale,
          inY: (node.inY ?? 0) / scale,
          outX: (node.outX ?? 0) / scale,
          outY: (node.outY ?? 0) / scale,
          ...(node.close ? { close: true } : {}),
        })),
      );
  }
  return paths;
}
