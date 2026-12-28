import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import type { Easing, EasingName } from '@/lib/schema';
import { getEasingFn, sameEasing } from '@/editor/animation/easing';
import { cn } from '@/lib/utils/cn';
import { CurveEditor, SpringEditor, StepsEditor } from './CustomEasingEditor';
import { DEFAULT_SPRING, DEFAULT_STEPS, curveFrom } from './customEasing';

const EASINGS: EasingName[] = [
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
 * Curve editor for an easing. It previews the named curves, lets people shape
 * their own curve or spring, and offers a reset to the default.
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
  const popoverRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const name = t(
    `animate.easings.${typeof value === 'string' ? value : value.type}`,
  );
  const options: { key: string; easing: Easing; selected: boolean }[] = [
    ...EASINGS.map((easing) => ({
      key: easing,
      easing,
      selected: easing === value,
    })),
    {
      key: 'bezier',
      easing: curveFrom(value),
      selected: typeof value === 'object' && value.type === 'bezier',
    },
    {
      key: 'spring',
      easing:
        typeof value === 'object' && value.type === 'spring'
          ? value
          : DEFAULT_SPRING,
      selected: typeof value === 'object' && value.type === 'spring',
    },
    {
      key: 'steps',
      easing:
        typeof value === 'object' && value.type === 'steps'
          ? value
          : DEFAULT_STEPS,
      selected: typeof value === 'object' && value.type === 'steps',
    },
  ];

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  // The editor of a curve or spring can end below the edge of the panel.
  const kind = typeof value === 'string' ? 'named' : value.type;
  useEffect(() => {
    if (open) popoverRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open, kind]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={`${label}: ${name}`}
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
        {name}
      </button>
      {open && (
        <div
          ref={popoverRef}
          className="absolute right-0 top-full z-30 mt-1 w-[220px] rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] bg-[var(--calqo-surface-modal)] p-2 shadow-lg"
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
            {options.map(({ key, easing, selected }) => (
              <button
                key={key}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  if (!selected) onChange(easing);
                  // A custom curve or spring still has to be shaped.
                  if (typeof easing === 'string') setOpen(false);
                }}
                className={cn(
                  'flex flex-col items-center gap-0.5 rounded-[var(--calqo-radius-sm)] border px-1 py-1 text-[10px]',
                  selected
                    ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]'
                    : 'border-transparent text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]',
                )}
              >
                <EasingCurve easing={easing} size={36} />
                <span className="truncate">
                  {t(`animate.easings.${key}`)}
                </span>
              </button>
            ))}
          </div>
          {typeof value === 'object' &&
            (value.type === 'bezier' ? (
              <CurveEditor value={value} onChange={onChange} />
            ) : value.type === 'spring' ? (
              <SpringEditor value={value} onChange={onChange} />
            ) : (
              <StepsEditor value={value} onChange={onChange} />
            ))}
          <button
            type="button"
            disabled={sameEasing(value, defaultValue)}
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
