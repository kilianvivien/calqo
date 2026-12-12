import { useTranslation } from 'react-i18next';
import { GlassButton, GlassSegmentedControl } from '@/components/glass';
import type { ImageLayer } from '@/lib/schema';
import { rasterBudgetError } from '@/lib/schema/budgets';
import { useProjectStore } from '@/lib/state/projectStore';
import { PROVIDER_PRESETS, useAiSettingsStore } from '@/editor/ai/aiSettings';
import { useImagingStore } from '@/editor/ai/imaging/imagingStore';
import { UPSCALE_ENGINES } from '@/editor/ai/imaging/generationEngines';
import {
  apiFill,
  EXPAND_PROMPT_LIMIT,
} from '@/editor/ai/imaging/retouchEngines';
import {
  aspectRatio,
  marginsForRatio,
  OPENAI_SIZE,
  UPSCALE_FACTORS,
  upscaleSize,
  type PixelSize,
  type UpscaleFactor,
} from '@/editor/ai/imaging/imageSize';
import {
  imageResizeBlocker,
  type RetouchAction,
} from '@/editor/commands/projectCommands';
import type { Margins } from '@/editor/images/raster/imageGeometry';

/** Controls for the two tools that change the size of the photo
 * (roadmap-1.0 B10). RetouchDialog owns the canvas and the run. */

const SIDES = ['left', 'top', 'right', 'bottom'] as const;
const RATIOS = {
  '1:1': 1,
  '4:5': 4 / 5,
  '9:16': 9 / 16,
  '16:9': 16 / 9,
} as const;

const field =
  'w-full rounded-lg border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] p-2';

function useBlocker(
  projectId: string,
  layer: ImageLayer,
  kind: 'expand' | 'upscale',
) {
  const project = useProjectStore((s) => s.projects[projectId]);
  return imageResizeBlocker(project, layer, kind);
}

export function ExpandPanel({
  projectId,
  layer,
  photo,
  margins,
  onMargins,
  prompt,
  onPrompt,
  onRun,
}: {
  projectId: string;
  layer: ImageLayer;
  photo?: PixelSize;
  margins: Margins;
  onMargins: (margins: Margins) => void;
  prompt: string;
  onPrompt: (prompt: string) => void;
  onRun: (action: RetouchAction) => void;
}) {
  const { t } = useTranslation('editor');
  const blocker = useBlocker(projectId, layer, 'expand');
  const keyReady = useAiSettingsStore(
    (s) => !!s.settings.providers.openai.apiKey.trim(),
  );
  if (blocker) return <p>{t(`retouch.blocked.${blocker}`)}</p>;
  const size = photo && {
    width: photo.width + margins.left + margins.right,
    height: photo.height + margins.top + margins.bottom,
  };
  const empty = SIDES.every((side) => !margins[side]);
  const invalid =
    size &&
    (aspectRatio(size) > OPENAI_SIZE.ratio ||
      rasterBudgetError(size.width, size.height, 1));
  return (
    <>
      <p>{t('retouch.expandHint')}</p>
      <div
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label={t('retouch.expandTo')}
      >
        {Object.entries(RATIOS).map(([label, ratio]) => (
          <GlassButton
            key={label}
            disabled={!photo}
            onClick={() => photo && onMargins(marginsForRatio(photo, ratio))}
          >
            {label}
          </GlassButton>
        ))}
      </div>
      {SIDES.map((side) => {
        // Up to the photo's own size on each side.
        const max = photo
          ? side === 'left' || side === 'right'
            ? photo.width
            : photo.height
          : 1;
        return (
          <label key={side}>
            {t(`retouch.side.${side}`)} · {margins[side]} px
            <input
              className="block w-full"
              type="range"
              min={0}
              max={Math.max(max, margins[side])}
              value={margins[side]}
              disabled={!photo}
              onChange={(event) =>
                onMargins({ ...margins, [side]: +event.target.value })
              }
            />
          </label>
        );
      })}
      <textarea
        className={field}
        aria-label={t('retouch.expandPrompt')}
        placeholder={t('retouch.expandPrompt')}
        value={prompt}
        maxLength={EXPAND_PROMPT_LIMIT}
        onChange={(event) => onPrompt(event.target.value)}
      />
      {size && (
        <p role={invalid ? 'alert' : undefined}>
          {invalid
            ? t('retouch.expandInvalid')
            : t('retouch.newSize', {
                size: `${size.width} × ${size.height}`,
              })}
        </p>
      )}
      <p>{t(keyReady ? 'retouch.expandDisclose' : 'retouch.key')}</p>
      <GlassButton
        variant="primary"
        disabled={!photo || empty || invalid || !keyReady}
        onClick={() =>
          onRun({ kind: 'expand', engine: apiFill, margins, prompt })
        }
      >
        {t('retouch.applyExpand')}
      </GlassButton>
    </>
  );
}

export function UpscalePanel({
  projectId,
  layer,
  photo,
  factor,
  onFactor,
  choice,
  onChoice,
  onRun,
}: {
  projectId: string;
  layer: ImageLayer;
  photo?: PixelSize;
  factor: UpscaleFactor;
  onFactor: (factor: UpscaleFactor) => void;
  choice?: string;
  onChoice: (engineId: string) => void;
  onRun: (action: RetouchAction) => void;
}) {
  const { t } = useTranslation('editor');
  const blocker = useBlocker(projectId, layer, 'upscale');
  const providers = useAiSettingsStore((s) => s.settings.providers);
  const preferred = useImagingStore((s) => s.apiEngines.upscale);
  if (blocker) return <p>{t(`retouch.blocked.${blocker}`)}</p>;
  const hasKey = (engine: (typeof UPSCALE_ENGINES)[number]) =>
    !!providers[engine.capabilities.provider!].apiKey.trim();
  const engine =
    UPSCALE_ENGINES.find((e) => e.id === (choice ?? preferred)) ??
    UPSCALE_ENGINES.find(hasKey) ??
    UPSCALE_ENGINES[0];
  const provider = PROVIDER_PRESETS[engine.capabilities.provider!].label;
  const keyReady = hasKey(engine);
  const target = photo && upscaleSize(photo, factor);
  return (
    <>
      <p>{t('retouch.upscaleHint')}</p>
      <GlassSegmentedControl
        className="grid grid-cols-2"
        ariaLabel={t('retouch.factor')}
        options={UPSCALE_FACTORS.map((value) => ({
          value: String(value),
          label: `${value}×`,
        }))}
        value={String(factor)}
        onChange={(value) => onFactor(+value as UpscaleFactor)}
      />
      <select
        className={field}
        aria-label={t('retouch.upscaleEngine')}
        value={engine.id}
        onChange={(event) => onChoice(event.target.value)}
      >
        {UPSCALE_ENGINES.map((value) => (
          <option key={value.id} value={value.id}>
            {value.label}
          </option>
        ))}
      </select>
      {photo && (
        <p>
          {target
            ? t('retouch.newSize', {
                size: `${target.width} × ${target.height}`,
              })
            : t('retouch.upscaleInvalid')}
        </p>
      )}
      <p>
        {t(keyReady ? 'retouch.upscaleDisclose' : 'retouch.upscaleKey', {
          provider,
        })}
      </p>
      <GlassButton
        variant="primary"
        disabled={!target || !keyReady}
        onClick={() => onRun({ kind: 'upscale', engine, factor })}
      >
        {t('retouch.applyUpscale')}
      </GlassButton>
    </>
  );
}
