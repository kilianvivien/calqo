import { useEffect, useRef } from 'react';
import { useMaskEditor } from '@/lib/state/maskEditor';
import type { CalqoLayer } from '@/lib/schema';
import { COLLECTION_LIMITS, rasterBudgetError } from '@/lib/schema/budgets';
import { appendMaskStroke } from '../commands/projectCommands';
import { loadMask } from '../export/rasterExport';

export function MaskOverlay({
  layer,
  locale,
  x,
  y,
  zoom,
  projectId,
}: {
  layer?: CalqoLayer;
  locale: string;
  x: number;
  y: number;
  zoom: number;
  projectId: string;
}) {
  const { id, view, painting, brush } = useMaskEditor();
  const preview = useRef<HTMLCanvasElement>(null);
  const points = useRef<number[]>([]);
  const mask = layer?.layerMask;
  const active =
    layer &&
    layer.id === id &&
    mask &&
    !mask.disabled &&
    !rasterBudgetError(Math.ceil(layer.w), Math.ceil(layer.h), 1);
  useEffect(() => {
    const canvas = preview.current;
    if (!active || !view || !canvas) return;
    let cancelled = false;
    void loadMask(layer, locale).then((bitmap) => {
      if (!bitmap || cancelled) return;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
    });
    return () => {
      cancelled = true;
    };
  }, [active, layer, locale, view]);
  if (!active) return null;
  const paint =
    painting &&
    mask.kind === 'brush' &&
    mask.maskStrokes.length < COLLECTION_LIMITS.maskStrokes;
  if (!view && !paint) return null;
  const add = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget,
      p = points.current;
    const clamp = (n: number) =>
      Math.round(Math.max(0, Math.min(1, n)) * 10000) / 10000;
    const a = clamp(e.nativeEvent.offsetX / (layer.w * zoom)),
      b = clamp(e.nativeEvent.offsetY / (layer.h * zoom));
    if (
      p.length >= 8192 ||
      (p.length &&
        Math.hypot(
          (a - p[p.length - 2]) * layer.w,
          (b - p[p.length - 1]) * layer.h,
        ) < 1)
    )
      return;
    const ctx = canvas.getContext('2d')!;
    ctx.lineWidth = brush.size;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0,122,255,.35)';
    ctx.beginPath();
    ctx.moveTo((p.at(-2) ?? a) * canvas.width, (p.at(-1) ?? b) * canvas.height);
    ctx.lineTo(a * canvas.width + 0.001, b * canvas.height);
    ctx.stroke();
    p.push(a, b);
  };
  return (
    <div
      style={{
        position: 'absolute',
        left: x + layer.x * zoom,
        top: y + layer.y * zoom,
        width: layer.w * zoom,
        height: layer.h * zoom,
        transformOrigin: '0 0',
        transform: 'rotate(' + layer.rotation + 'deg)',
        pointerEvents: 'none',
      }}
    >
      {view && (
        <canvas
          ref={preview}
          width={Math.ceil(layer.w)}
          height={Math.ceil(layer.h)}
          className="absolute inset-0 size-full"
        />
      )}
      {paint && (
        <canvas
          data-testid="mask-paint"
          width={Math.ceil(layer.w)}
          height={Math.ceil(layer.h)}
          className="absolute inset-0 size-full cursor-crosshair touch-none pointer-events-auto"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            points.current = [];
            add(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) add(e);
          }}
          onPointerUp={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            add(e);
            const saved = appendMaskStroke(projectId, layer.id, {
              ...brush,
              points: points.current,
            });
            if (!saved) useMaskEditor.setState({ full: true, painting: false });
          }}
          onLostPointerCapture={(e) => {
            const c = e.currentTarget;
            c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
            points.current = [];
          }}
        />
      )}
    </div>
  );
}
