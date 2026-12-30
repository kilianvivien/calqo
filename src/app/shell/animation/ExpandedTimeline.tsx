import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ChevronRight,
  Diamond,
  Lock,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { cn } from '@/lib/utils/cn';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import {
  TIMELINE_HEIGHT,
  TIMELINE_ZOOM,
  useTimelineStore,
} from '@/lib/state/timelineStore';
import {
  applyLayerAnimations,
  deleteTimelineKeyframes,
  setLayerPropertyKeyframe,
} from '@/editor/commands/projectCommands';
import { wheelZoomFactor } from '@/editor/canvas/viewport';
import { propertyValueAt, type TrackProp } from '@/editor/animation/tracks';
import { findLayerInArtboard } from '@/editor/utils/layers';
import { tickOnSnap } from '@/app/snapFeedback';
import {
  buildTimelineRows,
  itemKey,
  parseItemKey,
  planTimelineMove,
  snapDelta,
  stepFrame,
  trackItemKey,
  type TimelineItem,
  type TimelineRow,
  type TimelineTrack,
} from '@/editor/animation/timeline';
import { StaggerPanel } from './StaggerPanel';

/** Width of the layer-name column (px). */
const NAME_COLUMN = 148;
/** Horizontal padding inside the track area so edge items stay grabbable. */
const TRACK_PAD = 10;
const ROW_HEIGHT = 24;
/** Ruler plus the grid's top and bottom borders. */
const TIMELINE_CHROME = 20 + 2;
/** Snap distance in screen pixels, converted to ms at the current zoom. */
const SNAP_PX = 8;

/** One line of the grid: a layer, or a property of an opened layer. */
interface Line {
  id: string;
  row: TimelineRow;
  track?: TimelineTrack;
}

interface DragState {
  pointerId: number;
  originX: number;
  keys: string[];
  /** Artboard captured at pointer-down: the move is planned against it. */
  artboard: CalqoArtboard;
  delta: number;
  snapTarget: number | null;
  moved: boolean;
}

