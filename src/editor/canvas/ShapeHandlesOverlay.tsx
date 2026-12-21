import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { CalqoLayer, ShapeLayer } from '@/lib/schema';
import { updateLayerInActiveArtboard } from '@/editor/commands/projectCommands';
import {
  cornerHandlePositions,
  innerRatioFromHandle,
  layerCornerRadii,
  parametricPolygonPoints,
  POLYGON_SIDES,
  radiusFromHandle,
  roundedRectPath,
  starDepthHandle,
  uniformRadius,
  type CornerRadii,
  type PolygonSpec,
} from '@/editor/utils/shapeParams';

/** Screen px a handle stays in from a square corner, and per side step. */
const MIN_INSET = 14;
const SIDE_STEP = 18;

type Gesture =
  | {
      kind: 'corner';
      index: number;
      pointerId: number;
      radii: CornerRadii;
      uniform: boolean;
    }
  | { kind: 'depth'; pointerId: number; spec: PolygonSpec }
  | { kind: 'sides'; pointerId: number; spec: PolygonSpec; startX: number };

/**
 * On-canvas controls for a selected rect's corner radii and a parametric
 * polygon's sides / star depth (roadmap 1.2, Phase 2 §2). The drag previews
 * locally and commits once on release (one undo step); Escape cancels and
 * leaves the project untouched. Alt-dragging a corner edits only that corner.
 */
