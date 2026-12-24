import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import { GlassIconButton } from '@/components/glass';

/** Text field that replaces a name while it is edited. Enter or leaving the
 * field saves, Escape cancels, and a name in `taken` is refused. */
export function RenameField({
  name,
  taken = [],
  onRename,
  onClose,
}: {
  name: string;
  taken?: readonly string[];
  onRename: (name: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  const [value, setValue] = useState(name);
  const cancelled = useRef(false);
  const errorId = useId();
  const trimmed = value.trim();
  const duplicate = trimmed !== name && taken.includes(trimmed);
  return (
    <span className="min-w-0 flex-1">
      <input
        autoFocus
        aria-label={t('rename.field', { name })}
        aria-invalid={duplicate}
        aria-describedby={duplicate ? errorId : undefined}
        maxLength={64}
        value={value}
        className="w-full rounded-[6px] border border-[var(--calqo-accent)] bg-[var(--calqo-glass)] px-1.5 py-0.5 text-[12px] text-[var(--calqo-text)] outline-none"
        onFocus={(event) => event.target.select()}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => {
          if (!cancelled.current && trimmed && trimmed !== name && !duplicate)
            onRename(trimmed);
          onClose();
        }}
        onKeyDown={(event) => {
          // The canvas shortcuts must not see these keys.
          event.stopPropagation();
          if (event.key === 'Enter' && !duplicate) event.currentTarget.blur();
          if (event.key === 'Escape') {
            cancelled.current = true;
            onClose();
          }
        }}
      />
      {duplicate && (
        <span id={errorId} role="alert" className="block text-[11px] text-[#B42318]">
          {t('rename.taken')}
        </span>
      )}
    </span>
  );
}

export function RenameButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useTranslation('editor');
  return (
    <GlassIconButton label={t('rename.button', { name })} onClick={onClick}>
      <Pencil size={12} />
    </GlassIconButton>
  );
}
