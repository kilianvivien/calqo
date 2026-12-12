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
import { ApiNote, SliderRow, Steps } from './RetouchParts';

/** Controls for the two tools that change the size of the photo
 * (roadmap-1.0 B10). RetouchDialog owns the canvas and the run. */

const SIDES = ['left', 'top', 'right', 'bottom'] as const;
const RATIOS = {
  '1:1': 1,
  '4:5': 4 / 5,
  '9:16': 9 / 16,
  '16:9': 16 / 9,
} as const;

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
  onSettings,
}: {
  projectId: string;
  layer: ImageLayer;
  photo?: PixelSize;
  margins: Margins;
  onMargins: (margins: Margins) => void;
  prompt: string;
  onPrompt: (prompt: string) => void;
  onRun: (action: RetouchAction) => void;
  onSettings: () => void;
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
      <Steps
        steps={[
          ['frame', !empty],
          ['apply', false],
        ]}
      />
      <div
        className="grid grid-cols-4 gap-1.5"
        role="group"
        aria-label={t('retouch.expandTo')}
      >
        {Object.entries(RATIOS).map(([label, ratio]) => {
          const target = photo && marginsForRatio(photo, ratio);
          return (
            <GlassButton
              key={label}
              className="retouch-ratio"
              disabled={!target}
              aria-pressed={
                !empty &&
                !!target &&
                SIDES.every((side) => target[side] === margins[side])
              }
              onClick={() => target && onMargins(target)}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 18 * Math.min(1, ratio),
                  height: 18 / Math.max(1, ratio),
                }}
              />
              {label}
            </GlassButton>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {SIDES.map((side) => {
          // Up to the photo's own size on each side.
          const max = photo
            ? side === 'left' || side === 'right'
              ? photo.width
              : photo.height
            : 1;
          return (
            <SliderRow
              key={side}
              label={t(`retouch.side.${side}`)}
              text={`${margins[side]} px`}
              min={0}
              max={Math.max(max, margins[side])}
              value={margins[side]}
              disabled={!photo}
              onChange={(event) =>
                onMargins({ ...margins, [side]: +event.target.value })
              }
            />
          );
        })}
      </div>
      <textarea
        className="w-full"
        aria-label={t('retouch.expandPrompt')}
        placeholder={t('retouch.expandPrompt')}
        value={prompt}
        maxLength={EXPAND_PROMPT_LIMIT}
        onChange={(event) => onPrompt(event.target.value)}
      />
      {size && (
        <p
          role={invalid ? 'alert' : undefined}
          className={invalid ? undefined : 'retouch-size'}
        >
          {invalid
            ? t('retouch.expandInvalid')
            : t('retouch.newSize', {
                size: `${size.width} × ${size.height}`,
              })}
        </p>
      )}
      <ApiNote ready={keyReady} onSettings={onSettings}>
        {t(keyReady ? 'retouch.expandDisclose' : 'retouch.key')}
      </ApiNote>
      <GlassButton
        variant="primary"
        className="retouch-apply"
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
  onSettings,
}: {
  projectId: string;
  layer: ImageLayer;
  photo?: PixelSize;
  factor: UpscaleFactor;
  onFactor: (factor: UpscaleFactor) => void;
  choice?: string;
  onChoice: (engineId: string) => void;
  onRun: (action: RetouchAction) => void;
  onSettings: () => void;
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
        className="w-full"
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
        <p className={target ? 'retouch-size' : undefined}>
          {target
            ? t('retouch.newSize', {
                size: `${target.width} × ${target.height}`,
              })
            : t('retouch.upscaleInvalid')}
        </p>
      )}
      <ApiNote ready={keyReady} onSettings={onSettings}>
        {t(keyReady ? 'retouch.upscaleDisclose' : 'retouch.upscaleKey', {
          provider,
        })}
      </ApiNote>
      <GlassButton
        variant="primary"
        className="retouch-apply"
        disabled={!target || !keyReady}
        onClick={() => onRun({ kind: 'upscale', engine, factor })}
      >
        {t('retouch.applyUpscale')}
      </GlassButton>
    </>
  );
}