export function ShapeHandlesOverlay({
  projectId,
  layer,
  x,
  y,
  zoom,
}: {
  projectId: string;
  layer: CalqoLayer | null | undefined;
  x: number;
  y: number;
  zoom: number;
}) {
  const { t } = useTranslation('editor');
  const [gesture, setGesture] = useState<Gesture | null>(null);
  // Pointer (overlay px) during a drag, to place the value readout by it.
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  gestureRef.current = gesture;

  useEffect(() => {
    if (!gesture) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setGesture(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [gesture]);

  if (!layer || layer.type !== 'shape' || layer.locked || !layer.visible)
    return null;
  const shape = layer as ShapeLayer;
  const isRect = shape.shape === 'rect';
  const spec = shape.shape === 'polygon' ? shape.polygon : undefined;
  if (!isRect && !spec) return null;
  const w = shape.w;
  const h = Math.abs(shape.h);
  if (w * zoom < 24 || h * zoom < 24) return null;

  /** Pointer in layer space (undo pan/zoom, then the layer's rotation about
   * its top-left corner). */
  const toLayer = (event: PointerEvent<Element>) => {
    const svg = (event.currentTarget as Element).closest('svg')!;
    const r = svg.getBoundingClientRect();
    const ax = (event.clientX - r.left - x) / zoom - shape.x;
    const ay = (event.clientY - r.top - y) / zoom - shape.y;
    const rad = (-(shape.rotation ?? 0) * Math.PI) / 180;
    return {
      x: ax * Math.cos(rad) - ay * Math.sin(rad),
      y: ax * Math.sin(rad) + ay * Math.cos(rad),
    };
  };

  const begin = (event: PointerEvent<Element>, next: Gesture) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    try {
      (event.currentTarget as Element).setPointerCapture(event.pointerId);
    } catch {
      /* jsdom / detached nodes */
    }
    setGesture(next);
  };

  const onMove = (event: PointerEvent<Element>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== event.pointerId) return;
    const p = toLayer(event);
    const box = (event.currentTarget as Element)
      .closest('svg')!
      .getBoundingClientRect();
    setPointer({ x: event.clientX - box.left, y: event.clientY - box.top });
    if (g.kind === 'corner') {
      const r = radiusFromHandle(g.index, p, w, h);
      // Uniform rects move every corner together and Alt splits one off;
      // rects already set to independent corners do the reverse.
      const single = g.uniform ? event.altKey : !event.altKey;
      const radii = single
        ? (g.radii.map((v, i) => (i === g.index ? r : v)) as CornerRadii)
        : ([r, r, r, r] as CornerRadii);
      setGesture({ ...g, radii });
    } else if (g.kind === 'depth') {
      setGesture({
        ...g,
        spec: { ...g.spec, innerRatio: innerRatioFromHandle(g.spec, p, w, h) },
      });
    } else {
      const svg = (event.currentTarget as Element).closest('svg')!;
      const sx = event.clientX - svg.getBoundingClientRect().left;
      const sides = Math.min(
        POLYGON_SIDES.max,
        Math.max(
          POLYGON_SIDES.min,
          (spec?.sides ?? 5) + Math.round((sx - g.startX) / SIDE_STEP),
        ),
      );
      if (sides !== g.spec.sides)
        setGesture({ ...g, spec: { ...g.spec, sides } });
    }
  };

  const onUp = (event: PointerEvent<Element>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== event.pointerId) return;
    setGesture(null);
    if (g.kind === 'corner') {
      const same = uniformRadius(g.radii);
      const before = layerCornerRadii(shape);
      if (g.radii.every((v, i) => v === before[i])) return;
      updateLayerInActiveArtboard(
        projectId,
        shape.id,
        same !== null && !shape.cornerRadii
          ? { cornerRadius: same }
          : { cornerRadii: g.radii },
      );
    } else {
      const prev = shape.polygon!;
      if (prev.sides === g.spec.sides && prev.innerRatio === g.spec.innerRatio)
        return;
      updateLayerInActiveArtboard(projectId, shape.id, {
        polygon: g.spec,
        points: parametricPolygonPoints(g.spec, w, h),
      });
    }
  };

  const radii =
    gesture?.kind === 'corner' ? gesture.radii : layerCornerRadii(shape);
  const liveSpec = gesture && gesture.kind !== 'corner' ? gesture.spec : spec;
  const handleR = 5 / zoom;
  const hitR = 11 / zoom;
  const stroke = 1.5 / zoom;

  const handle = (
    key: string,
    cx: number,
    cy: number,
    label: string,
    onDown: (event: PointerEvent<SVGCircleElement>) => void,
    cursor: string,
    glyph: 'circle' | 'diamond' = 'circle',
  ) => (
    <g key={key}>
      {glyph === 'circle' ? (
        <circle
          cx={cx}
          cy={cy}
          r={handleR}
          fill="white"
          stroke="#007AFF"
          strokeWidth={stroke}
        />
      ) : (
        <rect
          x={cx - handleR * 0.85}
          y={cy - handleR * 0.85}
          width={handleR * 1.7}
          height={handleR * 1.7}
          transform={`rotate(45 ${cx} ${cy})`}
          fill="#007AFF"
          stroke="white"
          strokeWidth={stroke}
        />
      )}
      <circle
        data-testid={`shape-handle-${key}`}
        role="slider"
        aria-label={label}
        cx={cx}
        cy={cy}
        r={hitR}
        fill="transparent"
        style={{ pointerEvents: 'all', cursor }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => setGesture(null)}
      />
    </g>
  );

  const children: ReactNode[] = [];
  if (isRect) {
    if (gesture?.kind === 'corner') {
      children.push(
        <path
          key="preview"
          d={roundedRectPath(w, h, radii)}
          fill="none"
          stroke="#007AFF"
          strokeWidth={stroke}
          strokeDasharray={`${4 / zoom}`}
        />,
      );
    }
    const positions = cornerHandlePositions(w, h, radii, MIN_INSET / zoom);
    positions.forEach((pos, index) =>
      children.push(
        handle(
          `corner-${index}`,
          pos.x,
          pos.y,
          t('canvas.handles.corner'),
          (event) =>
            begin(event, {
              kind: 'corner',
              index,
              pointerId: event.pointerId,
              radii: layerCornerRadii(shape),
              uniform: !shape.cornerRadii,
            }),
          'pointer',
        ),
      ),
    );
  } else if (liveSpec) {
    if (gesture) {
      children.push(
        <polygon
          key="preview"
          points={parametricPolygonPoints(liveSpec, w, h).join(' ')}
          fill="none"
          stroke="#007AFF"
          strokeWidth={stroke}
          strokeDasharray={`${4 / zoom}`}
        />,
      );
    }
    if (liveSpec.kind === 'star') {
      const at = starDepthHandle(liveSpec, w, h);
      children.push(
        handle(
          'depth',
          at.x,
          at.y,
          t('canvas.handles.depth'),
          (event) =>
            begin(event, {
              kind: 'depth',
              pointerId: event.pointerId,
              spec: liveSpec,
            }),
          'move',
        ),
      );
    }
    // Sides sit beside the top vertex: clear of the transformer's top anchor
    // and rotation handle, and drawn as a diamond so they read differently
    // from the depth handle.
    const top = parametricPolygonPoints(liveSpec, w, h);
    children.push(
      handle(
        'sides',
        top[0] + 22 / zoom,
        top[1],
        t('canvas.handles.sides'),
        (event) => {
          const svg = (event.currentTarget as Element).closest('svg')!;
          begin(event, {
            kind: 'sides',
            pointerId: event.pointerId,
            spec: liveSpec,
            startX: event.clientX - svg.getBoundingClientRect().left,
          });
        },
        'ew-resize',
        'diamond',
      ),
    );
  }

  const readout =
    gesture?.kind === 'corner'
      ? `${t('canvas.handles.corner')} ${uniformRadius(radii) ?? radii.map(Math.round).join(' · ')}`
      : gesture?.kind === 'depth'
        ? `${t('canvas.handles.depth')} ${Math.round((1 - (gesture.spec.innerRatio ?? 0)) * 100)}%`
        : gesture
          ? `${t('canvas.handles.sides')} ${gesture.spec.sides}`
          : null;

  return (
    <>
      <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full">
        <g
          transform={`translate(${x} ${y}) scale(${zoom}) translate(${shape.x} ${shape.y}) rotate(${shape.rotation ?? 0})`}
        >
          {children}
        </g>
      </svg>
      {readout && pointer && (
        <div
          data-testid="shape-handle-readout"
          className="glass glass-strong pointer-events-none absolute z-20 rounded-lg px-2 py-1 text-[11px] font-semibold leading-tight text-[var(--calqo-text)] tabular-nums"
          style={{ left: pointer.x + 14, top: pointer.y + 14 }}
        >
          {readout}
        </div>
      )}
    </>
  );
}
