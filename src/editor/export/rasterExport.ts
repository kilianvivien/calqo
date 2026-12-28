import { isCard, isTilted } from '@/editor/animation/space';
import { restWrapper } from '@/editor/animation/wrapperNode';
import {
  CARD_BACK,
  CARD_FRONT,
  cardBackAttrs,
} from '@/editor/canvas/planeNode';
import { artboardForLocale } from '@/editor/layout/autoLayout';
import { konvaCornerRadius } from '@/editor/utils/shapeParams';
import { exportBudget } from './exportBudget';
import { layerPath } from '@/editor/paths/geometry';
import { resolveMasks, maskBinding, maskCanvas } from '@/editor/canvas/layerMask';
// Import from Konva's browser-safe modules rather than the package root, which
// pulls the Node `canvas` build (breaks jsdom/tests).
import { timeStage } from '@/lib/diagnostics/stageTimings';
import { assertRasterBudget, documentBudgetError } from '@/lib/schema/budgets';
import { Group } from 'konva/lib/Group';
import { Rect } from 'konva/lib/shapes/Rect';
import { Text } from 'konva/lib/shapes/Text';
import { Image as KonvaImage } from 'konva/lib/shapes/Image';
import { Ellipse } from 'konva/lib/shapes/Ellipse';
import { Line } from 'konva/lib/shapes/Line';
import { Arrow } from 'konva/lib/shapes/Arrow';
import { Circle } from 'konva/lib/shapes/Circle';
import { Path } from 'konva/lib/shapes/Path';
import { WarpText } from '@/editor/canvas/warpText';
import { needsTextSpecs, textNodeSpecs } from '@/editor/typography/textEffectsRender';
import { RichText } from '@/editor/canvas/richTextNode';
import type { Node as KonvaNode } from 'konva/lib/Node';
import type { Container } from 'konva/lib/Container';
import type { Shape } from 'konva/lib/Shape';
import type { ShapeConfig } from 'konva/lib/Shape';
import type { Context } from 'konva/lib/Context';
import { loadRenderAssets, type RenderAssets } from '@/editor/assets/renderAssets';
import { chartGroup } from '@/editor/charts/chartLayers';
import { isGroupLayer } from '@/editor/utils/layers';
import { listRowLayout, markerGlyph } from '@/editor/i18n-content/translationPipeline';
import { fillProps, imageFillProps } from '@/editor/canvas/shapeStyle';
import { strokeLookConfig } from '@/editor/canvas/strokeStyle';
import { pressureOutlinePoints } from '@/editor/canvas/freehandGeometry';
import { stickerStrokeConfig } from '@/editor/canvas/stickerOutline';
import { frameRender, type FrameNodeSpec } from '@/editor/canvas/frameNodes';
import { drawMaskPath } from '@/editor/canvas/maskClip';
import {
  applyLayerBlurAttrs,
  cacheBlurredNode,
} from '@/editor/canvas/layerBlur';
import {
  buildImageFilterPipeline,
  coverCropRect,
  fitImageConfig,
} from '@/editor/canvas/imageFilters';
import type {
  CalqoArtboard,
  CalqoLayer,
  ImageLayer,
  ListLayer,
  ShapeLayer,
  ArrowStyle,
} from '@/lib/schema';

export type RasterFormat = 'png' | 'jpeg' | 'webp';

export interface RasterExportOptions {
  artboard: CalqoArtboard;
  /** Active content locale, for rendering text variants. */
  locale: string;
  format: RasterFormat;
  /** Output scale. User exports use 1–3; bounded previews may render below 1. */
  pixelRatio: number;
  /** Omit the background fill (PNG/WebP only — JPEG always gets a fill). */
  transparent: boolean;
  /** 0–1, used for JPEG/WebP. */
  quality?: number;
}

const MIME: Record<RasterFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/** Konva fill config for a shape fill, honouring gradients, patterns, and image
 * fills (image fills need the asset to have loaded). Mirrors the live renderer. */
function shapeFillConfig(
  fill: ShapeLayer['fill'],
  w: number,
  h: number,
  centered: boolean,
  images: RenderAssets<HTMLImageElement>,
): ShapeConfig {
  if (fill.type === 'image') {
    const image = images.get(fill.assetId);
    return image ? imageFillProps(image, fill.fit, w, h, centered) : { fill: '#FFFFFF' };
  }
  return fillProps(fill, w, h, centered);
}

export { collectAssetIds } from '@/editor/assets/renderAssets';

export interface LoadedImages {
  images: RenderAssets<HTMLImageElement>;
  revoke: () => void;
}

