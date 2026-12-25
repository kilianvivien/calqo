import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GlassSegmentedControl,
  ModalHeader,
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
      className="flex max-h-[90vh] w-[min(720px,calc(100vw-2rem))] flex-col p-5"
    >
      <ModalHeader
        id="media-title"
        title={t('media.title')}
        subtitle={t('media.subtitle')}
        onClose={close}
      />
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
