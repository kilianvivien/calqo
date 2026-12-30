import { hitStrokeWidthFor } from './selectionHits';
import { konvaCornerRadius } from '@/editor/utils/shapeParams';
import { layerPath } from '@/editor/paths/geometry';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Arrow, Circle, Ellipse, Group, Image, Line, Path, Rect, Text } from 'react-konva';
import { CalqoText } from './CalqoText';
import { WARP_TEXT_NODE, type WarpTextConfig } from './warpText';
import { RICH_TEXT_NODE, type RichTextConfig } from './richTextNode';
import {
  needsTextSpecs,
  textNodeSpecs,
  type TextNodeSpec,
} from '@/editor/typography/textEffectsRender';
import type Konva from 'konva';
import type { ArrowStyle, CalqoLayer, ImageLayer, ListLayer } from '@/lib/schema';
import { loadMask } from '../export/rasterExport';
import { applyLayerBlurAttrs, cacheBlurredNode, refreshEffectAncestors } from './layerBlur';
import { listRowLayout, markerGlyph } from '@/editor/i18n-content/translationPipeline';
import { fillProps, imageFillProps } from './shapeStyle';
import { strokeLookConfig } from './strokeStyle';
import { pressureOutlinePoints } from './freehandGeometry';
import { stickerStrokeConfig } from './stickerOutline';
import { frameRender, type FrameNodeSpec } from './frameNodes';
import { usePhotoPreview } from '@/lib/state/photoPreview';
import { buildImageFilterPipeline, coverCropRect } from './imageFilters';
import { drawMaskPath } from './maskClip';
import { useAssetImage, useAssetPreview } from './useAssetImage';
import type { PreviewImage } from './imagePreviews';
import { measureTextAsBox, useLiveTextLayer } from './liveTextBox';
import { LAYER_WRAPPER, notifyContentChanged, PART_WRAPPER } from './contentSurface';
import { chartGroup } from '@/editor/charts/chartLayers';
import { flattenLayers } from '@/editor/utils/layers';
import { layerListensForCanvasEvents } from './canvasHitTesting';
import { isCard } from '@/editor/animation/space';
import { restWrapper } from '@/editor/animation/wrapperNode';
import { CARD_BACK, CARD_FRONT, cardBackAttrs } from './planeNode';

export type NodeRegistry = Map<string, Konva.Node>;

// react-konva resolves this registered class by name.
const WarpTextNode = WARP_TEXT_NODE as unknown as React.FC<WarpTextConfig>;
const RichTextNode = RICH_TEXT_NODE as unknown as React.FC<RichTextConfig>;

function TextSpecNode({ spec }: { spec: TextNodeSpec }) {
  if (spec.kind === 'rect') return <Rect {...spec.config} />;
  if (spec.kind === 'warp') return <WarpTextNode {...spec.config} />;
  if (spec.kind === 'rich') return <RichTextNode {...spec.config} />;
  return <CalqoText {...spec.config} />;
}

/** Extra context for a canvas click: the raw event (modifiers) and the Konva
 * shape actually hit, so the stage can pick into groups or cycle a stack. */
export interface LayerClickInfo {
  evt: MouseEvent | TouchEvent;
  target: Konva.Node;
}
export type LayerSelectHandler = (
  layer: CalqoLayer,
  additive: boolean,
  info?: LayerClickInfo,
) => void;

export interface LayerRendererProps {
  layer: CalqoLayer;
  /** Canvas zoom, so hit areas around thin strokes stay constant on screen. */
  zoom?: number;
  /** Selection, so a group member selected directly stays interactive. */
  selectedIds?: readonly string[];
  activeLocale: string;
  interactive?: boolean;
  nodeRefs: React.MutableRefObject<NodeRegistry>;
  onSelect: LayerSelectHandler;
  onDragStart: (layer: CalqoLayer, node: Konva.Node) => void;
  onDragMove: (layer: CalqoLayer, node: Konva.Node) => void;
  onDragEnd: (layer: CalqoLayer, node: Konva.Node) => void;
  onTransformStart: (layer: CalqoLayer, node: Konva.Node) => void;
  onTransform?: (layer: CalqoLayer, node: Konva.Node) => void;
  onTransformEnd: (layer: CalqoLayer, node: Konva.Node) => void;
  onTextEdit: (layer: CalqoLayer) => void;
  onImageCrop?: (layer: CalqoLayer) => void;
}

function commonProps(
  layer: CalqoLayer,
  nodeRefs: React.MutableRefObject<NodeRegistry>,
  onSelect: LayerSelectHandler,
  onDragStart: (layer: CalqoLayer, node: Konva.Node) => void,
  onDragMove: (layer: CalqoLayer, node: Konva.Node) => void,
  onDragEnd: (layer: CalqoLayer, node: Konva.Node) => void,
  onTransformStart: (layer: CalqoLayer, node: Konva.Node) => void,
  onTransformEnd: (layer: CalqoLayer, node: Konva.Node) => void,
  interactive = true,
  onTransform?: LayerRendererProps['onTransform'],
) {
  const handlers = interactive
    ? {
        onClick: (event: Konva.KonvaEventObject<MouseEvent>) => {
          event.cancelBubble = true;
          if (event.evt.button !== 0) return;
          onSelect(layer, event.evt.shiftKey, {
            evt: event.evt,
            target: event.target,
          });
        },
        onTap: (event: Konva.KonvaEventObject<TouchEvent>) => {
          event.cancelBubble = true;
          onSelect(layer, false, { evt: event.evt, target: event.target });
        },
        onDragStart: (event: Konva.KonvaEventObject<DragEvent>) => {
          onDragStart(layer, event.target);
        },
        onDragMove: (event: Konva.KonvaEventObject<DragEvent>) => {
          onDragMove(layer, event.target);
        },
        onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => {
          onDragEnd(layer, event.target);
        },
        onTransformEnd: (event: Konva.KonvaEventObject<Event>) => {
          onTransformEnd(layer, event.target);
        },
        onTransform: (event: Konva.KonvaEventObject<Event>) => {
          onTransform?.(layer, event.target);
        },
        onTransformStart: (event: Konva.KonvaEventObject<Event>) => {
          onTransformStart(layer, event.target);
        },
      }
    : {};

  return {
    ref: (node: Konva.Node | null) => {
      if (node) {
        nodeRefs.current.set(layer.id, node);
        if (
          layer.type === 'text' ||
          layer.type === 'list' ||
          layer.type === 'chart'
        )
          measureTextAsBox(layer, node);
      } else nodeRefs.current.delete(layer.id);
    },
    id: layer.id,
    name: layer.id,
    x: layer.x,
    y: layer.y,
    width: layer.w,
    height: layer.h,
    rotation: layer.rotation,
    opacity: layer.opacity,
    visible: layer.visible,
    listening: layerListensForCanvasEvents(layer),
    draggable: interactive && !layer.locked,
    ...handlers,
  };
}

