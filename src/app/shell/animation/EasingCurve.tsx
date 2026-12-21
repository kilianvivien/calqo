import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import type { Easing } from '@/lib/schema';
import { getEasingFn } from '@/editor/animation/easing';
import { cn } from '@/lib/utils/cn';

const EASINGS: Easing[] = [
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'overshoot',
  'bounce',
];

/** A small plot of an easing curve. Overshoot leaves headroom above 1. */
export function EasingCurve({
  easing,
  size = 28,
  className,
}: {
  easing: Easing;
  size?: number;
  className?: string;
}) {
  const fn = getEasingFn(easing);
  const pad = size * 0.14;
  const inner = size - pad * 2;
  // Map output −0.2…1.2 to the box so overshoot stays visible.
  const yOf = (v: number) => pad + inner * (1 - (v + 0.2) / 1.4);
  const points: string[] = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    points.push(`${(pad + inner * t).toFixed(2)},${yOf(fn(t)).toFixed(2)}`);
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <line
        x1={pad}
        x2={pad + inner}
        y1={yOf(1)}
        y2={yOf(1)}
        stroke="currentColor"
        strokeOpacity={0.15}
      />
      <line
        x1={pad}
        x2={pad + inner}
        y1={yOf(0)}
        y2={yOf(0)}
        stroke="currentColor"
        strokeOpacity={0.15}
      />
      <polyline
        points={points.join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Curve editor for an easing (roadmap 1.2, Phase 1 §2). It previews every
 * supported curve and offers a reset to the default. Free-form Bézier curves
 * stay disabled until they round-trip through the schema, MCP and exporters
 * (see docs/plan.md, Phase 1 §2 notes).
 */
export function EasingPicker({
  value,
  defaultValue,
  onChange,
  label,
}: {
  value: Easing;
  defaultValue: Easing;
  onChange: (easing: Easing) => void;
  label: string;
}) {
  const { t } = useTranslation('editor');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={`${label}: ${t(`animate.easings.${value}`)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] py-0.5 pl-0.5 pr-2 text-[11.5px] text-[var(--calqo-text)] hover:bg-[var(--calqo-hover)]"
      >
        <EasingCurve
          easing={value}
          size={22}
          className="text-[var(--calqo-accent)]"
        />
        {t(`animate.easings.${value}`)}
      </button>
      {open && (
        <div
          className="absolute right-0 top-full z-30 mt-1 w-[220px] rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] p-2 shadow-lg backdrop-blur"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <div
            id={listId}
            role="listbox"
            aria-label={label}
            className="grid grid-cols-3 gap-1"
          >
            {EASINGS.map((easing) => (
              <button
                key={easing}
                type="button"
                role="option"
                aria-selected={easing === value}
                onClick={() => {
                  onChange(easing);
                  setOpen(false);
                }}
                className={cn(
                  'flex flex-col items-center gap-0.5 rounded-[var(--calqo-radius-sm)] border px-1 py-1 text-[10px]',
                  easing === value
                    ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]'
                    : 'border-transparent text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]',
                )}
              >
                <EasingCurve easing={easing} size={36} />
                <span className="truncate">
                  {t(`animate.easings.${easing}`)}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={value === defaultValue}
            onClick={() => {
              onChange(defaultValue);
              setOpen(false);
            }}
            className="mt-1.5 inline-flex items-center gap-1 rounded-[var(--calqo-radius-sm)] px-1.5 py-1 text-[11px] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] disabled:opacity-40"
          >
            <RotateCcw size={11} />
            {t('animate.curve.reset')}
          </button>
        </div>
      )}
    </div>
  );
}
