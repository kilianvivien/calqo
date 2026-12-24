import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PointerEvent } from 'react';
import {
  appendPressure,
  stabilizeStroke,
  type PressureTrace,
} from '@/editor/canvas/freehandGeometry';
import type { BrushSettings } from '@/editor/brushes/savedBrushes';
import { BrushMark } from './BrushMark';

const HEIGHT = 96;

/** Draw once and see the same line twice: as a pen presses it, and as a mouse
 * draws it. A mouse has no pressure, so its line gets an even press. */
export function BrushTryout({ settings }: { settings: BrushSettings }) {
  const { t } = useTranslation('editor');
  const [stroke, setStroke] = useState<{
    points: number[];
    trace: PressureTrace;
  } | null>(null);
  const drawing = useRef(false);

  const sample = (event: PointerEvent<HTMLDivElement>, first: boolean) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = [event.clientX - box.left, event.clientY - box.top];
    setStroke((now) => {
      const from =
        first || !now
          ? { points: [], trace: { values: [], real: false } }
          : now;
      const trace = { values: [...from.trace.values], real: from.trace.real };
      appendPressure(trace, event.nativeEvent);
      return { points: [...from.points, ...at], trace };
    });
  };

  const points =
    stroke && stroke.points.length >= 4
      ? stabilizeStroke(stroke.points, settings.brushStabilizer)
      : undefined;
  const count = points ? points.length / 2 : 0;
  const pressed: number[] | true = !points
    ? true
    : stroke!.trace.real
      ? stroke!.trace.values
      : Array.from({ length: count }, (_, i) =>
          Math.sin((i * Math.PI) / Math.max(1, count - 1)),
        );

  return (
    <div className="space-y-1.5">
      <p className="text-[11.5px] text-[var(--calqo-text-3)]">
        {t('brushes.tryHint')}
      </p>
      <div
        role="img"
        aria-label={t('brushes.try')}
        data-testid="brush-tryout"
        className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-[12px] border border-[var(--calqo-divider)] bg-white text-[#111827]"
        onPointerDown={(event) => {
          drawing.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          sample(event, true);
        }}
        onPointerMove={(event) => drawing.current && sample(event, false)}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)}
      >
        <svg width="100%" height={HEIGHT} aria-hidden="true">
          <BrushMark settings={settings} points={points} pressures={pressed} />
        </svg>
        <span className="pointer-events-none absolute bottom-1.5 right-2 text-[10.5px] text-slate-500">
          {t('brushes.pressure')}
        </span>
      </div>
      <div
        aria-hidden="true"
        className="relative overflow-hidden rounded-[12px] border border-[var(--calqo-divider)] bg-white text-[#111827]"
      >
        <svg width="100%" height={HEIGHT}>
          <BrushMark settings={settings} points={points} />
        </svg>
        <span className="absolute bottom-1.5 right-2 text-[10.5px] text-slate-500">
          {t('brushes.mouse')}
        </span>
      </div>
    </div>
  );
}
