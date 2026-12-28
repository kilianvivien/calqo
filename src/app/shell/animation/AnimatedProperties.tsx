import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Diamond, Trash2 } from 'lucide-react';
import {
  PAINT_NUMBER_RANGE,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type GradientFill,
  type PaintNumberProp,
  type PaintProp,
  type PaintValue,
} from '@/lib/schema';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { useUiStore } from '@/lib/state/uiStore';
import {
  addLayerPropertyTrack,
  deleteTimelineKeyframes,
  removeLayerPropertyTrack,
  setLayerPropertyEasing,
  setLayerPropertyKeyframe,
  type AnimationCommandResult,
} from '@/editor/commands/projectCommands';
import type { MotionProp } from '@/editor/animation/keyframes';
import {
  BASIC_SHAPES,
  basicOutline,
  outlineOfLayer,
  type BasicShape,
} from '@/editor/animation/morph';
import { paintPropsFor } from '@/editor/animation/paint';
import { trackItemKey } from '@/editor/animation/timeline';
import {
  isMotionProp,
  propertyTracks,
  propertyValueAt,
  type PropertyTrack,
  type TrackProp,
} from '@/editor/animation/tracks';
import { owningInstance } from '@/editor/components/components';
import { cn } from '@/lib/utils/cn';
import { flattenLayers } from '@/editor/utils/layers';
import { ColorSwatchButton } from '../inspector/ColorSwatchButton';
import { NumberField, Section, SliderField } from '../inspector/inspectorFields';
import { EasingPicker } from './EasingCurve';

/** What a slider covers. The document allows more, and the number field of a
 * layer that already has more still shows it. */
function sliderRange(prop: PaintNumberProp, layer: CalqoLayer) {
  switch (prop) {
    case 'corner-radius':
      return { min: 0, max: Math.max(1, Math.round(Math.min(layer.w, layer.h) / 2)), step: 1 };
    case 'draw':
      return { min: 0, max: 100, step: 1, scale: 100 };
    case 'letter-spacing':
      return { min: -20, max: 100, step: 0.5 };
    case 'blur':
      return { min: 0, max: 80, step: 1 };
    case 'tiltX':
    case 'tiltY':
      return { min: -180, max: 180, step: 1 };
    case 'depth':
      return { min: -1000, max: 1000, step: 10 };
    case 'mask-angle':
      return { min: -180, max: 180, step: 1 };
    case 'mask-size':
      return { min: 1, max: 150, step: 1, scale: 100 };
    case 'photo-brightness':
      return { min: -100, max: 100, step: 1, scale: 100 };
    case 'photo-saturation':
      return { min: -200, max: 200, step: 1, scale: 100 };
    case 'photo-exposure':
      return { min: -4, max: 4, step: 0.05 };
    default:
      return { ...PAINT_NUMBER_RANGE[prop], step: 1 };
  }
}

const PERCENT: readonly MotionProp[] = ['scaleX', 'scaleY', 'opacity'];