/** Konva drop-shadow props for a schema layer effect. */
function shadowProps(layer: CalqoLayer): Konva.ShapeConfig {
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

/** Blend-mode prop (canvas composite op); `normal` is the implicit default. */
function blendProps(layer: CalqoLayer): Konva.ShapeConfig {
  if (!layer.blendMode || layer.blendMode === 'normal') return {};
  return { globalCompositeOperation: layer.blendMode };
}

/** Size-only props for a node placed inside its own transform group (decorated
 * layers): the group carries x/y/rotation/opacity, the child sits at the local
 * origin. */
function localSizeProps(layer: CalqoLayer): Konva.ShapeConfig {
  return { x: 0, y: 0, width: layer.w, height: layer.h, listening: false };
}

function LocalHitRect({
  layer,
  interactive,
  onSelect,
}: {
  layer: CalqoLayer;
  interactive: boolean;
  onSelect: LayerSelectHandler;
}) {
  if (!interactive || layer.locked) return null;
  const outset =
    layer.type !== 'list' &&
    layer.type !== 'group' &&
    layer.type !== 'chart' &&
    layer.sticker
      ? layer.sticker.width
      : 0;
  return (
    <Rect
      x={-outset}
      y={-outset}
      width={layer.w + outset * 2}
      height={layer.h + outset * 2}
      fill="transparent"
      onClick={(event) => {
        event.cancelBubble = true;
        if (event.evt.button !== 0) return;
        onSelect(layer, event.evt.shiftKey, {
          evt: event.evt,
          target: event.target,
        });
      }}
      onTap={(event) => {
        event.cancelBubble = true;
        onSelect(layer, false, { evt: event.evt, target: event.target });
      }}
    />
  );
}

function arrowTip(
  points: number[],
  atStart: boolean,
): { x: number; y: number; radians: number } | null {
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

function arrowHeadNodes({
  points,
  arrow,
  color,
  width,
  keyPrefix,
}: {
  points: number[];
  arrow: ArrowStyle | undefined;
  color: string;
  width: number;
  keyPrefix: string;
}) {
  const style = arrow?.headStyle ?? 'triangle';
  const length = arrow?.pointerLength ?? 16;
  const headWidth = arrow?.pointerWidth ?? 16;
  const heads: ReactNode[] = [];
  const addHead = (atStart: boolean) => {
    const tip = arrowTip(points, atStart);
    if (!tip) return;
    const cos = Math.cos(tip.radians);
    const sin = Math.sin(tip.radians);
    const point = (forward: number, side: number) => ({
      x: tip.x + forward * cos - side * sin,
      y: tip.y + forward * sin + side * cos,
    });
    const key = `${keyPrefix}-${atStart ? 'start' : 'end'}`;
    if (style === 'chevron') {
      const a = point(-length, headWidth / 2);
      const b = point(-length, -headWidth / 2);
      heads.push(
        <Line
          key={key}
          points={[a.x, a.y, tip.x, tip.y, b.x, b.y]}
          stroke={color}
          strokeWidth={width}
          lineCap="round"
          lineJoin="round"
          listening={false}
        />,
      );
      return;
    }
    if (style === 'bar') {
      const a = point(0, headWidth / 2);
      const b = point(0, -headWidth / 2);
      heads.push(
        <Line
          key={key}
          points={[a.x, a.y, b.x, b.y]}
          stroke={color}
          strokeWidth={Math.max(width, 2)}
          lineCap="round"
          listening={false}
        />,
      );
      return;
    }
    if (style === 'dot') {
      heads.push(
        <Circle
          key={key}
          x={tip.x}
          y={tip.y}
          radius={Math.max(headWidth / 2, width)}
          fill={color}
          listening={false}
        />,
      );
    }
  };
  if (arrow?.start ?? false) addHead(true);
  if (arrow?.end ?? true) addHead(false);
  return heads;
}

/** Render a list of declarative frame node specs (shared shape between the live
 * renderer and the raster export). */
function FrameNodesView({ nodes }: { nodes: FrameNodeSpec[] }) {
  return (
    <>
      {nodes.map((spec, i) => {
        const shadow = 'shadow' in spec && spec.shadow ? {
          shadowColor: spec.shadow.color,
          shadowBlur: spec.shadow.blur,
          shadowOffsetX: spec.shadow.offsetX,
          shadowOffsetY: spec.shadow.offsetY,
          shadowOpacity: spec.shadow.opacity ?? 1,
        } : {};
        if (spec.kind === 'rect') {
          return (
            <Rect
              key={i}
              x={spec.x}
              y={spec.y}
              width={spec.w}
              height={spec.h}
              fill={spec.fill}
              stroke={spec.stroke}
              strokeWidth={spec.strokeWidth}
              cornerRadius={spec.cornerRadius}
              dash={spec.dash}
              dashEnabled={spec.dash != null}
              lineCap={spec.dash ? 'round' : undefined}
              rotation={spec.rotation}
              opacity={spec.opacity}
              listening={false}
              {...shadow}
            />
          );
        }
        if (spec.kind === 'path') {
          return (
            <Path
              key={i}
              data={spec.data}
              fill={spec.fill}
              stroke={spec.stroke}
              strokeWidth={spec.strokeWidth}
              opacity={spec.opacity}
              listening={false}
              {...shadow}
            />
          );
        }
        if (spec.kind === 'ellipse') {
          return (
            <Ellipse
              key={i}
              x={spec.x + spec.w / 2}
              y={spec.y + spec.h / 2}
              radiusX={spec.w / 2}
              radiusY={spec.h / 2}
              stroke={spec.stroke}
              strokeWidth={spec.strokeWidth}
              listening={false}
              {...shadow}
            />
          );
        }
        return (
          <Text
            key={i}
            x={spec.x}
            y={spec.y}
            width={spec.w}
            height={spec.h}
            text={spec.text}
            fill={spec.color}
            fontSize={spec.fontSize}
            fontFamily="Inter"
            align="center"
            verticalAlign="middle"
            listening={false}
          />
        );
      })}
    </>
  );
}

/** Refresh after the layer or one of its asynchronously loaded assets changes.
 * Image, SVG and list layers call this inside their asset-owning component. */
function useLayerEffects(
  nodeRefs: LayerRendererProps['nodeRefs'],
  layer: CalqoLayer | null,
  activeLocale: string,
  asset?: PreviewImage | null,
  atlas?: HTMLImageElement | null,
  preview?: number,
) {
  useEffect(() => {
    if (!layer) return;
    const node = nodeRefs.current.get(layer.id);
    if (!node) return;
    let cancelled = false;
    const refresh = (mask?: HTMLCanvasElement) => {
      if (cancelled) return;
      if (applyLayerBlurAttrs(node, layer, mask)) {
        cacheBlurredNode(node);
      } else if (node.isCached()) {
        node.filters([]);
        node.clearCache();
      }
      refreshEffectAncestors(node);
      notifyContentChanged(node);
      node.getLayer()?.batchDraw();
    };
    if (layer.layerMask && !layer.layerMask.disabled)
      void loadMask(layer, activeLocale).then(refresh, () => refresh());
    else refresh();
    return () => {
      cancelled = true;
    };
  }, [nodeRefs, layer, activeLocale, asset, atlas, preview]);
}

/** The members of a group that are selected directly, as one comparable key. */
function selectedMembers(layer: CalqoLayer, ids?: readonly string[]): string {
  if (layer.type !== 'group' || !ids?.length) return '';
  const members = new Set(flattenLayers(layer.children).map((l) => l.id));
  return ids.filter((id) => members.has(id)).join();
}

/** Zoom only widens the hit area of shapes. */
function dependsOnZoom(layer: CalqoLayer): boolean {
  return (
    layer.type === 'shape' ||
    layer.type === 'chart' ||
    (layer.type === 'group' && layer.children.some(dependsOnZoom))
  );
}

function sameLayerProps(a: LayerRendererProps, b: LayerRendererProps): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<
    keyof LayerRendererProps
  >;
  for (const key of keys) {
    if (a[key] === b[key]) continue;
    if (key === 'zoom' && !dependsOnZoom(b.layer)) continue;
    if (
      key === 'selectedIds' &&
      selectedMembers(a.layer, a.selectedIds) ===
        selectedMembers(b.layer, b.selectedIds)
    )
      continue;
    return false;
  }
  return true;
}

/** Re-renders only when its own layer, locale or selected members change.
 * Project edits keep the identity of every layer they do not touch. */
export const LayerRenderer = memo(LayerRendererView, sameLayerProps);

type ArtworkProps = LayerRendererProps & {
  wrappers?: React.RefObject<Map<string, Konva.Group>>;
};

/** Even still thumbnails need the resting transform and the correct card face.
 * The wrapper moves with playback. Its child keeps the editable coordinates. */
export function Artwork({ wrappers, ...props }: ArtworkProps) {
  const { layer } = props;
  return (
    <Group
      name={LAYER_WRAPPER}
      ref={(node) => {
        if (node) {
          wrappers?.current.set(layer.id, node);
          restWrapper(node, layer);
        } else wrappers?.current.delete(layer.id);
      }}
    >
      <LayerRenderer {...props} />
    </Group>
  );
}

/** The children of a group. A card has a group for each side, and shows the one
 * that faces the viewer. */
function sides(
  layer: Extract<CalqoLayer, { type: 'group' }>,
  child: (layer: CalqoLayer) => ReactNode,
): ReactNode {
  if (!isCard(layer)) return layer.children.map(child);
  const card = { id: layer.id, w: layer.w, h: layer.h };
  return (
    <>
      <Group name={CARD_FRONT} card={card}>
        {layer.children.filter((own) => !own.back).map(child)}
      </Group>
      <Group
        name={CARD_BACK}
        card={card}
        visible={false}
        {...cardBackAttrs(layer.w, layer.h)}
      >
        {layer.children.filter((own) => own.back).map(child)}
      </Group>
    </>
  );
}

function LayerRendererView(props: LayerRendererProps) {
  const layer = useLiveTextLayer(props.layer);
  const {
    activeLocale,
    interactive = true,
    nodeRefs,
    onSelect,
    onDragStart,
    onDragMove,
    onDragEnd,
    onTransformStart,
    onTransform,
    onTransformEnd,
    onTextEdit,
    onImageCrop,
  } = props;

  useLayoutEffect(() => notifyContentChanged(nodeRefs.current.get(layer.id)));

  // Image fills load their asset asynchronously; resolve it here so the hook is
  // always called in the same order regardless of layer type.
  const shapeFill = layer.type === 'shape' ? layer.fill : null;
  const ownFill =
    layer.type === 'text' ? layer.textEffects?.fill : shapeFill;
  const fillImageAssetId = ownFill?.type === 'image' ? ownFill.assetId : null;
  const { image: fillImage } = useAssetImage(fillImageAssetId);
  useLayerEffects(nodeRefs, layer.type==='image'||layer.type==='svg'||layer.type==='list'?null:layer, activeLocale, fillImage);
  const resolveFillProps = (w: number, h: number, centered = false) => {
    if (!shapeFill) return {};
    if (shapeFill.type === 'image') {
      return fillImage
        ? imageFillProps(fillImage, shapeFill.fit, w, h, centered)
        : { fill: '#FFFFFF' };
    }
    return fillProps(shapeFill, w, h, centered);
  };

  if (!layer.visible) return null;

  if (layer.type === 'chart') {
    const base = commonProps(
      layer,
      nodeRefs,
      onSelect,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTransformStart,
      onTransformEnd,
      interactive,
      onTransform,
    );
    return (
      <Group {...base} {...blendProps(layer)}>
        <LocalHitRect layer={layer} interactive={interactive} onSelect={onSelect} />
        {chartGroup(layer, activeLocale).children.map((part) => (
          <LayerRenderer
            {...props}
            key={part.id}
            layer={part}
            interactive={false}
          />
        ))}
      </Group>
    );
  }

  if (layer.type === 'group') {
    const groupProps = commonProps(
      layer,
      nodeRefs,
      onSelect,
      onDragStart,
      onDragMove,
      onDragEnd,
      onTransformStart,
      onTransformEnd,
      interactive,
    );
    return (
      <Group {...groupProps} {...blendProps(layer)}>
        {sides(layer, (child) => (
          // At rest the wrapper only turns a tilted layer. Playback moves it.
          <Group
            key={child.id}
            name={PART_WRAPPER}
            ref={(node) => {
              if (node) restWrapper(node, child);
            }}
          >
            <LayerRenderer
              {...props}
              layer={child}
              // Members stay part of the group unless selected directly
              // (⌘/Ctrl-click or the layer tree); then they can be moved alone.
              interactive={
                interactive && !!props.selectedIds?.includes(child.id)
              }
            />
          </Group>
        ))}
      </Group>
    );
  }

  const base = commonProps(
    layer,
    nodeRefs,
    onSelect,
    onDragStart,
    onDragMove,
    onDragEnd,
    onTransformStart,
    onTransformEnd,
    interactive,
    onTransform,
  );

  if (layer.type === 'text') {
    const textValue = layer.text[activeLocale] ?? Object.values(layer.text)[0] ?? '';
    const typeProps = {
      text: textValue,
      fontFamily: layer.style.fontFamily,
      fontSize: layer.style.fontSize,
      fontStyle: layer.style.fontStyle,
      textDecoration: layer.style.textDecoration,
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
    const editHandlers = {
      onDblClick: interactive ? () => onTextEdit(layer) : undefined,
      onDblTap: interactive ? () => onTextEdit(layer) : undefined,
    };

    if (needsTextSpecs(layer)) {
      return (
        <Group {...base} {...blendProps(layer)} {...editHandlers}>
          <LocalHitRect layer={layer} interactive={interactive} onSelect={onSelect} />
          {textNodeSpecs(layer, activeLocale, fillImage).map((spec) => (
            <TextSpecNode key={spec.key} spec={spec} />
          ))}
        </Group>
      );
    }

    if (!layer.sticker) {
      return (
        <CalqoText
          {...base}
          {...blendProps(layer)}
          {...typeProps}
          fill={layer.style.color}
          {...ownStroke}
          {...shadow}
          {...editHandlers}
          fontWeight={layer.style.fontWeight}
        />
      );
    }

    // Sticker outline: a fat-stroked duplicate behind the glyphs, then the
    // primary text on top, both inside the layer's transform group.
    const stickerCfg = stickerStrokeConfig(layer.sticker);
    return (
      <Group {...base} {...blendProps(layer)} {...editHandlers}>
        <LocalHitRect layer={layer} interactive={interactive} onSelect={onSelect} />
        <CalqoText
          {...localSizeProps(layer)}
          {...typeProps}
          fill={layer.sticker.color}
          {...stickerCfg}
          fontWeight={layer.style.fontWeight}
        />
        <CalqoText
          {...localSizeProps(layer)}
          {...typeProps}
          fill={layer.style.color}
          {...ownStroke}
          {...shadow}
          fontWeight={layer.style.fontWeight}
        />
      </Group>
    );
  }

  if (layer.type === 'shape') {
    const strokeCfg = strokeLookConfig(layer.stroke);
    const effects = { ...shadowProps(layer), ...blendProps(layer) };
    const lineColor = layer.stroke?.color ?? '#111827';
    const lineWidth = layer.stroke?.width ?? 4;
    // Line-like shapes hit only along their thin stroke by default, which makes
    // them frustrating to grab and drag. Widen the invisible hit area.
    const lineHitWidth = hitStrokeWidthFor(lineWidth, props.zoom ?? 1);
    const points = layer.points ?? [0, 0, layer.w, layer.h];

    /** Render the shape body. `geom` positions it (top-left = layer.x/y for the
     * standalone node, or 0/0 when nested in a decoration group). `paint` is the
     * normal fill+stroke or the sticker halo pass. */
    const shapeBody = (
      key: string,
      nodeProps: ReturnType<typeof commonProps> | Konva.ShapeConfig,
      tlx: number,
      tly: number,
      paint: { fill?: Konva.ShapeConfig; stroke: Konva.ShapeConfig; fx: Konva.ShapeConfig },
    ) => {
      const common = { ...nodeProps, ...paint.fx };
      const cap = (paint.stroke.lineCap as 'butt' | 'round' | 'square' | undefined) ?? layer.stroke?.cap ?? 'round';
      const join = (paint.stroke.lineJoin as 'miter' | 'round' | 'bevel' | undefined) ?? layer.stroke?.join ?? 'round';
      if (layer.shape === 'path')
        return (
          <Path
            key={key}
            {...common}
            {...paint.fill}
            {...paint.stroke}
            data={layerPath(layer)}
            fillRule={layer.fillRule}
            hitStrokeWidth={lineHitWidth}
          />
        );
      if (layer.shape === 'ellipse') {
        return (
          <Ellipse
            key={key}
            {...common}
            x={tlx + layer.w / 2}
            y={tly + layer.h / 2}
            radiusX={layer.w / 2}
            radiusY={layer.h / 2}
            {...(paint.fill ?? {})}
            {...paint.stroke}
          />
        );
      }
      if (layer.shape === 'arrow') {
        const arrowStyle = layer.arrow?.headStyle ?? 'triangle';
        if (arrowStyle !== 'triangle') {
          return (
            <Group key={key} {...common}>
              <Line
                points={points}
                stroke={(paint.stroke.stroke as string) ?? lineColor}
                strokeWidth={(paint.stroke.strokeWidth as number) ?? lineWidth}
                hitStrokeWidth={lineHitWidth}
                dash={paint.stroke.dash as number[] | undefined}
                lineCap={cap}
                lineJoin={join}
                shadowColor={paint.stroke.shadowColor as string | undefined}
                shadowBlur={paint.stroke.shadowBlur as number | undefined}
                shadowOffsetX={paint.stroke.shadowOffsetX as number | undefined}
                shadowOffsetY={paint.stroke.shadowOffsetY as number | undefined}
                shadowOpacity={paint.stroke.shadowOpacity as number | undefined}
                shadowForStrokeEnabled={paint.stroke.shadowForStrokeEnabled as boolean | undefined}
              />
              {arrowHeadNodes({
                points,
                arrow: layer.arrow,
                color: (paint.stroke.stroke as string) ?? lineColor,
                width: (paint.stroke.strokeWidth as number) ?? lineWidth,
                keyPrefix: key,
              })}
            </Group>
          );
        }
        return (
          <Arrow
            key={key}
            {...common}
            points={points}
            pointerAtBeginning={layer.arrow?.start ?? false}
            pointerAtEnding={layer.arrow?.end ?? true}
            pointerLength={layer.arrow?.pointerLength ?? 16}
            pointerWidth={layer.arrow?.pointerWidth ?? 16}
            fill={(paint.stroke.stroke as string) ?? lineColor}
            stroke={(paint.stroke.stroke as string) ?? lineColor}
            strokeWidth={(paint.stroke.strokeWidth as number) ?? lineWidth}
            hitStrokeWidth={lineHitWidth}
            dash={paint.stroke.dash as number[] | undefined}
            lineCap={cap}
            lineJoin={join}
            shadowColor={paint.stroke.shadowColor as string | undefined}
            shadowBlur={paint.stroke.shadowBlur as number | undefined}
            shadowOffsetX={paint.stroke.shadowOffsetX as number | undefined}
            shadowOffsetY={paint.stroke.shadowOffsetY as number | undefined}
            shadowOpacity={paint.stroke.shadowOpacity as number | undefined}
            shadowForStrokeEnabled={paint.stroke.shadowForStrokeEnabled as boolean | undefined}
          />
        );
      }
      if (layer.shape === 'freehand') {
        // Pressure-sensitive stroke: fill the variable-width ribbon outline
        // (a constant-width Konva stroke cannot vary along the path).
        const ribbon =
          layer.pointWidths && layer.pointWidths.length >= 2 && points.length >= 4
            ? pressureOutlinePoints(points, layer.pointWidths)
            : null;
        if (ribbon && ribbon.length >= 6) {
          return (
            <Line
              key={key}
              {...common}
              points={ribbon}
              closed
              fill={(paint.stroke.stroke as string) ?? lineColor}
              lineJoin="round"
              shadowColor={paint.stroke.shadowColor as string | undefined}
              shadowBlur={paint.stroke.shadowBlur as number | undefined}
              shadowOffsetX={paint.stroke.shadowOffsetX as number | undefined}
              shadowOffsetY={paint.stroke.shadowOffsetY as number | undefined}
              shadowOpacity={paint.stroke.shadowOpacity as number | undefined}
            />
          );
        }
        return (
          <Line
            key={key}
            {...common}
            points={points}
            tension={layer.tension ?? 0.4}
            stroke={(paint.stroke.stroke as string) ?? lineColor}
            strokeWidth={(paint.stroke.strokeWidth as number) ?? lineWidth}
            hitStrokeWidth={lineHitWidth}
            dash={paint.stroke.dash as number[] | undefined}
            lineCap={cap}
            lineJoin={join}
            shadowColor={paint.stroke.shadowColor as string | undefined}
            shadowBlur={paint.stroke.shadowBlur as number | undefined}
            shadowOffsetX={paint.stroke.shadowOffsetX as number | undefined}
            shadowOffsetY={paint.stroke.shadowOffsetY as number | undefined}
            shadowOpacity={paint.stroke.shadowOpacity as number | undefined}
            shadowForStrokeEnabled={paint.stroke.shadowForStrokeEnabled as boolean | undefined}
          />
        );
      }
      if (layer.shape === 'line' || layer.shape === 'polygon') {
        const isPolygon = layer.shape === 'polygon';
        return (
          <Line
            key={key}
            {...common}
            points={points}
            closed={isPolygon}
            {...(isPolygon ? (paint.fill ?? {}) : {})}
            stroke={(paint.stroke.stroke as string) ?? lineColor}
            strokeWidth={(paint.stroke.strokeWidth as number) ?? lineWidth}
            hitStrokeWidth={lineHitWidth}
            dash={paint.stroke.dash as number[] | undefined}
            lineCap={cap}
            lineJoin={join}
            shadowColor={paint.stroke.shadowColor as string | undefined}
            shadowBlur={paint.stroke.shadowBlur as number | undefined}
            shadowOffsetX={paint.stroke.shadowOffsetX as number | undefined}
            shadowOffsetY={paint.stroke.shadowOffsetY as number | undefined}
            shadowOpacity={paint.stroke.shadowOpacity as number | undefined}
            shadowForStrokeEnabled={paint.stroke.shadowForStrokeEnabled as boolean | undefined}
          />
        );
      }
      return (
        <Rect
          key={key}
          {...common}
          {...(paint.fill ?? {})}
          {...paint.stroke}
          cornerRadius={konvaCornerRadius(layer)}
        />
      );
    };

    const primaryPaint = {
      fill: resolveFillProps(layer.w, layer.h, layer.shape === 'ellipse'),
      stroke: strokeCfg,
      fx: effects,
    };

    if (!layer.sticker) {
      return shapeBody('p', base, layer.x, layer.y, primaryPaint);
    }

    // Sticker outline: a fat-stroked silhouette behind the shape, then the
    // shape on top — both nested in the layer's transform group.
    const stickerCfg = stickerStrokeConfig(layer.sticker, lineWidth);
    return (
      <Group {...base} {...blendProps(layer)} {...shadowProps(layer)}>
        <LocalHitRect layer={layer} interactive={interactive} onSelect={onSelect} />
        {shapeBody('s', localSizeProps(layer), 0, 0, {
          fill: { fill: layer.sticker.color },
          stroke: stickerCfg,
          fx: {},
        })}
        {shapeBody('p', localSizeProps(layer), 0, 0, {
          fill: primaryPaint.fill,
          stroke: strokeCfg,
          fx: {},
        })}
      </Group>
    );
  }

  if (layer.type === 'image') {
    const imageBase = {
      ...base,
      onDblClick: interactive ? () => onImageCrop?.(layer) : undefined,
      onDblTap: interactive ? () => onImageCrop?.(layer) : undefined,
    };
    return (
      <ImageLayerNode
        nodeRefs={nodeRefs}
        layer={layer}
        base={imageBase}
        activeLocale={activeLocale}
        interactive={interactive}
        onSelect={onSelect}
      />
    );
  }

  if (layer.type === 'svg') {
    return (
      <SvgLayerNode
        activeLocale={activeLocale}
        nodeRefs={nodeRefs}
        layer={layer}
        base={base}
        interactive={interactive}
        onSelect={onSelect}
      />
    );
  }

  if (layer.type === 'list') {
    return (
      <ListLayerNode
        nodeRefs={nodeRefs}
        layer={layer}
        base={base}
        activeLocale={activeLocale}
        onTextEdit={onTextEdit}
        interactive={interactive}
      />
    );
  }

  return null;
}

function AssetPlaceholder({
  layer,
  base,
  missing,
}: {
  layer: Extract<CalqoLayer, { type: 'image' | 'svg' }>;
  base: ReturnType<typeof commonProps>;
  missing: boolean;
}) {
  const { t } = useTranslation('editor');
  return (
    <Group {...base}>
      <Rect
        width={layer.w}
        height={layer.h}
        fill={missing ? '#FFECEC' : '#F2F5F9'}
        stroke={missing ? '#FF5F57' : '#94A3B8'}
        dash={[8, 6]}
        cornerRadius={12}
      />
      <Text
        width={layer.w}
        height={layer.h}
        align="center"
        verticalAlign="middle"
        fill={missing ? '#B42318' : '#64748B'}
        fontSize={18}
        fontFamily="Inter"
        text={missing ? t('canvas.missingAsset') : t('canvas.loadingAsset')}
      />
    </Group>
  );
}

/** Image layer: a clip group (for masks) wrapping a single Image that carries
 * the cover/contain/stretch crop, focal point, and a cached filter pipeline.
 * An optional decorative frame insets the image content and draws around it; an
 * optional sticker halo sits behind the whole layer. */
function ImageLayerNode({
  nodeRefs,
  layer,
  base,
  activeLocale,
  interactive,
  onSelect,
}: {
  nodeRefs: LayerRendererProps['nodeRefs'];
  layer: ImageLayer;
  base: ReturnType<typeof commonProps> & {
    onDblClick?: () => void;
    onDblTap?: () => void;
  };
  activeLocale: string;
  interactive: boolean;
  onSelect: LayerSelectHandler;
}) {
  const { preview, missing } = useAssetPreview(
    layer.assetId,
    layer.w,
    layer.h,
    layer.crop,
  );
  const image = preview?.image ?? null;
  const imageRef = useRef<Konva.Image>(null);
  const { image: atlas } = useAssetImage(layer.filters?.lut?.assetId ?? null);
  const fraction = usePhotoPreview((s) =>
    s.ids.includes(layer.id) ? s.fraction : 0,
  );
  const dragging = usePhotoPreview(
    (s) => s.dragging && s.ids.includes(layer.id),
  );
  const pipeline = buildImageFilterPipeline(layer.filters, atlas);

  useEffect(() => {
    const node = imageRef.current;
    if (!node) return;
    try {
      if (pipeline.filters.length > 0) {
        node.setAttr('brightness', pipeline.attrs.brightness);
        node.setAttr('contrast', pipeline.attrs.contrast);
        node.setAttr('saturation', pipeline.attrs.saturation);
        node.setAttr('blurRadius', pipeline.attrs.blurRadius);
        node.filters(pipeline.filters);
        // Keep a drag responsive on large layers, then rebuild at the normal
        // cache resolution on release. Exports never use this preview cache.
        const ratio = 1280 / Math.max(node.width(), node.height());
        node.cache(dragging && ratio < 1 ? { pixelRatio: ratio } : undefined);
      } else {
        node.filters([]);
        node.clearCache();
      }
      notifyContentChanged(node);
      node.getLayer()?.batchDraw();
    } catch {
      /* no canvas (jsdom) — skip caching */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, layer, atlas, dragging]);
  useLayerEffects(nodeRefs, layer, activeLocale, image, atlas, fraction);

  if (!preview || !image)
    return <AssetPlaceholder layer={layer} base={base} missing={missing} />;
  // The picture may be a smaller copy; crops use the original's pixels.
  const ratio = preview.width
    ? ((image as HTMLImageElement).naturalWidth || image.width) / preview.width
    : 1;
  const source = (crop: { x: number; y: number; width: number; height: number }) =>
    ratio === 1
      ? crop
      : {
          x: crop.x * ratio,
          y: crop.y * ratio,
          width: crop.width * ratio,
          height: crop.height * ratio,
        };

  // A frame insets the image content; without one the content fills the box.
  const caption = layer.frame?.caption?.[activeLocale] ?? Object.values(layer.frame?.caption ?? {})[0] ?? '';
  const frame = layer.frame ? frameRender(layer.frame, layer.w, layer.h, caption) : null;
  const inset = frame?.inset ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const cw = Math.max(1, layer.w - inset.left - inset.right);
  const ch = Math.max(1, layer.h - inset.top - inset.bottom);

  // Crop geometry inside the (possibly inset) content box.
  let imageProps: Konva.ImageConfig;
  if (layer.crop) {
    imageProps = {
      image,
      x: 0,
      y: 0,
      width: cw,
      height: ch,
      crop: source({ x: layer.crop.x, y: layer.crop.y, width: layer.crop.w, height: layer.crop.h }),
    };
  } else if (layer.fit === 'cover') {
    imageProps = {
      image,
      x: 0,
      y: 0,
      width: cw,
      height: ch,
      crop: source(coverCropRect(preview.width, preview.height, cw, ch, layer.focalPoint)),
    };
  } else if (layer.fit === 'contain') {
    const scale = Math.min(cw / preview.width, ch / preview.height);
    const width = preview.width * scale;
    const height = preview.height * scale;
    imageProps = {
      image,
      x: (cw - width) / 2,
      y: (ch - height) / 2,
      width,
      height,
    };
  } else {
    imageProps = { image, x: 0, y: 0, width: cw, height: ch };
  }

  const clipFunc = layer.mask
    ? (ctx: Konva.Context) =>
        drawMaskPath(ctx as unknown as CanvasRenderingContext2D, layer.mask!, cw, ch)
    : undefined;

  // Sticker halo behind the whole layer (approximated as a rounded silhouette).
  const stickerNode = layer.sticker ? (
    <Rect
      x={-layer.sticker.width}
      y={-layer.sticker.width}
      width={layer.w + layer.sticker.width * 2}
      height={layer.h + layer.sticker.width * 2}
      fill={layer.sticker.color}
      cornerRadius={layer.sticker.width}
      listening={false}
      {...(layer.sticker.shadow
        ? {
            shadowColor: layer.sticker.shadow.color,
            shadowBlur: layer.sticker.shadow.blur,
            shadowOffsetX: layer.sticker.shadow.offsetX,
            shadowOffsetY: layer.sticker.shadow.offsetY,
            shadowOpacity: layer.sticker.shadow.opacity ?? 1,
          }
        : {})}
    />
  ) : null;

  const photo = (
    <>
      <Group
        clipX={fraction * cw}
        clipY={0}
        clipWidth={fraction ? (1 - fraction) * cw : undefined}
        clipHeight={ch}
        visible={fraction < 1}
      >
        <Image ref={imageRef} {...imageProps} />
      </Group>
      {fraction > 0 && (
        <Group clipX={0} clipY={0} clipWidth={fraction * cw} clipHeight={ch}>
          <Image {...imageProps} />
        </Group>
      )}
    </>
  );

  // No frame and no sticker: keep the original single-clip-group fast path.
  if (!frame && !stickerNode) {
    return (
      <Group {...base} {...shadowProps(layer)} {...blendProps(layer)} clipFunc={clipFunc}>
        {photo}
      </Group>
    );
  }

  return (
    <Group {...base} {...shadowProps(layer)} {...blendProps(layer)}>
      <LocalHitRect layer={layer} interactive={interactive} onSelect={onSelect} />
      {stickerNode}
      {frame ? <FrameNodesView nodes={frame.behind} /> : null}
      <Group
        x={inset.left}
        y={inset.top}
        clipFunc={clipFunc}
        listening={false}
      >
        {photo}
      </Group>
      {frame ? <FrameNodesView nodes={frame.front} /> : null}
    </Group>
  );
}

/** SVG layer: a rasterised asset Image with optional shadow / blend mode. */
function SvgLayerNode({
  activeLocale,
  nodeRefs,
  layer,
  base,
  interactive,
  onSelect,
}: {
  nodeRefs: LayerRendererProps['nodeRefs'];
  activeLocale: string;
  layer: Extract<CalqoLayer, { type: 'svg' }>;
  base: ReturnType<typeof commonProps>;
  interactive: boolean;
  onSelect: LayerSelectHandler;
}) {
  const { image, missing } = useAssetImage(layer.assetId, layer.color);
  useLayerEffects(nodeRefs, layer, activeLocale, image);
  if (!image) return <AssetPlaceholder layer={layer} base={base} missing={missing} />;
  if (layer.sticker) {
    return (
      <Group {...base} {...blendProps(layer)}>
        <LocalHitRect layer={layer} interactive={interactive} onSelect={onSelect} />
        <Rect
          x={-layer.sticker.width}
          y={-layer.sticker.width}
          width={layer.w + layer.sticker.width * 2}
          height={layer.h + layer.sticker.width * 2}
          fill={layer.sticker.color}
          cornerRadius={layer.sticker.width}
          listening={false}
        />
        <Image {...localSizeProps(layer)} {...shadowProps(layer)} image={image} />
      </Group>
    );
  }
  return <Image {...base} {...shadowProps(layer)} {...blendProps(layer)} image={image} />;
}

/** List layer: a clipped group stacking one marker + one wrapped text node per
 * row. Row heights come from the shared offscreen measurement so on-canvas
 * layout matches overflow detection. */
function ListLayerNode({
  nodeRefs,
  layer,
  base,
  activeLocale,
  onTextEdit,
  interactive = true,
}: {
  nodeRefs: LayerRendererProps['nodeRefs'];
  layer: ListLayer;
  base: ReturnType<typeof commonProps>;
  activeLocale: string;
  onTextEdit: (layer: CalqoLayer) => void;
  interactive?: boolean;
}) {
  const { rowHeights, totalHeight, markerWidth, rowTextWidth } = useMemo(
    () => listRowLayout(layer, activeLocale),
    [layer, activeLocale],
  );

  // Vertically anchor the stacked rows within the box per the shared style.
  const vAlign = layer.style.verticalAlign ?? 'top';
  let startY = 0;
  if (vAlign === 'middle') startY = Math.max(0, (layer.h - totalHeight) / 2);
  else if (vAlign === 'bottom') startY = Math.max(0, layer.h - totalHeight);

  const markerSize = layer.marker.size ?? layer.style.fontSize;
  const markerIsAsset = layer.marker.kind === 'asset';
  const { image: markerImage, missing: markerMissing } = useAssetImage(
    markerIsAsset ? (layer.marker.assetId ?? null) : null,
    markerIsAsset ? layer.marker.color : undefined,
  );

  useLayerEffects(nodeRefs, layer, activeLocale, markerImage);
  let cursorY = startY;
  return (
    <Group
      {...base}
      {...shadowProps(layer)}
      {...blendProps(layer)}
      clipX={0}
      clipY={0}
      clipWidth={layer.w}
      clipHeight={layer.h}
      onDblClick={interactive ? () => onTextEdit(layer) : undefined}
      onDblTap={interactive ? () => onTextEdit(layer) : undefined}
    >
      {layer.items.map((row, index) => {
        const rowHeight = rowHeights[index] ?? layer.style.fontSize * layer.style.lineHeight;
        const value = row.text[activeLocale] ?? Object.values(row.text)[0] ?? '';
        const rowY = cursorY;
        cursorY += rowHeight;
        return (
          <Group key={row.id}>
            {layer.marker.kind !== 'none' && (
              <>
                {markerIsAsset ? (
                  markerImage ? (
                    <Image
                      image={markerImage}
                      x={0}
                      y={rowY + Math.max(0, (layer.style.fontSize * layer.style.lineHeight - markerSize) / 2)}
                      width={markerSize}
                      height={markerSize}
                    />
                  ) : (
                    <Rect
                      x={0}
                      y={rowY}
                      width={markerSize}
                      height={markerSize}
                      fill={markerMissing ? '#FFECEC' : '#F2F5F9'}
                      stroke={markerMissing ? '#FF5F57' : '#94A3B8'}
                      dash={[4, 3]}
                    />
                  )
                ) : (
                  <CalqoText
                    x={0}
                    y={rowY}
                    width={markerWidth}
                    height={rowHeight}
                    text={markerGlyph(layer.marker)}
                    fontFamily={layer.style.fontFamily}
                    fontSize={markerSize}
                    fontStyle={layer.style.fontStyle}
                    textDecoration={layer.style.textDecoration}
                    fontWeight={layer.style.fontWeight}
                    fill={layer.marker.color}
                    align="left"
                    verticalAlign="top"
                    lineHeight={layer.style.lineHeight}
                    wrap="none"
                  />
                )}
              </>
            )}
            <CalqoText
              x={markerWidth + layer.markerGap}
              y={rowY}
              width={rowTextWidth}
              height={rowHeight}
              text={value}
              fontFamily={layer.style.fontFamily}
              fontSize={layer.style.fontSize}
              fontStyle={layer.style.fontStyle}
              textDecoration={layer.style.textDecoration}
              fontWeight={layer.style.fontWeight}
              fill={layer.style.color}
              align={layer.style.align}
              verticalAlign="top"
              lineHeight={layer.style.lineHeight}
              letterSpacing={layer.style.letterSpacing}
              stroke={layer.style.stroke?.color}
              strokeWidth={layer.style.stroke?.width ?? 0}
              shadowColor={layer.style.shadow?.color}
              shadowBlur={layer.style.shadow?.blur}
              shadowOffsetX={layer.style.shadow?.offsetX}
              shadowOffsetY={layer.style.shadow?.offsetY}
              shadowOpacity={layer.style.shadow?.opacity}
            />
          </Group>
        );
      })}
    </Group>
  );
}
