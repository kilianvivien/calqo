import { FlipHorizontal2, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CalqoLayer, LayerSpace } from '@/lib/schema';
import { updateLayerInActiveArtboard } from '@/editor/commands/projectCommands';
import { makeCard, turnOver } from '@/editor/commands/spaceCommands';
import {
  DEFAULT_PERSPECTIVE,
  isCard,
  isTilted,
} from '@/editor/animation/space';
import { Section, SliderField } from '../inspector/inspectorFields';
import { PhotoDepth, SurfaceControls } from './DepthControls';
import { TiltPad } from './TiltPad';

const PIVOTS = {
  center: [0.5, 0.5],
  left: [0, 0.5],
  right: [1, 0.5],
  top: [0.5, 0],
  bottom: [0.5, 1],
} as const;

const button =
  'inline-flex items-center gap-1.5 rounded-[var(--calqo-radius-sm)] px-2 py-1 text-[12px] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]';
const check =
  'flex items-center justify-between gap-2 px-2 py-1 text-[12px] text-[var(--calqo-text-2)]';

/** How a layer stands in space. */
export function SpaceControls({
  projectId,
  layer,
  inGroup,
  children,
}: {
  projectId: string;
  layer: CalqoLayer;
  inGroup: boolean;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation('editor');
  const { space } = layer;
  const { tiltX = 0, tiltY = 0, pivotX = 0.5, pivotY = 0.5 } = space ?? {};
  const set = (patch: Partial<LayerSpace>) =>
    updateLayerInActiveArtboard(projectId, layer.id, {
      space: { ...space, ...patch },
    });
  const pivot = (Object.keys(PIVOTS) as (keyof typeof PIVOTS)[]).find(
    (key) => PIVOTS[key][0] === pivotX && PIVOTS[key][1] === pivotY,
  );
  const card = isCard(layer);
  return (
    <Section
      title={t('space.title')}
      defaultOpen={
        isTilted(space) || card || !!layer.back ||
        (layer.type === 'text' && !!layer.textEffects?.extrusion)
      }
      summary={
        space?.surface ? t(`space.${space.surface}`) :
        isTilted(space) ? `${Math.round(tiltY)}° · ${Math.round(tiltX)}°` :
        layer.type === 'text' && layer.textEffects?.extrusion ? t('textFx.extrusion') :
        undefined
      }
    >
      <div className="flex flex-col gap-1 py-1">
        <div className="px-2">
          <TiltPad
            label={t('space.tilt')}
            hint={t('space.tiltHint')}
            tilt={{ tiltX, tiltY }}
            onChange={set}
          />
        </div>
        <SliderField
          label={t('space.tiltY')}
          value={tiltY}
          min={-180}
          max={180}
          onChange={(value) => set({ tiltY: value })}
        />
        <SliderField
          label={t('space.tiltX')}
          value={tiltX}
          min={-180}
          max={180}
          onChange={(value) => set({ tiltX: value })}
        />
        <SliderField
          label={t('space.perspective')}
          value={space?.perspective ?? DEFAULT_PERSPECTIVE}
          min={0.6}
          max={6}
          step={0.1}
          onChange={(perspective) => set({ perspective })}
        />
        <label className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]">
          <span className="text-[var(--calqo-text-3)]">{t('space.pivot')}</span>
          <select
            aria-label={t('space.pivot')}
            value={pivot ?? ''}
            onChange={(event) => {
              const [x, y] = PIVOTS[event.target.value as keyof typeof PIVOTS];
              set({ pivotX: x, pivotY: y });
            }}
            className="field h-8 w-full px-2 text-[12.5px] text-[var(--calqo-text)]"
          >
            {!pivot && <option value="">{t('space.pivots.custom')}</option>}
            {Object.keys(PIVOTS).map((key) => (
              <option key={key} value={key}>
                {t(`space.pivots.${key}`)}
              </option>
            ))}
          </select>
        </label>
        <SurfaceControls space={space} set={set} />
        {!inGroup && layer.type === 'image' && !layer.locked && (
          <PhotoDepth key={layer.id} projectId={projectId} layer={layer} />
        )}
        {!card && (
          <label className={check}>
            {t('space.backface')}
            <input
              type="checkbox"
              checked={space?.backface !== 'hidden'}
              onChange={(event) =>
                set({ backface: event.target.checked ? 'visible' : 'hidden' })
              }
              className="accent-[var(--calqo-accent)]"
            />
          </label>
        )}
        {inGroup && (
          <label className={check}>
            {t('space.onBack')}
            <input
              type="checkbox"
              checked={!!layer.back}
              onChange={(event) =>
                updateLayerInActiveArtboard(projectId, layer.id, {
                  back: event.target.checked,
                })
              }
              className="accent-[var(--calqo-accent)]"
            />
          </label>
        )}
        {children}
        <div className="flex flex-wrap gap-1">
          {card && (
            <button
              type="button"
              className={button}
              onClick={() => turnOver(projectId, layer.id)}
            >
              <FlipHorizontal2 size={13} aria-hidden="true" />
              {t('space.turnOver')}
            </button>
          )}
          {space && (
            <button
              type="button"
              className={button}
              onClick={() =>
                updateLayerInActiveArtboard(projectId, layer.id, { space: null })
              }
            >
              <RotateCcw size={13} aria-hidden="true" />
              {t('space.reset')}
            </button>
          )}
        </div>
      </div>
    </Section>
  );
}

/** Two selected layers can become the sides of a card. */
export function MakeCardButton({
  projectId,
  layerIds,
}: {
  projectId: string;
  layerIds: string[];
}) {
  const { t } = useTranslation('editor');
  return (
    <Section title={t('space.title')}>
      <div className="flex flex-col gap-1 p-1">
        <button
          type="button"
          className={button}
          onClick={() => makeCard(projectId, layerIds, t('space.cardName'))}
        >
          <FlipHorizontal2 size={13} aria-hidden="true" />
          {t('space.makeCard')}
        </button>
        <p className="px-2 text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
          {t('space.makeCardHint')}
        </p>
      </div>
    </Section>
  );
}
