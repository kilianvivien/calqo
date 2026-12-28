import { addChartFromFile, isTableFile } from '@/editor/commands/chartCommands';
import { isDesignFile } from '@/editor/interchange/accept';
import { BrushDraft } from '@/editor/canvas/BrushDraft';
import { GuideLines } from './GuideLines';
import { StrokeDraft } from './strokeDraft';
import { useMcpStore } from '@/lib/state/mcpStore';
import { CarouselGuides } from '@/editor/canvas/CarouselGuides';
import { LayoutGridOverlay } from '@/editor/canvas/LayoutGridOverlay';
import { PlatformOverlay } from '@/editor/canvas/PlatformOverlay';
import { gridGeometry } from '@/editor/layout/layoutGrid';
import { runsFor } from '@/editor/typography/richText';
import { linkedLayerIds, previewTypography } from '@/editor/typography/typographyStyles';
import { carouselView } from '@/editor/carousel';
import { PathOverlay } from './PathOverlay';
import { MaskOverlay } from './MaskOverlay';
import { IDENTITY_OVERRIDE } from '@/editor/animation/types';
import { layerWrapper } from '@/editor/rendering/livePlayer';
import { MotionPathOverlay } from './MotionPathOverlay';
import { resolveMasks } from '@/editor/canvas/layerMask';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Arrow,
  Group,
  Image as KonvaImage,
  Layer,
  Line,
  Path,
  Rect,
  Stage,
  Transformer,
} from 'react-konva';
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
  groupLayersInArtboard,
  importSvgFile,
  polygonPoints,
  presetPolygonSpec,
  setLayerMotionKeyframe,
  type PolygonPreset,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';
import {
  findLayerInArtboard,
  flattenLayers,
} from '@/editor/utils/layers';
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
  restWrapper,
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
import { appWindow, desktop } from '@/lib/adapters';
import { createViewportCamera } from './viewportCamera';
import { useCoarsePointer } from '@/lib/hooks/useResponsiveMode';
import { saveImageAsset } from '@/lib/utils/imageAsset';
import { isSvgFile } from '@/lib/utils/svg';
import { TextEditOverlay } from './TextEditOverlay';
import {
  LayerRenderer,
  type NodeRegistry,
} from './LayerRenderer';
import { endTextResize, reflowTextBox, textResizePatch } from './liveTextBox';
import { useStableLayerHandlers } from './useStableLayerHandlers';
import {
  ignoreStageWheel,
  installContentSurface,
  LAYER_WRAPPER,
  type ContentSurface,
} from './contentSurface';
import { ArtboardBackground } from './ArtboardBackground';
import { CanvasContextMenu } from './CanvasContextMenu';
import { registerStageSampler } from './stageSampler';
import { registerStagePoint } from './stagePoint';
import { useAssetImage } from './useAssetImage';
import { useCanvasFontsReady } from './canvasFonts';
import { computeSnap, SNAP_DISTANCE } from './snapping';
import {
  trackpadIntent,
  turnedAngle,
  type TrackpadIntent,
} from './trackpadRotate';
import { polygonAspect } from '@/editor/utils/shapeParams';
import { TiltHandle } from './TiltHandle';
import { ShapeHandlesOverlay } from './ShapeHandlesOverlay';
import {
  applyMarquee,
  clickTarget,
  cycleTarget,
  marqueeHits,
  marqueeModifiers,
  type MarqueeMode,
  type MarqueeOp,
} from './selectionHits';
import type { LayerClickInfo } from './LayerRenderer';
import {
  draftMeasure,
  isLinearShape,
  resolveDraft,
  type DraftModifiers,
} from './shapeDraft';
import {
  appendPressure,
  stabilizeStroke,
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
  /** Press point. */
  anchor: { x: number; y: number };
  /** Raw pointer position, kept so modifier changes can re-resolve. */
  pointer: { x: number; y: number };
  mods: DraftModifiers;
  /** Resolved geometry (after snapping, Shift and Alt). */
  start: { x: number; y: number };
  current: { x: number; y: number };
};

/** Live rubber-band rectangle for the marquee selection tool (artboard coords). */
/** Screen px two clicks may be apart and still count as a double click. */
const DOUBLE_CLICK_SLOP = 8;

type Marquee = {
  start: { x: number; y: number };
  current: { x: number; y: number };
  /** Shift adds, Alt removes; ⌘/Ctrl only picks fully enclosed layers. */
  op: MarqueeOp;
  mode: MarqueeMode;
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
  /** Degrees since the start, clockwise. */
  rotation: number;
  clientX: number;
  clientY: number;
};

