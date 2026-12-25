import { useTranslation } from 'react-i18next';
import { AlertTriangle, Download } from 'lucide-react';
import { GlassButton, ModalHeader, ModalOverlay } from '@/components/glass';
import { files } from '@/lib/adapters';

export interface ImportRecovery {
  filename: string;
  rawText: string;
  message: string;
}

function slug(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'project'
  );
}

export function ImportRecoveryModal({
  failure,
  onClose,
}: {
  failure: ImportRecovery | null;
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  if (!failure) return null;

  const exportRaw = async () => {
    await files.downloadBlob(
      new Blob([failure.rawText], { type: 'application/json' }),
      `${slug(failure.filename)}-raw.json`,
    );
  };

  return (
    <ModalOverlay
      open={failure !== null}
      onClose={onClose}
      labelledBy="import-recovery-title"
      className="w-[min(520px,100%)] p-5"
    >
      <ModalHeader
        id="import-recovery-title"
        title={
          <>
            <AlertTriangle size={17} className="text-[#B7791F]" />
            {t('recovery.title')}
          </>
        }
        subtitle={t('recovery.subtitle', { filename: failure.filename })}
        onClose={onClose}
      />

      <div className="rounded-[var(--calqo-radius-sm)] border border-[#E8B339]/40 bg-[#E8B339]/10 px-3 py-2">
        <p className="text-[12px] text-[var(--calqo-text-2)]">
          {failure.message || t('export.importFailed')}
        </p>
      </div>

      <footer className="mt-5 flex justify-end gap-2">
        <GlassButton onClick={onClose}>{t('recovery.dismiss')}</GlassButton>
        <GlassButton variant="primary" onClick={exportRaw}>
          <Download size={14} />
          {t('recovery.exportRaw')}
        </GlassButton>
      </footer>
    </ModalOverlay>
  );
}