export async function loadImages(artboard: Pick<CalqoArtboard, 'layers' | 'background'>): Promise<LoadedImages> {
  const urls: string[] = [];
  const images = await loadRenderAssets(
    artboard,
    (blob) => {
      const url = URL.createObjectURL(blob);
      urls.push(url);
      return new Promise<HTMLImageElement | undefined>((resolve) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(undefined);
        image.src = url;
      });
    },
    { includeImageFills: true, includeBackground: true },
  );
  return { images, revoke: () => urls.forEach((url) => URL.revokeObjectURL(url)) };
}

function commonAttrs(layer: CalqoLayer) {
  return {
    x: layer.x,
    y: layer.y,
    width: layer.w,
    height: layer.h,
    rotation: layer.rotation,
    opacity: layer.opacity,
  };
}

/** Drop-shadow attrs from a layer effect (mirrors the live renderer). */
function shadowAttrs(layer: CalqoLayer): ShapeConfig {
  const shadow = layer.effects?.shadow;
  if (!shadow) return {};
  return {
    shadowColor: shadow.color,
    shadowBlur: shadow.blur,
    shadowOffsetX: shadow.offsetX,
    shadowOffsetY: shadow.offsetY,
    shadowOpacity: shadow.opacity ?? 1,
  };
}

/** Blend-mode attr (canvas composite op); `normal` is the implicit default. */
function blendAttrs(layer: CalqoLayer): ShapeConfig {
  if (!layer.blendMode || layer.blendMode === 'normal') return {};
  return { globalCompositeOperation: layer.blendMode };
}

/** Stage an image layer's adjustment filters on its Image node, mirroring the
 * pipeline `ImageLayerNode` applies on the live canvas. */
function applyImageFilters(
  node: KonvaImage,
  layer: ImageLayer,
  images: RenderAssets<HTMLImageElement>,
): void {
  const pipeline = buildImageFilterPipeline(
    layer.filters,
    layer.filters?.lut ? images.get(layer.filters.lut.assetId) : undefined,
  );
  if (pipeline.filters.length === 0) return;
  node.setAttr('brightness', pipeline.attrs.brightness);
  node.setAttr('contrast', pipeline.attrs.contrast);
  node.setAttr('saturation', pipeline.attrs.saturation);
  node.setAttr('blurRadius', pipeline.attrs.blurRadius);
  node.filters(pipeline.filters);
}

/**
 * Cache every node carrying filters so Konva actually runs them — a filter list
 * without a cache renders nothing. Deferred until the scene is assembled so each
 * node measures itself with its children in place, and walked depth-first so an
 * inner cache (an image's adjustments) is baked before an outer one (a group's
 * blur) samples it.
 */
export function cacheFilteredNodes(root: Container | KonvaNode, budget = exportBudget()): void {
  const container = root as Container;
  if (typeof container.getChildren === 'function') {
    container.getChildren().forEach((child) => cacheFilteredNodes(child, budget));
  }
  const node = root as Shape;
  if (typeof node.filters !== 'function') return;
  if ((node.filters()?.length ?? 0) === 0 && !node.getAttr('calqoIsolated')) return;
  const bounds = node.getClientRect({ skipTransform: true });
  const extra = 2 * (node.getAttr('calqoBlurPad') ?? 0);
  budget.cache((Math.ceil(bounds.width) + extra) * (Math.ceil(bounds.height) + extra));
  if (!cacheBlurredNode(node) && (node.getAttr('calqoStack') || node.getAttr('calqoIsolated'))) {
    throw Error('Layer effects exceed the supported cache size.');
  }
}

/** Build a Konva node for a declarative frame spec (shared geometry with the
 * live renderer's FrameNodesView). */
function buildFrameNode(spec: FrameNodeSpec): Shape {
  const shadow =
    'shadow' in spec && spec.shadow
      ? {
          shadowColor: spec.shadow.color,
          shadowBlur: spec.shadow.blur,
          shadowOffsetX: spec.shadow.offsetX,
          shadowOffsetY: spec.shadow.offsetY,
          shadowOpacity: spec.shadow.opacity ?? 1,
        }
      : {};
  if (spec.kind === 'rect') {
    return new Rect({
      x: spec.x,
      y: spec.y,
      width: spec.w,
      height: spec.h,
      fill: spec.fill,
      stroke: spec.stroke,
      strokeWidth: spec.strokeWidth,
      cornerRadius: spec.cornerRadius,
      dash: spec.dash,
      dashEnabled: spec.dash != null,
      lineCap: spec.dash ? 'round' : undefined,
      rotation: spec.rotation,
      opacity: spec.opacity,
      ...shadow,
    });
  }
  if (spec.kind === 'path') {
    return new Path({
      data: spec.data,
      fill: spec.fill,
      stroke: spec.stroke,
      strokeWidth: spec.strokeWidth,
      opacity: spec.opacity,
      ...shadow,
    });
  }
  if (spec.kind === 'ellipse') {
    return new Ellipse({
      x: spec.x + spec.w / 2,
      y: spec.y + spec.h / 2,
      radiusX: spec.w / 2,
      radiusY: spec.h / 2,
      stroke: spec.stroke,
      strokeWidth: spec.strokeWidth,
      ...shadow,
    });
  }
  return new Text({
    x: spec.x,
    y: spec.y,
    width: spec.w,
    height: spec.h,
    text: spec.text,
    fill: spec.color,
    fontSize: spec.fontSize,
    fontFamily: 'Inter',
    align: 'center',
    verticalAlign: 'middle',
  });
}

