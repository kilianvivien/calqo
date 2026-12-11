import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, GlassSegmentedControl } from '@/components/glass';
import { useFeatureFlag } from '@/lib/flags';
import { useUiStore } from '@/lib/state/uiStore';
import type { CalqoLayer } from '@/lib/schema';
import {
  pathOperation,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';
import type { PathAction } from '@/editor/paths/operations';

export function PathControls({
  projectId,
  layers,
  locale = '',
}: {
  projectId: string;
  layers: CalqoLayer[];
  locale?: string;
}) {
  const enabled = useFeatureFlag('paths');
  const { t } = useTranslation('editor');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [warning, setWarning] = useState(false);
  const edit = useUiStore((s) => s.editPath);
  if (
    !enabled ||
    !layers.length ||
    layers.some(
      (l) =>
        l.locked ||
        !l.visible ||
        !(
          (l.type === 'shape' && l.shape !== 'arrow') ||
          (l.type === 'text' && layers.length === 1)
        ),
    )
  )
    return null;
  const layer = layers[0];
  const single = layers.length === 1;
  const path =
    single && layer.type === 'shape' && layer.shape === 'path' ? layer : null;
  async function run(action: PathAction) {
    setBusy(true);
    setError(false);
    try {
      await pathOperation(
        projectId,
        layers.map((l) => l.id),
        action,
        locale,
        t('paths.name') +
          ' · ' +
          (layer.type === 'text' ? locale : t('paths.' + action)),
      );
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      setWarning(false);
    }
  }
  const actions: PathAction[] = single
    ? []
    : ['union', 'subtract', 'intersect', 'exclude'];
  if (single && layer.type === 'shape') {
    if (!path) actions.push('convert');
    if (path || layer.shape === 'freehand') actions.push('simplify');
  }
  if (
    layers.length === 2 &&
    layers.every(
      (l) =>
        l.type === 'shape' &&
        (l.shape === 'line' ||
          l.shape === 'freehand' ||
          (l.shape === 'path' && !l.pathSegments?.at(-1)?.close)),
    )
  )
    actions.push('join');
  return (
    <fieldset
      disabled={busy}
      className="flex flex-wrap items-center gap-1.5 px-2 text-xs"
    >
      {path && (
        <>
          <GlassButton onClick={() => edit(path.id)}>
            {t('paths.edit')}
          </GlassButton>
          <GlassSegmentedControl
            ariaLabel={t('paths.rule')}
            value={path.fillRule ?? 'nonzero'}
            onChange={(fillRule) =>
              updateLayerInActiveArtboard(projectId, path.id, { fillRule })
            }
            options={(['nonzero', 'evenodd'] as const).map((value) => ({
              value,
              label: t('paths.' + value),
            }))}
          />
        </>
      )}
      {layer.type === 'text' &&
        (!warning ? (
          <GlassButton onClick={() => setWarning(true)}>
            {t('paths.outline')}
          </GlassButton>
        ) : (
          <>
            <p>{t('paths.warning', { locale })}</p>
            <GlassButton onClick={() => setWarning(false)}>
              {t('paths.cancel')}
            </GlassButton>
            <GlassButton onClick={() => void run('convert')}>
              {t('paths.convert')}
            </GlassButton>
          </>
        ))}
      {actions.map((a) => (
        <GlassButton key={a} onClick={() => void run(a)}>
          {t('paths.' + a)}
        </GlassButton>
      ))}
      {error && <p role="alert">{t('paths.error')}</p>}
    </fieldset>
  );
}