function formatMs(ms: number): string {
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatDelta(ms: number): string {
  const sign = ms > 0 ? '+' : ms < 0 ? '−' : '±';
  return `${sign}${Math.abs(Math.round(ms))} ms`;
}

/**
 * The optional expanded timeline (roadmap 1.2, Phase 1 §1): every layer as a
 * named row on a shared playhead, with draggable preset bars and pose
 * diamonds. A layer opens into one row per animated property. Snapping, keyboard nudging, zoom and a loop range. Every drag or
 * nudge is planned by the pure timeline model and committed once, so a gesture
 * is one undo step and Escape leaves the project untouched.
 */
export function ExpandedTimeline({
  project,
  artboard,
  toolbarSlot,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  /** Where the transport wants the frame counter, Stagger and zoom controls:
   * its own row, in place of the scrubber the ruler makes redundant. */
  toolbarSlot: HTMLElement | null;
}) {
  const { t } = useTranslation('editor');
  const setToast = useUiStore((s) => s.setToast);
  const selectedLayerIds = useSelectionStore((s) => s.selectedLayerIds);
  const setSelection = useSelectionStore((s) => s.setSelection);
  const timeMs = useAnimationPlaybackStore((s) => s.timeMs);
  const durationMs = useAnimationPlaybackStore((s) => s.durationMs);
  const loopRange = useAnimationPlaybackStore((s) => s.loopRange);
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const pause = useAnimationPlaybackStore((s) => s.pause);
  const height = useTimelineStore((s) => s.height);
  const setHeight = useTimelineStore((s) => s.setHeight);
  const pxPerSecond = useTimelineStore((s) => s.pxPerSecond);
  const setZoom = useTimelineStore((s) => s.setZoom);
  const selectedKeys = useTimelineStore((s) => s.selectedKeys);
  const setSelectedKeys = useTimelineStore((s) => s.setSelectedKeys);

  const openLayers = useTimelineStore((s) => s.openLayers);
  const toggleLayer = useTimelineStore((s) => s.toggleLayer);

  const fps = project.clipSettings?.fps ?? 30;
  const rows = useMemo(() => buildTimelineRows(artboard), [artboard]);
  const lines = useMemo<Line[]>(
    () =>
      rows.flatMap((row) => [
        { id: row.layerId, row },
        ...(openLayers.includes(row.layerId)
          ? row.tracks.map((track) => ({
              id: `${row.layerId}|${track.prop}`,
              row,
              track,
            }))
          : []),
      ]),
    [rows, openLayers],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(600);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const [staggerOpen, setStaggerOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  /** The one item that Tab stops at. The arrows go to the others. */
  const [tabStop, setTabStop] = useState<string | null>(null);
  /** An item's key holds its time, so a moved one is a new element. */
  const refocus = useRef<string | null>(null);
  /** What a screen reader says after a key press. */
  const [spoken, setSpoken] = useState('');

  // Drop selected keys that no longer exist (undo, deleted layer, new times).
  useEffect(() => {
    const live = new Set(
      rows.flatMap((row) =>
        [...row.items, ...row.tracks.flatMap((track) => track.items)].map(
          (item) => item.key,
        ),
      ),
    );
    const kept = selectedKeys.filter((key) => live.has(key));
    if (kept.length !== selectedKeys.length) setSelectedKeys(kept);
  }, [rows, selectedKeys, setSelectedKeys]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setTrackWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setTrackWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fitPxPerSecond = Math.max(
    TIMELINE_ZOOM.min,
    (trackWidth - TRACK_PAD * 2) / Math.max(0.25, durationMs / 1000),
  );
  const pps = pxPerSecond ?? fitPxPerSecond;
  const pxPerMs = pps / 1000;
  const contentWidth = Math.max(
    trackWidth,
    durationMs * pxPerMs + TRACK_PAD * 2,
  );
  const xOf = (ms: number) => TRACK_PAD + ms * pxPerMs;
  const timeAt = (clientX: number) => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft - TRACK_PAD;
    return Math.max(0, Math.min(durationMs, x / pxPerMs));
  };

  /** Where a time has to stay on screen through the next zoom. */
  const anchor = useRef<{ ms: number; x: number } | null>(null);
  const zoomBy = useCallback(
    (factor: number, clientX?: number) => {
      const el = scrollRef.current;
      if (el) {
        // The buttons keep the playhead in place when it is in view.
        const playhead =
          TRACK_PAD +
          useAnimationPlaybackStore.getState().timeMs * pxPerMs -
          el.scrollLeft;
        const x =
          clientX !== undefined
            ? clientX - el.getBoundingClientRect().left
            : playhead >= 0 && playhead <= el.clientWidth
              ? playhead
              : el.clientWidth / 2;
        anchor.current = { ms: (x + el.scrollLeft - TRACK_PAD) / pxPerMs, x };
      }
      const next = pps * factor;
      // Zooming out ends with the whole scene in view.
      setZoom(factor < 1 && next <= fitPxPerSecond ? null : next);
    },
    [pps, pxPerMs, fitPxPerSecond, setZoom],
  );
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const held = anchor.current;
    anchor.current = null;
    if (el && held) el.scrollLeft = TRACK_PAD + held.ms * pxPerMs - held.x;
  }, [pxPerMs]);

  // Pinching, on the trackpad or with the wheel. React listens passively, so it
  // could not keep the page itself from zooming. Two-finger scrolling is the
  // browser's own.
  const zoomRef = useRef(zoomBy);
  zoomRef.current = zoomBy;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomRef.current(wheelZoomFactor(event), event.clientX);
    };
    // Safari and the Mac app report a pinch as a gesture of its own.
    let scale = 1;
    const onGesture = (event: Event) => {
      event.preventDefault();
      const pinch = event as Event & { scale: number; clientX: number };
      if (event.type === 'gesturechange')
        zoomRef.current(pinch.scale / scale, pinch.clientX);
      scale = event.type === 'gesturechange' ? pinch.scale : 1;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const gestures = ['gesturestart', 'gesturechange', 'gestureend'];
    for (const name of gestures) el.addEventListener(name, onGesture);
    return () => {
      el.removeEventListener('wheel', onWheel);
      for (const name of gestures) el.removeEventListener(name, onGesture);
    };
  }, []);

  // ---------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------

  const layerIdsOf = (keys: string[]) => [
    ...new Set(
      keys
        .map((key) => parseItemKey(key)?.layerId)
        .filter((id): id is string => !!id),
    ),
  ];

  const selectItem = (item: TimelineItem, additive: boolean) => {
    let next: string[];
    if (additive) {
      next = selectedKeys.includes(item.key)
        ? selectedKeys.filter((key) => key !== item.key)
        : [...selectedKeys, item.key];
    } else {
      next = [item.key];
    }
    setSelectedKeys(next);
    setSelection(layerIdsOf(next).length ? layerIdsOf(next) : [item.layerId]);
    if (item.kind === 'pose' || item.kind === 'key') seek(item.start);
  };

  const report = (result: { ok: true } | { ok: false; code: string }) => {
    if (!result.ok) setToast(t(`animate.errors.${result.code}`));
  };

  /** Keep the property's value at this time in a keyframe. */
  const addKeyframe = (layerId: string, prop: TrackProp, at: number) => {
    const layer = findLayerInArtboard(artboard, layerId);
    const value =
      layer && !layer.locked && propertyValueAt(layer, prop, durationMs, at);
    if (value !== null && value !== undefined && value !== false)
      report(setLayerPropertyKeyframe(project.id, layerId, prop, at, value));
  };

  const selectRow = (row: TimelineRow, additive: boolean) => {
    if (additive) {
      setSelection(
        selectedLayerIds.includes(row.layerId)
          ? selectedLayerIds.filter((id) => id !== row.layerId)
          : [...selectedLayerIds, row.layerId],
      );
      return;
    }
    setSelection([row.layerId]);
    setSelectedKeys(
      row.items.filter((item) => item.movable).map((item) => item.key),
    );
  };

  // ---------------------------------------------------------------------------
  // Moving items (drag and keyboard)
  // ---------------------------------------------------------------------------

  const commitMove = (keys: string[], delta: number, base: CalqoArtboard) => {
    const plan = planTimelineMove(base, keys, delta);
    if (plan.delta === 0 || plan.animations.size === 0) return;
    const result = applyLayerAnimations(project.id, plan.animations, {
      undoable: true,
      artboardId: base.id,
    });
    if (!result.ok) {
      setToast(t(`animate.errors.${result.code}`));
      return;
    }
    setSelectedKeys(plan.keys);
    const focused = focusedKey();
    const item = focused && keys.includes(focused) && parseItemKey(focused);
    if (item && item.timeMs !== undefined) {
      const at = item.timeMs + plan.delta;
      refocus.current = item.prop
        ? trackItemKey(item.layerId, item.prop, at)
        : itemKey(item.layerId, 'pose', at);
    }
    setSpoken(t('animate.timeline.movedBy', { time: formatDelta(plan.delta) }));
  };

  const focusedKey = () =>
    document.activeElement?.getAttribute('data-timeline-item') ?? null;
  const itemElement = (key: string) =>
    rootRef.current?.querySelector<HTMLElement>(
      `[data-timeline-item="${CSS.escape(key)}"]`,
    );
  useLayoutEffect(() => {
    const key = refocus.current;
    refocus.current = null;
    if (key) itemElement(key)?.focus({ preventScroll: true });
  });

  const shown = lines
    .map(({ row, track }) => (track ?? row).items)
    .filter((items) => items.length > 0);
  const stop = shown.flat().some(({ key }) => key === tabStop)
    ? tabStop
    : shown[0]?.[0]?.key;

  /** Go to another item: along its row, or to the nearest one in time in the
   * row above or below. */
  const goTo = (along: number, across: number) => {
    const at = focusedKey();
    const y = shown.findIndex((items) => items.some(({ key }) => key === at));
    let next: TimelineItem | undefined;
    if (y < 0) next = shown.flat().find(({ key }) => key === stop);
    else if (across) {
      const { start } = shown[y].find(({ key }) => key === at)!;
      next = [...(shown[y + across] ?? [])].sort(
        (a, b) => Math.abs(a.start - start) - Math.abs(b.start - start),
      )[0];
    } else {
      const sorted = [...shown[y]].sort((a, b) => a.start - b.start);
      next = sorted[sorted.findIndex(({ key }) => key === at) + along];
    }
    if (next) itemElement(next.key)?.focus();
  };

  const stepTo = (ms: number) => {
    pause();
    seek(ms);
    setSpoken(formatMs(ms));
  };

  const onItemPointerDown = (event: React.PointerEvent, item: TimelineItem) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    let keys = selectedKeys;
    if (!selectedKeys.includes(item.key) || additive) {
      selectItem(item, additive);
      keys = additive
        ? selectedKeys.includes(item.key)
          ? selectedKeys.filter((key) => key !== item.key)
          : [...selectedKeys, item.key]
        : [item.key];
    } else {
      setSelection(layerIdsOf(keys));
    }
    if (!item.movable || keys.length === 0) return;
    pause();
    capturePointer(event);
    setDrag({
      pointerId: event.pointerId,
      originX: event.clientX,
      keys,
      artboard,
      delta: 0,
      snapTarget: null,
      moved: false,
    });
  };

  const onItemPointerMove = (event: React.PointerEvent) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.originX;
    if (!current.moved && Math.abs(dx) < 3) return;
    const raw = dx / pxPerMs;
    // Alt/Option overrides snapping for fine placement.
    const snap = event.altKey
      ? { delta: raw, target: null }
      : snapDelta(current.artboard, current.keys, raw, {
          playheadMs: useAnimationPlaybackStore.getState().timeMs,
          thresholdMs: SNAP_PX / pxPerMs,
        });
    const plan = planTimelineMove(current.artboard, current.keys, snap.delta);
    const snapTarget =
      snap.target !== null && plan.delta === Math.round(snap.delta)
        ? snap.target
        : null;
    if (snapTarget !== null && snapTarget !== current.snapTarget) tickOnSnap();
    setDrag({
      ...current,
      moved: true,
      delta: plan.delta,
      snapTarget,
    });
  };

  const onItemPointerUp = (event: React.PointerEvent) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    setDrag(null);
    if (current.moved && current.delta !== 0) {
      commitMove(current.keys, current.delta, current.artboard);
    }
  };

  // Escape cancels an in-flight drag without touching the document.
  useEffect(() => {
    if (!drag) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drag]);

  const onTimelineKeyDown = (event: React.KeyboardEvent) => {
    const frame = 1000 / fps;
    const step = event.shiftKey ? 10 : 1;
    // Keys the timeline owns must not also reach the global canvas shortcuts
    // (arrows would nudge the selected layers' positions as well).
    if (
      [
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        ',',
        '.',
        'Home',
        'End',
        'Escape',
        'Delete',
        'Backspace',
      ].includes(event.key)
    ) {
      // With nothing selected here, Escape and Delete are about the layer.
      if (
        !['Escape', 'Delete', 'Backspace'].includes(event.key) ||
        selectedKeys.length > 0
      )
        event.stopPropagation();
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      goTo(0, event.key === 'ArrowUp' ? -1 : 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const sign = event.key === 'ArrowLeft' ? -1 : 1;
      if (event.altKey && focusedKey()) goTo(sign, 0);
      else if (selectedKeys.length > 0 && !event.altKey)
        commitMove(selectedKeys, Math.round(sign * step * frame), artboard);
      else stepTo(stepFrame(timeMs, fps, sign * step, durationMs));
    } else if (event.key === ',' || event.key === '.') {
      event.preventDefault();
      stepTo(
        stepFrame(timeMs, fps, event.key === ',' ? -step : step, durationMs),
      );
    } else if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      selectedKeys.length > 0
    ) {
      event.preventDefault();
      report(deleteTimelineKeyframes(project.id, selectedKeys));
      // The focused item may be gone, and the keyboard must stay here.
      rootRef.current?.focus({ preventScroll: true });
    } else if (event.key === 'Home') {
      event.preventDefault();
      stepTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      stepTo(durationMs);
    } else if (event.key === 'Escape' && selectedKeys.length > 0) {
      event.preventDefault();
      setSelectedKeys([]);
    }
  };

  // ---------------------------------------------------------------------------
  // Ruler scrubbing and panel resizing
  // ---------------------------------------------------------------------------

  const scrubbing = useRef(false);
  const onRulerPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    scrubbing.current = true;
    capturePointer(event);
    pause();
    seek(Math.round(timeAt(event.clientX)));
  };
  const onRulerPointerMove = (event: React.PointerEvent) => {
    if (scrubbing.current) seek(Math.round(timeAt(event.clientX)));
  };
  const onRulerPointerUp = () => {
    scrubbing.current = false;
  };

  const resizeStart = useRef<{ y: number; height: number } | null>(null);
  const onResizePointerDown = (event: React.PointerEvent) => {
    // Start from what is on screen, so a short list has no dead zone.
    resizeStart.current = { y: event.clientY, height: fittedHeight };
    capturePointer(event);
  };
  const onResizePointerMove = (event: React.PointerEvent) => {
    const start = resizeStart.current;
    if (start) setHeight(start.height + (start.y - event.clientY));
  };
  const onResizePointerUp = () => {
    resizeStart.current = null;
  };

  // Ruler ticks every 0.1 / 0.5 / 1 / 5 s depending on zoom.
  const tickMs = pps > 400 ? 100 : pps > 120 ? 500 : pps > 40 ? 1000 : 5000;
  const ticks: number[] = [];
  for (let ms = 0; ms <= durationMs; ms += tickMs) ticks.push(ms);

  const dragKeys = new Set(drag?.moved ? drag.keys : []);
  const offsetFor = (item: TimelineItem) =>
    item.movable &&
    (dragKeys.has(item.key) ||
      (item.kind === 'key' &&
        dragKeys.has(itemKey(item.layerId, 'pose', item.start))))
      ? (drag?.delta ?? 0)
      : 0;
  const selectedSet = new Set(selectedKeys);
  const selectedLayerSet = new Set(selectedLayerIds);
  const canStagger = selectedLayerIds.length >= 2;
  // Never taller than its rows: a short layer list leaves no band of empty
  // grid. Dragging the edge sets the preferred (maximum) height.
  const fittedHeight = Math.min(
    height,
    TIMELINE_CHROME + ROW_HEIGHT * Math.max(1, lines.length),
  );

  const toolbar = (
    <>
      <span className="text-[10.5px] tabular-nums text-[var(--calqo-text-3)]">
        {t('animate.timeline.frame', {
          frame: Math.round(timeMs / (1000 / fps)),
          total: Math.floor(durationMs / (1000 / fps)),
        })}
      </span>
      {drag?.moved && (
        <span
          role="status"
          className="rounded-full bg-[var(--calqo-accent-soft)] px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-[var(--calqo-accent)]"
        >
          {formatDelta(drag.delta)}
          {drag.snapTarget !== null &&
            ` · ${t('animate.timeline.snapped', { time: formatMs(drag.snapTarget) })}`}
        </span>
      )}
      <span className="flex-1" />
      <button
        type="button"
        disabled={!canStagger}
        onClick={() => setStaggerOpen((open) => !open)}
        aria-expanded={staggerOpen}
        title={
          canStagger ? t('animate.stagger.open') : t('animate.stagger.needTwo')
        }
        className="rounded-[var(--calqo-radius-sm)] px-2 py-1 text-[11px] font-medium text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:opacity-40"
      >
        {t('animate.stagger.open')}
      </button>
      <IconButton
        label={t('animate.timeline.zoomOut')}
        onClick={() => zoomBy(1 / 1.5)}
      >
        <ZoomOut size={13} />
      </IconButton>
      <IconButton
        label={t('animate.timeline.zoomIn')}
        onClick={() => zoomBy(1.5)}
      >
        <ZoomIn size={13} />
      </IconButton>
      <IconButton
        label={t('animate.timeline.zoomFit')}
        onClick={() => setZoom(null)}
        pressed={pxPerSecond === null}
      >
        <Maximize2 size={12} />
      </IconButton>
    </>
  );

  return (
    // Not `relative`: the resize edge and the Stagger popover position against
    // the whole dock, so the popover opens above it over the canvas.
    <div className="flex flex-col" style={{ height: fittedHeight }}>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('animate.timeline.resize')}
        tabIndex={0}
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={onResizePointerUp}
        onKeyDown={(event) => {
          const by = { ArrowUp: 16, ArrowDown: -16 }[event.key];
          if (!by) return;
          event.preventDefault();
          event.stopPropagation();
          setHeight(fittedHeight + by);
        }}
        aria-valuemin={TIMELINE_HEIGHT.min}
        aria-valuemax={TIMELINE_HEIGHT.max}
        aria-valuenow={fittedHeight}
        className="absolute inset-x-0 -top-1 h-2 cursor-row-resize touch-none rounded-full outline-none focus-visible:bg-[var(--calqo-accent)]"
      />
      {toolbarSlot && createPortal(toolbar, toolbarSlot)}

      {staggerOpen && canStagger && (
        <StaggerPanel
          project={project}
          artboard={artboard}
          layerIds={selectedLayerIds}
          onClose={() => setStaggerOpen(false)}
        />
      )}

      <div
        ref={rootRef}
        role="group"
        aria-label={t('animate.timeline.title')}
        aria-describedby={hintId}
        tabIndex={0}
        onKeyDown={onTimelineKeyDown}
        className="flex min-h-0 flex-1 overflow-hidden rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--calqo-accent)]"
      >
        {/* Layer names */}
        <div
          className="calqo-scroll shrink-0 overflow-hidden border-r border-[var(--calqo-divider)]"
          style={{ width: NAME_COLUMN }}
        >
          <div className="h-5 border-b border-[var(--calqo-divider)]" />
          <NameColumn
            lines={lines}
            open={openLayers}
            timeMs={Math.round(timeMs)}
            selected={selectedLayerSet}
            onSelect={selectRow}
            onToggle={toggleLayer}
            onSelectTrack={({ row, track }) => {
              setSelection([row.layerId]);
              setSelectedKeys(
                track!.items
                  .filter((item) => item.movable)
                  .map((item) => item.key),
              );
            }}
            onKeyframe={({ row, track }, held) =>
              held
                ? report(deleteTimelineKeyframes(project.id, [held.key]))
                : addKeyframe(row.layerId, track!.prop, Math.round(timeMs))
            }
            scrollSource={scrollRef}
          />
        </div>

        {/* Tracks */}
        <div
          ref={scrollRef}
          className="calqo-scroll relative overscroll-contain min-w-0 flex-1 overflow-auto"
        >
          <div className="relative" style={{ width: contentWidth }}>
            {/* Ruler */}
            <div
              className="sticky top-0 z-[2] h-5 cursor-ew-resize touch-none border-b border-[var(--calqo-divider)] bg-[var(--calqo-glass)]"
              onPointerDown={onRulerPointerDown}
              onPointerMove={onRulerPointerMove}
              onPointerUp={onRulerPointerUp}
              aria-hidden="true"
            >
              {loopRange && (
                <LoopShade
                  range={loopRange}
                  durationMs={durationMs}
                  xOf={xOf}
                />
              )}
              {ticks.map((ms) => (
                <span
                  key={ms}
                  className="absolute top-0 h-full border-l border-[var(--calqo-divider)] pl-0.5 text-[9.5px] tabular-nums text-[var(--calqo-text-3)]"
                  style={{ left: xOf(ms) }}
                >
                  {ms % 1000 === 0 ? `${ms / 1000}s` : ''}
                </span>
              ))}
            </div>

            <div
              role="grid"
              aria-label={t('animate.timeline.items')}
              aria-multiselectable="true"
            >
            {lines.map(({ id, row, track }) => (
              <div
                key={id}
                role="row"
                aria-label={
                  track
                    ? `${row.name}, ${t(`animate.properties.names.${track.prop}`)}`
                    : row.name
                }
                className={cn(
                  'relative border-b border-[var(--calqo-divider)]/60',
                  selectedLayerSet.has(row.layerId) &&
                    (track
                      ? 'bg-[var(--calqo-accent-soft)]/20'
                      : 'bg-[var(--calqo-accent-soft)]/40'),
                )}
                style={{ height: ROW_HEIGHT }}
                title={track ? t('animate.timeline.addHint') : undefined}
                onPointerDown={(event) => {
                  if (event.target === event.currentTarget) {
                    setSelectedKeys([]);
                    setSelection([row.layerId]);
                  }
                }}
                onDoubleClick={(event) => {
                  if (track && event.target === event.currentTarget)
                    addKeyframe(
                      row.layerId,
                      track.prop,
                      Math.round(timeAt(event.clientX)),
                    );
                }}
              >
                {(track ?? row).items.length === 0 && (
                  <span role="gridcell" className="sr-only">
                    {t('animate.timeline.emptyRow')}
                  </span>
                )}
                {track && track.items.length > 1 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 h-px bg-[var(--calqo-text-3)] opacity-40"
                    style={{
                      left: xOf(track.items[0].start),
                      width:
                        (track.items[track.items.length - 1].start -
                          track.items[0].start) *
                        pxPerMs,
                    }}
                  />
                )}
                {(track ?? row).items.map((item) => (
                  <TimelineItemView
                    key={item.key}
                    item={item}
                    rowName={row.name}
                    locked={row.locked}
                    selected={
                      selectedSet.has(item.key) ||
                      // A selected pose holds the keyframes at its time.
                      (!!track &&
                        selectedSet.has(itemKey(row.layerId, 'pose', item.start)))
                    }
                    left={xOf(item.start + offsetFor(item))}
                    width={(item.end - item.start) * pxPerMs}
                    onPointerDown={(event) => onItemPointerDown(event, item)}
                    onPointerMove={onItemPointerMove}
                    onPointerUp={onItemPointerUp}
                    onToggle={(additive) => selectItem(item, additive)}
                    tabStop={item.key === stop}
                    onFocus={() => setTabStop(item.key)}
                  />
                ))}
              </div>
            ))}
            </div>

            {/* Playhead and snap guide */}
            <span
              className="pointer-events-none absolute top-0 z-[3] w-px bg-[var(--calqo-accent)]"
              style={{
                left: xOf(Math.min(timeMs, durationMs)),
                height: '100%',
              }}
            />
            {drag?.snapTarget !== null && drag?.snapTarget !== undefined && (
              <span
                className="pointer-events-none absolute top-0 z-[3] w-px border-l border-dashed border-[var(--calqo-text)] opacity-60"
                style={{ left: xOf(drag.snapTarget), height: '100%' }}
              />
            )}
          </div>
        </div>
      </div>
      <p id={hintId} hidden>
        {t('animate.timeline.keyboardHint')}
      </p>
      <p aria-live="polite" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'flex h-6 w-6 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]',
        pressed && 'bg-[var(--calqo-hover)] text-[var(--calqo-text)]',
      )}
    >
      {children}
    </button>
  );
}

