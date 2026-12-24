import { GlassSegmentedControl } from '@/components/glass';
import { useTranslation } from 'react-i18next';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { useDisclosure } from '@/lib/state/disclosure';
import {
  beginHistoryCoalescing,
  endHistoryCoalescing,
} from '@/editor/commands/projectCommands';

/** Shared inspector rows: sections, labelled numbers, sliders and selects. */

export function Section({
  title,
  children,
  collapsible = true,
  defaultOpen = true,
}: {
  title: string;
  children: React.ReactNode;
  /** When set (default), the section header toggles its body open/closed. */
  collapsible?: boolean;
  /** Initial open state for a collapsible section. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useDisclosure(title, defaultOpen);

  if (!collapsible) {
    return (
      <section>
        <div className="mb-2">
          <span className="eyebrow">{title}</span>
        </div>
        <div className="glass-thin rounded-[var(--calqo-radius-sm)] p-1">
          {children}
        </div>
      </section>
    );
  }

  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="mb-2 flex w-full items-center gap-1 text-left"
      >
        <ChevronRight
          size={12}
          className={`shrink-0 text-[var(--calqo-text-3)] transition-transform ${
            open ? 'rotate-90' : ''
          }`}
        />
        <span className="eyebrow">{title}</span>
      </button>
      {open && (
        <div className="glass-thin rounded-[var(--calqo-radius-sm)] p-1">
          {children}
        </div>
      )}
    </section>
  );
}

/** Controls few layers need, behind one disclosure that stays as it was left. */
export function MoreOptions({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation('editor');
  const [open, setOpen] = useDisclosure('more', false);
  return (
    <div className="flex flex-col gap-4 border-t border-[var(--calqo-divider)] pt-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1 text-left text-[12px] font-medium text-[var(--calqo-text-2)]"
      >
        <ChevronRight
          size={12}
          aria-hidden="true"
          className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
        />
        {t('properties.more')}
      </button>
      {open && children}
    </div>
  );
}

export function Row({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1.5 text-[12px]">
      <span className="text-[var(--calqo-text-3)]">{label}</span>
      <span
        title={value}
        className={`truncate text-[var(--calqo-text-2)] ${mono ? 'mono text-[11px]' : ''}`}
      >
        {value}
      </span>
    </div>
  );
}

export function NumberField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]">
      <span className="text-[var(--calqo-text-3)]">{label}</span>
      <input
        type="number"
        value={Number.isFinite(value) ? Math.round(value * 100) / 100 : 0}
        min={min}
        max={max}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(next);
        }}
        className="h-8 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[12.5px] text-[var(--calqo-text)] outline-none transition-colors focus:border-[var(--calqo-accent)] focus:ring-2 focus:ring-[var(--calqo-accent-ring)]"
      />
    </label>
  );
}

/** Two short numbers a row, such as a position or a size. */
export function NumberGrid({
  fields,
}: {
  fields: {
    label: string;
    value: number;
    min?: number;
    onChange: (value: number) => void;
  }[];
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5 px-2 py-1">
      {fields.map(({ label, value, min, onChange }) => (
        <label
          key={label}
          className="flex h-8 min-w-0 items-center gap-1.5 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] focus-within:border-[var(--calqo-accent)] focus-within:ring-2 focus-within:ring-[var(--calqo-accent-ring)]"
        >
          <span className="w-3 shrink-0 text-[var(--calqo-text-3)]">
            {label}
          </span>
          <input
            type="number"
            value={Number.isFinite(value) ? Math.round(value * 100) / 100 : 0}
            min={min}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (Number.isFinite(next)) onChange(next);
            }}
            className="w-full min-w-0 bg-transparent text-[var(--calqo-text)] outline-none"
          />
        </label>
      ))}
    </div>
  );
}

/** One choice out of a few, shown as pictures. The names are tooltips. */
export function IconChoice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; icon: React.ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]">
      <span className="text-[var(--calqo-text-3)]">{label}</span>
      <GlassSegmentedControl
        ariaLabel={label}
        className="flex w-full [&>button]:flex-1"
        value={value}
        onChange={onChange}
        options={options}
      />
    </div>
  );
}

/** Actions side by side, each an icon over one word. */
export function ActionTile({
  icon: Icon,
  label,
  name,
  onClick,
}: {
  icon: LucideIcon;
  /** The word that is shown. */
  label: string;
  /** The full name, for the tooltip and screen readers. */
  name: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={name}
      aria-label={name}
      onClick={onClick}
      className="flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-[var(--calqo-radius-sm)] text-[11px] text-[var(--calqo-text-2)] transition-colors hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]"
    >
      <Icon size={15} aria-hidden="true" />
      {label}
    </button>
  );
}

export function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]">
      <span className="text-[var(--calqo-text-3)]">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 text-[12.5px] text-[var(--calqo-text)] outline-none transition-colors focus:border-[var(--calqo-accent)] focus:ring-2 focus:ring-[var(--calqo-accent-ring)]"
      />
    </label>
  );
}

/** Paired slider + number field for high-frequency numeric values. The slider
 * gives a fast tactile sweep; the number keeps exact entry (plan Phase I/J). */
export function SliderField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  const safe = Number.isFinite(value) ? value : min;
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]">
      <span className="text-[var(--calqo-text-3)]">{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <input
          type="range"
          aria-label={label}
          value={safe}
          min={min}
          max={max}
          step={step}
          // A drag fires many change events; coalesce them into one undo step.
          onPointerDown={beginHistoryCoalescing}
          onPointerUp={endHistoryCoalescing}
          onBlur={endHistoryCoalescing}
          onChange={(event) => onChange(clamp(Number(event.target.value)))}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--calqo-accent)]"
        />
        <input
          type="number"
          aria-label={`${label} value`}
          value={Math.round(safe * 100) / 100}
          min={min}
          max={max}
          step={step}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isFinite(next)) onChange(clamp(next));
          }}
          className="h-8 w-14 shrink-0 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] text-[var(--calqo-text)] outline-none transition-colors focus:border-[var(--calqo-accent)] focus:ring-2 focus:ring-[var(--calqo-accent-ring)]"
        />
      </div>
    </div>
  );
}

/** A quiet full-width text button used for inline image actions. An optional
 * leading icon keeps the image-tool buttons (crop, replace, cut-out) coherent. */
export function InlineButton({
  label,
  onClick,
  disabled,
  icon: Icon,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  icon?: LucideIcon;
}) {
  return (
    <div className="px-2 py-1.5">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] px-3 text-[12px] text-[var(--calqo-text-2)] transition-colors hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
      >
        {Icon && <Icon size={13} className="shrink-0" />}
        {label}
      </button>
    </div>
  );
}

export function SelectField({
  label,
  value,
  options,
  onChange,
  title,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  /** What the choice is for, as a tooltip. */
  title?: string;
}) {
  return (
    <label
      title={title}
      className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]"
    >
      <span className="text-[var(--calqo-text-3)]">{label}</span>
      <select
        title={options.find((option) => option.value === value)?.label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12.5px] text-[var(--calqo-text)] outline-none transition-colors focus:border-[var(--calqo-accent)]"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}
