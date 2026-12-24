import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import {
  listStyles,
  saveStyle,
  removeStyle,
  type LayerStyle,
} from '@/editor/brand/layerStyles';
import { listBrandProfiles } from '@/editor/brand/brandService';
import type { BrandProfileRecord } from '@/lib/adapters';
import type { CalqoLayer } from '@/lib/schema';
import type { LayerPatch } from '@/editor/utils/layers';

export function StyleLibrary({
  layer,
  update,
}: {
  layer: CalqoLayer;
  update: (patch: LayerPatch) => void;
}) {
  const { t } = useTranslation('editor');
  const [name, setName] = useState('');
  const [styles, setStyles] = useState<LayerStyle[]>([]);
  const [brands, setBrands] = useState<BrandProfileRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const fail = () => active && setFailed(true);
    void listStyles().then((list) => active && setStyles(list), fail);
    void listBrandProfiles().then((list) => active && setBrands(list), fail);
    return () => {
      active = false;
    };
  }, []);
  const change = async (action: () => Promise<LayerStyle[]>) => {
    setBusy(true);
    try {
      setStyles(await action());
      setName('');
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="tool-controls tool-subsection mx-2 py-1">
      <summary className="cursor-pointer py-1 font-medium">
        {t('fx.styles')}
      </summary>
      <div className="flex gap-1 py-1">
        <input
          className="min-w-0 flex-1 rounded-lg border border-[var(--calqo-divider)] px-2"
          aria-label={t('fx.styleName')}
          placeholder={t('fx.styleName')}
          maxLength={64}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <GlassButton
          disabled={
            busy || !name.trim() || styles.some((s) => s.name === name.trim())
          }
          onClick={() => void change(() => saveStyle(name, layer))}
        >
          {t('fx.save')}
        </GlassButton>
      </div>
      {failed && <p role="alert">{t('fx.error')}</p>}
      {styles.map((style) => {
        const imageOnly = style.effects?.stack?.some(
          (f) => f.type === 'duotone',
        );
        const labels = brands
          .filter((b) => b.styleIds?.includes(style.id))
          .map((b) => b.name);
        if (imageOnly) labels.push(t('fx.imageOnly'));
        if (style.text) labels.push(t('textFx.textStyle'));
        return (
          <div key={style.id} className="flex items-center gap-1">
            <GlassButton
              className="h-auto min-h-8 min-w-0 flex-1 flex-col items-start gap-0 py-1"
              variant="ghost"
              disabled={imageOnly && layer.type !== 'image'}
              onClick={() =>
                update({
                  effects: style.effects ?? null,
                  blendMode: style.blendMode,
                  ...(style.text && layer.type === 'text'
                    ? {
                        style: style.text.style,
                        textEffects: style.text.textEffects ?? null,
                      }
                    : {}),
                })
              }
            >
              <span className="max-w-full truncate">{style.name}</span>
              {labels.length > 0 && (
                <span className="max-w-full truncate text-[11px] text-[var(--calqo-text-3)]">
                  {labels.join(' · ')}
                </span>
              )}
            </GlassButton>
            <GlassIconButton
              disabled={busy}
              label={t('fx.deleteStyle', { name: style.name })}
              onClick={() => void change(() => removeStyle(style.id))}
            >
              <Trash2 size={14} />
            </GlassIconButton>
          </div>
        );
      })}
    </details>
  );
}
