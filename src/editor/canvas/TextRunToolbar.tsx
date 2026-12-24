import {
  Bold,
  Eraser,
  FoldHorizontal,
  Italic,
  Underline,
  UnfoldHorizontal,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RunAction } from '@/editor/typography/runActions';

export function TextRunToolbar({
  disabled,
  active = {},
  swatches = [],
  onAction,
  className = '',
  style,
}: {
  style?: React.CSSProperties;
  /** No selection to style. */
  disabled: boolean;
  /** Styles the whole selection already has. */
  active?: Partial<Record<'bold' | 'italic' | 'underline', boolean>>;
  swatches?: string[];
  onAction: (action: RunAction) => void;
  className?: string;
}) {
  const { t } = useTranslation('editor');
  const buttons: { action: RunAction; label: string; icon: typeof Bold }[] = [
    { action: 'bold', label: t('textRuns.bold'), icon: Bold },
    { action: 'italic', label: t('textRuns.italic'), icon: Italic },
    { action: 'underline', label: t('textRuns.underline'), icon: Underline },
    { action: 'trackIn', label: t('textRuns.trackIn'), icon: FoldHorizontal },
    {
      action: 'trackOut',
      label: t('textRuns.trackOut'),
      icon: UnfoldHorizontal,
    },
    { action: 'clear', label: t('textRuns.clear'), icon: Eraser },
  ];
  return (
    <div
      role="toolbar"
      aria-label={t('textRuns.toolbar')}
      className={`flex items-center gap-0.5 ${className}`}
      style={style}
      // Keep the text field focused and its selection intact.
      onMouseDown={(event) => event.preventDefault()}
    >
      {buttons.map(({ action, label, icon: Icon }) => (
        <button
          key={label}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={
            action === 'bold' || action === 'italic' || action === 'underline'
              ? Boolean(active[action])
              : undefined
          }
          disabled={disabled}
          onClick={() => onAction(action)}
          className="flex h-7 w-7 items-center justify-center rounded-[var(--calqo-radius-xs)] text-[var(--calqo-text-2)] transition-colors hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:opacity-35 aria-pressed:bg-[var(--calqo-accent-soft)] aria-pressed:text-[var(--calqo-accent)]"
        >
          <Icon size={13} />
        </button>
      ))}
      {swatches.slice(0, 6).map((color) => (
        <button
          key={color}
          type="button"
          title={t('textRuns.color', { color })}
          aria-label={t('textRuns.color', { color })}
          disabled={disabled}
          onClick={() => onAction({ color })}
          className="ml-0.5 h-5 w-5 rounded-full border border-[var(--calqo-divider)] disabled:opacity-35"
          style={{ background: color }}
        />
      ))}
    </div>
  );
}