interface TrackpadTurn {
  /** Whether a turn would rotate something. */
  ready: () => boolean;
  begin: () => boolean;
  turn: (degrees: number) => void;
  end: () => void;
}
const IDLE_TURN: TrackpadTurn = {
  ready: () => false,
  begin: () => false,
  turn: () => {},
  end: () => {},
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

function previewPolygonPoints(
  shape: PolygonPreset,
  w: number,
  h: number,
): number[] {
  return polygonPoints(shape, Math.max(1, w), Math.max(1, h));
}

function channelToHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

/** Whether a single line-like shape (line/arrow) is the only selection. Their
 * Konva bounding box is paper-thin, so the transformer needs extra padding and
 * a longer rotate handle to be grabbable. */
function isLineLikeSelection(layers: CalqoLayer[]): boolean {
  if (layers.length !== 1) return false;
  const only = layers[0];
  return (
    only.type === 'shape' && (only.shape === 'line' || only.shape === 'arrow')
  );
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
  const contentLayerRef = useRef<Konva.Layer>(null);
  const contentSurface = useRef<ContentSurface | null>(null);
  const attachContentLayer = useCallback((node: Konva.Layer | null) => {
    contentSurface.current?.uninstall();
    contentLayerRef.current = node;
    contentSurface.current = node && installContentSurface(node);
  }, []);
  /** Positions of the nodes in an in-flight move, so Escape can put them back. */
  const moveOrigins = useRef<
    Map<string, { node: Konva.Node; x: number; y: number }>
  >(new Map());
  const moveCancelled = useRef(false);
  /** The last two stage presses (screen px), to vet Konva's double clicks. */
  const recentPresses = useRef<{ x: number; y: number }[]>([]);
  const lastMarqueeDragged = useRef(false);
  // Right-click context menu (group / ungroup / duplicate / delete).
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  // Pen tool: a growing list of committed vertices plus a live cursor point.
  // Brush tool: the in-progress freehand path (null when not drawing).
  const [stroke] = useState(() => new StrokeDraft());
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
  const longPress = useRef<{ timer: number; x: number; y: number } | null>(
    null,
  );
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
    (s) =>
      s.chatEdit?.projectId === project.id &&
      s.chatEdit.boardId === artboard.id,
  );
  const zoom = useUiStore((s) => s.zoom);
  const pan = useUiStore((s) => s.pan);
  // Thin lines get a hit area sized for the zoom. Following every zoom frame
  // would re-render each shape, so wait until the zoom settles.
  const [hitZoom, setHitZoom] = useState(zoom);
  useEffect(() => {
    const timer = window.setTimeout(() => setHitZoom(zoom), 120);
    return () => window.clearTimeout(timer);
  }, [zoom]);
  const snapEnabled = useUiStore((s) => s.snapEnabled);
  const shapeDefaults = useUiStore((s) => s.shapeDefaults);
  const booleanPreview = useUiStore((s) => s.booleanPreview);
  const fitRequest = useUiStore((s) => s.fitRequest);
  const setGuides = useUiStore((s) => s.setGuides);
  const setActiveTool = useUiStore((s) => s.setActiveTool);
  const selectedLayerIds = useSelectionStore((s) => s.selectedLayerIds);
  const selectOne = useSelectionStore((s) => s.selectOne);
  const setSelection = useSelectionStore((s) => s.setSelection);
  const toggleSelection = useSelectionStore((s) => s.toggleSelection);
  const clearSelection = useSelectionStore((s) => s.clearSelection);
  const hoveredLayerId = useSelectionStore((s) => s.hoveredLayerId);
  const setHoveredLayer = useSelectionStore((s) => s.setHoveredLayer);
  const setActiveArtboard = useSelectionStore((s) => s.setActiveArtboard);
  const croppingLayerId = useUiStore((s) => s.croppingLayerId);
  const setCroppingLayerId = useUiStore((s) => s.setCroppingLayerId);
  // Animate mode drives the transient wrapper nodes below; Design mode leaves
  // them at identity so static editing is untouched.
  const animateMode = useWorkspaceStore(
    (s) => (s.modeByProject[project.id] ?? 'design') === 'animate',
  );
  useEffect(() => {
    if (stageRef.current) ignoreStageWheel(stageRef.current);
  }, [fontsReady]);
  // Playback moves the wrappers without React, so nothing can be reused.
  useEffect(() => {
    contentSurface.current?.setEnabled(!animateMode);
  }, [animateMode, fontsReady]);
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
    const wrapper = layerWrapper(
      layer.id,
      wrapperRefs.current,
      nodeRefs.current,
    );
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

    const wrapper = layerWrapper(
      layer.id,
      wrapperRefs.current,
      nodeRefs.current,
    );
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
      { ...IDENTITY_OVERRIDE, ...pose },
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
  const view = useMemo(
    () => carouselView(project, artboard),
    [project, artboard],
  );
  const typographyPreview = useUiStore((s) => s.typographyPreview);
  const documentPreview = useUiStore((s) => s.documentPreview);
  const previewView = useMemo(() => {
    if (documentPreview?.projectId !== project.id) return view;
    const board = documentPreview.project.artboards.find((a) => a.id === artboard.id);
    return board ? carouselView(documentPreview.project, board) : view;
  }, [documentPreview, project.id, artboard.id, view]);
  const renderedLayers = useMemo(
    () => resolveMasks(previewTypography(previewView.layers, typographyPreview)),
    [previewView.layers, typographyPreview],
  );
  const gridLines = useMemo(() => {
    const grid = gridGeometry(artboard);
    return grid ? { xs: grid.xs, ys: grid.ys } : undefined;
  }, [artboard]);
  const typographyPreviewIds = useMemo(
    () => [
      ...(typographyPreview ? linkedLayerIds(artboard.layers, typographyPreview.styleId) : []),
      ...(documentPreview?.projectId === project.id ? documentPreview.layerIds : []),
    ],
    [artboard.layers, typographyPreview, documentPreview, project.id],
  );
  const selectedLayers = useMemo(
    () =>
      selectedLayerIds
        .map((id) => findLayerInArtboard(artboard, id))
        .filter((layer): layer is CalqoLayer => Boolean(layer)),
    [artboard, selectedLayerIds],
  );
  const editingLayer = editingTextId
    ? (findLayerInArtboard(artboard, editingTextId) as
        TextLayer | ListLayer | null)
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
  const lineLikeSelection = useMemo(
    () => isLineLikeSelection(selectedLayers),
    [selectedLayers],
  );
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

  // Two-finger rotation, set below once the layer handlers exist.
  const trackpadTurn = useRef<TrackpadTurn>(IDLE_TURN);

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

  // The workspace restores the incoming tab before it renders. Only
  // switching or resizing a board inside the same tab should reset its zoom.
  const lastBoard = useRef<{ project: string; key: string } | null>(null);
  useEffect(() => {
    setActiveArtboard(artboard.id);
    const { viewFitted, zoom, pan } = useUiStore.getState();
    const previous = lastBoard.current;
    const key = JSON.stringify([artboard.id, artboard.width, artboard.height]);
    if (viewFitted || (previous?.project === project.id && previous.key !== key))
      camera.fit(false);
    else camera.set({ zoom, pan });
    lastBoard.current = { project: project.id, key };
  }, [project.id, artboard.id, artboard.height, artboard.width, setActiveArtboard, camera]);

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
    let trackpad: TrackpadIntent | null = null;
    let turnedBefore = 0;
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
      if (event.target instanceof Element && event.target.closest('[data-canvas-menu]')) return;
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

    // WebKit trackpad pinch and turn. Touch screens fire these alongside touch
    // events, which own the gesture there. Turning rotates the selected layer;
    // with nothing to rotate, the whole gesture zooms from the first move.
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      if (trackpad === 'rotate') trackpadTurn.current.end();
      gestureScale = 1;
      trackpad = null;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const { scale, rotation, clientX, clientY } = event as WebKitGestureEvent;
      if (gesture || !(scale > 0)) return;
      if (!trackpad) {
        const canTurn = !isCropping() && trackpadTurn.current.ready();
        trackpad = canTurn ? trackpadIntent(scale, rotation || 0) : 'zoom';
        if (!trackpad) return;
        if (trackpad === 'rotate') {
          // Start from here, so that the layer does not jump by the threshold.
          turnedBefore = rotation;
          if (!trackpadTurn.current.begin()) trackpad = 'zoom';
        }
      }
      if (trackpad === 'rotate') {
        trackpadTurn.current.turn(rotation - turnedBefore);
        return;
      }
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
      stroke.clear();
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
    el.addEventListener('gesturestart', onGestureEnd);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureEnd);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [camera, setGuides, stroke]);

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
      if (hover && !pinchState.current.croppingLayerId)
        camera.toggleZoom(hover);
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
          Math.hypot(
            event.clientX - drag.startX,
            event.clientY - drag.startY,
          ) >= TAP_SLOP;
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
    // Konva pairs any two quick clicks into a double click, wherever they
    // land; a click followed by a selection drag must not zoom.
    const [a, b] = recentPresses.current;
    if (lastMarqueeDragged.current) return;
    if (a && b && Math.hypot(a.x - b.x, a.y - b.y) > DOUBLE_CLICK_SLOP) return;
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
    activeTool === 'brush' ||
    activeTool === 'pen' ||
    SHAPE_TOOLS.has(activeTool);

  useEffect(() => {
    const transformer = transformerRef.current;
    if (!transformer) return;
    // No transform handles while cropping, drawing, or playing an animation —
    // the crop editor / drawing tool owns interaction, and during playback the
    // base nodes ride inside animated wrappers (§6.2), so handles are hidden
    // until playback stops and wrappers reset to identity.
    const nodes =
      croppingLayerId || drawingToolActive || playbackStatus === 'playing'
        ? []
        : selectedLayers
            .filter((layer) => !layer.locked && layer.visible)
            .map((layer) => nodeRefs.current.get(layer.id))
            .filter((node): node is Konva.Node => Boolean(node));
    transformer.nodes(nodes);
    transformer.forceUpdate();
    transformer.getLayer()?.batchDraw();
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
      stroke.clear();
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
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      ) {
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
      callback(
        `#${channelToHex(data[0])}${channelToHex(data[1])}${channelToHex(data[2])}`.toUpperCase(),
      );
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

  const importFiles = async (
    files: FileList | File[],
    point = pendingAssetPoint,
  ) => {
    const design = Array.from(files).find((candidate) =>
      isDesignFile(candidate.name, candidate.type),
    );
    if (design) {
      useUiStore.getState().setToolDialog({ kind: 'place', file: design });
      return;
    }
    const table = Array.from(files).find(({ name }) => isTableFile(name));
    if (table) {
      const bytes = new Uint8Array(await table.arrayBuffer());
      if (addChartFromFile(project.id, bytes, point)) setActiveTool('select');
      return;
    }
    const file = Array.from(files).find(
      (candidate) =>
        isSvgFile(candidate) ||
        ['image/png', 'image/jpeg', 'image/webp'].includes(candidate.type),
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

  /** Artboard point under a window position; files dropped beside the board
   * land on its nearest edge, and drops outside the canvas do nothing. */
  const clientPoint = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (
      !rect ||
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    )
      return null;
    return clampPoint(
      {
        x: (clientX - rect.left - artboardX) / zoom,
        y: (clientY - rect.top - artboardY) / zoom,
      },
      artboard,
    );
  };
  const clientPointRef = useRef(clientPoint);
  clientPointRef.current = clientPoint;
  useEffect(
    () => registerStagePoint((x, y) => clientPointRef.current(x, y)),
    [],
  );

  const openAssetPicker = (point: { x: number; y: number }) => {
    setPendingAssetPoint(point);
    fileInputRef.current?.click();
  };

  useEffect(() => {
    const choose = () => fileInputRef.current?.click();
    window.addEventListener('calqo:choose-image', choose);
    return () => window.removeEventListener('calqo:choose-image', choose);
  }, []);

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
    if ('button' in evt && evt.button !== 0) return;
    const isTouch = 'touches' in evt;
    // A second finger is the pinch gesture (handled natively), never tool input.
    if (isTouch && evt.touches.length > 1) return;
    // Touch: arm a long-press to open the context menu (no right-click on iPad).
    if (isTouch && activeTool === 'select' && !croppingLayerId && !sampling) {
      cancelLongPress();
      const touch = evt.touches[0];
      if (touch) {
        const target =
          event.target === event.target.getStage() ? null : event.target;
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
    const pressAt = event.target.getStage()?.getPointerPosition();
    if (pressAt)
      recentPresses.current = [...recentPresses.current, pressAt].slice(-2);
    lastMarqueeDragged.current = false;
    const point = toArtboardPoint();
    // Dragging from empty canvas with the select tool is a selection drag,
    // never a move (layers drag only from the layer itself).
    if (activeTool === 'marquee' || (activeTool === 'select' && !isTouch)) {
      setMarquee({ start: point, current: point, ...marqueeModifiers(evt) });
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
      stroke.start(point.x, point.y);
      appendPressure(stroke.trace, evt);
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
      setDraftShape({
        shape: activeTool as ShapeTool,
        anchor: point,
        pointer: point,
        mods: { constrain: false, fromCenter: false, snap: snapEnabled },
        start: point,
        current: point,
      });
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
        .filter(
          (layer) => layer.type === type && !layer.locked && layer.visible,
        )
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

  /** Remember where every node of a move started (the dragged one plus the
   * rest of the selection the transformer drags along). */
  const recordMoveOrigins = (node: Konva.Node) => {
    if (moveOrigins.current.size && !moveCancelled.current) return;
    moveOrigins.current.clear();
    moveCancelled.current = false;
    const nodes = [
      node,
      ...selectedLayerIds
        .map((id) => nodeRefs.current.get(id))
        .filter((n): n is Konva.Node => Boolean(n) && n !== node),
    ];
    for (const n of nodes)
      moveOrigins.current.set(n.id(), { node: n, x: n.x(), y: n.y() });
  };

  // Escape cancels the gesture in progress — a marquee or a move — and leaves
  // the project untouched. Capture phase, so the app doesn't also clear the
  // selection.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (marquee) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setMarquee(null);
        return;
      }
      const moving = [...moveOrigins.current.values()].filter((o) =>
        o.node.isDragging(),
      );
      if (!moving.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      moveCancelled.current = true;
      const origins = [...moveOrigins.current.values()];
      moveOrigins.current.clear();
      for (const origin of origins) {
        if (origin.node.isDragging()) origin.node.stopDrag();
        origin.node.position({ x: origin.x, y: origin.y });
      }
      setGuides([]);
      transformerRef.current?.forceUpdate();
      contentLayerRef.current?.batchDraw();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [marquee, setGuides]);

  /** Layer ids from a Konva node outward (deepest first). */
  const layerChainFor = (node: Konva.Node | null): string[] => {
    const ids = new Set(flattenLayers(artboard.layers).map((l) => l.id));
    const chain: string[] = [];
    for (let current = node; current; current = current.getParent()) {
      const id = current.id();
      if (id && ids.has(id)) chain.push(id);
    }
    return chain;
  };

  /** Top-level, unlocked, visible layers under the pointer, topmost first. */
  const layerStackAtPointer = (): string[] => {
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    if (!stage || !pointer) return [];
    const stack: string[] = [];
    for (const shape of [...stage.getAllIntersections(pointer)].reverse()) {
      const id = layerChainFor(shape).at(-1);
      const layer = id ? artboard.layers.find((l) => l.id === id) : undefined;
      if (
        layer &&
        !layer.locked &&
        layer.visible &&
        layer.id !== 'carousel-bg-' + artboard.id &&
        !stack.includes(layer.id)
      )
        stack.push(layer.id);
    }
    return stack;
  };

  /** Click picking: the top-level layer by default, ⌘/Ctrl-click selects a
   * group member directly, Alt-click cycles down through overlapping layers. */
  const selectLayer = (
    layer: CalqoLayer,
    additive: boolean,
    info?: LayerClickInfo,
  ) => {
    let id = layer.id;
    if (info && !('touches' in info.evt)) {
      const evt = info.evt;
      if (evt.altKey) {
        id = cycleTarget(layerStackAtPointer(), selectedLayerIds) ?? id;
      } else {
        id =
          clickTarget(
            layerChainFor(info.target),
            evt.metaKey || evt.ctrlKey,
            selectedLayerIds,
          ) ?? id;
      }
    }
    const target = findLayerInArtboard(artboard, id);
    if (!target || target.locked) return;
    setHoveredLayer(null);
    if (additive) toggleSelection(id);
    else selectOne(id);
  };

  const updateHover = (evt: MouseEvent) => {
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    const shape = stage && pointer ? stage.getIntersection(pointer) : null;
    const id = shape
      ? evt.altKey
        ? null
        : clickTarget(
            layerChainFor(shape),
            evt.metaKey || evt.ctrlKey,
            selectedLayerIds,
          )
      : null;
    const next = id && !selectedLayerIds.includes(id) ? id : null;
    if (next !== useSelectionStore.getState().hoveredLayerId)
      setHoveredLayer(next);
  };

  const snapNode = (layer: CalqoLayer, node: Konva.Node) => {
    if (!snapEnabled) return;
    if (selectedLayerIds.length > 1 && selectedLayerIds.includes(layer.id)) {
      setGuides([]);
      return;
    }
    const rect = node.getClientRect({
      relativeTo: node.getParent() ?? undefined,
    });
    const others = flattenLayers(artboard.layers)
      .filter((candidate) => candidate.id !== layer.id && candidate.visible)
      .map((candidate) => ({
        x: candidate.x,
        y: candidate.y,
        width: candidate.w,
        height: candidate.h,
      }));
    const {
      dx,
      dy,
      guides: nextGuides,
    } = computeSnap(
      { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      others,
      { width: artboard.width, height: artboard.height },
      SNAP_DISTANCE,
      // Layout-grid lines are in artboard space, so only top-level layers use them.
      artboard.layers.some((top) => top.id === layer.id) ? gridLines : undefined,
    );
    if (dx || dy) node.position({ x: node.x() + dx, y: node.y() + dy });
    setGuides(nextGuides);
  };

  const normalizeNode = (layer: CalqoLayer, node: Konva.Node) => {
    const textPatch = textResizePatch(layer, node);
    if (textPatch) {
      node.scale({ x: 1, y: 1 });
      updateLayerInActiveArtboard(project.id, layer.id, textPatch);
      endTextResize(layer.id);
      return;
    }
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
        points: layer.points.map(
          (value, i) => value * (i % 2 === 0 ? scaleX : scaleY),
        ),
        // Pressure widths follow the average axis scale (no per-axis width).
        ...(layer.pointWidths
          ? {
              pointWidths: layer.pointWidths.map(
                (value) => (value * (scaleX + scaleY)) / 2,
              ),
            }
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

  const layerHandlers = useStableLayerHandlers({
    onSelect: selectLayer,
    onDragStart: (layer, node) => {
      setHoveredLayer(null);
      if (!beginMotionTransformEdit(layer, node)) {
        haltPlaybackForEdit();
        recordMoveOrigins(node);
      }
    },
    onDragMove: (layer, node) => {
      if (motionTransformEdit.current?.layerId !== layer.id) {
        haltPlaybackForEdit();
      }
      snapNode(layer, node);
    },
    onDragEnd: (layer, node) => {
      setGuides([]);
      // Escape put the nodes back: nothing to commit.
      if (moveCancelled.current) return;
      moveOrigins.current.clear();
      if (!commitMotionTransformEdit(layer, node)) normalizeNode(layer, node);
    },
    onTransformStart: (layer, node) => {
      if (!beginMotionTransformEdit(layer, node)) haltPlaybackForEdit();
    },
    onTransform: (layer, node) => {
      // An animated text is posed, not resized.
      if (motionTransformEdit.current?.layerId !== layer.id)
        reflowTextBox(layer, node);
    },
    onTransformEnd: (layer, node) => {
      if (!commitMotionTransformEdit(layer, node)) {
        haltPlaybackForEdit();
        normalizeNode(layer, node);
      }
    },
    onTextEdit: (layer) => {
      if ((layer.type === 'text' || layer.type === 'list') && !layer.locked) {
        startTextEdit(layer);
      }
    },
    onImageCrop: (layer) => {
      if (layer.type === 'image' && !layer.locked) {
        haltPlaybackForEdit();
        setSelection([layer.id]);
        setCroppingLayerId(layer.id);
      }
    },
  });

  // Turn the selected layer about its centre with two fingers. It goes through
  // the same handlers as the rotation handle, so it is one undo and edits the
  // pose of an animated layer.
  const activeTurn = useRef<{
    layer: CalqoLayer;
    node: Konva.Node;
    from: { x: number; y: number; rotation: number };
    /** Centre of the box in the node's own coordinates, and on its parent. */
    middle: Point;
    centre: Point;
    snapped: boolean;
  } | null>(null);
  const turnable = () => {
    const layer = selectedLayers.length === 1 ? selectedLayers[0] : null;
    const node = layer && nodeRefs.current.get(layer.id);
    return node &&
      !layer.locked &&
      layer.visible &&
      activeTool === 'select' &&
      !editingTextId &&
      playbackStatus !== 'playing'
      ? { layer, node }
      : null;
  };
  trackpadTurn.current = {
    ready: () => turnable() !== null,
    begin: () => {
      const target = turnable();
      if (!target || target.node.isDragging()) return false;
      const { layer, node } = target;
      layerHandlers.onTransformStart(layer, node);
      // Read these after the start, which may show the pose of an animation.
      const centred =
        layer.type === 'shape' && layer.shape === 'ellipse' && !layer.sticker;
      const middle = centred
        ? { x: 0, y: 0 }
        : { x: layer.w / 2, y: layer.h / 2 };
      activeTurn.current = {
        layer,
        node,
        from: { x: node.x(), y: node.y(), rotation: node.rotation() },
        middle,
        centre: node.getTransform().point(middle),
        snapped: false,
      };
      return true;
    },
    turn: (degrees) => {
      const active = activeTurn.current;
      if (!active) return;
      const { node, middle, centre } = active;
      const { angle, snapped } = turnedAngle(
        active.from.rotation,
        degrees,
        snapEnabled,
      );
      node.rotation(angle);
      const moved = node.getTransform().point(middle);
      node.position({
        x: node.x() + centre.x - moved.x,
        y: node.y() + centre.y - moved.y,
      });
      if (snapped && !active.snapped)
        void desktop.tick().catch(() => undefined);
      active.snapped = snapped;
      node.getLayer()?.batchDraw();
    },
    end: () => {
      const active = activeTurn.current;
      activeTurn.current = null;
      if (active) layerHandlers.onTransformEnd(active.layer, active.node);
    },
  };

  // Pressing or releasing Shift/Alt/⌘ mid-drag re-resolves the draft without
  // waiting for the pointer to move; Escape cancels it.
  useEffect(() => {
    if (!draftShape) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setDraftShape(null);
        setGuides([]);
        return;
      }
      if (!['Shift', 'Alt', 'Meta', 'Control'].includes(event.key)) return;
      updateDraft(draftShape, draftShape.pointer, draftModifiers(event));
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftShape]);

  const draftModifiers = (evt: {
    shiftKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
  }): DraftModifiers => ({
    constrain: evt.shiftKey,
    fromCenter: evt.altKey,
    snap: snapEnabled && !(evt.metaKey || evt.ctrlKey),
  });

  /** Re-resolve the draft for a pointer/modifier change. Every shape tool
   * shares the same Shift (1:1 / 45°), Alt (from centre) and snapping rules. */
  const updateDraft = (
    draft: DraftShape,
    pointer: { x: number; y: number },
    mods: DraftModifiers,
  ) => {
    const others = flattenLayers(artboard.layers)
      .filter((layer) => layer.visible)
      .map((layer) => ({
        x: layer.x,
        y: layer.y,
        width: layer.w,
        height: layer.h,
      }));
    const spec = isLinearShape(draft.shape)
      ? undefined
      : presetPolygonSpec(draft.shape as PolygonPreset);
    const resolved = resolveDraft(draft.shape, draft.anchor, pointer, mods, {
      snap: {
        targets: others,
        artboard: { width: artboard.width, height: artboard.height },
        threshold: SNAP_DISTANCE / zoom,
      },
      aspect: spec ? polygonAspect(spec) : 1,
    });
    setGuides(resolved.guides);
    setDraftShape({
      ...draft,
      pointer,
      mods,
      start: resolved.start,
      current: resolved.end,
    });
  };

  const commitDraftShape = () => {
    if (!draftShape) return;
    setGuides([]);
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
      shape === 'line'
        ? moved
          ? current.y - start.y
          : 1
        : moved
          ? Math.max(1, height)
          : 150;
    const layer =
      shape === 'rect' || shape === 'ellipse' || shape === 'line'
        ? createShapeLayer(shape, x, y, nextW, nextH, shapeDefaults)
        : createPolygonShapeLayer(
            shape,
            x,
            y,
            nextW,
            Math.max(1, Math.abs(nextH)),
            shapeDefaults,
          );
    if (shape === 'line') {
      layer.x = start.x;
      layer.y = start.y;
      layer.w = moved ? Math.max(1, Math.abs(current.x - start.x)) : 220;
      layer.h = moved ? current.y - start.y : 1;
      if (layer.type === 'shape') {
        layer.points = [
          0,
          0,
          current.x - start.x || 220,
          current.y - start.y || 1,
        ];
      }
    }
    addLayerToActiveArtboard(project.id, layer);
    setDraftShape(null);
    setActiveTool('select');
  };

  /** Finalize a marquee drag: select every top-level layer whose box overlaps
   * the swept rectangle. A click without a drag just clears the selection. */
  const marqueeHitsFor = (m: Marquee) =>
    marqueeHits(
      artboard.layers,
      {
        x1: Math.min(m.start.x, m.current.x),
        y1: Math.min(m.start.y, m.current.y),
        x2: Math.max(m.start.x, m.current.x),
        y2: Math.max(m.start.y, m.current.y),
      },
      m.mode,
      (layer) => layer.id === 'carousel-bg-' + artboard.id,
    );

  const commitMarquee = () => {
    if (!marquee) return;
    const x1 = Math.min(marquee.start.x, marquee.current.x);
    const y1 = Math.min(marquee.start.y, marquee.current.y);
    const x2 = Math.max(marquee.start.x, marquee.current.x);
    const y2 = Math.max(marquee.start.y, marquee.current.y);
    setMarquee(null);
    lastMarqueeDragged.current = (x2 - x1) * zoom >= 3 || (y2 - y1) * zoom >= 3;
    if (x2 - x1 < 3 && y2 - y1 < 3) {
      // A plain click on empty canvas clears; Shift/Alt-clicks keep it.
      if (marquee.op === 'replace') clearSelection();
      return;
    }
    const hits = marqueeHitsFor(marquee);
    const next = applyMarquee(selectedLayerIds, hits, marquee.op);
    setSelection(next);
    // Hand over to the select tool so the result can be moved straight away.
    if (next.length > 0) setActiveTool('select');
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
    } else clearSelection();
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
    const { points, trace } = stroke;
    if (!points) return;
    const layer = createFreehandLayer(
      stabilizeStroke(points, shapeDefaults.brushStabilizer),
      shapeDefaults,
      trace.real ? trace.values : undefined,
    );
    stroke.clear();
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
      setMarquee({
        ...marquee,
        current: toArtboardPoint(),
        ...('touches' in evt ? {} : marqueeModifiers(evt)),
      });
      return;
    }
    if (
      !('touches' in evt) &&
      activeTool === 'select' &&
      evt.buttons === 0 &&
      !croppingLayerId
    ) {
      updateHover(evt);
    }
    if (stroke.points) {
      const point = toArtboardPoint();
      appendPressure(stroke.trace, evt);
      stroke.add(point.x, point.y);
      return;
    }
    if (!draftShape) return;
    updateDraft(draftShape, toArtboardPoint(), draftModifiers(evt));
  };

  const handleStagePointerUp = () => {
    cancelLongPress();
    if (pinching) return;
    if (marquee) {
      commitMarquee();
      return;
    }
    if (stroke.points) {
      commitFreehand();
      return;
    }
    commitDraftShape();
  };

  const marqueePreview = marquee ? marqueeHitsFor(marquee) : null;
  const commitMarqueeRef = useRef(commitMarquee);
  commitMarqueeRef.current = commitMarquee;
  const marqueeActive = marquee !== null;
  // Konva only hears the pointer over its own canvas; keep a selection drag
  // tracking (and finishing) over HTML overlays such as the status bar.
  useEffect(() => {
    if (!marqueeActive) return undefined;
    const overStage = (event: MouseEvent) =>
      Boolean(stageRef.current?.content.contains(event.target as Node | null));
    const move = (event: MouseEvent) => {
      const stage = stageRef.current;
      if (!stage || overStage(event)) return;
      stage.setPointersPositions(event);
      const current = toArtboardPoint();
      setMarquee((m) =>
        m ? { ...m, current, ...marqueeModifiers(event) } : m,
      );
    };
    const up = (event: MouseEvent) => {
      if (!overStage(event)) commitMarqueeRef.current();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marqueeActive]);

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
        ...(sampling || activeTool === 'marquee'
          ? { cursor: 'crosshair' }
          : undefined),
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
        void importFiles(
          event.dataTransfer.files,
          clientPoint(event.clientX, event.clientY) ?? pendingAssetPoint,
        );
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={
          activeTool === 'svg'
            ? '.svg,image/svg+xml'
            : 'image/png,image/jpeg,image/webp,.svg,image/svg+xml'
        }
        className="hidden"
        onChange={(event) => {
          if (event.target.files) void importFiles(event.target.files);
          event.currentTarget.value = '';
        }}
      />
      {fontsReady && (
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          onMouseDown={handleStagePointerDown}
          onTouchStart={handleStagePointerDown}
          onContextMenu={handleContextMenu}
          onMouseMove={handleStagePointerMove}
          onMouseLeave={() => setHoveredLayer(null)}
          onTouchMove={handleStagePointerMove}
          onMouseUp={handleStagePointerUp}
          onTouchEnd={handleStagePointerUp}
          // Layer/crop drags bubble here; a drag is never a long-press hold.
          onDragStart={cancelLongPress}
          onDblClick={handleStageDoubleTap}
          onDblTap={handleStageDoubleTap}
        >
          <Layer>
            <Rect
              width={size.width}
              height={size.height}
              fill="transparent"
              listening={false}
            />
            <Rect
              fill="#FFFFFF"
              listening={false}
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
          <Layer
            ref={attachContentLayer}
            x={artboardX}
            y={artboardY}
            scaleX={zoom}
            scaleY={zoom}
            clipX={0}
            clipY={0}
            clipWidth={artboard.width}
            clipHeight={artboard.height}
            listening={!pinching && layersInteractive}
          >
            {/* Blend modes sample only pixels in the same canvas. */}
            <ArtboardBackground
              background={previewView.background}
              width={artboard.width}
              height={artboard.height}
            />
            {renderedLayers
              .filter((l) => !pathMode || l.id !== editingPath?.id)
              .map((layer) => (
                // Transient animation wrapper (§4.2): identity in Design mode, driven
                // by the evaluator during Animate playback. The base node still
                // registers itself in `nodeRefs`, so selection/transform are
                // unaffected by this extra group.
                <Group
                  key={layer.id}
                  name={LAYER_WRAPPER}
                  ref={(node) => {
                    if (node) {
                      wrapperRefs.current.set(layer.id, node);
                      restWrapper(node, layer);
                    }
                    else wrapperRefs.current.delete(layer.id);
                  }}
                >
                  <LayerRenderer
                    layer={layer}
                    zoom={hitZoom}
                    selectedIds={selectedLayerIds}
                    interactive={layer.id !== 'carousel-bg-' + artboard.id}
                    activeLocale={project.activeContentLocale}
                    nodeRefs={nodeRefs}
                    {...layerHandlers}
                  />
                </Group>
              ))}
            <CarouselGuides artboard={artboard} />
            <LayoutGridOverlay artboard={artboard} zoom={zoom} />
            <PlatformOverlay artboard={artboard} zoom={zoom} />
            {typographyPreviewIds.map((id) => (
              <LayerOutline
                key={`typo-${id}`}
                node={nodeRefs.current.get(id)}
                layerNode={contentLayerRef.current}
                zoom={zoom}
              />
            ))}
            {booleanPreview && (
              <Path
                data={booleanPreview.d}
                fillRule={booleanPreview.fillRule}
                fill="rgba(0,122,255,0.28)"
                stroke="#007AFF"
                strokeWidth={2 / zoom}
                dash={[6 / zoom, 4 / zoom]}
                listening={false}
              />
            )}
            {hoveredLayerId && !marquee && (
              <LayerOutline
                node={nodeRefs.current.get(hoveredLayerId)}
                layerNode={contentLayerRef.current}
                zoom={zoom}
              />
            )}
            {marqueePreview?.map((id) => (
              <LayerOutline
                key={id}
                node={nodeRefs.current.get(id)}
                layerNode={contentLayerRef.current}
                zoom={zoom}
                color={marquee?.op === 'remove' ? '#FF3B30' : undefined}
              />
            ))}
            {draftShape &&
              (draftShape.shape === 'ellipse' ? (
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
              ))}
            <GuideLines width={artboard.width} height={artboard.height} scale={zoom} />
            {marquee && (
              <Rect
                x={Math.min(marquee.start.x, marquee.current.x)}
                y={Math.min(marquee.start.y, marquee.current.y)}
                width={Math.abs(marquee.current.x - marquee.start.x)}
                height={Math.abs(marquee.current.y - marquee.start.y)}
                fill={
                  marquee.op === 'remove'
                    ? 'rgba(255,59,48,0.08)'
                    : 'rgba(0,122,255,0.10)'
                }
                stroke={marquee.op === 'remove' ? '#FF3B30' : '#007AFF'}
                strokeWidth={1 / zoom}
                dash={
                  marquee.mode === 'contain' ? undefined : [6 / zoom, 4 / zoom]
                }
                listening={false}
              />
            )}
            <BrushDraft stroke={stroke} defaults={shapeDefaults} />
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
                <Rect
                  x={0}
                  y={0}
                  width={artboard.width}
                  height={Math.max(0, cropFrame.y)}
                  fill="rgba(0,0,0,0.55)"
                  listening={false}
                />
                <Rect
                  x={0}
                  y={cropFrame.y + cropFrame.h}
                  width={artboard.width}
                  height={Math.max(
                    0,
                    artboard.height - cropFrame.y - cropFrame.h,
                  )}
                  fill="rgba(0,0,0,0.55)"
                  listening={false}
                />
                <Rect
                  x={0}
                  y={cropFrame.y}
                  width={Math.max(0, cropFrame.x)}
                  height={cropFrame.h}
                  fill="rgba(0,0,0,0.55)"
                  listening={false}
                />
                <Rect
                  x={cropFrame.x + cropFrame.w}
                  y={cropFrame.y}
                  width={Math.max(
                    0,
                    artboard.width - cropFrame.x - cropFrame.w,
                  )}
                  height={cropFrame.h}
                  fill="rgba(0,0,0,0.55)"
                  listening={false}
                />
                {[1, 2].map((i) => (
                  <Line
                    key={`v${i}`}
                    points={[
                      cropFrame.x + (cropFrame.w * i) / 3,
                      cropFrame.y,
                      cropFrame.x + (cropFrame.w * i) / 3,
                      cropFrame.y + cropFrame.h,
                    ]}
                    stroke="rgba(255,255,255,0.4)"
                    strokeWidth={1 / zoom}
                    listening={false}
                  />
                ))}
                {[1, 2].map((i) => (
                  <Line
                    key={`h${i}`}
                    points={[
                      cropFrame.x,
                      cropFrame.y + (cropFrame.h * i) / 3,
                      cropFrame.x + cropFrame.w,
                      cropFrame.y + (cropFrame.h * i) / 3,
                    ]}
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
                    (coarsePointer
                      ? CROP_HANDLE_SIZE_TOUCH
                      : CROP_HANDLE_SIZE) / zoom;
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
                        if (stage)
                          stage.container().style.cursor =
                            CROP_HANDLE_CURSOR[handle];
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
                        setCropView(
                          clampCropView(cropView, cropIw, cropIh, next),
                        );
                        // Snap the handle back onto the clamped frame so it tracks it.
                        const [, nx, ny] = cropHandleAnchors(next).find(
                          ([h]) => h === handle,
                        )!;
                        node.position({
                          x: nx - handleSize / 2,
                          y: ny - handleSize / 2,
                        });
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
              padding={
                (lineLikeSelection ? (coarsePointer ? 20 : 14) : 0) / zoom
              }
              rotateAnchorOffset={
                ((lineLikeSelection ? 36 : 24) + (coarsePointer ? 12 : 0)) /
                zoom
              }
              boundBoxFunc={(oldBox, next) =>
                // Lines/arrows are legitimately thin — never reject their box, or
                // both rotation and resize get blocked. Other shapes keep a floor.
                !lineLikeSelection && (next.width < 8 || next.height < 8)
                  ? oldBox
                  : next
              }
              anchorStroke="#007AFF"
              anchorFill="#FFFFFF"
              anchorSize={
                (coarsePointer
                  ? lineLikeSelection
                    ? 14
                    : TRANSFORMER_ANCHOR_SIZE_TOUCH
                  : lineLikeSelection
                    ? 8
                    : TRANSFORMER_ANCHOR_SIZE) / zoom
              }
              rotateAnchorCursor="grab"
              borderStroke="#007AFF"
              borderDash={[6 / zoom, 4 / zoom]}
            />
          </Layer>
        </Stage>
      )}
      {marquee &&
        Math.abs(marquee.current.x - marquee.start.x) +
          Math.abs(marquee.current.y - marquee.start.y) >
          4 && (
          <div
            data-testid="marquee-label"
            className="glass glass-strong pointer-events-none absolute z-20 rounded-lg px-2 py-1 text-[11px] leading-tight text-[var(--calqo-text)] tabular-nums"
            style={{
              left: artboardX + marquee.current.x * zoom + 14,
              top: artboardY + marquee.current.y * zoom + 14,
            }}
          >
            {t(`canvas.marquee.${marquee.op}`, {
              count: marqueePreview?.length ?? 0,
            })}
            {marquee.mode === 'contain' && (
              <span className="ml-1.5 text-[var(--calqo-text-3)]">
                {t('canvas.marquee.contain')}
              </span>
            )}
          </div>
        )}
      {draftShape && (
        <DraftLabel
          draft={draftShape}
          left={artboardX + draftShape.pointer.x * zoom}
          top={artboardY + draftShape.pointer.y * zoom}
        />
      )}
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
      {!animateMode &&
        !pathMode &&
        activeTool === 'select' &&
        selectedLayerIds.length === 1 &&
        !croppingLayerId &&
        !draftShape && (
          <ShapeHandlesOverlay
            projectId={project.id}
            layer={artboard.layers.find((l) => l.id === selectedLayerIds[0])}
            x={artboardX}
            y={artboardY}
            zoom={zoom}
          />
        )}
      {!animateMode &&
        activeTool === 'select' &&
        selectedLayers.length === 1 &&
        selectedLayers[0].space &&
        !selectedLayers[0].locked &&
        !croppingLayerId &&
        !editingTextId &&
        artboard.layers.includes(selectedLayers[0]) && (
          <TiltHandle
            key={selectedLayers[0].id}
            projectId={project.id}
            layer={selectedLayers[0]}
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
          findNode={() => nodeRefs.current.get(editingLayer.id) ?? null}
          stageScale={zoom}
          stageX={artboardX}
          stageY={artboardY}
          runs={
            editingLayer.type === 'text'
              ? runsFor(editingLayer, project.activeContentLocale)
              : undefined
          }
          swatches={[...new Set([editingLayer.style.color, ...project.palette])]}
          onCommit={(value, runs) => {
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
                ...(runs ? { runs: { [project.activeContentLocale]: runs } } : {}),
              });
            }
            setEditingTextId(null);
          }}
          onCancel={() => setEditingTextId(null)}
        />
      )}
      {croppingLayerId && cropImage && (
        <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full glass px-3 py-2 shadow-[0_8px_28px_rgba(0,0,0,0.22)]">
          <span className="text-[11.5px] text-[var(--calqo-text-2)]">
            {t('crop.hint')}
          </span>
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
          height={stageHeight}
          x={contextMenu.x}
          y={contextMenu.y}
          hasSelection={selectedLayers.length > 0}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

/** Live size readout and modifier hints next to the cursor while drawing a
 * shape. Screen-space, so it reads the same at every zoom. */
function DraftLabel({
  draft,
  left,
  top,
}: {
  draft: DraftShape;
  left: number;
  top: number;
}) {
  const { t } = useTranslation('editor');
  const measure = draftMeasure(draft.shape, draft.start, draft.current);
  const linear = isLinearShape(draft.shape);
  const hints = [
    {
      key: 'constrain',
      on: draft.mods.constrain,
      label: t(linear ? 'canvas.draft.angle' : 'canvas.draft.square'),
    },
    {
      key: 'center',
      on: draft.mods.fromCenter,
      label: t('canvas.draft.center'),
    },
    { key: 'snap', on: !draft.mods.snap, label: t('canvas.draft.noSnap') },
  ];
  return (
    <div
      data-testid="draft-label"
      className="glass glass-strong pointer-events-none absolute z-20 flex flex-col gap-0.5 rounded-lg px-2 py-1 text-[11px] leading-tight text-[var(--calqo-text)] tabular-nums"
      style={{ left: left + 14, top: top + 14 }}
    >
      <span className="font-semibold">
        {measure.kind === 'box'
          ? `${measure.w} × ${measure.h}`
          : `${measure.length} px · ${measure.angle}°`}
      </span>
      <span className="flex gap-1.5 text-[10px]">
        {hints.map((hint) => (
          <span
            key={hint.key}
            className={
              hint.on
                ? 'text-[var(--calqo-accent)]'
                : 'text-[var(--calqo-text-3)]'
            }
          >
            {hint.label}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Thin outline of a layer's real (rotated) footprint, used for the hover
 * target and the layers a marquee would pick. */
function LayerOutline({
  node,
  layerNode,
  zoom,
  color = '#007AFF',
}: {
  node: Konva.Node | undefined;
  layerNode: Konva.Layer | null;
  zoom: number;
  color?: string;
}) {
  if (!node || !layerNode || !node.getStage()) return null;
  const local = node.getClientRect({
    relativeTo: node as Konva.Container,
    skipShadow: true,
  });
  const toLayer = layerNode
    .getAbsoluteTransform()
    .copy()
    .invert()
    .multiply(node.getAbsoluteTransform());
  // Sit 3 screen px outside the layer so the outline never merges with a
  // same-coloured stroke on the shape itself.
  const { scaleX, scaleY } = toLayer.decompose();
  const padX = 3 / zoom / Math.max(Math.abs(scaleX), 1e-6);
  const padY = 3 / zoom / Math.max(Math.abs(scaleY), 1e-6);
  const points = [
    [local.x - padX, local.y - padY],
    [local.x + local.width + padX, local.y - padY],
    [local.x + local.width + padX, local.y + local.height + padY],
    [local.x - padX, local.y + local.height + padY],
  ].flatMap(([px, py]) => {
    const p = toLayer.point({ x: px, y: py });
    return [p.x, p.y];
  });
  return (
    <>
      {/* White halo keeps the outline legible over any artwork. */}
      <Line
        points={points}
        closed
        stroke="rgba(255,255,255,0.9)"
        strokeWidth={4 / zoom}
        lineJoin="round"
        listening={false}
        perfectDrawEnabled={false}
      />
      <Line
        points={points}
        closed
        stroke={color}
        strokeWidth={2 / zoom}
        lineJoin="round"
        listening={false}
        perfectDrawEnabled={false}
      />
    </>
  );
}