/** Name column that follows the track area's vertical scroll. */
function NameColumn({
  lines,
  open,
  timeMs,
  selected,
  onSelect,
  onToggle,
  onSelectTrack,
  onKeyframe,
  scrollSource,
}: {
  lines: Line[];
  open: string[];
  timeMs: number;
  selected: Set<string>;
  onSelect: (row: TimelineRow, additive: boolean) => void;
  onToggle: (layerId: string) => void;
  onSelectTrack: (line: Line) => void;
  /** Add a keyframe at the playhead, or delete the one that is there. */
  onKeyframe: (line: Line, held: TimelineItem | undefined) => void;
  scrollSource: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation('editor');
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const el = scrollSource.current;
    if (!el) return;
    const onScroll = () => setOffset(el.scrollTop);
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, [scrollSource]);
  return (
    <div
      role="group"
      aria-label={t('animate.timeline.layers')}
      style={{ transform: `translateY(${-offset}px)` }}
      onWheel={(event) => {
        if (scrollSource.current)
          scrollSource.current.scrollTop += event.deltaY;
      }}
    >
      {lines.map((line) => {
        const { id, row, track } = line;
        if (track) {
          const name = t(`animate.properties.names.${track.prop}`);
          const held = track.items.find((item) => item.start === timeMs);
          const label = t('animate.properties.toggle', { name });
          return (
            <div
              key={id}
              className="flex items-center border-b border-[var(--calqo-divider)]/60 pr-1"
              style={{ height: ROW_HEIGHT, paddingLeft: 24 + row.depth * 10 }}
            >
              <button
                type="button"
                data-timeline-name
                onClick={() => onSelectTrack(line)}
                className="min-w-0 flex-1 truncate text-left text-[10.5px] text-[var(--calqo-text-3)] hover:text-[var(--calqo-text)]"
              >
                {name}
              </button>
              <button
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={!!held}
                disabled={row.locked}
                onClick={() => onKeyframe(line, held)}
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] hover:bg-[var(--calqo-hover)] disabled:opacity-40',
                  held
                    ? 'text-[var(--calqo-accent)]'
                    : 'text-[var(--calqo-text-3)]',
                )}
              >
                <Diamond size={10} fill={held ? 'currentColor' : 'none'} />
              </button>
            </div>
          );
        }
        const opened = open.includes(row.layerId);
        const Chevron = opened ? ChevronDown : ChevronRight;
        return (
          <div
            key={id}
            className={cn(
              'flex w-full items-center border-b border-[var(--calqo-divider)]/60 text-[10.5px]',
              selected.has(row.layerId)
                ? 'bg-[var(--calqo-accent-soft)] font-medium text-[var(--calqo-text)]'
                : 'text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]',
              !row.visible && 'opacity-50',
            )}
            style={{ height: ROW_HEIGHT, paddingLeft: 2 + row.depth * 10 }}
          >
            {row.tracks.length > 0 ? (
              <button
                type="button"
                aria-expanded={opened}
                aria-label={t('animate.timeline.properties', { name: row.name })}
                title={t('animate.timeline.properties', { name: row.name })}
                onClick={() => onToggle(row.layerId)}
                className="flex h-5 w-4 shrink-0 items-center justify-center text-[var(--calqo-text-3)] hover:text-[var(--calqo-text)]"
              >
                <Chevron size={11} />
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )}
            <button
              type="button"
              data-timeline-name
              aria-pressed={selected.has(row.layerId)}
              onClick={(event) =>
                onSelect(row, event.shiftKey || event.metaKey || event.ctrlKey)
              }
              className="flex h-full min-w-0 flex-1 items-center gap-1 pr-1.5 text-left"
              title={row.name}
            >
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              {row.locked && (
                <>
                  <Lock
                    size={10}
                    aria-hidden="true"
                    className="shrink-0 opacity-60"
                  />
                  <span className="sr-only">
                    {t('animate.timeline.locked')}
                  </span>
                </>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function LoopShade({
  range,
  durationMs,
  xOf,
}: {
  range: { start: number; end: number };
  durationMs: number;
  xOf: (ms: number) => number;
}) {
  const spans =
    range.start <= range.end
      ? [[range.start, range.end]]
      : [
          [range.start, durationMs],
          [0, range.end],
        ];
  return (
    <>
      {spans.map(([a, b]) => (
        <span
          key={a}
          className="absolute top-0 h-full bg-[var(--calqo-accent)] opacity-20"
          style={{ left: xOf(a), width: Math.max(1, xOf(b) - xOf(a)) }}
        />
      ))}
    </>
  );
}

const BAR_COLOR: Record<string, string> = {
  enter: 'var(--calqo-accent)',
  exit: 'var(--calqo-accent)',
  emphasis: 'var(--calqo-text-3)',
  window: 'var(--calqo-text-3)',
};

function TimelineItemView({
  item,
  rowName,
  locked,
  selected,
  left,
  width,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onToggle,
  tabStop,
  onFocus,
}: {
  item: TimelineItem;
  rowName: string;
  locked: boolean;
  selected: boolean;
  left: number;
  width: number;
  onPointerDown: (event: React.PointerEvent) => void;
  onPointerMove: (event: React.PointerEvent) => void;
  onPointerUp: (event: React.PointerEvent) => void;
  onToggle: (additive: boolean) => void;
  tabStop: boolean;
  onFocus: () => void;
}) {
  const { t } = useTranslation('editor');
  const label =
    item.kind === 'key'
      ? t('animate.timeline.keyItem', {
          name: rowName,
          property: t(`animate.properties.names.${item.prop}`),
          time: formatMs(item.start),
        })
      : item.kind === 'pose'
      ? t('animate.timeline.poseItem', {
          name: rowName,
          time: formatMs(item.start),
        })
      : t('animate.timeline.barItem', {
          name: rowName,
          slot:
            item.kind === 'window'
              ? t('animate.timeline.window')
              : t(`animate.slots.${item.kind}`),
          start: formatMs(item.start),
          end: formatMs(item.end),
        });
  const interactive = item.movable && !locked;
  const common = {
    role: 'gridcell' as const,
    'data-timeline-item': item.key,
    tabIndex: tabStop ? 0 : -1,
    onFocus,
    'aria-label': label,
    'aria-selected': selected,
    'aria-disabled': !interactive || undefined,
    title: label,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        onToggle(event.shiftKey || event.metaKey || event.ctrlKey);
      }
    },
  };
  if (item.kind === 'pose' || item.kind === 'key') {
    return (
      <span
        {...common}
        className={cn(
          'absolute top-1/2 z-[1] -translate-x-1/2 -translate-y-1/2 rotate-45 touch-none rounded-[2px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--calqo-accent)]',
          item.kind === 'key' ? 'h-2.5 w-2.5' : 'h-3 w-3',
          selected
            ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent)]'
            : 'border-[var(--calqo-text-2)] bg-[var(--calqo-glass)]',
          interactive ? 'cursor-ew-resize' : 'cursor-default opacity-70',
        )}
        style={{ left }}
      />
    );
  }
  return (
    <span
      {...common}
      className={cn(
        'absolute top-1/2 z-[1] h-3.5 -translate-y-1/2 touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--calqo-accent)]',
        selected
          ? 'opacity-100 outline outline-2 outline-offset-2 outline-[var(--calqo-accent)]'
          : 'opacity-75',
        interactive
          ? 'cursor-grab active:cursor-grabbing'
          : 'cursor-default opacity-50',
      )}
      style={{
        left,
        width: Math.max(6, width),
        background: BAR_COLOR[item.kind],
      }}
    />
  );
}

/** Capture the pointer for a drag; harmless when the pointer is not active
 * (synthetic events, a pointer released before the handler ran). */
function capturePointer(event: React.PointerEvent): void {
  try {
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  } catch {
    /* capture is an optimisation only */
  }
}
