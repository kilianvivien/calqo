import { useMcpStore } from '@/lib/state/mcpStore';
import { CarouselGuides } from '@/editor/canvas/CarouselGuides';
import { carouselView } from '@/editor/carousel';
import { PathOverlay } from './PathOverlay';
import { MaskOverlay } from './MaskOverlay';
import { MotionPathOverlay } from './MotionPathOverlay';
import { resolveMasks } from '@/editor/canvas/layerMask';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Arrow, Group, Image as KonvaImage, Layer, Line, Rect, Stage, Transformer } from 'react-konva';
import type Konva from 'konva';
import { useTranslation } from 'react-i18next';
import {
  addImportedAssetLayer,
  addLayerToActiveArtboard,
  commitListInlineEdit,
  createArrowLayer,
  createFreehandLayer,
  createListLayer,
  createPolygonShapeLayer,
  createShapeLayer,
  createTextLayer,
  deleteSelectedLayers,
  BRUSH_STYLES,
  duplicateSelectedLayers,
  groupLayersInArtboard,
  groupSelectedLayers,
  importSvgFile,
  polygonPoints,
  setLayerMotionKeyframe,
  type PolygonPreset,
  ungroupSelected,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';
import { findLayerInArtboard, flattenLayers, isGroupLayer } from '@/editor/utils/layers';
import { markerGlyphWidth } from '@/editor/i18n-content/translationPipeline';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  ListLayer,
  TextLayer,
} from '@/lib/schema';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import {
  animationPlaybackStore,
  useAnimationPlaybackStore,
} from '@/lib/state/animationPlaybackStore';
import { useAnimationPlayback } from '@/editor/animation/useAnimationPlayback';
import {
  isEditableMotion,
  motionPoseFromWrapperMatrix,
} from '@/editor/animation/keyframes';
import {
  applyWrapperOverride,
  resetWrapper,
} from '@/editor/animation/wrapperNode';
import {
  isEditableKeyboardTarget,
  isKeyboardEventInsideModal,
} from '@/app/keyboardGuards';
import { cn } from '@/lib/utils/cn';
import {
  createWheelClassifier,
  wheelZoomFactor,
  zoomAround,
  type Point,
  type Viewport,
} from './viewport';
import { appWindow } from '@/lib/adapters';
import { createViewportCamera } from './viewportCamera';
import { useCoarsePointer } from '@/lib/hooks/useResponsiveMode';
import { saveImageAsset } from '@/lib/utils/imageAsset';
import { isSvgFile } from '@/lib/utils/svg';
import { TextEditOverlay } from './TextEditOverlay';
import { LayerRenderer, type NodeRegistry } from './LayerRenderer';
import { ArtboardBackground } from './ArtboardBackground';
import { CanvasContextMenu } from './CanvasContextMenu';
import { registerStageSampler } from './stageSampler';
import { useAssetImage } from './useAssetImage';
import { useCanvasFontsReady } from './canvasFonts';
import { computeSnap, SNAP_DISTANCE } from './snapping';
import {
  appendPressure,
  brushProfileWidths,
  pressureOutlinePoints,
  pressuresToWidths,
  type PressureTrace,
} from './freehandGeometry';
import {
  clampCropView,
  initCropView,
  resizeCropFrame,
  viewToCropRect,
  zoomCropView,
  type CropFrame,
  type CropHandle,
  type CropView,
} from './cropGeometry';

interface CalqoStageProps {
  project: CalqoProject;
  artboard: CalqoArtboard;
}

interface StageSize {
  width: number;
  height: number;
}

type DraftShape = {
  shape: ShapeTool;
  start: { x: number; y: number };
  current: { x: number; y: number };
};

/** Live rubber-band rectangle for the marquee selection tool (artboard coords). */
type Marquee = {
  start: { x: number; y: number };
  current: { x: number; y: number };
};

/** Where the canvas context menu is anchored (container-relative pixels). */
type ContextMenuState = { x: number; y: number };

interface MotionTransformEdit {
  layerId: string;
  timeMs: number;
  baseTransform: Konva.Transform;
  baseOpacity: number;
  baseAttrs: {
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    rotation: number;
    skewX: number;
    skewY: number;
    offsetX: number;
    offsetY: number;
    opacity: number;
  };
}

type ShapeTool = 'rect' | 'ellipse' | 'line' | 'arrow' | PolygonPreset;

const TRANSFORMER_ANCHOR_SIZE = 5;
/** Finger-sized transform anchor for coarse pointers (iPad / touch screens). */
const TRANSFORMER_ANCHOR_SIZE_TOUCH = 11;
/** On-screen size (px, pre-zoom) of a crop reframe handle. */
const CROP_HANDLE_SIZE = 12;
/** Finger-sized crop reframe handle for coarse pointers. */
const CROP_HANDLE_SIZE_TOUCH = 22;
/** Long-press (ms) on the canvas opens the context menu — touch has no
 * right-click. Movement beyond the tolerance means a drag, not a hold. */
const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_TOLERANCE = 12;
/** Two taps closer than this (time, distance) are a double tap. */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_DISTANCE = 24;
/** Pointer travel below which a hand-tool press is a tap, not a drag. */
const TAP_SLOP = 4;

/** WebKit's trackpad pinch event (Safari and the macOS app). Chromium reports
 * the same gesture as a wheel event with `ctrlKey`. */
type WebKitGestureEvent = UIEvent & {
  scale: number;
  clientX: number;
  clientY: number;
};

function touchDistance(a: Touch, b: Touch): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
/** CSS cursor for each crop reframe handle, by compass direction. */
const CROP_HANDLE_CURSOR: Record<CropHandle, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
};
/** The eight handle anchor points of a crop frame, in artboard coordinates. */
function cropHandleAnchors(frame: CropFrame): [CropHandle, number, number][] {
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  const right = frame.x + frame.w;
  const bottom = frame.y + frame.h;
  return [
    ['nw', frame.x, frame.y],
    ['n', cx, frame.y],
    ['ne', right, frame.y],
    ['e', right, cy],
    ['se', right, bottom],
    ['s', cx, bottom],
    ['sw', frame.x, bottom],
    ['w', frame.x, cy],
  ];
}
const SHAPE_TOOLS = new Set<string>([
  'rect',
  'ellipse',
  'line',
  'arrow',
  'triangle',
  'diamond',
  'badge',
  'star',
]);

function previewPolygonPoints(shape: PolygonPreset, w: number, h: number): number[] {
  return polygonPoints(shape, Math.max(1, w), Math.max(1, h));
}

function channelToHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

/** Whether a single line-like shape (line/arrow) is the only selection. Their
 * Konva bounding box is paper-thin, so the transformer needs extra padding and
 * a longer rotate handle to be grabbable. */
function isLineLikeSelection(layers: CalqoLayer[]): boolean {
  if (layers.length !== 1) return false;
  const only = layers[0];
  return only.type === 'shape' && (only.shape === 'line' || only.shape === 'arrow');
}

function clampPoint(point: { x: number; y: number }, artboard: CalqoArtboard) {
  return {
    x: Math.min(artboard.width, Math.max(0, point.x)),
    y: Math.min(artboard.height, Math.max(0, point.y)),
  };
}

