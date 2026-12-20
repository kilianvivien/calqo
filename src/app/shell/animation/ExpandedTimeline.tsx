import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Lock, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { cn } from '@/lib/utils/cn';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { TIMELINE_ZOOM, useTimelineStore } from '@/lib/state/timelineStore';
import { applyLayerAnimations } from '@/editor/commands/projectCommands';
import {
  buildTimelineRows,
  parseItemKey,
  planTimelineMove,
  snapDelta,
  stepFrame,
  type TimelineItem,
  type TimelineRow,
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
 * diamonds, snapping, keyboard nudging, zoom and a loop range. Every drag or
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

  const fps = project.clipSettings?.fps ?? 30;
  const rows = useMemo(() => buildTimelineRows(artboard), [artboard]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(600);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const [staggerOpen, setStaggerOpen] = useState(false);

  // Drop selected keys that no longer exist (undo, deleted layer, new times).
  useEffect(() => {
    const live = new Set(
      rows.flatMap((row) => row.items.map((item) => item.key)),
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

  const zoomBy = useCallback(
    (factor: number) => setZoom((pxPerSecond ?? fitPxPerSecond) * factor),
    [pxPerSecond, fitPxPerSecond, setZoom],
  );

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
    if (item.kind === 'pose') seek(item.start);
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
    setDrag({
      ...current,
      moved: true,
      delta: plan.delta,
      snapTarget:
        snap.target !== null && plan.delta === Math.round(snap.delta)
          ? snap.target
          : null,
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
      ['ArrowLeft', 'ArrowRight', ',', '.', 'Home', 'End', 'Escape'].includes(
        event.key,
      )
    ) {
      if (event.key !== 'Escape' || selectedKeys.length > 0)
        event.stopPropagation();
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const sign = event.key === 'ArrowLeft' ? -1 : 1;
      if (selectedKeys.length > 0 && !event.altKey) {
        commitMove(selectedKeys, Math.round(sign * step * frame), artboard);
      } else {
        pause();
        seek(stepFrame(timeMs, fps, sign * step, durationMs));
      }
    } else if (event.key === ',' || event.key === '.') {
      event.preventDefault();
      pause();
      seek(
        stepFrame(timeMs, fps, event.key === ',' ? -step : step, durationMs),
      );
    } else if (event.key === 'Home') {
      event.preventDefault();
      seek(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      seek(durationMs);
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

  const onWheel = (event: React.WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15);
  };

  // Ruler ticks every 0.1 / 0.5 / 1 / 5 s depending on zoom.
  const tickMs = pps > 400 ? 100 : pps > 120 ? 500 : pps > 40 ? 1000 : 5000;
  const ticks: number[] = [];
  for (let ms = 0; ms <= durationMs; ms += tickMs) ticks.push(ms);

  const dragKeys = new Set(drag?.moved ? drag.keys : []);
  const offsetFor = (item: TimelineItem) =>
    dragKeys.has(item.key) && item.movable ? (drag?.delta ?? 0) : 0;
  const selectedSet = new Set(selectedKeys);
  const selectedLayerSet = new Set(selectedLayerIds);
  const canStagger = selectedLayerIds.length >= 2;
  // Never taller than its rows: a short layer list leaves no band of empty
  // grid. Dragging the edge sets the preferred (maximum) height.
  const fittedHeight = Math.min(
    height,
    TIMELINE_CHROME + ROW_HEIGHT * Math.max(1, rows.length),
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
          if (event.key === 'ArrowUp') setHeight(fittedHeight + 16);
          if (event.key === 'ArrowDown') setHeight(fittedHeight - 16);
        }}
        className="absolute inset-x-0 -top-1 h-2 cursor-row-resize touch-none"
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
        role="grid"
        aria-label={t('animate.timeline.title')}
        aria-rowcount={rows.length}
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
            rows={rows}
            selected={selectedLayerSet}
            onSelect={selectRow}
            scrollSource={scrollRef}
          />
        </div>

        {/* Tracks */}
        <div
          ref={scrollRef}
          onWheel={onWheel}
          className="calqo-scroll relative min-w-0 flex-1 overflow-auto"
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

            {rows.map((row) => (
              <div
                key={row.layerId}
                role="row"
                className={cn(
                  'relative border-b border-[var(--calqo-divider)]/60',
                  selectedLayerSet.has(row.layerId) &&
                    'bg-[var(--calqo-accent-soft)]/40',
                )}
                style={{ height: ROW_HEIGHT }}
                onPointerDown={(event) => {
                  if (event.target === event.currentTarget) {
                    setSelectedKeys([]);
                    setSelection([row.layerId]);
                  }
                }}
              >
                {row.items.map((item) => (
                  <TimelineItemView
                    key={item.key}
                    item={item}
                    rowName={row.name}
                    locked={row.locked}
                    selected={selectedSet.has(item.key)}
                    left={xOf(item.start + offsetFor(item))}
                    width={(item.end - item.start) * pxPerMs}
                    onPointerDown={(event) => onItemPointerDown(event, item)}
                    onPointerMove={onItemPointerMove}
                    onPointerUp={onItemPointerUp}
                    onToggle={(additive) => selectItem(item, additive)}
                  />
                ))}
              </div>
            ))}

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
      <p className="sr-only" aria-live="polite">
        {t('animate.timeline.keyboardHint')}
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
  rows,
  selected,
  onSelect,
  scrollSource,
}: {
  rows: TimelineRow[];
  selected: Set<string>;
  onSelect: (row: TimelineRow, additive: boolean) => void;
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
    <div style={{ transform: `translateY(${-offset}px)` }}>
      {rows.map((row) => (
        <button
          key={row.layerId}
          type="button"
          role="rowheader"
          aria-selected={selected.has(row.layerId)}
          onClick={(event) =>
            onSelect(row, event.shiftKey || event.metaKey || event.ctrlKey)
          }
          className={cn(
            'flex w-full items-center gap-1 border-b border-[var(--calqo-divider)]/60 pr-1.5 text-left text-[10.5px]',
            selected.has(row.layerId)
              ? 'bg-[var(--calqo-accent-soft)] font-medium text-[var(--calqo-text)]'
              : 'text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]',
            !row.visible && 'opacity-50',
          )}
          style={{ height: ROW_HEIGHT, paddingLeft: 6 + row.depth * 10 }}
          title={row.name}
        >
          <span className="min-w-0 flex-1 truncate">{row.name}</span>
          {row.locked && (
            <Lock
              size={10}
              aria-label={t('animate.timeline.locked')}
              className="shrink-0 opacity-60"
            />
          )}
        </button>
      ))}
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
}) {
  const { t } = useTranslation('editor');
  const label =
    item.kind === 'pose'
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
    tabIndex: 0,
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
  if (item.kind === 'pose') {
    return (
      <span
        {...common}
        className={cn(
          'absolute top-1/2 z-[1] h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 touch-none rounded-[2px] border outline-none focus-visible:ring-2 focus-visible:ring-[var(--calqo-accent)]',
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
