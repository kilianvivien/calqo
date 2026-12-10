import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import { editSvgLayerText } from '@/editor/commands/projectCommands';
import { readSvgText } from '@/editor/assets/svgText';
import { assetStorage } from '@/lib/adapters';
import type { SvgLayer } from '@/lib/schema';

interface SvgTextEditorProps {
  projectId: string;
  artboardId: string;
  layer: SvgLayer;
  showEmpty?: boolean;
}

export function SvgTextEditor(props: SvgTextEditorProps) {
  const { projectId, artboardId, layer } = props;
  // Reload the fields on selection, asset replacement, undo, or redo.
  return (
    <SvgTextForm
      key={`${projectId}:${artboardId}:${layer.id}:${layer.assetId}`}
      {...props}
    />
  );
}

function SvgTextForm({
  projectId,
  artboardId,
  layer,
  showEmpty,
}: SvgTextEditorProps) {
  const { t } = useTranslation('editor');
  const [original, setOriginal] = useState<string[] | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'loadFailed' | 'saveFailed' | null>(null);

  useEffect(() => {
    let active = true;
    void assetStorage
      .getAssetBlob(layer.assetId)
      .then(async (blob) => {
        if (!blob) throw new Error('SVG asset missing.');
        const fields = readSvgText(await blob.text());
        if (!active) return;
        setOriginal(fields);
        setValues(fields);
      })
      .catch(() => {
        if (active) setError('loadFailed');
      });
    return () => {
      active = false;
    };
  }, [layer.assetId]);

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await editSvgLayerText(
        projectId,
        artboardId,
        layer.id,
        layer.assetId,
        values,
      );
      setOriginal(values);
    } catch {
      setError('saveFailed');
    } finally {
      setBusy(false);
    }
  };

  if (error === 'loadFailed' && showEmpty) {
    return (
      <p role="alert" className="text-sm text-[var(--calqo-text-2)]">
        {t('svgText.loadFailed')}
      </p>
    );
  }
  if (!original?.length) {
    return showEmpty && !error ? (
      <p className="text-sm text-[var(--calqo-text-2)]">
        {t(original === null ? 'svgText.loading' : 'svgText.empty')}
      </p>
    ) : null;
  }
  const changed = values.some((value, index) => value !== original[index]);
  return (
    <form
      aria-label={t('svgText.title')}
      className="space-y-2 px-2 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !busy && !layer.locked) void apply();
      }}
    >
      {values.map((value, index) => (
        <label
          key={index}
          className="block space-y-1 text-[12px] text-[var(--calqo-text-2)]"
        >
          <span>
            {values.length === 1
              ? t('svgText.content')
              : t('svgText.run', { number: index + 1 })}
          </span>
          <textarea
            value={value}
            rows={2}
            disabled={busy || layer.locked}
            onChange={(event) => {
              const next = event.target.value;
              setValues((current) =>
                current.map((field, position) =>
                  position === index ? next : field,
                ),
              );
            }}
            className="w-full resize-y rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2.5 py-2 text-[14px] text-[var(--calqo-text)] outline-none focus:border-[var(--calqo-accent)]"
          />
        </label>
      ))}
      <GlassButton type="submit" disabled={!changed || busy || layer.locked}>
        {t('svgText.apply')}
      </GlassButton>
      {error && (
        <p role="alert" className="text-[12px] text-[var(--calqo-text-2)]">
          {t('svgText.saveFailed')}
        </p>
      )}
    </form>
  );
}
