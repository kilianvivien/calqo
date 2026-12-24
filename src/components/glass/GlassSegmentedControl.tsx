import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
  /** Shown as a tooltip when the segment is unavailable. */
  disabledReason?: string;
  /** When set, the segment shows this icon instead of the text; `label` stays
   * the accessible name (aria-label + tooltip). */
  icon?: ReactNode;
  /** Appended to the tooltip to explain what picking the segment does. */
  hint?: string;
}

interface GlassSegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
  /** Keep the compact icon at narrow widths and reveal its label on desktop. */
  showLabels?: boolean;
}

/** One-of-N segmented control with a raised thumb on the active segment. The
 * solid accent stays reserved for the one primary action on a surface. */
export function GlassSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  showLabels = false,
}: GlassSegmentedControlProps<T>) {
  const track = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  // One thumb slides between the choices, so it follows the chosen button.
  useLayoutEffect(() => {
    const element = track.current;
    if (!element) return;
    const measure = () => {
      const chosen = element.querySelector<HTMLElement>(
        '[aria-checked="true"]',
      );
      setThumb((current) => {
        if (!chosen) return null;
        const next = {
          left: chosen.offsetLeft,
          top: chosen.offsetTop,
          width: chosen.offsetWidth,
          height: chosen.offsetHeight,
        };
        return current &&
          current.left === next.left &&
          current.top === next.top &&
          current.width === next.width &&
          current.height === next.height
          ? current
          : next;
      });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [value, options]);

  return (
    <div
      ref={track}
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        'relative inline-flex gap-0.5 rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-track)] p-0.5',
        className,
      )}
    >
      {thumb && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-0 rounded-[8px] bg-[var(--calqo-control)] shadow-[var(--calqo-control-shadow)] transition-[transform,width] duration-[var(--calqo-t-base)] ease-[var(--calqo-ease-out)] motion-reduce:transition-none"
          style={{
            width: thumb.width,
            height: thumb.height,
            transform: `translate(${thumb.left}px, ${thumb.top}px)`,
          }}
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value;
        const iconOnly = opt.icon != null;
        const tooltip = opt.hint
          ? `${opt.label} — ${opt.hint}`
          : iconOnly
            ? opt.label
            : undefined;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={
              !opt.disabled &&
              (active ||
                (!options.some(
                  (option) => option.value === value && !option.disabled,
                ) &&
                  options.find((option) => !option.disabled)?.value ===
                    opt.value))
                ? 0
                : -1
            }
            disabled={opt.disabled}
            aria-label={iconOnly ? opt.label : undefined}
            title={opt.disabledReason ?? tooltip}
            onClick={() => onChange(opt.value)}
            onKeyDown={(event) => {
              const keys = [
                'ArrowLeft',
                'ArrowRight',
                'ArrowUp',
                'ArrowDown',
                'Home',
                'End',
              ];
              if (!keys.includes(event.key)) return;
              event.preventDefault();
              const enabled = options.filter((option) => !option.disabled);
              const index = enabled.findIndex(
                (option) => option.value === opt.value,
              );
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? enabled.length - 1
                    : (index +
                        (event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                          ? -1
                          : 1) +
                        enabled.length) %
                      enabled.length;
              const option = enabled[next];
              if (!option) return;
              onChange(option.value);
              const buttons =
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                  'button:not(:disabled)',
                );
              buttons?.[next]?.focus();
            }}
            className={cn(
              'relative flex items-center justify-center whitespace-nowrap rounded-[8px] h-6 text-[11.5px] font-medium',
              iconOnly
                ? showLabels
                  ? 'w-7 min-[1180px]:w-auto min-[1180px]:gap-1.5 min-[1180px]:px-2.5'
                  : 'w-7'
                : 'px-2.5',
              'transition-colors duration-[var(--calqo-t-fast)]',
              opt.disabled && 'cursor-not-allowed opacity-45',
              active
                ? 'font-semibold text-[var(--calqo-text)]'
                : 'text-[var(--calqo-text-2)] enabled:hover:text-[var(--calqo-text)]',
            )}
          >
            {opt.icon ?? opt.label}
            {iconOnly && showLabels && (
              <span className="hidden min-[1180px]:inline">{opt.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
