import {
  PlusCircle,
  MinusCircle,
  Spline,
  CornerDownRight,
  Scissors,
  Link2,
  Pentagon,
  PenTool,
  Undo2,
  Redo2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useCoarsePointer } from '@/lib/hooks/useResponsiveMode';
import { GlassButton, GlassIconButton } from '@/components/glass';
import { useUiStore, type CanvasGuide } from '@/lib/state/uiStore';
import type { CalqoArtboard, PathSegment, ShapeLayer } from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import { savePath } from '../commands/projectCommands';
import {
  contours,
  editNode,
  handle,
  pathData,
  worldNodes,
  type NodeAction,
  type Point,
} from '../paths/geometry';
import { computeSnap, SNAP_DISTANCE } from './snapping';

const nodeIcons = {
  insert: PlusCircle,
  delete: MinusCircle,
  smooth: Spline,
  corner: CornerDownRight,
  break: Scissors,
  join: Link2,
  close: Pentagon,
};

function constrained(p: Point, base: Point) {
  const angle =
    (Math.round((Math.atan2(p.y - base.y, p.x - base.x) * 4) / Math.PI) *
      Math.PI) /
    4;
  const length = Math.hypot(p.y - base.y, p.x - base.x);
  return {
    x: base.x + length * Math.cos(angle),
    y: base.y + length * Math.sin(angle),
  };
}
type Drag = {
  index: number;
  part: 'in' | 'out' | 'anchor' | 'pen';
  start: Point;
  before: PathSegment[];
};

