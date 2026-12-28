import { BrushDraft } from '@/editor/canvas/BrushDraft';
import { GuideLines } from '@/editor/canvas/GuideLines';
import { StrokeDraft } from '@/editor/canvas/strokeDraft';
import { CarouselGuides } from '@/editor/canvas/CarouselGuides';
import { carouselView } from '@/editor/carousel';
import { resolveMasks } from '@/editor/canvas/layerMask';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Circle, Group, Layer, Stage, Transformer } from 'react-konva';
import type Konva from 'konva';
import {
  addLayerToActiveArtboard,
  createFreehandLayer,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';
import type { CalqoArtboard, CalqoLayer, CalqoProject } from '@/lib/schema';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import {
  LayerRenderer,
  type NodeRegistry,
} from '@/editor/canvas/LayerRenderer';
import { endTextResize, reflowTextBox, textResizePatch } from '@/editor/canvas/liveTextBox';
import { useStableLayerHandlers } from '@/editor/canvas/useStableLayerHandlers';
import {
  installContentSurface,
  LAYER_WRAPPER,
  type ContentSurface,
} from '@/editor/canvas/contentSurface';
import { ArtboardBackground } from '@/editor/canvas/ArtboardBackground';
import { computeSnap, SNAP_DISTANCE } from '@/editor/canvas/snapping';
import {
  appendPressure,
  stabilizeStroke,
} from '@/editor/canvas/freehandGeometry';
import {
  DEFAULT_ARROW_HEAD,
  lineEndpoints,
  lineSegmentPatch,
  type Point,
} from '@/editor/canvas/lineGeometry';
import { findLayerInArtboard, flattenLayers } from '@/editor/utils/layers';
import { useCanvasFontsReady } from '@/editor/canvas/canvasFonts';
import { useAnimationPlayback } from '@/editor/animation/useAnimationPlayback';
import { restWrapper } from '@/editor/animation/wrapperNode';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';

interface MobileStageProps {
  project: CalqoProject;
  artboard: CalqoArtboard;
  /** Open the text quick-edit sheet (double-tap on a text/list layer). */
  onEditText: (layer: CalqoLayer) => void;
  /** Open the crop & reframe editor (double-tap on an image). */
  onCropImage: (layer: CalqoLayer) => void;
  /** Play the animation instead of only showing the design. */
  animate?: boolean;
  /** When true, one-finger drags paint a freehand stroke instead of selecting. */
  brush?: boolean;
}

interface Size {
  width: number;
  height: number;
}

/** The pan/zoom transform applied to the content layer (stage coords). */
interface View {
  scale: number;
  x: number;
  y: number;
}

const PADDING = 16;
/** Compact visual transform anchors for the scaled-down phone canvas. */
const TOUCH_ANCHOR = 9;
const TOUCH_ANCHOR_RADIUS = 2;
const TOUCH_ANCHOR_STROKE = 1.2;
const TOUCH_ROTATE_OFFSET = 22;
const MIN_ZOOM_FACTOR = 0.5;
const MAX_ZOOM_FACTOR = 8;
/** Finger-sized draggable endpoint handles for line/arrow editing. */
const ENDPOINT_RADIUS = 13;
const ENDPOINT_STROKE = 2;
/** Long-press (ms) on a line/arrow toggles its arrow head; movement cancels. */
const LONG_PRESS_MS = 480;
const LONG_PRESS_MOVE_TOLERANCE = 12;

function touchDistance(a: Touch, b: Touch): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

/** Bake a dragged/transformed Konva node's geometry back into the schema.
 * Mirrors the desktop stage's `normalizeNode` so phone and desktop edits commit
 * identically (groups scale children, ellipses are centre-origin, polygons keep
 * their point list proportional). */
function commitNode(projectId: string, layer: CalqoLayer, node: Konva.Node): void {
  const textPatch = textResizePatch(layer, node);
  if (textPatch) {
    node.scale({ x: 1, y: 1 });
    updateLayerInActiveArtboard(projectId, layer.id, textPatch);
    endTextResize(layer.id);
    return;
  }
  const scaleX = node.scaleX();
  const scaleY = node.scaleY();
  const width = Math.max(1, layer.w * scaleX);
  const height = Math.max(1, layer.h * scaleY);
  node.scale({ x: 1, y: 1 });

  if (layer.type === 'group') {
    updateLayerInActiveArtboard(projectId, layer.id, {
      x: node.x(),
      y: node.y(),
      w: width,
      h: height,
      rotation: node.rotation(),
      groupScale: { sx: scaleX, sy: scaleY },
    });
    return;
  }
  if (layer.type === 'shape' && layer.shape === 'ellipse') {
    updateLayerInActiveArtboard(projectId, layer.id, {
      x: node.x() - width / 2,
      y: node.y() - height / 2,
      w: width,
      h: height,
      rotation: node.rotation(),
    });
    return;
  }
  if (layer.type === 'shape' && layer.points) {
    updateLayerInActiveArtboard(projectId, layer.id, {
      x: node.x(),
      y: node.y(),
      w: width,
      h: height,
      rotation: node.rotation(),
      points: layer.points.map((value, i) => value * (i % 2 === 0 ? scaleX : scaleY)),
      // Pressure widths follow the average axis scale (no per-axis width).
      ...(layer.pointWidths
        ? { pointWidths: layer.pointWidths.map((value) => (value * (scaleX + scaleY)) / 2) }
        : {}),
    });
    return;
  }
  updateLayerInActiveArtboard(projectId, layer.id, {
    x: node.x(),
    y: node.y(),
    w: width,
    h: height,
    rotation: node.rotation(),
  });
}

/** Touch-first single-artboard canvas. Reuses the desktop {@link LayerRenderer}
 * but provides finger-sized transform handles, two-finger pinch-zoom / pan
 * (the canvas is the only zoomable surface — page zoom is suppressed), and
 * lazily mounts only the active artboard (PRD §5.9). */
export function MobileStage({
  project,
  artboard,
  onEditText,
  onCropImage,
  brush = false,
  animate = false,
}: MobileStageProps) {
  const pageView = useMemo(
    () => carouselView(project, artboard),
    [project, artboard],
  );
  const renderedLayers = useMemo(
    () => resolveMasks(pageView.layers),
    [pageView.layers],
  );
  const surface = useRef<ContentSurface | null>(null);
  const surfaceRef = useCallback((node: Konva.Layer | null) => {
    surface.current?.uninstall();
    surface.current = node && installContentSurface(node);
  }, []);
  const fontsReady = useCanvasFontsReady(artboard);
  const { t } = useTranslation('editor');
  const containerRef = useRef<HTMLDivElement>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const nodeRefs = useRef<NodeRegistry>(new Map());
  const stageRef = useRef<Konva.Stage>(null);
  const wrapperRefs = useRef<Map<string, Konva.Group>>(new Map());
  // Playback moves the wrappers without React, so nothing can be reused.
  useEffect(() => {
    surface.current?.setEnabled(!animate);
  }, [animate, fontsReady]);
  useAnimationPlayback({
    project,
    artboard,
    enabled: animate,
    nodeRefs,
    wrapperRefs,
    stageRef,
  });
  /** An edit starts from the design, not from a moment of the animation. */
  const rest = () => {
    if (animate) useAnimationPlaybackStore.getState().stopAndReset();
  };
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<View | null>(null);
  const [pinching, setPinching] = useState(false);
  const [stroke] = useState(() => new StrokeDraft());
  const [hint, setHint] = useState<string | null>(null);
  const drawing = useRef(false);
  // Pressure samples for the draft stroke (Apple Pencil / stylus force).
  // Endpoint drag: the fixed end + which handle moves, so we can rebuild the
  // segment from the live handle position. Long-press: a timer armed on a
  // line/arrow press that fires only if the finger stays put.
  const endpointDrag = useRef<{ which: 'a' | 'b'; fixed: Point; layerId: string } | null>(null);
  const longPress = useRef<{ timer: number; x: number; y: number } | null>(null);
  const hintTimer = useRef<number | null>(null);

  const selectedLayerIds = useSelectionStore((s) => s.selectedLayerIds);
  const selectOne = useSelectionStore((s) => s.selectOne);
  const clearSelection = useSelectionStore((s) => s.clearSelection);
  const snapEnabled = useUiStore((s) => s.snapEnabled);
  const setGuides = useUiStore((s) => s.setGuides);

  // A single selected line/arrow swaps its transform box for direct endpoint
  // handles (drag to rotate + lengthen) — the default transformer is nearly
  // ungrabbable on a near-flat line.
  const onlySelected =
    selectedLayerIds.length === 1
      ? findLayerInArtboard(artboard, selectedLayerIds[0])
      : null;
  const lineLike =
    onlySelected?.type === 'shape' &&
    (onlySelected.shape === 'line' || onlySelected.shape === 'arrow')
      ? onlySelected
      : null;

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const measure = () =>
      setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Reset to a fresh fit when switching artboards.
  useEffect(() => setView(null), [artboard.id]);

  // Drop a pending hint timer if the editor unmounts mid-flash.
  useEffect(() => () => {
    if (hintTimer.current) window.clearTimeout(hintTimer.current);
  }, []);

  const fitScale =
    size.width > 0 && size.height > 0
      ? Math.min(
          (size.width - PADDING * 2) / artboard.width,
          (size.height - PADDING * 2) / artboard.height,
        )
      : 0;
  const fit: View = {
    scale: fitScale,
    x: (size.width - artboard.width * fitScale) / 2,
    y: (size.height - artboard.height * fitScale) / 2,
  };
  const current = view ?? fit;

  // Keep the live view in a ref so the imperative gesture handlers always read
  // the latest transform without re-subscribing.
  const viewRef = useRef(current);
  viewRef.current = current;
  const fitRef = useRef(fit);
  fitRef.current = fit;

  // Two-finger pinch-zoom + pan. One finger is left to Konva for selecting and
  // dragging objects, so the gestures never fight. Bound natively so we can
  // preventDefault (React touch listeners are passive).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    let gesture: { dist: number; cx: number; cy: number; view: View } | null = null;

    const localCenter = (a: Touch, b: Touch) => {
      const rect = el.getBoundingClientRect();
      return {
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
      };
    };

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      const [a, b] = [event.touches[0], event.touches[1]];
      const c = localCenter(a, b);
      gesture = { dist: touchDistance(a, b), cx: c.x, cy: c.y, view: viewRef.current };
      // A second finger turns a brush stroke into a pinch — drop the draft and
      // any armed long-press.
      drawing.current = false;
      stroke.clear();
      cancelLongPress();
      // Drop any snap guide from a one-finger drag the pinch interrupts.
      useUiStore.getState().setGuides([]);
      setPinching(true);
      event.preventDefault();
    };

    const onMove = (event: TouchEvent) => {
      if (!gesture || event.touches.length !== 2) return;
      event.preventDefault();
      const [a, b] = [event.touches[0], event.touches[1]];
      const ratio = touchDistance(a, b) / gesture.dist;
      const min = fitRef.current.scale * MIN_ZOOM_FACTOR;
      const max = fitRef.current.scale * MAX_ZOOM_FACTOR;
      const scale = Math.max(min, Math.min(max, gesture.view.scale * ratio));
      // Anchor the zoom on the world point under the pinch midpoint, and pan
      // with the midpoint so two-finger drag also moves the canvas.
      const worldX = (gesture.cx - gesture.view.x) / gesture.view.scale;
      const worldY = (gesture.cy - gesture.view.y) / gesture.view.scale;
      const c = localCenter(a, b);
      setView({ scale, x: c.x - worldX * scale, y: c.y - worldY * scale });
    };

    const onEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) {
        gesture = null;
        setPinching(false);
      }
    };

    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [stroke]);

  // Keep the transformer attached to the current selection — except a lone
  // line/arrow, which is driven by its own endpoint handles instead.
  useEffect(() => {
    const tr = transformerRef.current;
    if (!tr) return;
    const nodes = lineLike
      ? []
      : selectedLayerIds
          .map((id) => nodeRefs.current.get(id))
          .filter((node): node is Konva.Node => Boolean(node));
    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  }, [selectedLayerIds, artboard, current.scale, lineLike]);

  const handleStageTap = (
    event: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
  ) => {
    if (event.target === event.target.getStage()) {
      // A second tap on empty canvas snaps back to the fitted view.
      if (event.type === 'dbltap') setView(null);
      else clearSelection();
    }
  };

  const toArtboard = (stage: Konva.Stage) => {
    const pos = stage.getPointerPosition();
    const v = viewRef.current;
    if (!pos) return null;
    return { x: (pos.x - v.x) / v.scale, y: (pos.y - v.y) / v.scale };
  };

  const cancelLongPress = () => {
    if (longPress.current) {
      window.clearTimeout(longPress.current.timer);
      longPress.current = null;
    }
  };

  const flashHint = (message: string) => {
    setHint(message);
    if (hintTimer.current) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 1500);
  };

  // Climb from a hit node to the line/arrow layer id it belongs to (if any).
  const lineLayerIdFor = (node: Konva.Node | null): string | null => {
    let cur: Konva.Node | null = node;
    while (cur) {
      const id = typeof cur.id === 'function' ? cur.id() : undefined;
      if (id) {
        const layer = findLayerInArtboard(artboard, id);
        if (
          layer?.type === 'shape' &&
          (layer.shape === 'line' || layer.shape === 'arrow') &&
          !layer.locked
        ) {
          return id;
        }
      }
      cur = cur.getParent();
    }
    return null;
  };

  // Long-press a line ⇄ arrow to toggle its head, keeping the insert UI lean.
  const toggleLineArrow = (layerId: string) => {
    const layer = findLayerInArtboard(artboard, layerId);
    if (layer?.type !== 'shape') return;
    selectOne(layerId);
    if (layer.shape === 'line') {
      updateLayerInActiveArtboard(project.id, layerId, {
        shape: 'arrow',
        arrow: layer.arrow ?? { ...DEFAULT_ARROW_HEAD },
      });
      flashHint(t('mobile.line.toArrow'));
    } else {
      updateLayerInActiveArtboard(project.id, layerId, { shape: 'line' });
      flashHint(t('mobile.line.toLine'));
    }
    navigator.vibrate?.(15);
  };

  const maybeArmLongPress = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const evt = event.evt;
    if (!('touches' in evt) || evt.touches.length !== 1) return;
    const layerId = lineLayerIdFor(event.target);
    if (!layerId) return;
    const touch = evt.touches[0];
    const timer = window.setTimeout(() => {
      longPress.current = null;
      toggleLineArrow(layerId);
    }, LONG_PRESS_MS);
    longPress.current = { timer, x: touch.clientX, y: touch.clientY };
  };

  const onPointerDown = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    if (!brush) {
      maybeArmLongPress(event);
      handleStageTap(event);
      return;
    }
    const evt = event.evt;
    if ('touches' in evt && evt.touches.length > 1) return; // pinch, not draw
    const stage = event.target.getStage();
    const p = stage && toArtboard(stage);
    if (!p) return;
    drawing.current = true;
    stroke.start(p.x, p.y);
    appendPressure(stroke.trace, evt);
  };

  const onPointerMove = (event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    // Any real movement means it's a drag/select, not a long-press hold.
    const lp = longPress.current;
    if (lp && 'touches' in event.evt) {
      const touch = event.evt.touches[0];
      if (
        touch &&
        Math.hypot(touch.clientX - lp.x, touch.clientY - lp.y) >
          LONG_PRESS_MOVE_TOLERANCE
      ) {
        cancelLongPress();
      }
    }
    if (!brush || !drawing.current) return;
    const stage = event.target.getStage();
    const p = stage && toArtboard(stage);
    if (!p) return;
    appendPressure(stroke.trace, event.evt);
    stroke.add(p.x, p.y);
  };

  const finishStroke = () => {
    cancelLongPress();
    if (!drawing.current) return;
    drawing.current = false;
    const { points, trace } = stroke;
    stroke.clear();
    if (points && points.length >= 4) {
      const defaults = useUiStore.getState().shapeDefaults;
      const layer = createFreehandLayer(
        stabilizeStroke(points, defaults.brushStabilizer),
        defaults,
        trace.real ? trace.values : undefined,
      );
      if (layer) addLayerToActiveArtboard(project.id, layer);
    }
  };

  // Drag a line/arrow endpoint: rebuild the segment live on the Konva node for
  // smooth feedback, then commit the normalised geometry once on release.
  const handleEnds = lineLike ? lineEndpoints(lineLike) : null;

  const onEndpointDragStart = (which: 'a' | 'b') => {
    if (!lineLike || !handleEnds) return;
    cancelLongPress();
    endpointDrag.current = {
      which,
      fixed: which === 'a' ? handleEnds.b : handleEnds.a,
      layerId: lineLike.id,
    };
  };

  const onEndpointDragMove = (event: Konva.KonvaEventObject<DragEvent>) => {
    const drag = endpointDrag.current;
    if (!drag) return;
    const moved = { x: event.target.x(), y: event.target.y() };
    const a = drag.which === 'a' ? moved : drag.fixed;
    const b = drag.which === 'b' ? moved : drag.fixed;
    const node = nodeRefs.current.get(drag.layerId) as Konva.Line | undefined;
    if (node) {
      node.position({ x: a.x, y: a.y });
      node.rotation(0);
      node.points([0, 0, b.x - a.x, b.y - a.y]);
      node.getLayer()?.batchDraw();
    }
  };

  const onEndpointDragEnd = (event: Konva.KonvaEventObject<DragEvent>) => {
    const drag = endpointDrag.current;
    endpointDrag.current = null;
    if (!drag) return;
    const moved = { x: event.target.x(), y: event.target.y() };
    const a = drag.which === 'a' ? moved : drag.fixed;
    const b = drag.which === 'b' ? moved : drag.fixed;
    updateLayerInActiveArtboard(project.id, drag.layerId, lineSegmentPatch(a, b));
  };

  // Smart snapping while dragging: snap the moving node to other layers and the
  // artboard, drawing guide lines — same engine as the desktop stage. Runs in
  // artboard coordinates (via getClientRect), so the view transform is irrelevant.
  const snapNode = (layer: CalqoLayer, node: Konva.Node) => {
    if (!snapEnabled) return;
    const rect = node.getClientRect({ relativeTo: node.getParent() ?? undefined });
    const others = flattenLayers(artboard.layers)
      .filter((candidate) => candidate.id !== layer.id && candidate.visible)
      .map((candidate) => ({
        x: candidate.x,
        y: candidate.y,
        width: candidate.w,
        height: candidate.h,
      }));
    const { dx, dy, guides: nextGuides } = computeSnap(
      { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      others,
      { width: artboard.width, height: artboard.height },
      SNAP_DISTANCE,
    );
    if (dx || dy) node.position({ x: node.x() + dx, y: node.y() + dy });
    setGuides(nextGuides);
  };

  const layerHandlers = useStableLayerHandlers({
    onSelect: (target) => selectOne(target.id),
    onDragStart: rest,
    onDragMove: snapNode,
    onDragEnd: (target, node) => {
      commitNode(project.id, target, node);
      setGuides([]);
    },
    onTransformStart: rest,
    onTransform: reflowTextBox,
    onTransformEnd: (target, node) => commitNode(project.id, target, node),
    onTextEdit: (target) => {
      if ((target.type === 'text' || target.type === 'list') && !target.locked) {
        selectOne(target.id);
        onEditText(target);
      }
    },
    onImageCrop: (target) => {
      if (target.type === 'image' && !target.locked) {
        selectOne(target.id);
        onCropImage(target);
      }
    },
  });

  const brushDefaults = useUiStore((s) => s.shapeDefaults);
  const scale = current.scale;

  return (
    <div
      ref={containerRef}
      aria-busy={!fontsReady}
      className="relative h-full w-full overflow-hidden"
      style={{ touchAction: 'none' }}
    >
      {scale > 0 && fontsReady && (
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          onMouseDown={onPointerDown}
          onTouchStart={onPointerDown}
          onMouseMove={onPointerMove}
          onTouchMove={onPointerMove}
          onMouseUp={finishStroke}
          onTouchEnd={finishStroke}
          onDblTap={handleStageTap}
        >
          <Layer
            ref={surfaceRef}
            x={current.x}
            y={current.y}
            scaleX={scale}
            scaleY={scale}
            clipX={0}
            clipY={0}
            clipWidth={artboard.width}
            clipHeight={artboard.height}
            listening={!pinching && !brush}
          >
            <ArtboardBackground
              background={pageView.background}
              width={artboard.width}
              height={artboard.height}
            />
            {renderedLayers.map((layer) => (
              <Group
                key={layer.id}
                name={LAYER_WRAPPER}
                ref={(node) => {
                  if (node) {
                    wrapperRefs.current.set(layer.id, node);
                    restWrapper(node, layer);
                  } else wrapperRefs.current.delete(layer.id);
                }}
              >
                <LayerRenderer
                  layer={layer}
                  interactive={layer.id !== 'carousel-bg-' + artboard.id}
                  activeLocale={project.activeContentLocale}
                  nodeRefs={nodeRefs}
                  {...layerHandlers}
                />
              </Group>
            ))}
            <CarouselGuides artboard={artboard} />
            <Transformer
              ref={transformerRef}
              rotateEnabled
              ignoreStroke
              useSingleNodeRotation
              rotateAnchorOffset={TOUCH_ROTATE_OFFSET / scale}
              anchorSize={TOUCH_ANCHOR / scale}
              anchorCornerRadius={TOUCH_ANCHOR_RADIUS / scale}
              anchorStrokeWidth={TOUCH_ANCHOR_STROKE / scale}
              anchorStroke="#007AFF"
              anchorFill="#FFFFFF"
              borderStroke="#007AFF"
              borderStrokeWidth={1.5 / scale}
              boundBoxFunc={(oldBox, next) =>
                next.width < 12 || next.height < 12 ? oldBox : next
              }
            />
            {/* A lone line/arrow gets two finger-sized endpoint handles instead
                of a transform box — drag one to rotate and lengthen at once. */}
            {handleEnds &&
              (['a', 'b'] as const).map((which) => {
                const point = handleEnds[which];
                return (
                  <Circle
                    key={which}
                    x={point.x}
                    y={point.y}
                    radius={ENDPOINT_RADIUS / scale}
                    fill="#FFFFFF"
                    stroke="#007AFF"
                    strokeWidth={ENDPOINT_STROKE / scale}
                    draggable
                    hitStrokeWidth={ENDPOINT_RADIUS / scale}
                    onDragStart={() => onEndpointDragStart(which)}
                    onDragMove={onEndpointDragMove}
                    onDragEnd={onEndpointDragEnd}
                  />
                );
              })}
            <BrushDraft stroke={stroke} defaults={brushDefaults} />
            <GuideLines
              width={artboard.width}
              height={artboard.height}
              scale={scale}
              listening={false}
            />
          </Layer>
        </Stage>
      )}
      {hint && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <span className="glass glass-strong rounded-full border border-[var(--calqo-divider)] px-4 py-1.5 text-[12.5px] font-medium text-[var(--calqo-accent)] shadow-[0_8px_24px_rgba(0,0,0,0.22)]">
            {hint}
          </span>
        </div>
      )}
    </div>
  );
}
