import {
  Bandage,
  Check,
  Eraser,
  Expand,
  ImageUpscale,
  KeyRound,
  ShieldCheck,
  Stamp,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';
import type {
  ComponentProps,
  CSSProperties,
  KeyboardEvent,
  ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { GlassSlider, GlassButton } from '@/components/glass';
import type { RetouchEdit } from '@/lib/schema';

/** Presentational pieces of the retouch dialog. Styles: styles/retouch.css. */

export type RetouchTool = RetouchEdit['kind'];

const TOOLS: { id: RetouchTool; icon: LucideIcon; group?: boolean }[] = [
  { id: 'heal', icon: Bandage },
  { id: 'clone', icon: Stamp },
  { id: 'inpaint', icon: Eraser, group: true },
  { id: 'generativeFill', icon: WandSparkles },
  { id: 'expand', icon: Expand, group: true },
  { id: 'upscale', icon: ImageUpscale },
];

/** Icon rail with one sliding highlight. `group` starts a new section. */
export function ToolRail({
  value,
  disabled,
  onChange,
}: {
  value: RetouchTool;
  disabled: boolean;
  onChange: (tool: RetouchTool) => void;
}) {
  const { t } = useTranslation('editor');
  const selected = TOOLS.findIndex(({ id }) => id === value);
  function key(event: KeyboardEvent<HTMLDivElement>) {
    const step = {
      ArrowUp: -1,
      ArrowLeft: -1,
      ArrowDown: 1,
      ArrowRight: 1,
    }[event.key];
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? TOOLS.length - 1
          : step && (selected + step + TOOLS.length) % TOOLS.length;
    if (next === undefined) return;
    event.preventDefault();
    onChange(TOOLS[next].id);
    event.currentTarget
      .querySelectorAll<HTMLButtonElement>('[role="radio"]')
      [next].focus();
  }
  return (
    <div
      role="radiogroup"
      aria-label={t('retouch.tools')}
      className="retouch-rail"
      style={{ '--tool': selected } as CSSProperties}
      onKeyDown={key}
    >
      <span className="retouch-rail-pill" aria-hidden="true" />
      {TOOLS.map(({ id, icon: Icon, group }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={id === value}
          tabIndex={id === value ? 0 : -1}
          disabled={disabled}
          data-tool={id}
          data-group={group || undefined}
          onClick={() => onChange(id)}
        >
          <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>{t('retouch.' + id)}</span>
        </button>
      ))}
    </div>
  );
}

/** What is left to do with a multi-step tool. The first open step is current. */
export function Steps({ steps }: { steps: [key: string, done: boolean][] }) {
  const { t } = useTranslation('editor');
  const current = steps.findIndex(([, done]) => !done);
  return (
    <ol className="retouch-steps" aria-label={t('retouch.steps.title')}>
      {steps.map(([key, done], index) => (
        <li
          key={key}
          data-done={done || undefined}
          aria-current={index === current ? 'step' : undefined}
        >
          <span className="retouch-step-mark" aria-hidden="true">
            {done ? <Check size={12} strokeWidth={3} /> : index + 1}
          </span>
          {t('retouch.steps.' + key)}
        </li>
      ))}
    </ol>
  );
}

/** Says what an API tool sends, or that it still needs a key. */
export function ApiNote({
  ready,
  onSettings,
  children,
}: {
  ready: boolean;
  onSettings: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation('editor');
  const Icon = ready ? ShieldCheck : KeyRound;
  return (
    <div className="retouch-note" data-ready={ready || undefined}>
      <Icon size={15} aria-hidden="true" />
      <div className="grid min-w-0 gap-2">
        <p>{children}</p>
        {!ready && (
          <GlassButton className="justify-self-start" onClick={onSettings}>
            {t('generate.openSettings')}
          </GlassButton>
        )}
      </div>
    </div>
  );
}

export function SliderRow({
  label,
  text,
  adornment,
  ...input
}: {
  label: string;
  /** The current value with its unit. */
  text: string;
  adornment?: ReactNode;
} & ComponentProps<'input'>) {
  return (
    <label className="retouch-slider">
      <span className="flex items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className="flex items-center gap-2">
          {adornment}
          <span className="retouch-slider-value">{text}</span>
        </span>
      </span>
      <GlassSlider {...input} />
    </label>
  );
}
