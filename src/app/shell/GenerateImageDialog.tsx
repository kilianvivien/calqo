import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlus, X } from 'lucide-react';
import { GlassButton, GlassIconButton, ModalOverlay } from '@/components/glass';
import { addGeneratedImage } from '@/editor/commands/projectCommands';
import { PROVIDER_PRESETS, useAiSettingsStore } from '@/editor/ai/aiSettings';
import { GENERATION_ENGINES } from '@/editor/ai/imaging/generationEngines';
import { aspectRatio, OPENAI_SIZE } from '@/editor/ai/imaging/imageSize';
import { useImagingStore } from '@/editor/ai/imaging/imagingStore';
import { useFeatureFlag } from '@/lib/flags';
import { RETOUCH_LIMITS } from '@/lib/schema/budgets';
import { useActiveProject } from '@/lib/state/selectors';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';

const ASPECTS = {
  '1:1': [1, 1],
  '4:5': [4, 5],
  '9:16': [9, 16],
  '16:9': [16, 9],
  '3:2': [3, 2],
} as const;
type Aspect = 'artboard' | keyof typeof ASPECTS;

const field =
  'w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-3 py-2 text-[12.5px] text-[var(--calqo-text)] outline-none focus:border-[var(--calqo-accent)] focus:ring-2 focus:ring-[var(--calqo-accent-ring)]';

/** Text to image, placed as one ordinary image layer (roadmap-1.0 B10). The
 * prompt lives only in this dialog: it never reaches the project. */
export function GenerateImageDialog() {
  const enabled = useFeatureFlag('aiImaging');
  const open = useUiStore((s) => s.aiDialog === 'generate');
  return enabled && open ? <GenerateImageDialogInner /> : null;
}