export function CalqoStage({ project, artboard }: CalqoStageProps) {
  const fontsReady = useCanvasFontsReady(artboard);
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nodeRefs = useRef<NodeRegistry>(new Map());
  // Transient per-layer wrapper groups that carry animation transforms (§4.2).
  // Base nodes in `nodeRefs` keep document geometry; playback only ever touches
  // these wrappers, so selection/transform always read document coordinates.
  const wrapperRefs = useRef<Map<string, Konva.Group>>(new Map());
  const motionTransformEdit = useRef<MotionTransformEdit | null>(null);
  const [size, setSize] = useState<StageSize>({ width: 1, height: 1 });
  const [pendingAssetPoint, setPendingAssetPoint] = useState({ x: 96, y: 96 });
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [draftShape, setDraftShape] = useState<DraftShape | null>(null);
  // Marquee selection: a rubber-band box that selects intersecting layers.
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  // Right-click context menu (group / ungroup / duplicate / delete).
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  // Pen tool: a growing list of committed vertices plus a live cursor point.
  // Brush tool: the in-progress freehand path (null when not drawing).
  const [drawPoints, setDrawPoints] = useState<number[] | null>(null);
  // Pressure samples for the stroke above (Apple Pencil / stylus force).
  const drawPressures = useRef<PressureTrace | null>(null);
  // Brush session: the strokes drawn since the brush tool was picked up. The
  // tool stays active across pen lifts (so a stylus can write word by word) and
  // the session's strokes merge into one "Drawing" group when it ends.
  const brushSession = useRef<{
    projectId: string;
    artboardId: string;
    layerIds: string[];
  } | null>(null);
  // Colour-sampling mode (eyedropper fallback): a click reads a stage pixel.
  const [sampling, setSampling] = useState(false);
  const samplerCbRef = useRef<((hex: string | null) => void) | null>(null);
  // Two-finger pinch in progress: the content layer stops listening so a pinch
  // never doubles as a layer drag.
  const [pinching, setPinching] = useState(false);
  // Armed long-press (touch): fires the context menu if the finger stays put.
  const longPress = useRef<{ timer: number; x: number; y: number } | null>(null);
  // Hand navigation: the hand tool, Space held over any tool, or a middle-button
  // drag. `panning` is true only while the canvas is being dragged.
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const panDrag = useRef<{
    id: number;
    x: number;
    y: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const pointerPressed = useRef(false);
  const coarsePointer = useCoarsePointer();
  const stageWidth = size.width;
  const stageHeight = size.height;

  const { t } = useTranslation('editor');
  const activeTool = useUiStore((s) => s.activeTool);
  const editingPathId = useUiStore((s) => s.editingPathId);
  const pathLayer = artboard.layers.find((l) => l.id === editingPathId);
  const editingPath =
    pathLayer?.type === 'shape' &&
    pathLayer.shape === 'path' &&
    !pathLayer.locked
      ? pathLayer
      : undefined;
  const pathMode = activeTool === 'pen';
  const chatEditing = useMcpStore(
    (s) => s.chatEdit?.projectId === project.id && s.chatEdit.boardId === artboard.id,
  );
  const zoom = useUiStore((s) => s.zoom);
  const pan = useUiStore((s) => s.pan);
  const snapEnabled = useUiStore((s) => s.snapEnabled);
  const guides = useUiStore((s) => s.guides);
  const shapeDefaults = useUiStore((s) => s.shapeDefaults);
  const fitRequest = useUiStore((s) => s.fitRequest);
  const setGuides = useUiStore((s) => s.setGuides);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const selectedLayerIds = useSelectionStore((s) => s.selectedLayerIds);
  const selectOne = useSelectionStore((s) => s.selectOne);
  const setSelection = useSelectionStore((s) => s.setSelection);
  const toggleSelection = useSelectionStore((s) => s.toggleSelection);
  const clearSelection = useSelectionStore((s) => s.clearSelection);
  const setActiveArtboard = useSelectionStore((s) => s.setActiveArtboard);
  const croppingLayerId = useUiStore((s) => s.croppingLayerId);
  const setCroppingLayerId = useUiStore((s) => s.setCroppingLayerId);
  // Animate mode drives the transient wrapper nodes below; Design mode leaves
  // them at identity so static editing is untouched.
  const animateMode = useWorkspaceStore(
    (s) => (s.modeByProject[project.id] ?? 'design') === 'animate',
  );
  const stopPlayback = useAnimationPlaybackStore((s) => s.stopAndReset);
  const playbackStatus = useAnimationPlaybackStore((s) => s.status);

  useAnimationPlayback({
    project,
    artboard,
    enabled: animateMode,
    nodeRefs,
    wrapperRefs,
    stageRef,
  });

  /** Any geometry edit during playback pauses & resets wrappers so handlers
   * read base geometry (§6.2). No-op when nothing is playing. */
  const haltPlaybackForEdit = () => {
    if (playbackStatus !== 'idle') stopPlayback();
  };

  /** Flatten the currently evaluated wrapper into the base node for the length
   * of one pointer gesture. This lets the normal Konva transformer edit the
   * visible pose while document geometry remains untouched. */
  const beginMotionTransformEdit = (
    layer: CalqoLayer,
    node: Konva.Node,
  ): boolean => {
    const sceneDuration = artboard.timing?.duration ?? 5000;
    if (!animateMode || !isEditableMotion(layer.animation, sceneDuration)) {
      return false;
    }
    if (motionTransformEdit.current?.layerId === layer.id) return true;
    const wrapper = wrapperRefs.current.get(layer.id);
    if (!wrapper) return false;

    animationPlaybackStore.getState().pause();
    const baseTransform = node.getTransform().copy();
    const flattened = wrapper
      .getTransform()
      .copy()
      .multiply(baseTransform.copy())
      .decompose();
    const baseOpacity = node.opacity();
    const baseAttrs = {
      x: node.x(),
      y: node.y(),
      scaleX: node.scaleX(),
      scaleY: node.scaleY(),
      rotation: node.rotation(),
      skewX: node.skewX(),
      skewY: node.skewY(),
      offsetX: node.offsetX(),
      offsetY: node.offsetY(),
      opacity: baseOpacity,
    };
    const timeMs = animationPlaybackStore.getState().timeMs;
    const flattenedOpacity = baseOpacity * wrapper.opacity();
    resetWrapper(wrapper);
    node.setAttrs({
      ...flattened,
      offsetX: 0,
      offsetY: 0,
      opacity: flattenedOpacity,
    });
    motionTransformEdit.current = {
      layerId: layer.id,
      timeMs,
      baseTransform,
      baseOpacity,
      baseAttrs,
    };
    node.getLayer()?.batchDraw();
    return true;
  };

  /** Convert the edited node matrix back into Calqo's centre-pivot wrapper
   * pose, restore the base node, and commit one undoable keyframe edit. */
  const commitMotionTransformEdit = (
    layer: CalqoLayer,
    node: Konva.Node,
  ): boolean => {
    const edit = motionTransformEdit.current;
    if (!edit || edit.layerId !== layer.id) return false;
    motionTransformEdit.current = null;

    const wrapper = wrapperRefs.current.get(layer.id);
    if (!wrapper) return false;
    const relative = node
      .getTransform()
      .copy()
      .multiply(edit.baseTransform.copy().invert());
    const matrix = relative.getMatrix();
    const decomposed = relative.decompose();
    const pose = motionPoseFromWrapperMatrix(
      matrix as [number, number, number, number, number, number],
      decomposed,
      { x: layer.x, y: layer.y, w: layer.w, h: layer.h },
      edit.baseOpacity > 0 ? node.opacity() / edit.baseOpacity : 1,
    );

    node.setAttrs(edit.baseAttrs);
    setLayerMotionKeyframe(project.id, layer.id, edit.timeMs, pose);
    applyWrapperOverride(
      wrapper,
      { ...pose, wipeProgress: 1, blur: 0 },
      { x: layer.x, y: layer.y, w: layer.w, h: layer.h },
    );
    node.getLayer()?.batchDraw();
    return true;
  };

  // Interactive image crop: the targeted image layer, its source bitmap, and the
  // live view (image position/scale behind the fixed crop frame).
  const croppingLayer = useMemo(() => {
    if (!croppingLayerId) return null;
    const found = findLayerInArtboard(artboard, croppingLayerId);
    return found && found.type === 'image' ? found : null;
  }, [artboard, croppingLayerId]);
  const { image: cropImage } = useAssetImage(croppingLayer?.assetId ?? null);
  const [cropView, setCropView] = useState<CropView | null>(null);
  // The crop frame is the layer's footprint on the artboard; reframe handles
  // resize it live, so it lives in state (seeded from the layer on entry) rather
  // than being derived. Committing writes the resized frame back as the layer
  // rect along with the image-pixel crop rect.
  const [cropFrame, setCropFrame] = useState<CropFrame | null>(null);
  // Frame captured when a reframe handle drag begins, so each move resolves
  // relative to a stable origin rather than the live (already-moving) frame.
  const cropResizeStart = useRef<CropFrame | null>(null);
  const cropIw = cropImage?.naturalWidth ?? 0;
  const cropIh = cropImage?.naturalHeight ?? 0;

  const artboardX = (stageWidth - artboard.width * zoom) / 2 + pan.x;
  const artboardY = (stageHeight - artboard.height * zoom) / 2 + pan.y;
  const view = useMemo(() => carouselView(project, artboard), [project, artboard]);
  const renderedLayers = useMemo(() => resolveMasks(view.layers), [view.layers]);
  const selectedLayers = useMemo(
    () =>
      selectedLayerIds
        .map((id) => findLayerInArtboard(artboard, id))
        .filter((layer): layer is CalqoLayer => Boolean(layer)),
    [artboard, selectedLayerIds],
  );
  const editingLayer = editingTextId
    ? (findLayerInArtboard(artboard, editingTextId) as TextLayer | ListLayer | null)
    : null;
  // Backstop for the paths that never blur the overlay: a selection made
  // elsewhere (layers panel, shortcut, agent), a deleted layer, or a switch to
  // another artboard. Without this the id survives and edit mode reappears the
  // next time that layer is on screen. Pointer edits still commit first — the
  // canvas mousedown blurs the overlay before the click changes the selection.
  useEffect(() => {
    if (!editingTextId) return;
    if (!editingLayer || !selectedLayerIds.includes(editingTextId)) {
      setEditingTextId(null);
    }
  }, [editingTextId, editingLayer, selectedLayerIds]);
  const lineLikeSelection = useMemo(() => isLineLikeSelection(selectedLayers), [selectedLayers]);
  // Group when ≥2 top-level layers are selected; ungroup when a single group is.
  const topLevelSelectedCount = useMemo(
    () => artboard.layers.filter((layer) => selectedLayerIds.includes(layer.id)).length,
    [artboard.layers, selectedLayerIds],
  );
  const canGroup = topLevelSelectedCount >= 2;
  const canUngroup = selectedLayers.length === 1 && isGroupLayer(selectedLayers[0]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setSize({
        width: Math.max(1, entry.contentRect.width),
        height: Math.max(1, entry.contentRect.height),
      });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Live values for the camera and the imperative gesture handlers, which bind
  // once.
  const pinchState = useRef({
    zoom,
    pan,
    stageWidth,
    stageHeight,
    artW: artboard.width,
    artH: artboard.height,
    croppingLayerId,
    cropView,
    cropFrame,
    cropIw,
    cropIh,
  });
  pinchState.current = {
    zoom,
    pan,
    stageWidth,
    stageHeight,
    artW: artboard.width,
    artH: artboard.height,
    croppingLayerId,
    cropView,
    cropFrame,
    cropIw,
    cropIh,
  };

  const [camera] = useState(() =>
    createViewportCamera(() => {
      const s = pinchState.current;
      return {
        stage: { width: s.stageWidth, height: s.stageHeight },
        artboard: { width: s.artW, height: s.artH },
      };
    }),
  );
  useEffect(() => () => camera.stop(), [camera]);

  useEffect(() => {
    setActiveArtboard(artboard.id);
    camera.fit(false);
  }, [artboard.id, artboard.height, artboard.width, setActiveArtboard, camera]);

  // Resizing the window or a panel reframes a fitted artboard, but never takes
  // away a view the user has zoomed or moved.
  useEffect(() => {
    const { viewFitted, zoom: z, pan: p } = useUiStore.getState();
    if (viewFitted) camera.fit(false);
    else camera.set({ zoom: z, pan: p });
  }, [stageWidth, stageHeight, camera]);

  const handledFit = useRef(fitRequest);
  useEffect(() => {
    if (handledFit.current === fitRequest) return;
    handledFit.current = fitRequest;
    camera.fit(true);
  }, [fitRequest, camera]);

  // Wheel and pinch navigation. Bound natively on the container so it also
  // works above the path, mask and text overlays, and so we can preventDefault
  // (React's wheel and touch listeners are passive).
  //
  // - mouse wheel: zoom at the pointer
  // - trackpad scroll: pan
  // - trackpad pinch, or Cmd/Ctrl + scroll: zoom at the pointer
  // - two fingers on a touch screen: pinch-zoom and pan together
  //
  // One finger stays with Konva for selecting, dragging, and the drawing tools,
  // so the gestures never fight. While cropping, zoom gestures scale the image
  // inside the crop frame instead.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    let gesture: { dist: number; center: Point; view: Viewport } | null = null;
    let cropDist = 0;
    let gestureScale = 1;
    const wheelIntent = createWheelClassifier();

    const localPoint = (clientX: number, clientY: number): Point => {
      const rect = el.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };
    const localCenter = (a: Touch, b: Touch) =>
      localPoint((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
    const isCropping = () => Boolean(pinchState.current.croppingLayerId);
    const zoomCrop = (factor: number) => {
      const s = pinchState.current;
      if (!s.cropView || !s.cropFrame) return;
      setCropView(
        zoomCropView(s.cropView, s.cropFrame, factor, s.cropIw, s.cropIh),
      );
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const intent = wheelIntent(event, performance.now());
      if (isCropping()) {
        zoomCrop(
          intent === 'zoom'
            ? wheelZoomFactor(event)
            : Math.exp(-event.deltaY * 0.004),
        );
        return;
      }
      const modified = event.ctrlKey || event.metaKey;
      if (intent === 'pan' || (event.shiftKey && !modified)) {
        // Shift turns a vertical mouse wheel into horizontal scrolling. macOS
        // already swaps the axes itself.
        const swap = event.shiftKey && event.deltaX === 0;
        camera.panBy(
          -(swap ? event.deltaY : event.deltaX),
          swap ? 0 : -event.deltaY,
        );
        return;
      }
      const anchor = localPoint(event.clientX, event.clientY);
      const factor = wheelZoomFactor(event);
      if (modified) camera.zoomBy(factor, anchor);
      else camera.stepBy(factor, anchor);
    };

    // WebKit trackpad pinch. Touch screens fire these alongside touch events,
    // which own the gesture there.
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gestureScale = 1;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const { scale, clientX, clientY } = event as WebKitGestureEvent;
      if (gesture || !(scale > 0)) return;
      const factor = scale / gestureScale;
      gestureScale = scale;
      if (isCropping()) zoomCrop(factor);
      else camera.zoomBy(factor, localPoint(clientX, clientY));
    };

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      event.preventDefault();
      const [a, b] = [event.touches[0], event.touches[1]];
      const s = pinchState.current;
      camera.stop();
      gesture = {
        dist: touchDistance(a, b),
        center: localCenter(a, b),
        view: { zoom: s.zoom, pan: s.pan },
      };
      cropDist = gesture.dist;
      // A second finger means a gesture, never tool input — drop in-progress
      // drafts and the armed long-press so nothing half-drawn commits.
      if (longPress.current) {
        window.clearTimeout(longPress.current.timer);
        longPress.current = null;
      }
      panDrag.current = null;
      lastTap.current = null;
      setPanning(false);
      setDraftShape(null);
      setMarquee(null);
      setDrawPoints(null);
      setGuides([]);
      setPinching(true);
    };

    const onMove = (event: TouchEvent) => {
      if (!gesture || event.touches.length !== 2) return;
      event.preventDefault();
      const [a, b] = [event.touches[0], event.touches[1]];
      const s = pinchState.current;
      if (isCropping()) {
        const dist = touchDistance(a, b);
        zoomCrop(dist / (cropDist || dist));
        cropDist = dist;
        return;
      }
      // Anchor on the spot under the initial midpoint, then follow the midpoint
      // so a two-finger drag also moves the canvas.
      const c = localCenter(a, b);
      const next = zoomAround(
        gesture.view,
        (gesture.view.zoom * touchDistance(a, b)) / gesture.dist,
        gesture.center,
        { width: s.stageWidth, height: s.stageHeight },
      );
      camera.set({
        zoom: next.zoom,
        pan: {
          x: next.pan.x + c.x - gesture.center.x,
          y: next.pan.y + c.y - gesture.center.y,
        },
      });
    };

    const onEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) {
        gesture = null;
        setPinching(false);
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureStart);
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureStart);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [camera, setGuides]);

  // Trackpad smart zoom (desktop app). The native event carries no page
  // position, so use the last hover point and ignore taps outside the canvas.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    let hover: Point | null = null;
    const onMove = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      hover = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const onLeave = () => {
      hover = null;
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    const dispose = appWindow.onSmartZoom(() => {
      if (hover && !pinchState.current.croppingLayerId) camera.toggleZoom(hover);
    });
    return () => {
      dispose();
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, [camera]);

  // Holding Space borrows the hand from any tool. Animate mode keeps Space for
  // play/pause.
  useEffect(() => {
    if (animateMode || croppingLayerId) return undefined;
    // Space must still press a control reached with Tab, but not the tool button
    // that was just clicked. `:focus-visible` turns on for both once a key goes
    // down, so remember how focus arrived.
    let tabbedTo: EventTarget | null = null;
    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      tabbedTo =
        target instanceof Element && target.matches(':focus-visible')
          ? target
          : null;
    };
    const onDown = (event: KeyboardEvent) => {
      if (
        event.code !== 'Space' ||
        isEditableKeyboardTarget(event.target) ||
        isKeyboardEventInsideModal(event) ||
        (tabbedTo !== null && tabbedTo === event.target)
      ) {
        return;
      }
      event.preventDefault();
      if (!event.repeat && !pointerPressed.current) setSpaceHeld(true);
    };
    const release = () => setSpaceHeld(false);
    const onUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      release();
      // Buttons click on key-up.
      if (
        !isEditableKeyboardTarget(event.target) &&
        !isKeyboardEventInsideModal(event) &&
        tabbedTo !== event.target
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener('focusin', onFocus);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', release);
    return () => {
      release();
      window.removeEventListener('focusin', onFocus);
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', release);
    };
  }, [animateMode, croppingLayerId]);

  const beginPan = (event: ReactPointerEvent<HTMLElement>) => {
    if (panDrag.current || pinching) return;
    const { pointerId: id, clientX: x, clientY: y } = event;
    camera.stop();
    setContextMenu(null);
    panDrag.current = { id, x, y, startX: x, startY: y, moved: false };
    setPanning(true);
  };

  // Follow the pointer one to one, even when it leaves the canvas.
  useEffect(() => {
    if (!panning) return undefined;
    const onMove = (event: PointerEvent) => {
      const drag = panDrag.current;
      if (!drag || drag.id !== event.pointerId) return;
      if (!drag.moved) {
        drag.moved =
          Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >=
          TAP_SLOP;
        if (!drag.moved) return;
      }
      camera.panBy(event.clientX - drag.x, event.clientY - drag.y);
      drag.x = event.clientX;
      drag.y = event.clientY;
    };
    const onUp = (event: PointerEvent) => {
      const drag = panDrag.current;
      if (drag && drag.id !== event.pointerId) return;
      panDrag.current = null;
      setPanning(false);
      const rect = containerRef.current?.getBoundingClientRect();
      if (!drag || drag.moved || event.type === 'pointercancel' || !rect) {
        lastTap.current = null;
        return;
      }
      if (event.button !== 0) return;
      const tap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
      const previous = lastTap.current;
      if (
        previous &&
        tap.time - previous.time < DOUBLE_TAP_MS &&
        Math.hypot(tap.x - previous.x, tap.y - previous.y) < DOUBLE_TAP_DISTANCE
      ) {
        lastTap.current = null;
        camera.toggleZoom({ x: tap.x - rect.left, y: tap.y - rect.top });
      } else {
        lastTap.current = tap;
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [panning, camera]);

  /** Double click or double tap on empty canvas with the select tool. On a
   * layer the same gesture edits text or crops an image. */
  const handleStageDoubleTap = (
    event: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
  ) => {
    const stage = event.target.getStage();
    const pointer = stage?.getPointerPosition();
    if (activeTool !== 'select' || croppingLayerId || sampling) return;
    if (event.target !== stage || !pointer) return;
    if ('button' in event.evt && event.evt.button !== 0) return;
    camera.toggleZoom(pointer);
  };

  // Only the select tool picks, drags and transforms layers; every other tool
  // sees through them. The crop editor draws its own handles in the same Konva
  // layer, so it stays interactive too.
  const layersInteractive = activeTool === 'select' || Boolean(croppingLayerId);
  const handActive = activeTool === 'pan' || spaceHeld || panning;

  // Drawing tools also drop the selection outline (layer hit areas would
  // otherwise swallow strokes started on top of them, and the transformer must
  // not cover freshly committed strokes).
  const drawingToolActive =
    activeTool === 'brush' || activeTool === 'pen' || SHAPE_TOOLS.has(activeTool);

  useEffect(() => {
    const transformer = transformerRef.current;
    if (!transformer) return;
    // No transform handles while cropping, drawing, or playing an animation —
    // the crop editor / drawing tool owns interaction, and during playback the
    // base nodes ride inside animated wrappers (§6.2), so handles are hidden
    // until playback stops and wrappers reset to identity.
    const nodes = croppingLayerId || drawingToolActive || playbackStatus === 'playing'
      ? []
      : selectedLayers
          .filter((layer) => !layer.locked && layer.visible)
          .map((layer) => nodeRefs.current.get(layer.id))
          .filter((node): node is Konva.Node => Boolean(node));
    transformer.nodes(nodes);
    transformer.forceUpdate();
    transformer.getLayer()?.batchDraw();
    console.debug('[Calqo transformer state]', JSON.stringify({
      mode: animateMode ? 'animate' : 'design',
      nodes: transformer.nodes().map((node) => node.id()),
      box: transformer.getClientRect(),
      children: transformer.getChildren().map((node) => ({
        name: node.name(),
        visible: node.visible(),
        opacity: node.opacity(),
        x: node.x(),
        y: node.y(),
      })),
    }));
  }, [
    selectedLayers,
    croppingLayerId,
    drawingToolActive,
    playbackStatus,
    animateMode,
  ]);

  // Seed the crop frame and view when entering crop mode (or when the bitmap
  // loads): the frame starts as the layer's current rect.
  useEffect(() => {
    if (!croppingLayerId || !cropImage || !croppingLayer) {
      setCropView(null);
      setCropFrame(null);
      return;
    }
    const frame: CropFrame = {
      x: croppingLayer.x,
      y: croppingLayer.y,
      w: croppingLayer.w,
      h: croppingLayer.h,
    };
    setCropFrame(frame);
    setCropView(initCropView(cropIw, cropIh, frame, croppingLayer.crop));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [croppingLayerId, cropImage]);

  const commitCrop = () => {
    if (croppingLayer && cropView && cropFrame) {
      const crop = viewToCropRect(cropView, cropFrame, cropIw, cropIh);
      // The reframed crop frame becomes the layer's new footprint.
      updateLayerInActiveArtboard(project.id, croppingLayer.id, {
        crop,
        x: cropFrame.x,
        y: cropFrame.y,
        w: cropFrame.w,
        h: cropFrame.h,
      });
    }
    setCroppingLayerId(null);
  };
  const cancelCrop = () => setCroppingLayerId(null);

  useEffect(() => {
    if (!croppingLayerId) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitCrop();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        cancelCrop();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [croppingLayerId, cropView, cropImage]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.key !== 'Enter') return;
      const only = selectedLayers.length === 1 ? selectedLayers[0] : null;
      if ((only?.type === 'text' || only?.type === 'list') && !only.locked) {
        event.preventDefault();
        setEditingTextId(only.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedLayers]);

  // Brush drafts are tool-scoped; drop them when switching tools. Leaving
  // the brush also ends its stroke session, merging the strokes into one
  // drawing.
  useEffect(() => {
    if (activeTool !== 'brush') {
      setDrawPoints(null);
      finalizeBrushSession();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool]);

  // A session left open when the editor unmounts (tab close, project switch)
  // still merges — the ref carries its own project/artboard ids.
  useEffect(() => {
    return () => finalizeBrushSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Brush: Enter or Escape ends the drawing session and returns to select.
  useEffect(() => {
    if (activeTool !== 'brush') return undefined;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable) {
        return;
      }
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        setActiveTool('select');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTool]);

  // Expose a colour sampler so the inspector's eyedropper works in every
  // browser (Safari/WebKit ships no native EyeDropper). Begin arms a one-shot
  // sampling click; the resolver is invoked from handleStagePointerDown.
  useEffect(() => {
    registerStageSampler({
      begin: (onPick) => {
        samplerCbRef.current = onPick;
        setSampling(true);
      },
    });
    return () => registerStageSampler(null);
  }, []);

  useEffect(() => {
    if (!sampling) return undefined;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      samplerCbRef.current?.(null);
      samplerCbRef.current = null;
      setSampling(false);
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [sampling]);

  const sampleStageColor = () => {
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    const callback = samplerCbRef.current;
    samplerCbRef.current = null;
    setSampling(false);
    if (!stage || !pointer || !callback) {
      callback?.(null);
      return;
    }
    try {
      const sampled = stage.toCanvas({
        x: pointer.x,
        y: pointer.y,
        width: 1,
        height: 1,
        pixelRatio: 1,
      });
      const data = sampled.getContext('2d')?.getImageData(0, 0, 1, 1).data;
      if (!data) {
        callback(null);
        return;
      }
      callback(`#${channelToHex(data[0])}${channelToHex(data[1])}${channelToHex(data[2])}`.toUpperCase());
    } catch {
      // Tainted canvas (cross-origin asset) — fail gracefully.
      callback(null);
    }
  };

  const toArtboardPoint = () => {
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    if (!pointer) return { x: 0, y: 0 };
    return clampPoint(
      {
        x: (pointer.x - artboardX) / zoom,
        y: (pointer.y - artboardY) / zoom,
      },
      artboard,
    );
  };

  const importFiles = async (files: FileList | File[], point = pendingAssetPoint) => {
    const file = Array.from(files).find(
      (candidate) => isSvgFile(candidate) || ['image/png', 'image/jpeg', 'image/webp'].includes(candidate.type),
    );
    if (!file) return;
    if (isSvgFile(file)) {
      try {
        await importSvgFile(project.id, artboard.id, file, { point });
      } catch {
        useUiStore.getState().setToast(t('svgLibrary.importFailed'));
        return;
      }
    } else {
      const asset = await saveImageAsset(project.id, file);
      addImportedAssetLayer(project.id, asset, point.x, point.y);
    }
    setActiveTool('select');
  };

  const openAssetPicker = (point: { x: number; y: number }) => {
    setPendingAssetPoint(point);
    fileInputRef.current?.click();
  };

  const cancelLongPress = () => {
    if (longPress.current) {
      window.clearTimeout(longPress.current.timer);
      longPress.current = null;
    }
  };

  const handleStagePointerDown = (
    event: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
  ) => {
    const evt = event.evt;
    const isTouch = 'touches' in evt;
    // A second finger is the pinch gesture (handled natively), never tool input.
    if (isTouch && evt.touches.length > 1) return;
    // Touch: arm a long-press to open the context menu (no right-click on iPad).
    if (isTouch && activeTool === 'select' && !croppingLayerId && !sampling) {
      cancelLongPress();
      const touch = evt.touches[0];
      if (touch) {
        const target = event.target === event.target.getStage() ? null : event.target;
        const { clientX, clientY } = touch;
        const timer = window.setTimeout(() => {
          longPress.current = null;
          // A hold that turned into a transform is not a context-menu press.
          if (transformerRef.current?.isTransforming()) return;
          openContextMenuAt(clientX, clientY, target);
        }, LONG_PRESS_MS);
        longPress.current = { timer, x: clientX, y: clientY };
      }
    }
    // A left-click or tap anywhere dismisses an open context menu.
    if (!('button' in evt) || evt.button === 0) setContextMenu(null);
    // While cropping, the crop editor owns all canvas interaction.
    if (croppingLayerId) return;
    // Sampling intercepts every click (including over shapes) before any tool.
    if (sampling) {
      evt.preventDefault();
      sampleStageColor();
      return;
    }
    if (event.target !== event.target.getStage()) return;
    const point = toArtboardPoint();
    if (activeTool === 'marquee') {
      setMarquee({ start: point, current: point });
      return;
    }
    if (
      point.x < 0 ||
      point.y < 0 ||
      point.x > artboard.width ||
      point.y > artboard.height
    ) {
      clearSelection();
      return;
    }
    if (activeTool === 'brush') {
      drawPressures.current = { values: [], real: false };
      appendPressure(drawPressures.current, evt);
      setDrawPoints([point.x, point.y]);
      return;
    }
    if (activeTool === 'text' || activeTool === 'list') {
      // Clicking existing text edits it instead of stacking a new layer on top.
      const existing = textLayerUnderPointer(activeTool);
      if (existing) {
        startTextEdit(existing);
        setActiveTool('select');
        return;
      }
    }
    if (activeTool === 'text') {
      const layer = createTextLayer(project, point.x, point.y);
      addLayerToActiveArtboard(project.id, layer);
      setActiveTool('select');
      return;
    }
    if (activeTool === 'list') {
      const layer = createListLayer(project, point.x, point.y);
      addLayerToActiveArtboard(project.id, layer);
      setActiveTool('select');
      return;
    }
    if (SHAPE_TOOLS.has(activeTool)) {
      setDraftShape({ shape: activeTool as ShapeTool, start: point, current: point });
      return;
    }
    if (activeTool === 'image' || activeTool === 'svg') {
      openAssetPicker(point);
      return;
    }
    clearSelection();
  };

  /** Topmost editable text or list layer under the pointer. Hit testing is by
   * box because layers do not listen while another tool is active. */
  const textLayerUnderPointer = (type: 'text' | 'list') => {
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    if (!stage || !pointer) return null;
    return (
      flattenLayers(artboard.layers)
        .filter((layer) => layer.type === type && !layer.locked && layer.visible)
        .reverse()
        .find((layer) => {
          const box = nodeRefs.current
            .get(layer.id)
            ?.getClientRect({ relativeTo: stage });
          return (
            box &&
            pointer.x >= box.x &&
            pointer.x <= box.x + box.width &&
            pointer.y >= box.y &&
            pointer.y <= box.y + box.height
          );
        }) ?? null
    );
  };

  const startTextEdit = (layer: CalqoLayer) => {
    haltPlaybackForEdit();
    setSelection([layer.id]);
    setEditingTextId(layer.id);
  };

  const selectLayer = (layer: CalqoLayer, additive: boolean) => {
    if (layer.locked) return;
    if (additive) toggleSelection(layer.id);
    else selectOne(layer.id);
  };

  const snapNode = (layer: CalqoLayer, node: Konva.Node) => {
    if (!snapEnabled) return;
    if (selectedLayerIds.length > 1 && selectedLayerIds.includes(layer.id)) {
      setGuides([]);
      return;
    }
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

  const normalizeNode = (layer: CalqoLayer, node: Konva.Node) => {
    const scaleX = node.scaleX();
    const scaleY = node.scaleY();
    const width = Math.max(1, layer.w * scaleX);
    const height = Math.max(1, layer.h * scaleY);
    node.scale({ x: 1, y: 1 });
    if (layer.type === 'group') {
      // Konva scaled the children visually; bake that into their schema coords.
      updateLayerInActiveArtboard(project.id, layer.id, {
        x: node.x(),
        y: node.y(),
        w: width,
        h: height,
        rotation: node.rotation(),
        groupScale: { sx: scaleX, sy: scaleY },
      });
      return;
    }
    // A plain ellipse node is centre-anchored; a sticker-decorated ellipse is
    // wrapped in a top-left-anchored Group, so it falls through to the generic
    // resize below (which rebuilds the decoration at the new size).
    if (layer.type === 'shape' && layer.shape === 'ellipse' && !layer.sticker) {
      updateLayerInActiveArtboard(project.id, layer.id, {
        x: node.x() - width / 2,
        y: node.y() - height / 2,
        w: width,
        h: height,
        rotation: node.rotation(),
      });
      return;
    }
    if (layer.type === 'shape' && layer.points) {
      updateLayerInActiveArtboard(project.id, layer.id, {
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
    updateLayerInActiveArtboard(project.id, layer.id, {
      x: node.x(),
      y: node.y(),
      w: width,
      h: height,
      rotation: node.rotation(),
    });
  };

  const commitDraftShape = () => {
    if (!draftShape) return;
    const { start, current, shape } = draftShape;
    const width = Math.abs(current.x - start.x);
    const height = Math.abs(current.y - start.y);
    const moved = width > 4 || height > 4;

    if (shape === 'arrow') {
      const end = moved ? current : { x: start.x + 220, y: start.y };
      addLayerToActiveArtboard(
        project.id,
        createArrowLayer(start.x, start.y, end.x, end.y, shapeDefaults),
      );
      setDraftShape(null);
      setActiveTool('select');
      return;
    }

    const x = moved ? Math.min(start.x, current.x) : start.x;
    const y = moved ? Math.min(start.y, current.y) : start.y;
    const nextW = moved ? Math.max(1, width) : 220;
    const nextH =
      shape === 'line' ? (moved ? current.y - start.y : 1) : moved ? Math.max(1, height) : 150;
    const layer =
      shape === 'rect' || shape === 'ellipse' || shape === 'line'
        ? createShapeLayer(shape, x, y, nextW, nextH, shapeDefaults)
        : createPolygonShapeLayer(shape, x, y, nextW, Math.max(1, Math.abs(nextH)), shapeDefaults);
    if (shape === 'line') {
      layer.x = start.x;
      layer.y = start.y;
      layer.w = moved ? Math.max(1, Math.abs(current.x - start.x)) : 220;
      layer.h = moved ? current.y - start.y : 1;
      if (layer.type === 'shape') {
        layer.points = [0, 0, current.x - start.x || 220, current.y - start.y || 1];
      }
    }
    addLayerToActiveArtboard(project.id, layer);
    setDraftShape(null);
    setActiveTool('select');
  };

  /** Finalize a marquee drag: select every top-level layer whose box overlaps
   * the swept rectangle. A click without a drag just clears the selection. */
  const commitMarquee = () => {
    if (!marquee) return;
    const x1 = Math.min(marquee.start.x, marquee.current.x);
    const y1 = Math.min(marquee.start.y, marquee.current.y);
    const x2 = Math.max(marquee.start.x, marquee.current.x);
    const y2 = Math.max(marquee.start.y, marquee.current.y);
    setMarquee(null);
    if (x2 - x1 < 3 && y2 - y1 < 3) {
      clearSelection();
      return;
    }
    const hits = artboard.layers.filter(
      (layer) =>
        !layer.locked &&
        layer.visible &&
        layer.x < x2 &&
        layer.x + layer.w > x1 &&
        layer.y < y2 &&
        layer.y + layer.h > y1,
    );
    setSelection(hits.map((layer) => layer.id));
    // Hand over to the select tool so the result can be moved straight away.
    if (hits.length > 0) setActiveTool('select');
  };

  /** Map a Konva node to the id of the top-level artboard layer it belongs to
   * (climbing out of any group), or null if it is the stage background. */
  const topLevelLayerIdFor = (node: Konva.Node | null): string | null => {
    let current: Konva.Node | null = node;
    while (current) {
      const id = typeof current.id === 'function' ? current.id() : undefined;
      if (id && artboard.layers.some((layer) => layer.id === id)) return id;
      current = current.getParent();
    }
    return null;
  };

  /** Open the canvas context menu at a client point, selecting the top-level
   * layer under it first (shared by right-click and touch long-press). */
  const openContextMenuAt = (
    clientX: number,
    clientY: number,
    target: Konva.Node | null,
  ) => {
    const targetId = topLevelLayerIdFor(target);
    if (targetId) {
      if (!selectedLayerIds.includes(targetId)) selectOne(targetId);
    }
    const rect = containerRef.current?.getBoundingClientRect();
    setContextMenu({
      x: clientX - (rect?.left ?? 0),
      y: clientY - (rect?.top ?? 0),
    });
  };

  const handleContextMenu = (event: Konva.KonvaEventObject<PointerEvent>) => {
    event.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    openContextMenuAt(
      event.evt.clientX,
      event.evt.clientY,
      event.target === stage ? null : event.target,
    );
  };

  /** Merge the session's strokes into one "Drawing" group and forget it. Safe
   * to call at any time — a session of zero or one stroke needs no group. The
   * result is selected, taking over from the strokes deselected mid-session. */
  const finalizeBrushSession = () => {
    const session = brushSession.current;
    brushSession.current = null;
    if (!session || session.layerIds.length === 0) return;
    if (session.layerIds.length === 1) {
      selectOne(session.layerIds[0]);
      return;
    }
    groupLayersInArtboard(
      session.projectId,
      session.artboardId,
      session.layerIds,
      'Drawing',
    );
  };

  const commitFreehand = () => {
    if (!drawPoints) return;
    const trace = drawPressures.current;
    drawPressures.current = null;
    const layer = createFreehandLayer(
      drawPoints,
      shapeDefaults,
      trace?.real ? trace.values : undefined,
    );
    setDrawPoints(null);
    if (!layer) return;
    // The brush stays active across pen lifts: strokes accumulate into the
    // running session (one drawing) instead of each lift minting a separate
    // shape and dropping back to the select tool. Escape/Enter or picking
    // another tool ends the session.
    const session = brushSession.current;
    if (
      session &&
      (session.projectId !== project.id || session.artboardId !== artboard.id)
    ) {
      finalizeBrushSession();
    }
    addLayerToActiveArtboard(project.id, layer);
    // Deselect mid-session: with a stroke selected the inspector would show
    // that stroke's controls instead of the brush defaults for the next one.
    // The session's result is selected when it ends (finalizeBrushSession).
    clearSelection();
    const open = brushSession.current;
    if (open) open.layerIds.push(layer.id);
    else {
      brushSession.current = {
        projectId: project.id,
        artboardId: artboard.id,
        layerIds: [layer.id],
      };
    }
  };

  const handleStagePointerMove = (
    event: Konva.KonvaEventObject<MouseEvent | TouchEvent>,
  ) => {
    const evt = event.evt;
    if ('touches' in evt) {
      // Real movement means a drag, not a long-press hold.
      const touch = evt.touches[0];
      const lp = longPress.current;
      if (lp && touch) {
        if (
          Math.hypot(touch.clientX - lp.x, touch.clientY - lp.y) >
          LONG_PRESS_MOVE_TOLERANCE
        ) {
          cancelLongPress();
        }
      }
      // Two-finger moves belong to the native pinch handlers.
      if (evt.touches.length > 1) return;
    }
    if (pinching) return;
    if (marquee) {
      setMarquee({ ...marquee, current: toArtboardPoint() });
      return;
    }
    if (drawPoints) {
      const point = toArtboardPoint();
      if (drawPressures.current) appendPressure(drawPressures.current, evt);
      setDrawPoints([...drawPoints, point.x, point.y]);
      return;
    }
    if (!draftShape) return;
    setDraftShape({ ...draftShape, current: toArtboardPoint() });
  };

  const handleStagePointerUp = () => {
    cancelLongPress();
    if (pinching) return;
    if (marquee) {
      commitMarquee();
      return;
    }
    if (drawPoints) {
      commitFreehand();
      return;
    }
    commitDraftShape();
  };

  return (
    <div
      ref={containerRef}
      aria-busy={!fontsReady}
      className="relative h-full w-full"
      style={{
        // The canvas owns every touch gesture (pinch-zoom, tool drags); without
        // this iOS scrolls/zooms the page instead of driving the editor.
        touchAction: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
        ...(sampling || activeTool === 'marquee' ? { cursor: 'crosshair' } : undefined),
      }}
      onPointerDownCapture={(event) => {
        // Middle-button drags pan with any tool. Cancelling the pointer event
        // also suppresses the mouse events Konva would start a layer drag from.
        if (event.button === 1 && !croppingLayerId) {
          event.preventDefault();
          event.stopPropagation();
          beginPan(event);
          return;
        }
        pointerPressed.current = true;
        const release = () => {
          pointerPressed.current = false;
          window.removeEventListener('pointerup', release);
          window.removeEventListener('pointercancel', release);
        };
        window.addEventListener('pointerup', release);
        window.addEventListener('pointercancel', release);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const rect = containerRef.current?.getBoundingClientRect();
        const point = rect
          ? clampPoint(
              {
                x: (event.clientX - rect.left - artboardX) / zoom,
                y: (event.clientY - rect.top - artboardY) / zoom,
              },
              artboard,
            )
          : pendingAssetPoint;
        void importFiles(event.dataTransfer.files, point);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={activeTool === 'svg' ? '.svg,image/svg+xml' : 'image/png,image/jpeg,image/webp,.svg,image/svg+xml'}
        className="hidden"
        onChange={(event) => {
          if (event.target.files) void importFiles(event.target.files);
          event.currentTarget.value = '';
        }}
      />
      {fontsReady && <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        onMouseDown={handleStagePointerDown}
        onTouchStart={handleStagePointerDown}
        onContextMenu={handleContextMenu}
        onMouseMove={handleStagePointerMove}
        onTouchMove={handleStagePointerMove}
        onMouseUp={handleStagePointerUp}
        onTouchEnd={handleStagePointerUp}
        // Layer/crop drags bubble here; a drag is never a long-press hold.
        onDragStart={cancelLongPress}
        onDblClick={handleStageDoubleTap}
        onDblTap={handleStageDoubleTap}
      >
        <Layer>
          <Rect width={size.width} height={size.height} fill="transparent" listening={false} />
          <Rect
            fill="#FFFFFF" listening={false}
            x={artboardX}
            y={artboardY}
            width={artboard.width * zoom}
            height={artboard.height * zoom}
            shadowColor="rgba(0,0,0,0.24)"
            shadowBlur={34}
            shadowOffsetY={18}
            stroke={chatEditing ? '#ff7635' : 'rgba(0,0,0,0.14)'}
            strokeWidth={chatEditing ? 4 : 1}
          />
        </Layer>
        {/* While pinching, or with any tool but select, the content stops
            listening so the gesture never doubles as a layer drag or transform,
            and strokes and drafts can start on top of existing layers. */}
        <Layer x={artboardX} y={artboardY} scaleX={zoom} scaleY={zoom} clipX={0} clipY={0} clipWidth={artboard.width} clipHeight={artboard.height} listening={!pinching && layersInteractive}>
          {/* Blend modes sample only pixels in the same canvas. */}
          <ArtboardBackground background={view.background} width={artboard.width} height={artboard.height} />
          {renderedLayers.filter((l) => !pathMode || l.id !== editingPath?.id).map((layer) => (
            // Transient animation wrapper (§4.2): identity in Design mode, driven
            // by the evaluator during Animate playback. The base node still
            // registers itself in `nodeRefs`, so selection/transform are
            // unaffected by this extra group.
            <Group
              key={layer.id}
              ref={(node) => {
                if (node) wrapperRefs.current.set(layer.id, node);
                else wrapperRefs.current.delete(layer.id);
              }}
            >
              <LayerRenderer
                layer={layer}
                interactive={layer.id !== 'carousel-bg-' + artboard.id}
                activeLocale={project.activeContentLocale}
                selected={selectedLayerIds.includes(layer.id)}
                nodeRefs={nodeRefs}
                onSelect={selectLayer}
                onDragStart={(layerToUpdate, node) => {
                  if (!beginMotionTransformEdit(layerToUpdate, node)) {
                    haltPlaybackForEdit();
                  }
                }}
                onDragMove={(layerToUpdate, node) => {
                  if (motionTransformEdit.current?.layerId !== layerToUpdate.id) {
                    haltPlaybackForEdit();
                  }
                  snapNode(layerToUpdate, node);
                }}
                onDragEnd={(layerToUpdate, node) => {
                  setGuides([]);
                  if (!commitMotionTransformEdit(layerToUpdate, node)) {
                    normalizeNode(layerToUpdate, node);
                  }
                }}
                onTransformStart={(layerToUpdate, node) => {
                  if (!beginMotionTransformEdit(layerToUpdate, node)) {
                    haltPlaybackForEdit();
                  }
                }}
                onTransformEnd={(layerToUpdate, node) => {
                  if (!commitMotionTransformEdit(layerToUpdate, node)) {
                    haltPlaybackForEdit();
                    normalizeNode(layerToUpdate, node);
                  }
                }}
                onTextEdit={(layerToEdit) => {
                  if (
                    (layerToEdit.type === 'text' || layerToEdit.type === 'list') &&
                    !layerToEdit.locked
                  ) {
                    startTextEdit(layerToEdit);
                  }
                }}
                onImageCrop={(layerToCrop) => {
                  if (layerToCrop.type === 'image' && !layerToCrop.locked) {
                    haltPlaybackForEdit();
                    setSelection([layerToCrop.id]);
                    setCroppingLayerId(layerToCrop.id);
                  }
                }}
              />
            </Group>
          ))}
          <CarouselGuides artboard={artboard} />
          {draftShape && (
            draftShape.shape === 'ellipse' ? (
              <Rect
                x={Math.min(draftShape.start.x, draftShape.current.x)}
                y={Math.min(draftShape.start.y, draftShape.current.y)}
                width={Math.abs(draftShape.current.x - draftShape.start.x)}
                height={Math.abs(draftShape.current.y - draftShape.start.y)}
                stroke="#007AFF"
                dash={[8 / zoom, 5 / zoom]}
                cornerRadius={999}
              />
            ) : draftShape.shape === 'line' ? (
              <Line
                points={[
                  draftShape.start.x,
                  draftShape.start.y,
                  draftShape.current.x,
                  draftShape.current.y,
                ]}
                stroke="#007AFF"
                strokeWidth={2 / zoom}
                lineCap="round"
              />
            ) : draftShape.shape === 'rect' ? (
              <Rect
                x={Math.min(draftShape.start.x, draftShape.current.x)}
                y={Math.min(draftShape.start.y, draftShape.current.y)}
                width={Math.abs(draftShape.current.x - draftShape.start.x)}
                height={Math.abs(draftShape.current.y - draftShape.start.y)}
                stroke="#007AFF"
                dash={[8 / zoom, 5 / zoom]}
              />
            ) : draftShape.shape === 'arrow' ? (
              <Arrow
                points={[
                  draftShape.start.x,
                  draftShape.start.y,
                  draftShape.current.x,
                  draftShape.current.y,
                ]}
                stroke="#007AFF"
                fill="#007AFF"
                strokeWidth={3 / zoom}
                pointerLength={14 / zoom}
                pointerWidth={14 / zoom}
                lineCap="round"
              />
            ) : (
              <Line
                x={Math.min(draftShape.start.x, draftShape.current.x)}
                y={Math.min(draftShape.start.y, draftShape.current.y)}
                points={previewPolygonPoints(
                  draftShape.shape,
                  Math.abs(draftShape.current.x - draftShape.start.x),
                  Math.abs(draftShape.current.y - draftShape.start.y),
                )}
                closed
                stroke="#007AFF"
                strokeWidth={2 / zoom}
                dash={[8 / zoom, 5 / zoom]}
                lineJoin="round"
              />
            )
          )}
          {guides.map((guide) => (
            <Line
              key={`${guide.axis}-${guide.position}`}
              points={
                guide.axis === 'x'
                  ? [guide.position, 0, guide.position, artboard.height]
                  : [0, guide.position, artboard.width, guide.position]
              }
              stroke="#007AFF"
              strokeWidth={1 / zoom}
              dash={[8 / zoom, 5 / zoom]}
            />
          ))}
          {marquee && (
            <Rect
              x={Math.min(marquee.start.x, marquee.current.x)}
              y={Math.min(marquee.start.y, marquee.current.y)}
              width={Math.abs(marquee.current.x - marquee.start.x)}
              height={Math.abs(marquee.current.y - marquee.start.y)}
              fill="rgba(0,122,255,0.10)"
              stroke="#007AFF"
              strokeWidth={1 / zoom}
              dash={[6 / zoom, 4 / zoom]}
              listening={false}
            />
          )}
          {drawPoints &&
            drawPoints.length >= 4 &&
            (() => {
              // Live stroke preview mirrors what commitFreehand will store:
              // same width scale, pressure widths, and brush profile.
              const brush = BRUSH_STYLES[shapeDefaults.brushStyle];
              const baseWidth = shapeDefaults.brushSize * (brush.widthScale ?? 1);
              let widths = drawPressures.current?.real
                ? pressuresToWidths(drawPressures.current.values, baseWidth)
                : null;
              if (brush.profile) {
                widths = brushProfileWidths(
                  brush.profile,
                  drawPoints,
                  widths ?? new Array<number>(drawPoints.length / 2).fill(baseWidth),
                );
              }
              const ribbon =
                widths && brush.style !== 'dashed'
                  ? pressureOutlinePoints(drawPoints, widths)
                  : null;
              return ribbon && ribbon.length >= 6 ? (
                <Line
                  points={ribbon}
                  closed
                  fill={shapeDefaults.stroke}
                  lineJoin="round"
                  opacity={brush.opacity}
                  listening={false}
                />
              ) : (
                <Line
                  points={drawPoints}
                  stroke={shapeDefaults.stroke}
                  strokeWidth={baseWidth}
                  tension={brush.tension}
                  lineCap={brush.cap}
                  lineJoin="round"
                  opacity={brush.opacity}
                  dash={
                    brush.style === 'dashed'
                      ? [baseWidth * 3, baseWidth * 2]
                      : undefined
                  }
                  listening={false}
                />
              );
            })()}
          {croppingLayerId && cropImage && cropView && cropFrame && (
            <>
              <KonvaImage
                image={cropImage}
                x={cropView.x}
                y={cropView.y}
                width={cropIw * cropView.scale}
                height={cropIh * cropView.scale}
                draggable
                onDragMove={(event) => {
                  const node = event.target;
                  const next = clampCropView(
                    { scale: cropView.scale, x: node.x(), y: node.y() },
                    cropIw,
                    cropIh,
                    cropFrame,
                  );
                  node.position({ x: next.x, y: next.y });
                }}
                onDragEnd={(event) => {
                  const node = event.target;
                  setCropView(
                    clampCropView(
                      { scale: cropView.scale, x: node.x(), y: node.y() },
                      cropIw,
                      cropIh,
                      cropFrame,
                    ),
                  );
                }}
              />
              <Rect x={0} y={0} width={artboard.width} height={Math.max(0, cropFrame.y)} fill="rgba(0,0,0,0.55)" listening={false} />
              <Rect
                x={0}
                y={cropFrame.y + cropFrame.h}
                width={artboard.width}
                height={Math.max(0, artboard.height - cropFrame.y - cropFrame.h)}
                fill="rgba(0,0,0,0.55)"
                listening={false}
              />
              <Rect x={0} y={cropFrame.y} width={Math.max(0, cropFrame.x)} height={cropFrame.h} fill="rgba(0,0,0,0.55)" listening={false} />
              <Rect
                x={cropFrame.x + cropFrame.w}
                y={cropFrame.y}
                width={Math.max(0, artboard.width - cropFrame.x - cropFrame.w)}
                height={cropFrame.h}
                fill="rgba(0,0,0,0.55)"
                listening={false}
              />
              {[1, 2].map((i) => (
                <Line
                  key={`v${i}`}
                  points={[cropFrame.x + (cropFrame.w * i) / 3, cropFrame.y, cropFrame.x + (cropFrame.w * i) / 3, cropFrame.y + cropFrame.h]}
                  stroke="rgba(255,255,255,0.4)"
                  strokeWidth={1 / zoom}
                  listening={false}
                />
              ))}
              {[1, 2].map((i) => (
                <Line
                  key={`h${i}`}
                  points={[cropFrame.x, cropFrame.y + (cropFrame.h * i) / 3, cropFrame.x + cropFrame.w, cropFrame.y + (cropFrame.h * i) / 3]}
                  stroke="rgba(255,255,255,0.4)"
                  strokeWidth={1 / zoom}
                  listening={false}
                />
              ))}
              <Rect
                x={cropFrame.x}
                y={cropFrame.y}
                width={cropFrame.w}
                height={cropFrame.h}
                stroke="#FFFFFF"
                strokeWidth={1.5 / zoom}
                listening={false}
              />
              {/* Reframe handles — drag to change the crop frame's format. */}
              {cropHandleAnchors(cropFrame).map(([handle, ax, ay]) => {
                const handleSize =
                  (coarsePointer ? CROP_HANDLE_SIZE_TOUCH : CROP_HANDLE_SIZE) / zoom;
                return (
                  <Rect
                    key={handle}
                    x={ax - handleSize / 2}
                    y={ay - handleSize / 2}
                    width={handleSize}
                    height={handleSize}
                    fill="#FFFFFF"
                    stroke="#007AFF"
                    strokeWidth={1.5 / zoom}
                    cornerRadius={handleSize / 4}
                    draggable
                    onMouseEnter={(event) => {
                      const stage = event.target.getStage();
                      if (stage) stage.container().style.cursor = CROP_HANDLE_CURSOR[handle];
                    }}
                    onMouseLeave={(event) => {
                      const stage = event.target.getStage();
                      if (stage) stage.container().style.cursor = '';
                    }}
                    onDragStart={() => {
                      cropResizeStart.current = cropFrame;
                    }}
                    onDragMove={(event) => {
                      const start = cropResizeStart.current;
                      if (!start || !cropView) return;
                      const [, sx, sy] = cropHandleAnchors(start).find(
                        ([h]) => h === handle,
                      )!;
                      const node = event.target;
                      const dx = node.x() + handleSize / 2 - sx;
                      const dy = node.y() + handleSize / 2 - sy;
                      const next = resizeCropFrame(start, handle, dx, dy, {
                        x: 0,
                        y: 0,
                        w: artboard.width,
                        h: artboard.height,
                      });
                      setCropFrame(next);
                      setCropView(clampCropView(cropView, cropIw, cropIh, next));
                      // Snap the handle back onto the clamped frame so it tracks it.
                      const [, nx, ny] = cropHandleAnchors(next).find(
                        ([h]) => h === handle,
                      )!;
                      node.position({ x: nx - handleSize / 2, y: ny - handleSize / 2 });
                    }}
                    onDragEnd={() => {
                      cropResizeStart.current = null;
                    }}
                  />
                );
              })}
            </>
          )}
          <Transformer
            key={animateMode ? 'animate-transformer' : 'design-transformer'}
            ref={transformerRef}
            // Other tools keep the outline but not handles they cannot use.
            rotateEnabled={layersInteractive}
            resizeEnabled={layersInteractive}
            ignoreStroke
            useSingleNodeRotation
            // Lines/arrows have a near-flat bounding box; pad it and push the
            // rotate handle further out so it can be grabbed like other shapes.
            // Coarse pointers (iPad) get finger-sized anchors and offsets.
            padding={(lineLikeSelection ? (coarsePointer ? 20 : 14) : 0) / zoom}
            rotateAnchorOffset={
              ((lineLikeSelection ? 36 : 24) + (coarsePointer ? 12 : 0)) / zoom
            }
            boundBoxFunc={(oldBox, next) =>
              // Lines/arrows are legitimately thin — never reject their box, or
              // both rotation and resize get blocked. Other shapes keep a floor.
              !lineLikeSelection && (next.width < 8 || next.height < 8) ? oldBox : next
            }
            anchorStroke="#007AFF"
            anchorFill="#FFFFFF"
            anchorSize={
              (coarsePointer
                ? (lineLikeSelection ? 14 : TRANSFORMER_ANCHOR_SIZE_TOUCH)
                : lineLikeSelection
                  ? 8
                  : TRANSFORMER_ANCHOR_SIZE) / zoom
            }
            rotateAnchorCursor="grab"
            borderStroke="#007AFF"
            borderDash={[6 / zoom, 4 / zoom]}
          />
        </Layer>
      </Stage>}
      {pathMode && (
        <PathOverlay
          key={project.id + ':' + artboard.id + ':' + (editingPath?.id ?? '')}
          board={artboard}
          projectId={project.id}
          original={editingPath}
          x={artboardX}
          y={artboardY}
          zoom={zoom}
        />
      )}
      {selectedLayerIds.length === 1 && (
        <MaskOverlay
          projectId={project.id}
          layer={renderedLayers.find((l) => l.id === selectedLayerIds[0])}
          locale={project.activeContentLocale}
          x={artboardX}
          y={artboardY}
          zoom={zoom}
        />
      )}
      {animateMode && selectedLayerIds.length === 1 && !croppingLayerId && (
        <MotionPathOverlay
          projectId={project.id}
          artboard={artboard}
          layer={findLayerInArtboard(artboard, selectedLayerIds[0])}
          x={artboardX}
          y={artboardY}
          zoom={zoom}
        />
      )}
      {handActive && !croppingLayerId && (
        <div
          data-testid="hand-surface"
          className={cn(
            'absolute inset-0 z-10 touch-none',
            panning ? 'cursor-grabbing' : 'cursor-grab',
          )}
          onPointerDown={(event) => {
            if (event.button === 0) beginPan(event);
          }}
          onContextMenu={(event) => event.preventDefault()}
        />
      )}
      {editingLayer && (
        <TextEditOverlay
          initialValue={
            editingLayer.type === 'list'
              ? editingLayer.items
                  .map(
                    (row) =>
                      row.text[project.activeContentLocale] ??
                      Object.values(row.text)[0] ??
                      '',
                  )
                  .join('\n')
              : (editingLayer.text[project.activeContentLocale] ??
                Object.values(editingLayer.text)[0] ??
                '')
          }
          textStyle={editingLayer.style}
          rotation={editingLayer.rotation}
          insetLeft={
            editingLayer.type === 'list'
              ? markerGlyphWidth(editingLayer) + editingLayer.markerGap
              : 0
          }
          node={nodeRefs.current.get(editingLayer.id) ?? null}
          stageScale={zoom}
          stageX={artboardX}
          stageY={artboardY}
          onCommit={(value) => {
            if (editingLayer.type === 'list') {
              commitListInlineEdit(
                project.id,
                editingLayer.id,
                project.activeContentLocale,
                value.split('\n'),
              );
            } else {
              updateLayerInActiveArtboard(project.id, editingLayer.id, {
                text: { [project.activeContentLocale]: value },
              });
            }
            setEditingTextId(null);
          }}
          onCancel={() => setEditingTextId(null)}
        />
      )}
      {croppingLayerId && cropImage && (
        <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full glass px-3 py-2 shadow-[0_8px_28px_rgba(0,0,0,0.22)]">
          <span className="text-[11.5px] text-[var(--calqo-text-2)]">{t('crop.hint')}</span>
          <button
            type="button"
            onClick={cancelCrop}
            className="rounded-full px-3 py-1 text-[12px] text-[var(--calqo-text-2)] transition-colors hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]"
          >
            {t('crop.cancel')}
          </button>
          <button
            type="button"
            onClick={commitCrop}
            className="rounded-full bg-[var(--calqo-accent)] px-3 py-1 text-[12px] font-medium text-[var(--calqo-text-on-accent)] transition-transform active:scale-[0.97]"
          >
            {t('crop.apply')}
          </button>
        </div>
      )}
      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          canGroup={canGroup}
          canUngroup={canUngroup}
          hasSelection={selectedLayers.length > 0}
          onGroup={() => groupSelectedLayers(project.id)}
          onUngroup={() => ungroupSelected(project.id)}
          onDuplicate={() => duplicateSelectedLayers(project.id)}
          onDelete={() => deleteSelectedLayers(project.id)}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