function arrowTip(points: number[], atStart: boolean): { x: number; y: number; radians: number } | null {
  if (points.length < 4) return null;
  if (atStart) {
    return {
      x: points[0],
      y: points[1],
      radians: Math.atan2(points[1] - points[3], points[0] - points[2]),
    };
  }
  const n = points.length;
  return {
    x: points[n - 2],
    y: points[n - 1],
    radians: Math.atan2(points[n - 1] - points[n - 3], points[n - 2] - points[n - 4]),
  };
}

function arrowHeadShapes(points: number[], arrow: ArrowStyle | undefined, color: string, width: number): Shape[] {
  const style = arrow?.headStyle ?? 'triangle';
  if (style === 'triangle') return [];
  const length = arrow?.pointerLength ?? 16;
  const headWidth = arrow?.pointerWidth ?? 16;
  const heads: Shape[] = [];
  const addHead = (atStart: boolean) => {
    const tip = arrowTip(points, atStart);
    if (!tip) return;
    const cos = Math.cos(tip.radians);
    const sin = Math.sin(tip.radians);
    const point = (forward: number, side: number) => ({
      x: tip.x + forward * cos - side * sin,
      y: tip.y + forward * sin + side * cos,
    });
    if (style === 'chevron') {
      const a = point(-length, headWidth / 2);
      const b = point(-length, -headWidth / 2);
      heads.push(
        new Line({
          points: [a.x, a.y, tip.x, tip.y, b.x, b.y],
          stroke: color,
          strokeWidth: width,
          lineCap: 'round',
          lineJoin: 'round',
        }),
      );
      return;
    }
    if (style === 'bar') {
      const a = point(0, headWidth / 2);
      const b = point(0, -headWidth / 2);
      heads.push(
        new Line({
          points: [a.x, a.y, b.x, b.y],
          stroke: color,
          strokeWidth: Math.max(width, 2),
          lineCap: 'round',
        }),
      );
      return;
    }
    if (style === 'dot') {
      heads.push(new Circle({ x: tip.x, y: tip.y, radius: Math.max(headWidth / 2, width), fill: color }));
    }
  };
  if (arrow?.start ?? false) addHead(true);
  if (arrow?.end ?? true) addHead(false);
  return heads;
}

/** Builds the layers inside a group. An animated scene passes its own, to put
 * each of them in a wrapper. */
export type BuildChild = (
  layer: CalqoLayer,
  images: RenderAssets<HTMLImageElement>,
  locale: string,
) => Group | Shape | null;

/** Build the Konva node for a layer, mirroring the on-canvas LayerRenderer.
 * Layer blur is staged here and baked by `cacheFilteredNodes` once the scene is
 * assembled. */
export function buildNode(
  layer: CalqoLayer,
  images: RenderAssets<HTMLImageElement>,
  locale: string,
  buildChild: BuildChild = buildNode,
): Group | Shape | null {
  const node = buildFlatNode(layer, images, locale, buildChild);
  if (!node || !isTilted(layer.space)) return node;
  const tilted = new Group();
  tilted.add(node);
  restWrapper(tilted, layer);
  return tilted;
}

/** The same without its place in space, for a caller that adds it. */
export function buildFlatNode(
  layer: CalqoLayer,
  images: RenderAssets<HTMLImageElement>,
  locale: string,
  buildChild: BuildChild = buildNode,
): Group | Shape | null {
  const node = buildLayerNode(layer, images, locale, buildChild);
  if (node) applyLayerBlurAttrs(node, layer, renderMask(layer, images, locale));
  return node;
}