export function PathOverlay({
  projectId,
  board,
  original,
  x,
  y,
  zoom,
}: {
  projectId: string;
  board: CalqoArtboard;
  original?: ShapeLayer;
  x: number;
  y: number;
  zoom: number;
}) {
  const { t } = useTranslation('editor');
  const [nodes, setNodes] = useState<PathSegment[]>(() =>
    original ? worldNodes(original) : [],
  );
  const [selected, select] = useState(nodes.length - 1);
  const [drawing, setDrawing] = useState(!original);
  const [guides, setGuides] = useState<CanvasGuide[]>([]);
  const [cursor, setCursor] = useState<Point>();
  const [error, setError] = useState(false);
  const drag = useRef<Drag | null>(null);
  const past = useRef<
    { nodes: PathSegment[]; drawing: boolean; selected: number }[]
  >([]);
  const future = useRef<typeof past.current>([]);
  const coarse = useCoarsePointer();
  const snap = useUiStore((s) => s.snapEnabled);
  const exit = () => useUiStore.getState().setActiveTool('select');
  const n = nodes[selected],
    paths = contours(nodes),
    active = paths.find((p) => p.includes(n));
  const first = paths.at(-1)?.[0];
  function remember() {
    past.current.push({ nodes, drawing, selected });
    future.current = [];
    if (past.current.length > 50) past.current.shift();
  }
  function undo(redo = false) {
    const old = (redo ? future : past).current.pop();
    if (old) {
      (redo ? past : future).current.push({ nodes, drawing, selected });
      setNodes(old.nodes);
      select(old.selected);
      setDrawing(old.drawing);
      setCursor(undefined);
    }
  }
  function finish(value = nodes) {
    if (value.length < 2) return;
    try {
      savePath(
        projectId,
        board.id,
        value,
        original?.name ?? t('paths.name'),
        original,
      );
      exit();
    } catch {
      setError(true);
    }
  }
  function change(action: NodeAction) {
    if (!n || !active) return;
    if (active.length === 1 && action === 'delete') {
      undo();
      return;
    }
    if (active.length < 2) return;
    if (
      nodes.length >= COLLECTION_LIMITS.pathSegments &&
      (action === 'insert' || action === 'break')
    ) {
      setError(true);
      return;
    }
    remember();
    const next = editNode(nodes, selected, action);
    setNodes(next);
    const insertAfter = action === 'insert' && (n !== active.at(-1) || n.close);
    select(Math.min(selected + (insertAfter ? 1 : 0), next.length - 1));
    setDrawing(false);
    setCursor(undefined);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        (e.target instanceof Element &&
          e.target.closest(
            'select, [contenteditable="true"], [aria-modal="true"]',
          )) ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      if (
        e.key === 'Enter' &&
        e.target instanceof HTMLButtonElement &&
        e.target.matches(':focus-visible')
      )
        return;
      if (e.key === 'Escape') exit();
      else if (e.key === 'Enter') finish();
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z')
        undo(e.shiftKey);
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y')
        undo(true);
      else if (e.key.startsWith('Arrow') && n) {
        const step = e.shiftKey ? 10 : 1;
        const dx =
          e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy =
          e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        remember();
        setNodes(
          nodes.map((a, i) =>
            i === selected ? { ...a, x: a.x + dx, y: a.y + dy } : a,
          ),
        );
      } else if (e.key === 'Backspace' || e.key === 'Delete') change('delete');
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  function position(e: PointerEvent<SVGSVGElement>, base?: Point) {
    const r = e.currentTarget.getBoundingClientRect();
    const p = {
      x: (e.clientX - r.left - x) / zoom,
      y: (e.clientY - r.top - y) / zoom,
    };
    if (base && e.shiftKey) {
      setGuides([]);
      return constrained(p, base);
    }
    if (!snap || e.altKey) {
      setGuides([]);
      return p;
    }
    const targets = board.layers
      .filter((l) => l.visible && l.id !== original?.id)
      .map((l) => ({ x: l.x, y: l.y, width: l.w, height: l.h }));
    const hit = computeSnap(
      { ...p, width: 0, height: 0 },
      targets,
      board,
      SNAP_DISTANCE / zoom,
    );
    setGuides(hit.guides);
    return { x: p.x + hit.dx, y: p.y + hit.dy };
  }
  function start(e: PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    // Suppress the compatibility mouse event on the stage after a closing
    // touch removes the overlay, or it clears the newly selected path.
    if (e.pointerType === 'touch') e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    const target = e.target as SVGElement;
    let index = Number(target.dataset.index);
    let part = target.dataset.part as Drag['part'];
    const p = position(e, drawing && !part ? nodes.at(-1) : undefined);
    if (
      drawing &&
      first &&
      nodes[index] === first &&
      paths.at(-1)!.length > 1 &&
      part === 'anchor'
    ) {
      const next = editNode(nodes, nodes.length - 1, 'close');
      if (!original) finish(next);
      else {
        remember();
        setNodes(next);
        setDrawing(false);
        setCursor(undefined);
      }
      return;
    }
    if (!part) {
      if (!drawing || nodes.length >= COLLECTION_LIMITS.pathSegments) return;
      index = nodes.length;
      part = 'pen';
      setNodes([...nodes, p]);
    }
    remember();
    select(index);
    drag.current = { index, part, start: p, before: nodes };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (!e.isPrimary) return;
    const d = drag.current;
    if (!d) {
      if (drawing) setCursor(position(e, nodes.at(-1)));
      return;
    }
    const node = nodes[d.index];
    if (!node) return;
    const base = d.part === 'anchor' ? d.start : node;
    const p = position(e, base);
    const updated = { ...node };
    const dx = p.x - base.x,
      dy = p.y - base.y;
    if (d.part === 'anchor') {
      updated.x = d.before[d.index].x + dx;
      updated.y = d.before[d.index].y + dy;
    } else {
      if (d.part === 'pen' && Math.hypot(dx, dy) * zoom < 3) return;
      const linked = !e.altKey && (d.part === 'pen' || node.smooth);
      updated.smooth = !!linked;
      if (d.part === 'in' || linked) {
        updated.inX = d.part === 'in' ? dx : -dx;
        updated.inY = d.part === 'in' ? dy : -dy;
      }
      if (d.part !== 'in' || linked) {
        updated.outX = d.part === 'in' ? -dx : dx;
        updated.outY = d.part === 'in' ? -dy : dy;
      }
    }
    const next = nodes.slice();
    next[d.index] = updated;
    setNodes(next);
    setCursor(undefined);
  }
  function end(cancel = false) {
    if (cancel && drag.current) undo();
    drag.current = null;
    setGuides([]);
  }
  const actions: NodeAction[] = [
    'insert',
    'delete',
    n?.smooth || n?.inX || n?.inY || n?.outX || n?.outY ? 'corner' : 'smooth',
  ];
  if (
    active?.at(-1)?.close ||
    (active && active.indexOf(n) > 0 && active.at(-1) !== n)
  )
    actions.push('break');
  if (active && !active.at(-1)?.close) {
    actions.push('close');
    if (paths.some((p) => p !== active && !p.at(-1)?.close))
      actions.push('join');
  }
  return (
    <>
      <svg
        tabIndex={-1}
        aria-label={t('paths.canvas')}
        className="absolute inset-0 h-full w-full touch-none cursor-crosshair"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={() => end()}
        onPointerCancel={() => end(true)}
      >
        <g transform={`translate(${x} ${y}) scale(${zoom})`}>
          {guides.map((g, i) => (
            <line
              key={i}
              x1={g.axis === 'x' ? g.position : 0}
              x2={g.axis === 'x' ? g.position : board.width}
              y1={g.axis === 'y' ? g.position : 0}
              y2={g.axis === 'y' ? g.position : board.height}
              stroke="#007aff"
              strokeWidth={1 / zoom}
              strokeDasharray={6 / zoom}
            />
          ))}
          <path
            d={pathData(nodes)}
            stroke="#007aff"
            strokeWidth={2 / zoom}
            fill={
              original?.fill.type === 'solid' ? original.fill.color : 'none'
            }
            fillOpacity={0.6}
            fillRule={original?.fillRule}
            pointerEvents="none"
          />
          {drawing && cursor && nodes.length > 0 && (
            <path
              d={pathData([nodes.at(-1)!, cursor])}
              stroke="#007aff"
              strokeWidth={1 / zoom}
              strokeDasharray={4 / zoom}
              fill="none"
              pointerEvents="none"
            />
          )}
          {n &&
            (['in', 'out'] as const).map((side) => {
              const h = handle(n, side);
              if (h.x === n.x && h.y === n.y) return null;
              return (
                <g key={side}>
                  <line
                    x1={n.x}
                    y1={n.y}
                    x2={h.x}
                    y2={h.y}
                    stroke="#007aff"
                    strokeWidth={1 / zoom}
                  />
                  <circle
                    data-index={selected}
                    data-part={side}
                    cx={h.x}
                    cy={h.y}
                    r={(coarse ? 9 : 5) / zoom}
                    fill="white"
                    stroke="#007aff"
                    strokeWidth={2 / zoom}
                    className="cursor-move"
                  />
                </g>
              );
            })}
          {nodes.map((p, i) => (
            <circle
              key={i}
              data-index={i}
              data-part="anchor"
              className="cursor-move"
              cx={p.x}
              cy={p.y}
              r={(coarse ? 10 : p === first && drawing ? 6 : 4.5) / zoom}
              strokeWidth={2 / zoom}
              stroke={i === selected ? 'white' : '#007aff'}
              fill={i === selected ? '#007aff' : 'white'}
            />
          ))}
        </g>
      </svg>
      <div className="path-palette tool-controls glass glass-strong absolute inset-x-3 bottom-14 z-20 mx-auto w-fit max-w-[calc(100%-24px)] rounded-2xl p-1.5">
        <p
          className="px-2 py-1 text-center text-[11.5px] text-[var(--calqo-text-2)]"
          role={error ? 'alert' : 'status'}
        >
          {error
            ? t('paths.error')
            : t(drawing ? 'paths.drawHint' : 'paths.editHint')}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-1">
          {active && active.length >= 2 && (
            <div className="flex flex-wrap justify-center rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-hover)]">
              {actions.map((a) => {
                const Icon = nodeIcons[a];
                return (
                  <GlassIconButton
                    key={a}
                    label={t('paths.' + a)}
                    size={coarse ? 44 : 34}
                    tooltipPlacement="top"
                    onClick={() => change(a)}
                    softDisabled={a === 'delete' && nodes.length <= 2}
                  >
                    <Icon size={16} aria-hidden="true" />
                  </GlassIconButton>
                );
              })}
              {!drawing && nodes.length > 1 && !nodes.at(-1)?.close && (
                <GlassIconButton
                  size={coarse ? 44 : 34}
                  tooltipPlacement="top"
                  label={t('paths.continue')}
                  onClick={() => {
                    select(nodes.length - 1);
                    setDrawing(true);
                  }}
                >
                  <PenTool size={16} aria-hidden="true" />
                </GlassIconButton>
              )}
            </div>
          )}
          <div className="flex items-center gap-0.5">
            <GlassIconButton
              size={coarse ? 44 : 34}
              tooltipPlacement="top"
              softDisabled={!past.current.length}
              label={t('paths.undo')}
              onClick={() => undo()}
            >
              <Undo2 size={16} aria-hidden="true" />
            </GlassIconButton>
            <GlassIconButton
              size={coarse ? 44 : 34}
              tooltipPlacement="top"
              softDisabled={!future.current.length}
              label={t('paths.redo')}
              onClick={() => undo(true)}
            >
              <Redo2 size={16} aria-hidden="true" />
            </GlassIconButton>
            <span className="mx-1 h-5 w-px bg-[var(--calqo-divider)]" />
            <GlassIconButton
              size={coarse ? 44 : 34}
              tooltipPlacement="top"
              label={t('paths.cancel')}
              onClick={exit}
            >
              <X size={16} aria-hidden="true" />
            </GlassIconButton>
            <GlassButton
              className="ml-1 pointer-coarse:h-11"
              variant="primary"
              disabled={nodes.length < 2}
              onClick={() => finish()}
            >
              {t('paths.done')}
            </GlassButton>
          </div>
        </div>
      </div>
    </>
  );
}
