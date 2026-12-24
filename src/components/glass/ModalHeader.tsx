import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { GlassIconButton } from './GlassIconButton';

/** Title, one line of help and the close button, the same in every dialog. */
export function ModalHeader({
  id,
  title,
  subtitle,
  onClose,
  children,
}: {
  /** Matches `labelledBy` on the overlay. */
  id: string;
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  /** Extra controls, before the close button. */
  children?: ReactNode;
}) {
  const { t } = useTranslation('common');
  return (
    <header className="mb-4 flex shrink-0 items-start justify-between gap-4">
      <div className="min-w-0">
        <h2
          id={id}
          className="flex items-center gap-2 text-[16px] font-semibold leading-7 tracking-tight text-[var(--calqo-text)]"
        >
          {title}
        </h2>
        {subtitle && (
          <p className="text-[12px] text-[var(--calqo-text-3)]">{subtitle}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 text-[12.5px]">
        {children}
        <GlassIconButton
          label={t('actions.close')}
          showTitle={false}
          onClick={onClose}
        >
          <X size={15} />
        </GlassIconButton>
      </div>
    </header>
  );
}