function buildLayerNode(
  layer: CalqoLayer,
  images: RenderAssets<HTMLImageElement>,
  locale: string,
  buildChild: BuildChild,
): Group | Shape | null {
  if (!layer.visible) return null;
  // The parts of a chart are not layers, so nothing moves them on their own.
  if (layer.type === 'chart')
    return buildLayerNode(chartGroup(layer, locale), images, locale, buildNode);
  const base = commonAttrs(layer);

  if (isGroupLayer(layer)) {
    const group = new Group({ ...base, ...blendAttrs(layer) });
    const card = isCard(layer) ? { id: layer.id, w: layer.w, h: layer.h } : null;
    const front = card ? new Group({ name: CARD_FRONT, card }) : group;
    const back = card
      ? new Group({
          name: CARD_BACK,
          card,
          visible: false,
          ...cardBackAttrs(layer.w, layer.h),
        })
      : group;
    if (card) group.add(front, back);
    layer.children.forEach((child) => {
      const node = buildChild(child, images, locale);
      if (node) (child.back ? back : front).add(node);
    });
    return group;
  }

  if (layer.type === 'text') {
    const typeProps = {
      text: layer.text[locale] ?? Object.values(layer.text)[0] ?? '',
      fontFamily: layer.style.fontFamily,
      fontSize: layer.style.fontSize,
      fontStyle: layer.style.fontStyle,
      textDecoration: layer.style.textDecoration,
      fontWeight: layer.style.fontWeight,
      align: layer.style.align,
      verticalAlign: layer.style.verticalAlign,
      lineHeight: layer.style.lineHeight,
      letterSpacing: layer.style.letterSpacing,
    };
    const ownStroke = {
      stroke: layer.style.stroke?.color,
      strokeWidth: layer.style.stroke?.width ?? 0,
    };
    const shadow = {
      shadowColor: layer.style.shadow?.color,
      shadowBlur: layer.style.shadow?.blur,
      shadowOffsetX: layer.style.shadow?.offsetX,
      shadowOffsetY: layer.style.shadow?.offsetY,
      shadowOpacity: layer.style.shadow?.opacity,
    };
    if (needsTextSpecs(layer)) {
      const fill = layer.textEffects?.fill;
      const image = fill?.type === 'image' ? images.get(fill.assetId) : null;
      const group = new Group({ ...base, ...blendAttrs(layer) });
      for (const spec of textNodeSpecs(layer, locale, image)) {
        group.add(
          spec.kind === 'rect'
            ? new Rect(spec.config)
            : spec.kind === 'warp'
              ? new WarpText(spec.config)
              : spec.kind === 'rich'
                ? new RichText(spec.config)
                : new Text(spec.config),
        );
      }
      return group;
    }
    if (!layer.sticker) {
      return new Text({ ...base, ...blendAttrs(layer), ...typeProps, fill: layer.style.color, ...ownStroke, ...shadow });
    }
    const group = new Group({ ...base, ...blendAttrs(layer) });
    group.add(
      new Text({
        width: layer.w,
        height: layer.h,
        ...typeProps,
        fill: layer.sticker.color,
        ...stickerStrokeConfig(layer.sticker),
      }),
    );
    group.add(
      new Text({ width: layer.w, height: layer.h, ...typeProps, fill: layer.style.color, ...ownStroke, ...shadow }),
    );
    return group;
  }

  if (layer.type === 'shape') {
    // Line-like shapes share the canvas renderer's defaults.
    const lineColor = layer.stroke?.color ?? '#111827';
    const lineWidth = layer.stroke?.width ?? 4;
    const points = layer.points ?? [0, 0, layer.w, layer.h];
    const isPolygon = layer.shape === 'polygon';

    /** Build the shape body at origin (ox, oy) with the given fill/stroke. `nb`
     * is the node base (full attrs for a standalone node, size-only when nested
     * in a sticker decoration group). */
    const mkBody = (
      ox: number,
      oy: number,
      fillCfg: ShapeConfig,
      strokeCfg: ShapeConfig,
      nb: ShapeConfig,
    ): Group | Shape => {
      const sColor = (strokeCfg.stroke as string) ?? lineColor;
      const sWidth = (strokeCfg.strokeWidth as number) ?? lineWidth;
      const cap = (strokeCfg.lineCap as 'butt' | 'round' | 'square' | undefined) ?? layer.stroke?.cap ?? 'round';
      const join = (strokeCfg.lineJoin as 'miter' | 'round' | 'bevel' | undefined) ?? layer.stroke?.join ?? 'round';
      if (layer.shape === 'path')
        return new Path({
          ...nb,
          ...fillCfg,
          ...strokeCfg,
          data: layerPath(layer),
          fillRule: layer.fillRule,
        });
      if (layer.shape === 'ellipse') {
        return new Ellipse({
          ...nb,
          ...fillCfg,
          ...strokeCfg,
          x: ox + layer.w / 2,
          y: oy + layer.h / 2,
          radiusX: layer.w / 2,
          radiusY: layer.h / 2,
        });
      }
      if (layer.shape === 'arrow') {
        if ((layer.arrow?.headStyle ?? 'triangle') !== 'triangle') {
          const group = new Group({ ...nb, x: ox, y: oy });
          group.add(
            new Line({
              ...strokeCfg,
              points,
              stroke: sColor,
              strokeWidth: sWidth,
              lineCap: cap,
              lineJoin: join,
            }),
          );
          arrowHeadShapes(points, layer.arrow, sColor, sWidth).forEach((head) => group.add(head));
          return group;
        }
        return new Arrow({
          ...nb,
          ...strokeCfg,
          x: ox,
          y: oy,
          points,
          pointerAtBeginning: layer.arrow?.start ?? false,
          pointerAtEnding: layer.arrow?.end ?? true,
          pointerLength: layer.arrow?.pointerLength ?? 16,
          pointerWidth: layer.arrow?.pointerWidth ?? 16,
          fill: sColor,
          stroke: sColor,
          strokeWidth: sWidth,
          lineCap: cap,
          lineJoin: join,
        });
      }
      if (layer.shape === 'freehand') {
        // Pressure-sensitive stroke: fill the variable-width ribbon outline.
        const ribbon =
          layer.pointWidths && layer.pointWidths.length >= 2 && points.length >= 4
            ? pressureOutlinePoints(points, layer.pointWidths)
            : null;
        if (ribbon && ribbon.length >= 6) {
          return new Line({
            ...nb,
            x: ox,
            y: oy,
            points: ribbon,
            closed: true,
            fill: sColor,
            lineJoin: 'round',
          });
        }
        return new Line({
          ...nb,
          ...strokeCfg,
          x: ox,
          y: oy,
          points,
          tension: layer.tension ?? 0.4,
          stroke: sColor,
          strokeWidth: sWidth,
          lineCap: cap,
          lineJoin: join,
        });
      }
      if (layer.shape === 'line' || isPolygon) {
        return new Line({
          ...nb,
          ...(isPolygon ? fillCfg : {}),
          ...strokeCfg,
          x: ox,
          y: oy,
          points,
          closed: isPolygon,
          stroke: sColor,
          strokeWidth: sWidth,
          lineCap: cap,
          lineJoin: join,
        });
      }
      return new Rect({
        ...nb,
        ...fillCfg,
        ...strokeCfg,
        x: ox,
        y: oy,
        cornerRadius: konvaCornerRadius(layer),
      });
    };

    const primaryFill = shapeFillConfig(layer.fill, layer.w, layer.h, layer.shape === 'ellipse', images);
    const primaryStroke = strokeLookConfig(layer.stroke);
    const effects = { ...shadowAttrs(layer), ...blendAttrs(layer) };

    if (!layer.sticker) {
      return mkBody(layer.x, layer.y, primaryFill, primaryStroke, { ...base, ...effects });
    }

    const group = new Group({ ...base, ...effects });
    const sizeOnly = { width: layer.w, height: layer.h };
    group.add(
      mkBody(0, 0, { fill: layer.sticker.color }, stickerStrokeConfig(layer.sticker, lineWidth), sizeOnly),
    );
    group.add(mkBody(0, 0, primaryFill, primaryStroke, sizeOnly));
    return group;
  }

  if (layer.type === 'svg') {
    const image = images.get(layer.assetId, layer.color);
    if (!image) return null; // missing asset — skipped (flagged as a warning)
    const effects = { ...shadowAttrs(layer), ...blendAttrs(layer) };
    if (!layer.sticker) return new KonvaImage({ ...base, ...effects, image });
    const group = new Group({ ...base, ...blendAttrs(layer) });
    group.add(stickerHaloRect(layer.sticker, layer.w, layer.h, false));
    group.add(new KonvaImage({ width: layer.w, height: layer.h, ...shadowAttrs(layer), image }));
    return group;
  }

  if (layer.type === 'image') {
    return buildImageNode(layer, images, locale);
  }

  if (layer.type === 'list') {
    return buildListNode(layer, images, locale);
  }

  return null;
}

