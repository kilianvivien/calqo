import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
  GlassIconButton,
  GlassSegmentedControl,
  ModalOverlay,
} from '@/components/glass';
import { rememberAssetHashes } from '@/editor/commands/mediaCommands';
import { useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { FontsTab } from './FontsTab';
import { MediaTab } from './MediaTab';

/** Find missing files and replace images or fonts across the project (1.3).
 * It never blocks editing: broken images keep their placeholder. */
export function MediaDialog() {
  const open = useUiStore((s) => s.toolDialog?.kind === 'media');
  const project = useActiveProject();
  return open && project ? <Inner key={project.id} /> : null;
}

function Inner() {
  const { t } = useTranslation('editor');
  const project = useActiveProject()!;
  const [tab, setTab] = useState<'media' | 'fonts'>('media');
  const close = useCallback(
    () => useUiStore.getState().setToolDialog(null),
    [],
  );
  useEffect(() => {
    void rememberAssetHashes(project.id);
  }, [project.id]);
  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="media-title"
      className="glass glass-strong flex max-h-[90vh] w-[min(720px,calc(100vw-2rem))] flex-col rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <header className="mb-3 flex items-start justify-between gap-4">
        <div>
          <h2 id="media-title" className="text-[16px] font-semibold">
            {t('media.title')}
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--calqo-text-3)]">
            {t('media.subtitle')}
          </p>
        </div>
        <GlassIconButton label={t('export.close')} onClick={close}>
          <X size={15} />
        </GlassIconButton>
      </header>
      <GlassSegmentedControl
        ariaLabel={t('media.title')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'media', label: t('media.images') },
          { value: 'fonts', label: t('media.fonts') },
        ]}
      />
      {tab === 'media' ? (
        <MediaTab project={project} />
      ) : (
        <FontsTab project={project} />
      )}
    </ModalOverlay>
  );
}
