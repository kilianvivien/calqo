import { PenTool, Spline, Type } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, GlassSegmentedControl } from '@/components/glass';
import { useUiStore } from '@/lib/state/uiStore';
import type { CalqoLayer } from '@/lib/schema';
import {
  pathOperation,
  previewPathOperation,
  updateLayerInActiveArtboard,
} from '@/editor/commands/projectCommands';

const BOOLEANS = new Set<PathAction>([
  'union',
  'subtract',
  'intersect',
  'exclude',
]);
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
  const { t } = useTranslation('editor');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [warning, setWarning] = useState(false);
  const edit = useUiStore((s) => s.editPath);
  const setPreview = useUiStore((s) => s.setBooleanPreview);
  // Each hover bumps the token so a slow, stale result never lands.
  const previewToken = useRef(0);
  const clearPreview = () => {
    previewToken.current += 1;
    setPreview(null);
  };
  const showPreview = (action: PathAction) => {
    if (!BOOLEANS.has(action)) return;
    const token = ++previewToken.current;
    void previewPathOperation(
      projectId,
      layers.map((l) => l.id),
      action as 'union' | 'subtract' | 'intersect' | 'exclude',
      locale,
    ).then((result) => {
      if (token === previewToken.current) setPreview(result);
    });
  };
  const selectionKey = layers.map((l) => l.id).join(',');
  useEffect(() => {
    previewToken.current += 1;
    setPreview(null);
    return () => {
      previewToken.current += 1;
      setPreview(null);
    };
  }, [selectionKey, setPreview]);
  if (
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
    clearPreview();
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
      className="tool-controls flex flex-wrap items-stretch gap-1.5 [&>button]:gap-1 [&>button]:!px-1 [&>button]:grow [&>button]:basis-[45%] [&>button>svg]:shrink-0"
    >
      <legend className="eyebrow mb-2">{t('paths.name')}</legend>
      {path && (
        <GlassButton onClick={() => edit(path.id)}>
          <PenTool size={14} aria-hidden="true" />
          {t('paths.edit')}
        </GlassButton>
      )}
      {layer.type === 'text' &&
        (!warning ? (
          <GlassButton onClick={() => setWarning(true)}>
            <Type size={14} aria-hidden="true" />
            {t('paths.outline')}
          </GlassButton>
        ) : (
          <>
            <p className="w-full text-[var(--calqo-text-2)]">
              {t('paths.warning', { locale })}
            </p>
            <GlassButton onClick={() => setWarning(false)}>
              {t('paths.cancel')}
            </GlassButton>
            <GlassButton onClick={() => void run('convert')}>
              {t('paths.convert')}
            </GlassButton>
          </>
        ))}
      {actions.map((a) => (
        <GlassButton
          key={a}
          onClick={() => void run(a)}
          onPointerEnter={() => showPreview(a)}
          onPointerLeave={clearPreview}
          onFocus={() => showPreview(a)}
          onBlur={clearPreview}
        >
          {single && <Spline size={14} aria-hidden="true" />}
          {t('paths.' + a)}
        </GlassButton>
      ))}
      {path && (
        <div className="mt-1 grid w-full min-w-0 gap-1.5">
          <span className="text-[var(--calqo-text-2)]">{t('paths.rule')}</span>
          <GlassSegmentedControl
            className="grid w-full min-w-0 grid-cols-2"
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
        </div>
      )}
      {error && <p role="alert">{t('paths.error')}</p>}
    </fieldset>
  );
}
