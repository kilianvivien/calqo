import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, X } from 'lucide-react';
import {
  GlassButton,
  GlassIconButton,
  GlassSegmentedControl,
  ModalOverlay,
} from '@/components/glass';
import { saveQr } from '@/editor/commands/qrCommands';
import { qrProblem, qrSvg, qrText } from '@/editor/qr/qr';
import { findLayer } from '@/editor/utils/layers';
import type { QrContent, QrSpec } from '@/lib/schema';
import { useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { fieldClass } from '@/app/shell/fieldClass';

const EMPTY: { [K in QrContent['kind']]: Extract<QrContent, { kind: K }> } = {
  link: { kind: 'link', url: '' },
  text: { kind: 'text', text: '' },
  contact: { kind: 'contact', name: '' },
};
const CONTACT = ['organization', 'phone', 'email', 'url'] as const;

/** Create or change a QR code, with a live preview. */
export function QrDialog() {
  const dialog = useUiStore((s) =>
    s.toolDialog?.kind === 'qr' ? s.toolDialog : null,
  );
  return dialog ? (
    <Inner key={dialog.layerId} layerId={dialog.layerId} />
  ) : null;
}

function Inner({ layerId }: { layerId?: string }) {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const setToolDialog = useUiStore((s) => s.setToolDialog);
  const close = useCallback(() => setToolDialog(null), [setToolDialog]);
  const [initial] = useState<QrSpec | undefined>(() => {
    for (const board of project?.artboards ?? []) {
      const layer = layerId ? findLayer(board.layers, layerId) : undefined;
      if (layer?.type === 'svg') return layer.qr;
    }
    return undefined;
  });
  const [contents, setContents] = useState(() => ({
    ...EMPTY,
    ...(initial ? { [initial.content.kind]: initial.content } : {}),
  }));
  const [kind, setKind] = useState<QrContent['kind']>(
    initial?.content.kind ?? 'link',
  );
  const [dark, setDark] = useState(initial?.dark ?? '#000000');
  const [light, setLight] = useState(initial?.light ?? '#FFFFFF');
  const [level, setLevel] = useState<QrSpec['level']>(initial?.level ?? 'M');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const content = contents[kind];
  const spec = useMemo<QrSpec>(
    () => ({ content, level, dark, light }),
    [content, level, dark, light],
  );
  const svg = useMemo(() => qrSvg(spec), [spec]);
  const problem = qrProblem(spec);
  if (!project) return null;

  const change = (patch: Record<string, string>) =>
    setContents((all) => ({ ...all, [kind]: { ...all[kind], ...patch } }));
  const save = async () => {
    setBusy(true);
    setFailed(false);
    try {
      if (await saveQr(project.id, spec, layerId)) close();
      else setFailed(true);
    } catch (error) {
      console.error('[Calqo] QR code could not be saved', error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalOverlay
      open
      aboveSheet
      onClose={close}
      labelledBy="qr-title"
      className="glass glass-strong flex max-h-[90dvh] w-[min(620px,calc(100vw-2rem))] flex-col rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <header className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 id="qr-title" className="text-[16px] font-semibold">
            {t('qr.title')}
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--calqo-text-3)]">
            {t('qr.subtitle')}
          </p>
        </div>
        <GlassIconButton label={t('export.close')} onClick={close}>
          <X size={15} />
        </GlassIconButton>
      </header>
      <form
        id="qr-form"
        className="calqo-scroll grid min-h-0 flex-1 gap-5 overflow-y-auto pr-1 text-[12.5px] sm:grid-cols-[1fr_200px]"
        onSubmit={(event) => {
          event.preventDefault();
          if (svg && !busy) void save();
        }}
      >
        <div className="min-w-0 space-y-3">
          <GlassSegmentedControl
            ariaLabel={t('qr.kind')}
            value={kind}
            onChange={setKind}
            options={(['link', 'text', 'contact'] as const).map((value) => ({
              value,
              label: t(`qr.${value}`),
            }))}
          />
          {content.kind === 'link' && (
            <label className="block">
              {t('qr.url')}
              <input
                autoFocus
                type="text"
                inputMode="url"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={1500}
                placeholder="example.com"
                className={fieldClass}
                value={content.url}
                onChange={(event) => change({ url: event.target.value })}
              />
            </label>
          )}
          {content.kind === 'text' && (
            <label className="block">
              {t('qr.text')}
              <textarea
                rows={5}
                maxLength={1500}
                className={fieldClass}
                value={content.text}
                onChange={(event) => change({ text: event.target.value })}
              />
            </label>
          )}
          {content.kind === 'contact' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="sm:col-span-2">
                {t('qr.name')}
                <input
                  maxLength={200}
                  className={fieldClass}
                  value={content.name}
                  onChange={(event) => change({ name: event.target.value })}
                />
              </label>
              {CONTACT.map((field) => (
                <label key={field}>
                  {t(`qr.${field}`)}
                  <input
                    maxLength={100}
                    className={fieldClass}
                    value={content[field] ?? ''}
                    onChange={(event) =>
                      change({ [field]: event.target.value })
                    }
                  />
                </label>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['dark', dark, setDark],
                ['light', light, setLight],
              ] as const
            ).map(([name, value, set]) => (
              <label key={name} className="flex items-center gap-2">
                <input
                  type="color"
                  className="h-8 w-10 shrink-0 cursor-pointer rounded-md"
                  value={value}
                  onChange={(event) => set(event.target.value)}
                />
                {t(`qr.${name}`)}
              </label>
            ))}
          </div>
          <label className="block">
            {t('qr.level')}
            <select
              className={fieldClass}
              value={level}
              onChange={(event) =>
                setLevel(event.target.value as QrSpec['level'])
              }
            >
              {(['L', 'M', 'Q', 'H'] as const).map((value) => (
                <option key={value} value={value}>
                  {t(`qr.levels.${value}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="space-y-2">
          <div className="grid aspect-square w-full max-w-[200px] place-items-center overflow-hidden rounded-[12px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)]">
            {svg && (
              <img
                alt={t('qr.preview')}
                className="h-full w-full"
                src={`data:image/svg+xml,${encodeURIComponent(svg)}`}
              />
            )}
          </div>
          {problem ? (
            <p
              role="status"
              className="flex gap-1.5 text-[11.5px] leading-snug text-[var(--calqo-text-2)]"
            >
              {problem !== 'empty' && (
                <AlertTriangle
                  size={14}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-[#B7791F]"
                />
              )}
              {t(`qr.problems.${problem}`)}
            </p>
          ) : (
            content.kind === 'link' && (
              <p className="break-all text-[11.5px] text-[var(--calqo-text-3)]">
                {t('qr.reads', { text: qrText(content) })}
              </p>
            )
          )}
        </div>
      </form>
      <footer className="mt-4 flex items-center justify-end gap-2">
        {failed && (
          <p
            role="alert"
            className="mr-auto text-[12px] text-[var(--calqo-danger)]"
          >
            {t('qr.failed')}
          </p>
        )}
        <GlassButton type="button" onClick={close}>
          {t('common:actions.cancel')}
        </GlassButton>
        <GlassButton
          type="submit"
          form="qr-form"
          variant="primary"
          loading={busy}
          disabled={!svg || busy}
        >
          {t(layerId ? 'qr.update' : 'qr.add')}
        </GlassButton>
      </footer>
    </ModalOverlay>
  );
}