/** A rounded sticker halo rect, sized to wrap a layer's box (mirrors the live
 * renderer's image/svg sticker approximation). Only the image renderer paints
 * the halo's own shadow — `withShadow` keeps the SVG variant in step. */
function stickerHaloRect(
  sticker: NonNullable<CalqoLayer['sticker']>,
  w: number,
  h: number,
  withShadow: boolean,
): Rect {
  return new Rect({
    x: -sticker.width,
    y: -sticker.width,
    width: w + sticker.width * 2,
    height: h + sticker.width * 2,
    fill: sticker.color,
    cornerRadius: sticker.width,
    ...(withShadow && sticker.shadow
      ? {
          shadowColor: sticker.shadow.color,
          shadowBlur: sticker.shadow.blur,
          shadowOffsetX: sticker.shadow.offsetX,
          shadowOffsetY: sticker.shadow.offsetY,
          shadowOpacity: sticker.shadow.opacity ?? 1,
        }
      : {}),
  });
}

/** Build an image layer node, honouring frame, sticker, mask, and crop/fit —
 * mirrors the live ImageLayerNode. */
function buildImageNode(
  layer: ImageLayer,
  images: RenderAssets<HTMLImageElement>,
  locale: string,
): Group | Shape | null {
  const image = images.get(layer.assetId);
  if (!image) return null; // missing asset — skipped (flagged as a warning)

  const caption = layer.frame?.caption?.[locale] ?? Object.values(layer.frame?.caption ?? {})[0] ?? '';
  const frame = layer.frame ? frameRender(layer.frame, layer.w, layer.h, caption) : null;
  const inset = frame?.inset ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const cw = Math.max(1, layer.w - inset.left - inset.right);
  const ch = Math.max(1, layer.h - inset.top - inset.bottom);

  // Image config in content-local coordinates (origin at the content box).
  let imgCfg: ConstructorParameters<typeof KonvaImage>[0];
  if (layer.crop) {
    imgCfg = {
      image,
      x: 0,
      y: 0,
      width: cw,
      height: ch,
      crop: { x: layer.crop.x, y: layer.crop.y, width: layer.crop.w, height: layer.crop.h },
    };
  } else if (layer.fit === 'cover') {
    imgCfg = {
      image,
      x: 0,
      y: 0,
      width: cw,
      height: ch,
      crop: coverCropRect(image.width, image.height, cw, ch, layer.focalPoint),
    };
  } else if (layer.fit === 'contain') {
    const scale = Math.min(cw / image.width, ch / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    imgCfg = { image, x: (cw - width) / 2, y: (ch - height) / 2, width, height };
  } else {
    imgCfg = { image, x: 0, y: 0, width: cw, height: ch };
  }

  const base = commonAttrs(layer);
  const effects = { ...shadowAttrs(layer), ...blendAttrs(layer) };
  const clipFunc = layer.mask
    ? (ctx: Context) => drawMaskPath(ctx as unknown as CanvasRenderingContext2D, layer.mask!, cw, ch)
    : undefined;

  // Fast path: no frame, no sticker, no mask — a single positioned Image.
  const needsFilterGroup = layer.layerMask || layer.effects?.stack?.length || layer.effects?.shadow || (layer.filters && layer.fit === 'contain');
  if (!frame && !layer.sticker && !clipFunc && !needsFilterGroup) {
    const node = new KonvaImage({
      ...imgCfg,
      x: layer.x + (imgCfg.x ?? 0),
      y: layer.y + (imgCfg.y ?? 0),
      rotation: layer.rotation,
      opacity: layer.opacity,
      ...effects,
    });
    applyImageFilters(node, layer, images);
    return node;
  }

  const group = new Group({ ...base, ...effects });
  if (layer.sticker) group.add(stickerHaloRect(layer.sticker, layer.w, layer.h, true));
  frame?.behind.forEach((spec) => group.add(buildFrameNode(spec)));
  const inner = new Group({ x: inset.left, y: inset.top, ...(clipFunc ? { clipFunc } : {}) });
  const imageNode = new KonvaImage(imgCfg);
  applyImageFilters(imageNode, layer, images);
  inner.add(imageNode);
  group.add(inner);
  frame?.front.forEach((spec) => group.add(buildFrameNode(spec)));
  return group;
}

/** Build a list layer as a clipped Konva group of marker + row text nodes,
 * mirroring the on-canvas ListLayerNode. */
function buildListNode(
  layer: ListLayer,
  images: RenderAssets<HTMLImageElement>,
  locale: string,
): Group | null {
  const style = layer.style;
  const { rowHeights, markerWidth, rowTextWidth, totalHeight } = listRowLayout(layer, locale);
  const markerSize = layer.marker.size ?? style.fontSize;
  const lineHeightPx = style.fontSize * style.lineHeight;
  const vAlign = style.verticalAlign ?? 'top';
  let startY = 0;
  if (vAlign === 'middle') startY = Math.max(0, (layer.h - totalHeight) / 2);
  else if (vAlign === 'bottom') startY = Math.max(0, layer.h - totalHeight);

  const group = new Group({
    ...commonAttrs(layer),
    ...shadowAttrs(layer),
    ...blendAttrs(layer),
    clipX: 0,
    clipY: 0,
    clipWidth: layer.w,
    clipHeight: layer.h,
  });

  const markerImage =
    layer.marker.kind === 'asset' && layer.marker.assetId
      ? (images.get(layer.marker.assetId, layer.marker.color) ?? null)
      : null;

  let cursorY = startY;
  layer.items.forEach((row, index) => {
    const rowHeight = rowHeights.shift() ?? lineHeightPx;
    const value = row.text[locale] ?? Object.values(row.text)[0] ?? '';
    const rowY = cursorY;
    cursorY += rowHeight;

    if (layer.marker.kind !== 'none') {
      if (markerImage) {
        const imgY = rowY + Math.max(0, (lineHeightPx - markerSize) / 2);
        group.add(
          new KonvaImage({
            name: `marker-${index}`,
            image: markerImage,
            x: 0,
            y: imgY,
            width: markerSize,
            height: markerSize,
          }),
        );
      } else if (layer.marker.kind !== 'asset') {
        group.add(
          new Text({
            name: `marker-${index}`,
            x: 0,
            y: rowY,
            width: markerWidth,
            height: rowHeight,
            text: markerGlyph(layer.marker),
            fontFamily: style.fontFamily,
            fontSize: markerSize,
            fontStyle: style.fontStyle,
            textDecoration: style.textDecoration,
            fontWeight: style.fontWeight,
            fill: layer.marker.color,
            align: 'left',
            verticalAlign: 'top',
            lineHeight: style.lineHeight,
            wrap: 'none',
          }),
        );
      }
    }

    group.add(
      new Text({
        name: `row-${index}`,
        x: markerWidth + layer.markerGap,
        y: rowY,
        width: rowTextWidth,
        height: rowHeight,
        text: value,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontStyle: style.fontStyle,
        textDecoration: style.textDecoration,
        fontWeight: style.fontWeight,
        fill: style.color,
        align: style.align,
        verticalAlign: 'top',
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        stroke: style.stroke?.color,
        strokeWidth: style.stroke?.width ?? 0,
        shadowColor: style.shadow?.color,
        shadowBlur: style.shadow?.blur,
        shadowOffsetX: style.shadow?.offsetX,
        shadowOffsetY: style.shadow?.offsetY,
        shadowOpacity: style.shadow?.opacity,
      }),
    );
  });
  return group;
}

/** Build the artboard background nodes (flat/gradient/pattern fill plus an
 * optional clipped image), shared by the one-shot raster export and the reusable
 * animation scene. Returns an empty list when `paintBackground` is false. */
export function buildBackgroundNodes(
  artboard: CalqoArtboard,
  images: RenderAssets<HTMLImageElement>,
  paintBackground: boolean,
): (Rect | Group)[] {
  if (!paintBackground) return [];
  const bg = artboard.background;
  const bgImage = bg.type === 'image' ? images.get(bg.assetId) : undefined;
  const nodes: (Rect | Group)[] = [
    new Rect({
      x: 0,
      y: 0,
      width: artboard.width,
      height: artboard.height,
      ...(bg.type === 'image'
        ? { fill: '#FFFFFF' }
        : fillProps(bg, artboard.width, artboard.height)),
    }),
  ];
  if (bgImage && bg.type === 'image') {
    const clip = new Group({
      clipX: 0,
      clipY: 0,
      clipWidth: artboard.width,
      clipHeight: artboard.height,
    });
    clip.add(new KonvaImage(fitImageConfig(bgImage, bg.fit, artboard.width, artboard.height)));
    nodes.push(clip);
  }
  return nodes;
}

/** Draw an artboard once, on a canvas of its own. A plain group is enough: a
 * stage would add canvases for the screen and for clicks, and draw on them. */
async function renderArtboard<T>(
  options: Pick<
    RasterExportOptions,
    'artboard' | 'locale' | 'pixelRatio' | 'transparent'
  >,
  read: (canvas: HTMLCanvasElement) => Promise<T>,
): Promise<T> {
  const { locale, pixelRatio, transparent } = options;
  // Auto-layout groups reflow for the exported locale (1.2).
  const artboard = artboardForLocale(options.artboard, locale);
  assertRasterBudget(artboard.width, artboard.height, pixelRatio);
  exportBudget().surface(artboard.width * artboard.height * Math.max(1, pixelRatio ** 2));
  const budgetError = documentBudgetError(artboard);
  if (budgetError) throw new Error(budgetError);
  const { images, revoke } = await loadImages(artboard);

  const root = new Group();
  buildBackgroundNodes(artboard, images, !transparent).forEach((node) => root.add(node));

  // Clip content to the artboard bounds so nothing spills past the frame.
  const content = new Group({
    clipX: 0,
    clipY: 0,
    clipWidth: artboard.width,
    clipHeight: artboard.height,
  });
  resolveMasks(artboard.layers).forEach((l) => {
    const node = buildNode(l, images, locale);
    if (node) content.add(node);
  });
  root.add(content);
  // Filters only render through a cache, and a cache only measures correctly
  // once the node is attached with its children in place.
  try {
    return await timeStage('render', async () => {
      cacheFilteredNodes(content);
      const canvas = root.toCanvas({
        x: 0,
        y: 0,
        width: artboard.width,
        height: artboard.height,
        pixelRatio,
      });
      return await read(canvas);
    });
  } finally {
    root.destroy();
    revoke();
  }
}

/** Render an artboard to a raster blob. */
export function exportArtboardRaster(
  options: RasterExportOptions,
): Promise<Blob> {
  const { format, quality, transparent } = options;
  return renderArtboard(
    // JPEG cannot be transparent, so it always gets a background fill.
    { ...options, transparent: transparent && format !== 'jpeg' },
    async (canvas) => {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, MIME[format], quality ?? 0.92),
      );
      // Safari holds on to the memory of a canvas until it is emptied.
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error('The picture could not be encoded.');
      return blob;
    },
  );
}