export function AnimatedProperties({
  project,
  artboard,
  layer,
  sceneDuration,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  layer: CalqoLayer;
  sceneDuration: number;
}) {
  const { t } = useTranslation('editor');
  const setToast = useUiStore((s) => s.setToast);
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const pause = useAnimationPlaybackStore((s) => s.pause);
  const timeMs = Math.min(
    sceneDuration,
    Math.round(useAnimationPlaybackStore((s) => s.timeMs)),
  );
  const [adding, setAdding] = useState('');
  const tracks = propertyTracks(layer.animation, sceneDuration);
  const available = paintPropsFor(layer).filter(
    (prop) => !tracks.some((track) => track.prop === prop),
  );
  const report = (result: AnimationCommandResult) => {
    if (!result.ok) setToast(t(`animate.errors.${result.code}`));
  };
  const set = (prop: TrackProp, value: PaintValue) => {
    pause();
    report(setLayerPropertyKeyframe(project.id, layer.id, prop, timeMs, value));
  };
  const instance = owningInstance(artboard.layers, layer.id);
  const follows =
    !!instance && instance.id !== layer.id && !instance.component.main;

  return (
    <Section
      title={t('animate.properties.title')}
      defaultOpen
      summary={tracks.length ? String(tracks.length) : undefined}
    >
      <div className="flex flex-col gap-1 py-1">
        {follows ? (
          <p className="px-2 text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
            {t('animate.properties.component')}
          </p>
        ) : (
          <>
            {tracks.map((track) => (
              <PropertyRow
                key={track.prop}
                track={track}
                layer={layer}
                value={
                  propertyValueAt(layer, track.prop, sceneDuration, timeMs) ??
                  track.keyframes[0].value
                }
                timeMs={timeMs}
                onSet={(value) => set(track.prop, value)}
                onSeek={seek}
                onToggle={(on) =>
                  on
                    ? set(
                        track.prop,
                        propertyValueAt(layer, track.prop, sceneDuration, timeMs) ??
                          track.keyframes[0].value,
                      )
                    : report(
                        deleteTimelineKeyframes(project.id, [
                          trackItemKey(layer.id, track.prop, timeMs),
                        ]),
                      )
                }
                onEasing={(easing) =>
                  report(
                    setLayerPropertyEasing(
                      project.id,
                      layer.id,
                      track.prop,
                      timeMs,
                      easing,
                    ),
                  )
                }
                onRemove={() =>
                  report(
                    removeLayerPropertyTrack(project.id, layer.id, track.prop),
                  )
                }
              >
                {track.prop === 'path' && (
                  <MorphSelect
                    layer={layer}
                    layers={flattenLayers(artboard.layers)}
                    onProblem={(code) => setToast(t(`animate.errors.${code}`))}
                    onPick={(outline) => set('path', outline)}
                  />
                )}
              </PropertyRow>
            ))}
            {available.length > 0 && (
              <label className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]">
                <span className="text-[var(--calqo-text-3)]">
                  {t('animate.properties.add')}
                </span>
                <select
                  aria-label={t('animate.properties.add')}
                  value={adding}
                  onChange={(event) => {
                    const prop = event.target.value as PaintProp;
                    setAdding('');
                    if (prop)
                      report(
                        addLayerPropertyTrack(project.id, layer.id, prop, timeMs),
                      );
                  }}
                  className="field h-8 w-full px-2 text-[12.5px] text-[var(--calqo-text)]"
                >
                  <option value="">{t('animate.properties.choose')}</option>
                  {available.map((prop) => (
                    <option key={prop} value={prop}>
                      {t(`animate.properties.names.${prop}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className="px-2 text-[11px] leading-relaxed text-[var(--calqo-text-3)]">
              {t('animate.properties.hint')}
              {layer.type === 'shape' &&
                !outlineOfLayer(layer) &&
                ` ${t('animate.errors.kind')}`}
            </p>
          </>
        )}
      </div>
    </Section>
  );
}

function PropertyRow({
  track,
  layer,
  value,
  timeMs,
  onSet,
  onSeek,
  onToggle,
  onEasing,
  onRemove,
  children,
}: {
  track: PropertyTrack;
  layer: CalqoLayer;
  value: PaintValue;
  timeMs: number;
  onSet: (value: PaintValue) => void;
  onSeek: (timeMs: number) => void;
  onToggle: (on: boolean) => void;
  onEasing: Parameters<typeof EasingPicker>[0]['onChange'];
  onRemove: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation('editor');
  const { prop, keyframes } = track;
  const label = t(`animate.properties.names.${prop}`);
  const at = keyframes.findIndex((k) => k.time === timeMs);
  const following = keyframes.find((k) => k.time > timeMs);
  const previous = [...keyframes].reverse().find((k) => k.time < timeMs);
  return (
    <div role="group" aria-label={label} className="flex flex-col">
      <div className="flex items-center gap-0.5">
        <div className="min-w-0 flex-1">
          <PropertyValue
            prop={prop}
            label={label}
            layer={layer}
            value={value}
            onSet={onSet}
          />
          {children}
        </div>
        <button
          type="button"
          aria-pressed={at >= 0}
          aria-label={t('animate.properties.toggle', { name: label })}
          title={t('animate.properties.toggle', { name: label })}
          onClick={() => onToggle(at < 0)}
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--calqo-radius-sm)] hover:bg-[var(--calqo-hover)]',
            at >= 0 ? 'text-[var(--calqo-accent)]' : 'text-[var(--calqo-text-3)]',
          )}
        >
          <Diamond size={12} fill={at >= 0 ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          aria-label={t('animate.properties.remove', { name: label })}
          title={t('animate.properties.remove', { name: label })}
          onClick={onRemove}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-3)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text-2)]"
        >
          <Trash2 size={12} />
        </button>
      </div>
      {at > 0 ? (
        <div className="flex items-center justify-between gap-2 px-2 pb-1 text-[11px] text-[var(--calqo-text-3)]">
          <span>{t('animate.properties.easing')}</span>
          <EasingPicker
            label={`${label}: ${t('animate.properties.easing')}`}
            value={keyframes[at].easing}
            defaultValue="ease-in-out"
            onChange={onEasing}
          />
        </div>
      ) : (
        at < 0 &&
        (following ?? previous) && (
          <button
            type="button"
            onClick={() => onSeek((following ?? previous)!.time)}
            className="self-start px-2 pb-1 text-[11px] tabular-nums text-[var(--calqo-text-3)] hover:text-[var(--calqo-text)]"
          >
            {t('animate.properties.near', {
              time: ((following ?? previous)!.time / 1000).toFixed(2),
            })}
          </button>
        )
      )}
    </div>
  );
}

function PropertyValue({
  prop,
  label,
  layer,
  value,
  onSet,
}: {
  prop: TrackProp;
  label: string;
  layer: CalqoLayer;
  value: PaintValue;
  onSet: (value: PaintValue) => void;
}) {
  const { t } = useTranslation('editor');
  if (typeof value === 'number') {
    if (isMotionProp(prop)) {
      const scale = PERCENT.includes(prop) ? 100 : 1;
      return (
        <NumberField
          label={label}
          value={value * scale}
          min={prop === 'opacity' ? 0 : undefined}
          max={prop === 'opacity' ? 100 : undefined}
          onChange={(next) => onSet(next / scale)}
        />
      );
    }
    const { scale = 1, ...range } = {
      scale: 1,
      ...sliderRange(prop as PaintNumberProp, layer),
    };
    return (
      <SliderField
        label={label}
        value={value * scale}
        {...range}
        onChange={(next) => onSet(next / scale)}
      />
    );
  }
  if (typeof value === 'string')
    return (
      <Labelled label={label}>
        <ColorSwatchButton label={label} value={value} onChange={onSet} size={24} />
      </Labelled>
    );
  if (Array.isArray(value))
    return (
      <p className="px-2 py-1 text-[12px] text-[var(--calqo-text-3)]">{label}</p>
    );
  const fill = value as GradientFill;
  return (
    <>
      <Labelled label={label}>
        {fill.stops.map((stop, i) => (
          <ColorSwatchButton
            key={i}
            label={t('animate.properties.stop', { name: label, number: i + 1 })}
            value={stop.color}
            size={24}
            onChange={(color) =>
              onSet({
                ...fill,
                stops: fill.stops.map((s, k) => (k === i ? { ...s, color } : s)),
              })
            }
          />
        ))}
      </Labelled>
      {fill.type === 'linear' && (
        <SliderField
          label={t('properties.gradientAngle')}
          value={fill.angle}
          min={0}
          max={360}
          onChange={(angle) => onSet({ ...fill, angle })}
        />
      )}
    </>
  );
}

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 px-2 py-1 text-[12px]">
      <span className="text-[var(--calqo-text-3)]">{label}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

/** Turn the shape into another at the playhead. */
function MorphSelect({
  layer,
  layers,
  onPick,
  onProblem,
}: {
  layer: CalqoLayer;
  layers: CalqoLayer[];
  onPick: (outline: ReturnType<typeof basicOutline>) => void;
  onProblem: (code: 'kind') => void;
}) {
  const { t } = useTranslation('editor');
  const others = layers.filter(
    (other) => other.type === 'shape' && other.id !== layer.id,
  );
  return (
    <div className="px-2 pb-1">
      <select
        aria-label={t('animate.properties.morph')}
        value=""
        onChange={(event) => {
          const [kind, id] = event.target.value.split('|');
          if (kind === 'basic') onPick(basicOutline(id as BasicShape));
          const other = kind === 'layer' && others.find((l) => l.id === id);
          if (!other) return;
          const outline = outlineOfLayer(other);
          if (outline) onPick(outline);
          else onProblem('kind');
        }}
        className="field h-8 w-full px-2 text-[12.5px] text-[var(--calqo-text)]"
      >
        <option value="">{t('animate.properties.morph')}</option>
        <optgroup label={t('animate.properties.basic')}>
          {BASIC_SHAPES.map((shape) => (
            <option key={shape} value={`basic|${shape}`}>
              {t(`animate.properties.shapes.${shape}`)}
            </option>
          ))}
        </optgroup>
        {others.length > 0 && (
          <optgroup label={t('animate.properties.layers')}>
            {others.map((other) => (
              <option key={other.id} value={`layer|${other.id}`}>
                {other.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </div>
  );
}