function GenerateImageDialogInner() {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const activeArtboardId = useSelectionStore((s) => s.activeArtboardId);
  const setAiDialog = useUiStore((s) => s.setAiDialog);
  const providers = useAiSettingsStore((s) => s.settings.providers);
  const store = useImagingStore();

  const [prompt, setPrompt] = useState('');
  const [aspect, setAspect] = useState<Aspect>('artboard');
  const [choice, setChoice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    void useImagingStore.getState().load();
    return () => controller.current?.abort();
  }, []);

  const artboard =
    project?.artboards.find((ab) => ab.id === activeArtboardId) ??
    project?.artboards[0];
  if (!project || !artboard) return null;

  const isReady = (id: string) => {
    const provider = GENERATION_ENGINES.find((e) => e.id === id)!.capabilities
      .provider!;
    return provider === 'custom'
      ? !!providers.custom.baseUrl.trim() && !!store.customModel.trim()
      : !!providers[provider].apiKey.trim();
  };
  const engine =
    GENERATION_ENGINES.find(
      (e) => e.id === (choice ?? store.apiEngines.imageGeneration),
    ) ??
    GENERATION_ENGINES.find((e) => isReady(e.id)) ??
    GENERATION_ENGINES[0];
  const custom = engine.capabilities.provider === 'custom';
  const provider = PROVIDER_PRESETS[engine.capabilities.provider!].label;
  const ready = isReady(engine.id);
  const [ratioW, ratioH] =
    aspect === 'artboard' ? [artboard.width, artboard.height] : ASPECTS[aspect];
  // Presets keep the pixel budget of the artboard's longest side.
  const unit = Math.max(artboard.width, artboard.height);
  const shape = {
    width: (unit * ratioW) / Math.max(ratioW, ratioH),
    height: (unit * ratioH) / Math.max(ratioW, ratioH),
  };
  const clipped = aspectRatio(shape) > OPENAI_SIZE.ratio;

  const close = () => {
    controller.current?.abort();
    setAiDialog('none');
  };

  const run = async () => {
    if (!prompt.trim() || !ready || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setFailed(false);
    try {
      const image = await engine.run(
        { prompt, ...shape },
        { signal: abort.signal },
      );
      abort.signal.throwIfAborted();
      await addGeneratedImage(
        project.id,
        artboard.id,
        image,
        shape,
        t('generate.layerName'),
      );
      if (!abort.signal.aborted) setAiDialog('none');
    } catch {
      // Provider errors can quote the request, so nothing from them is shown.
      if (!abort.signal.aborted) setFailed(true);
    } finally {
      if (controller.current === abort) controller.current = null;
      setBusy(false);
    }
  };

  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="generate-image-title"
      className="glass glass-strong calqo-scroll max-h-[88vh] w-[min(520px,100%)] overflow-y-auto rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <header className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2
            id="generate-image-title"
            className="flex items-center gap-2 text-[16px] font-semibold text-[var(--calqo-text)]"
          >
            <ImagePlus size={17} className="text-[var(--calqo-accent)]" />
            {t('generate.title')}
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--calqo-text-3)]">
            {t('generate.subtitle', { artboard: artboard.name })}
          </p>
        </div>
        <GlassIconButton label={t('export.close')} onClick={close}>
          <X size={15} />
        </GlassIconButton>
      </header>

      <fieldset
        disabled={busy}
        className="min-w-0 space-y-3 text-[12px] text-[var(--calqo-text-2)]"
      >
        <textarea
          autoFocus
          value={prompt}
          maxLength={RETOUCH_LIMITS.prompt}
          aria-label={t('generate.prompt')}
          placeholder={t('generate.placeholder')}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void run();
            }
          }}
          className={`${field} min-h-24 resize-y`}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span>{t('generate.aspect')}</span>
            <select
              className={field}
              value={aspect}
              onChange={(event) => setAspect(event.target.value as Aspect)}
            >
              <option value="artboard">
                {t('generate.matchArtboard', {
                  size: `${artboard.width} × ${artboard.height}`,
                })}
              </option>
              {Object.keys(ASPECTS).map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span>{t('generate.engine')}</span>
            <select
              className={field}
              value={engine.id}
              onChange={(event) => {
                setChoice(event.target.value);
                setFailed(false);
              }}
            >
              {GENERATION_ENGINES.map((value) => (
                <option key={value.id} value={value.id}>
                  {value.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {custom && (
          <label className="block space-y-1">
            <span>{t('generate.customModel')}</span>
            <input
              className={field}
              value={store.customModel}
              onChange={(event) => store.setCustomModel(event.target.value)}
            />
          </label>
        )}
        {clipped && <p>{t('generate.clipped')}</p>}
        <p>
          {ready
            ? t('generate.disclose', { provider })
            : t(custom ? 'generate.endpoint' : 'generate.key', { provider })}
        </p>
        {!ready && (
          <GlassButton
            onClick={() => {
              close();
              window.dispatchEvent(new CustomEvent('calqo:open-ai-settings'));
            }}
          >
            {t('generate.openSettings')}
          </GlassButton>
        )}
      </fieldset>
      {failed && (
        <p
          role="alert"
          className="mt-3 rounded-[var(--calqo-radius-sm)] border border-[#FF5F57]/40 bg-[#FF5F57]/10 p-3 text-[12px] text-[var(--calqo-text)]"
        >
          {t('generate.error')}
        </p>
      )}

      <footer className="mt-5 flex items-center justify-end gap-2">
        {busy ? (
          <>
            <span
              role="status"
              className="mr-auto text-[11.5px] text-[var(--calqo-text-3)]"
            >
              {t('generate.busy')}
            </span>
            <GlassButton onClick={() => controller.current?.abort()}>
              {t('cutout.cancel')}
            </GlassButton>
          </>
        ) : (
          <GlassButton
            variant="primary"
            disabled={!ready || !prompt.trim()}
            onClick={() => void run()}
          >
            <ImagePlus size={14} />
            {t('generate.run')}
          </GlassButton>
        )}
      </footer>
    </ModalOverlay>
  );
}