/** The artboard at its own size or larger, for exports that need the pixels. */
export function exportArtboardCanvas({
  pixelRatio = 1,
  ...options
}: Pick<RasterExportOptions, 'artboard' | 'locale' | 'transparent'> & {
  pixelRatio?: number;
}): Promise<HTMLCanvasElement> {
  return renderArtboard({ ...options, pixelRatio }, async (canvas) => canvas);
}

/** Build a download filename for an artboard export. */
export function rasterFilename(
  projectName: string,
  artboardName: string,
  format: RasterFormat,
  pixelRatio: number,
): string {
  const slug = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'calqo';
  const scale = pixelRatio > 1 ? `@${pixelRatio}x` : '';
  const ext = format === 'jpeg' ? 'jpg' : format;
  return `${slug(projectName)}-${slug(artboardName)}${scale}.${ext}`;
}

export function renderMask(
  layer: CalqoLayer,
  images: RenderAssets<HTMLImageElement>,
  locale: string,
) {
  const mask = layer.layerMask;
  if (!mask || mask.disabled) return;
  if (mask.kind === 'brush' && mask.subject) {
    const alpha = images.get(mask.subject.assetId);
    if (!alpha) throw Error('Missing subject mask');
    const { width, height } = mask.subject;
    assertRasterBudget(Math.ceil(layer.w), Math.ceil(layer.h), 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(layer.w);
    canvas.height = Math.ceil(layer.h);
    const ctx = canvas.getContext('2d')!;
    if (layer.type === 'image') {
      const inset = layer.frame
        ? frameRender(
            layer.frame,
            layer.w,
            layer.h,
            layer.frame.caption?.[locale] ?? '',
          ).inset
        : { top: 0, left: 0, right: 0, bottom: 0 };
      const w = Math.max(1, layer.w - inset.left - inset.right),
        h = Math.max(1, layer.h - inset.top - inset.bottom);
      ctx.translate(inset.left, inset.top);
      const crop = layer.crop
        ? {
            x: layer.crop.x,
            y: layer.crop.y,
            width: layer.crop.w,
            height: layer.crop.h,
          }
        : layer.fit === 'cover'
          ? coverCropRect(width, height, w, h, layer.focalPoint)
          : null;
      if (crop) {
        const sx = alpha.width / width,
          sy = alpha.height / height;
        ctx.drawImage(
          alpha,
          crop.x * sx,
          crop.y * sy,
          crop.width * sx,
          crop.height * sy,
          0,
          0,
          w,
          h,
        );
      } else if (layer.fit === 'contain') {
        const scale = Math.min(w / width, h / height);
        ctx.drawImage(
          alpha,
          (w - width * scale) / 2,
          (h - height * scale) / 2,
          width * scale,
          height * scale,
        );
      } else ctx.drawImage(alpha, 0, 0, w, h);
    } else ctx.drawImage(alpha, 0, 0, layer.w, layer.h);
    return maskCanvas(mask, layer.w, layer.h, canvas);
  }
  if (mask.kind !== 'clip') return maskCanvas(mask, layer.w, layer.h);
  const link = maskBinding(layer);
  if (!link) return;
  const { source, target } = link;
  assertRasterBudget(Math.ceil(layer.w), Math.ceil(layer.h), 1);
  const root = new Group({ rotation: -target.rotation });
  const offset = new Group({ x: -target.x, y: -target.y });
  root.add(offset);
  try {
    const child = buildNode({ ...source, blendMode: 'normal' }, images, locale);
    if (child) offset.add(child);
    cacheFilteredNodes(root);
    return maskCanvas(
      mask,
      layer.w,
      layer.h,
      root.toCanvas({
        x: 0,
        y: 0,
        width: Math.ceil(layer.w),
        height: Math.ceil(layer.h),
        pixelRatio: 1,
      }),
    );
  } finally {
    root.destroy();
  }
}

export async function loadMask(layer: CalqoLayer, locale: string) {
  const source = layer.layerMask?.kind==='brush'&&layer.layerMask.subject?layer:maskBinding(layer)?.source;
  if (!source) return renderMask(layer, { get: () => undefined }, locale);
  const { images, revoke } = await loadImages({
    layers: [source],
    background: { type: 'solid', color: '#ffffff' },
  });
  try {
    return renderMask(layer, images, locale);
  } finally {
    revoke();
  }
}
