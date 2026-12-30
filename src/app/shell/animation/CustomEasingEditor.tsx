import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassSlider } from '@/components/glass';
import {
  BEZIER_Y_RANGE,
  EASING_STEPS,
  MAX_SPRING_BOUNCE,
  type BezierEasing,
  type SpringEasing,
  type StepsEasing,
} from '@/lib/schema';
import { getEasingFn } from '@/editor/animation/easing';
import { moveHandle } from './customEasing';

const WIDTH = 200;
const HEIGHT = 150;
const PAD = 10;
const SPAN = BEZIER_Y_RANGE.max - BEZIER_Y_RANGE.min;

const xOf = (x: number) => PAD + x * (WIDTH - PAD * 2);
const yOf = (y: number) =>
  PAD + ((BEZIER_Y_RANGE.max - y) / SPAN) * (HEIGHT - PAD * 2);

const STEPS: Record<string, [number, number]> = {
  ArrowLeft: [-0.05, 0],
  ArrowRight: [0.05, 0],
  ArrowUp: [0, 0.05],
  ArrowDown: [0, -0.05],
};

/** Shape a custom curve by dragging its two handles, or with the arrow keys.
 * A drag changes the project once, when it ends. */
export function CurveEditor({
  value,
  onChange,
}: {
  value: BezierEasing;
  onChange: (value: BezierEasing) => void;
}) {
  const { t } = useTranslation('editor');
  const svgRef = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<BezierEasing | null>(null);
  const curve = draft ?? value;

  const dragTo = (handle: 1 | 2, event: React.PointerEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const px = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const py = ((event.clientY - rect.top) / rect.height) * HEIGHT;
    setDraft(
      moveHandle(
        curve,
        handle,
        (px - PAD) / (WIDTH - PAD * 2),
        BEZIER_Y_RANGE.max - ((py - PAD) / (HEIGHT - PAD * 2)) * SPAN,
      ),
    );
  };

  const path = `M${xOf(0)},${yOf(0)} C${xOf(curve.x1)},${yOf(curve.y1)} ${xOf(curve.x2)},${yOf(curve.y2)} ${xOf(1)},${yOf(1)}`;
  const handles = [
    { id: 1 as const, x: curve.x1, y: curve.y1, fromX: 0, fromY: 0 },
    { id: 2 as const, x: curve.x2, y: curve.y2, fromX: 1, fromY: 1 },
  ];

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="group"
      aria-label={t('animate.curve.editor')}
      className="mt-2 w-full touch-none rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-hover)] text-[var(--calqo-text)]"
    >
      {[0, 1].map((y) => (
        <line
          key={y}
          x1={xOf(0)}
          x2={xOf(1)}
          y1={yOf(y)}
          y2={yOf(y)}
          stroke="currentColor"
          strokeOpacity={0.2}
        />
      ))}
      <path d={path} fill="none" stroke="currentColor" strokeWidth={2} />
      {handles.map(({ id, x, y, fromX, fromY }) => (
        <g key={id} className="text-[var(--calqo-accent)]">
          <line
            x1={xOf(fromX)}
            y1={yOf(fromY)}
            x2={xOf(x)}
            y2={yOf(y)}
            stroke="currentColor"
          />
          <circle
            cx={xOf(x)}
            cy={yOf(y)}
            r={6}
            fill="currentColor"
            role="slider"
            tabIndex={0}
            aria-roledescription={t('animate.curve.handleRole')}
            aria-label={t(
              id === 1 ? 'animate.curve.handleIn' : 'animate.curve.handleOut',
            )}
            aria-valuemin={0}
            aria-valuemax={1}
            aria-valuenow={x}
            aria-valuetext={t('animate.curve.handleValue', {
              x: x.toFixed(2),
              y: y.toFixed(2),
            })}
            className="cursor-grab outline-none focus-visible:stroke-[var(--calqo-text)] focus-visible:[stroke-width:2]"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              dragTo(id, event);
            }}
            onPointerMove={(event) => {
              if (draft) dragTo(id, event);
            }}
            onPointerUp={() => {
              if (draft) onChange(draft);
              setDraft(null);
            }}
            onPointerCancel={() => setDraft(null)}
            onKeyDown={(event) => {
              const step = STEPS[event.key];
              if (!step) return;
              event.preventDefault();
              // The canvas nudges the selection with the same keys.
              event.stopPropagation();
              const by = event.shiftKey ? 4 : 1;
              onChange(
                moveHandle(curve, id, x + step[0] * by, y + step[1] * by),
              );
            }}
          />
        </g>
      ))}
    </svg>
  );
}

/** Choose how lively a spring is. */
export function SpringEditor({
  value,
  onChange,
}: {
  value: SpringEasing;
  onChange: (value: SpringEasing) => void;
}) {
  const { t } = useTranslation('editor');
  const [draft, setDraft] = useState<SpringEasing | null>(null);
  const spring = draft ?? value;
  const fn = getEasingFn(spring);
  const points = Array.from({ length: 101 }, (_, i) => {
    const y = fn(i / 100);
    return `${xOf(i / 100).toFixed(1)},${yOf(y).toFixed(1)}`;
  });
  const commit = () => {
    if (draft && draft.bounce !== value.bounce) onChange(draft);
    setDraft(null);
  };
  return (
    <div className="mt-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        aria-hidden="true"
        className="w-full rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-hover)] text-[var(--calqo-text)]"
      >
        <line
          x1={xOf(0)}
          x2={xOf(1)}
          y1={yOf(1)}
          y2={yOf(1)}
          stroke="currentColor"
          strokeOpacity={0.2}
        />
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinejoin="round"
        />
      </svg>
      <label className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--calqo-text-2)]">
        {t('animate.curve.bounce')}
        <GlassSlider
          min={0}
          max={MAX_SPRING_BOUNCE}
          step={0.05}
          value={spring.bounce}
          onChange={(event) =>
            setDraft({ type: 'spring', bounce: Number(event.target.value) })
          }
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
          className="min-w-0 flex-1"
        />
        <span className="w-8 text-right tabular-nums">
          {Math.round((spring.bounce / MAX_SPRING_BOUNCE) * 100)}%
        </span>
      </label>
    </div>
  );
}

export function StepsEditor({
  value,
  onChange,
}: {
  value: StepsEasing;
  onChange: (value: StepsEasing) => void;
}) {
  const { t } = useTranslation('editor');
  const [draft, setDraft] = useState<number | null>(null);
  const count = draft ?? value.count;
  const commit = () => {
    if (draft !== null && draft !== value.count)
      onChange({ type: 'steps', count: draft });
    setDraft(null);
  };
  return (
    <label className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--calqo-text-2)]">
      {t('animate.curve.steps')}
      <GlassSlider
        min={EASING_STEPS.min}
        max={EASING_STEPS.max}
        step={1}
        value={count}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="min-w-0 flex-1"
      />
      <span className="w-6 text-right tabular-nums">{count}</span>
    </label>
  );
}
