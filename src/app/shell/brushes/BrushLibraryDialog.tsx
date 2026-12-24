import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Star, Trash2, Upload, X } from 'lucide-react';
import { GlassButton, GlassIconButton, ModalOverlay } from '@/components/glass';
import {
  brushPack,
  importBrushPack,
  listBrushes,
  MAX_PACK_BYTES,
  pickBrushSettings,
  removeBrush,
  saveBrush,
  updateBrush,
  type SavedBrush,
} from '@/editor/brushes/savedBrushes';
import { dialog, files } from '@/lib/adapters';
import { useUiStore } from '@/lib/state/uiStore';
import { fieldClass } from '@/app/shell/fieldClass';
import { BrushMark } from './BrushMark';
import { BrushTryout } from './BrushTryout';

/** Saved brushes: keep, find, share and try them (1.3). */
export function BrushLibraryDialog() {
  const open = useUiStore((s) => s.toolDialog?.kind === 'brushes');
  return open ? <Inner /> : null;
}

function Inner() {
  const { t } = useTranslation('editor');
  const current = pickBrushSettings(useUiStore((s) => s.shapeDefaults));
  const [brushes, setBrushes] = useState<SavedBrush[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(
    () => useUiStore.getState().setToolDialog(null),
    [],
  );
  useEffect(() => {
    void listBrushes().then(setBrushes);
  }, []);

  const change = async (work: () => Promise<SavedBrush[]>) => {
    try {
      setNote('');
      setBrushes(await work());
    } catch (error) {
      console.error('[Calqo] brushes could not be saved', error);
      setNote(t('brushes.failed'));
    }
  };
  const chosen = brushes.find((brush) => brush.id === picked);
  const settings = chosen?.settings ?? current;

  const load = async (file: File) => {
    if (file.size > MAX_PACK_BYTES) {
      setNote(t('brushes.invalid'));
      return;
    }
    const result = await importBrushPack(await file.text()).catch(() => null);
    if (!result) setNote(t('brushes.failed'));
    else if (!result.ok) setNote(t(`brushes.${result.reason}`));
    else {
      setBrushes(result.brushes);
      setNote(
        [
          t('brushes.imported', { count: result.added }),
          result.skipped ? t('brushes.skipped', { count: result.skipped }) : '',
        ].join(' '),
      );
    }
  };
  const share = async (list: SavedBrush[], title: string) => {
    const blob = new Blob([brushPack(list)], { type: 'application/json' });
    await files.downloadBlob(blob, `${title}.calqobrushes.json`);
  };

  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="brushes-title"
      className="glass glass-strong flex max-h-[90dvh] w-[min(760px,calc(100vw-2rem))] flex-col rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <header className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 id="brushes-title" className="text-[16px] font-semibold">
            {t('brushes.title')}
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--calqo-text-3)]">
            {t('brushes.subtitle')}
          </p>
        </div>
        <GlassIconButton label={t('export.close')} onClick={close}>
          <X size={15} />
        </GlassIconButton>
      </header>
      <div className="calqo-scroll grid min-h-0 flex-1 gap-5 overflow-y-auto pr-1 text-[12.5px] md:grid-cols-2">
        <section className="min-w-0 space-y-3">
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim()) return;
              void change(() => saveBrush(name, current)).then(() =>
                setName(''),
              );
            }}
          >
            <label className="min-w-0 flex-1">
              {t('brushes.saveCurrent')}
              <input
                className={fieldClass}
                maxLength={64}
                placeholder={t('brushes.name')}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <GlassButton type="submit" disabled={!name.trim()}>
              {t('brushes.save')}
            </GlassButton>
          </form>
          {brushes.length === 0 ? (
            <p className="py-6 text-center text-[var(--calqo-text-3)]">
              {t('brushes.none')}
            </p>
          ) : (
            <ul className="space-y-1.5" aria-label={t('brushes.title')}>
              {brushes.map((brush) => (
                <li
                  key={brush.id}
                  className={`flex items-center gap-1 rounded-[12px] border p-1.5 ${
                    brush.id === picked
                      ? 'border-[var(--calqo-accent)]'
                      : 'border-[var(--calqo-divider)]'
                  }`}
                >
                  <GlassIconButton
                    label={t(
                      brush.favorite
                        ? 'brushes.unfavorite'
                        : 'brushes.favorite',
                      { name: brush.name },
                    )}
                    aria-pressed={!!brush.favorite}
                    onClick={() =>
                      void change(() =>
                        updateBrush(brush.id, { favorite: !brush.favorite }),
                      )
                    }
                  >
                    <Star
                      size={14}
                      fill={brush.favorite ? 'currentColor' : 'none'}
                    />
                  </GlassIconButton>
                  <button
                    type="button"
                    aria-pressed={brush.id === picked}
                    className="min-w-0 flex-1 text-left"
                    onClick={() =>
                      setPicked(brush.id === picked ? null : brush.id)
                    }
                  >
                    <span className="block truncate font-medium">
                      {brush.name}
                    </span>
                    <span className="block truncate text-[11px] text-[var(--calqo-text-3)]">
                      {t(`properties.brushStyle_${brush.settings.brushStyle}`)}
                      {' · '}
                      {brush.settings.brushSize} px
                    </span>
                  </button>
                  <GlassIconButton
                    label={t('brushes.share', { name: brush.name })}
                    onClick={() => void share([brush], brush.name)}
                  >
                    <Download size={14} />
                  </GlassIconButton>
                  <GlassIconButton
                    label={t('brushes.remove', { name: brush.name })}
                    onClick={() =>
                      void dialog
                        .confirm({
                          title: t('brushes.removeTitle'),
                          message: t('brushes.removeMessage', {
                            name: brush.name,
                          }),
                          confirmLabel: t('brushes.removeConfirm'),
                          danger: true,
                        })
                        .then((yes) => {
                          if (yes) void change(() => removeBrush(brush.id));
                        })
                    }
                  >
                    <Trash2 size={14} />
                  </GlassIconButton>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="min-w-0 space-y-3">
          <h3 className="font-medium">
            {chosen?.name ?? t('brushes.current')}
          </h3>
          <div
            role="img"
            aria-label={t('brushes.actual')}
            className="relative overflow-hidden rounded-[12px] bg-white text-[#111827]"
          >
            <svg
              width="100%"
              height={Math.max(64, settings.brushSize * 2.4 + 40)}
            >
              <BrushMark settings={settings} />
            </svg>
            <span className="absolute bottom-1 right-2 text-[10.5px] text-slate-500">
              {t('brushes.actual')}
            </span>
          </div>
          <BrushTryout
            key={`${settings.brushStyle}-${picked}`}
            settings={settings}
          />
        </section>
      </div>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-label={t('brushes.import')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void load(file);
        }}
      />
      <footer className="mt-4 flex flex-wrap items-center gap-2">
        <GlassButton onClick={() => input.current?.click()}>
          <Upload size={14} />
          {t('brushes.import')}
        </GlassButton>
        <GlassButton
          disabled={!brushes.length}
          onClick={() => void share(brushes, t('brushes.packName'))}
        >
          <Download size={14} />
          {t('brushes.exportAll')}
        </GlassButton>
        <p
          role="status"
          className="min-w-0 flex-1 text-[12px] text-[var(--calqo-text-2)]"
        >
          {note}
        </p>
        <GlassButton
          variant="primary"
          disabled={!chosen}
          onClick={() => {
            const ui = useUiStore.getState();
            ui.setShapeDefaults(settings);
            ui.setActiveTool('brush');
            close();
          }}
        >
          {t('brushes.use')}
        </GlassButton>
      </footer>
    </ModalOverlay>
  );
}
