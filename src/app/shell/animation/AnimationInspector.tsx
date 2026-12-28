import { GlassSlider } from '@/components/glass';
import { useEffect, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Diamond, Trash2 } from 'lucide-react';
import { Section } from '../inspector/inspectorFields';
import { cn } from '@/lib/utils/cn';
import { useReducedMotion } from '@/lib/utils/reducedMotion';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { findLayerInArtboard } from '@/editor/utils/layers';
import {
  beginHistoryCoalescing,
  clearArtboardAnimation,
  clearLayerAnimation,
  createLayerMotion,
  endHistoryCoalescing,
  setClipFps,
  setLayerPreset,
  setLayerMotionSegmentEasing,
  setSceneDuration,
  updateLayerPresetParams,
} from '@/editor/commands/projectCommands';
import {
  EMPHASIS_PRESET_KINDS,
  ENTER_EXIT_PRESET_KINDS,
  PRESET_STRENGTH,
  TEXT_PRESET_KINDS,
  MAX_SCENE_DURATION_MS,
  MIN_SCENE_DURATION_MS,
  type CalqoLayer,
  type ClipSettings,
  type Easing,
  type LayerAnimation,
  type PresetInstance,
  type PresetKind,
  type RevealSplit,
} from '@/lib/schema';
import {
  PRESET_CATALOG,
  isPresetEnabled,
  presetSupportsLayerKind,
  resolvePreset,
  type PresetDirection,
  type PresetLayerKind,
  type PresetSlot,
} from '@/editor/animation/presets';
import { defaultPresetInstance } from '@/editor/animation/validate';
import {
  DEFAULT_SEGMENT_EASING,
  isEditableMotion,
  motionKeyframeTimes,
  motionSegments,
} from '@/editor/animation/keyframes';
import { ScenesPanel } from './ScenesPanel';
import { EasingPicker } from './EasingCurve';
import { ThemeButtons } from '../themes/ThemeButtons';
import { CameraControls, LayerDepth } from './CameraControls';
import { AnimatedProperties } from './AnimatedProperties';
import { MotionReuse } from './MotionReuse';
import { FormatMotion } from './FormatMotion';

const SLOTS: PresetSlot[] = ['enter', 'emphasis', 'exit'];
const REVEAL_SPLITS: RevealSplit[] = ['line', 'word', 'letter'];
const DIRECTIONS: PresetDirection[] = ['up', 'down', 'left', 'right'];
const FPS_OPTIONS: ClipSettings['fps'][] = [24, 30, 60];
type AuthoringMode = 'effects' | 'keyframes';

/** Shortest preset duration the slider offers. */
const MIN_PRESET_DURATION_MS = 100;
/** Sliders step in 50 ms up to this span, then in 100 ms so a long scene stays
 * draggable end to end. */
const COARSE_STEP_ABOVE_MS = 10_000;

function isAnimated(layers: CalqoLayer[]): boolean {
  return layers.some(
    (layer) =>
      layer.animation || (layer.type === 'group' && isAnimated(layer.children)),
  );
}

/** The Animate-mode inspector: scene timing + per-slot preset authoring for the
 * selected layer. Preset knowledge is read from `PRESET_CATALOG`, never
 * duplicated here (§6.1). Hover previews are transient and never enter history. */
export function AnimationInspector() {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const selectedIds = useSelectionStore((s) => s.selectedLayerIds);
  const setToast = useUiStore((s) => s.setToast);
  const setPreview = useAnimationPlaybackStore((s) => s.setPreview);
  const play = useAnimationPlaybackStore((s) => s.play);
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const stopAndReset = useAnimationPlaybackStore((s) => s.stopAndReset);
  const reduced = useReducedMotion();
  const [authoringChoice, setAuthoringChoice] = useState<{
    layerId: string;
    mode: AuthoringMode;
  } | null>(null);

  const layer = useMemo(() => {
    const id = selectedIds[0];
    return id && selectedIds.length === 1
      ? findLayerInArtboard(artboard ?? undefined, id)
      : null;
  }, [artboard, selectedIds]);

  const animation: Extract<LayerAnimation, { mode: 'preset' }> | null =
    layer?.animation?.mode === 'preset' ? layer.animation : null;

  const inferredMode: AuthoringMode =
    layer?.animation?.mode === 'custom' ? 'keyframes' : 'effects';
  const authoringMode =
    layer && authoringChoice?.layerId === layer.id
      ? authoringChoice.mode
      : inferredMode;

  const commit = useCallback(
    (slot: PresetSlot, instance: PresetInstance | null) => {
      if (!project || !layer) return;
      const result = setLayerPreset(project.id, layer.id, slot, instance);
      if (!result.ok) setToast(t(`animate.errors.${result.code}`));
    },
    [project, layer, setToast, t],
  );

  const previewSlot = useCallback(
    (slot: PresetSlot, kind: PresetKind) => {
      if (!layer) return;
      const instance = defaultPresetInstance(kind);
      setPreview({ layerId: layer.id, slot, instance });
      if (!reduced) play();
    },
    [layer, setPreview, play, reduced],
  );

  const endPreview = useCallback(() => {
    setPreview(null);
    stopAndReset();
  }, [setPreview, stopAndReset]);

  // A hover preview started by itself, so it stops with Reduce Motion.
  useEffect(() => {
    if (reduced && useAnimationPlaybackStore.getState().preview) endPreview();
  }, [reduced, endPreview]);

  if (!project || !artboard) {
    return (
      <p className="p-1 text-[12px] text-[var(--calqo-text-3)]">
        {t('animate.errors.no-artboard')}
      </p>
    );
  }

  const sceneDuration = artboard.timing?.duration ?? 5000;
  const fps = project.clipSettings?.fps ?? 30;
  const animated = !!artboard.camera || isAnimated(artboard.layers);
  const editableMotion = isEditableMotion(layer?.animation, sceneDuration);

  return (
    <div className="flex flex-col gap-4">
      {/* Scene timing + fps ------------------------------------------------- */}
      <Section title={t('animate.inspector.sceneTitle')}>
        <div className="flex flex-col gap-2 px-2 py-1">
          <label className="flex items-center justify-between gap-2 text-[12px] text-[var(--calqo-text-2)]">
            <span>{t('animate.inspector.sceneDuration')}</span>
            <span className="tabular-nums text-[var(--calqo-text)]">
              {t('animate.inspector.seconds', {
                value: (sceneDuration / 1000).toFixed(1),
              })}
            </span>
          </label>
          <GlassSlider
            aria-label={t('animate.inspector.sceneDuration')}
            min={MIN_SCENE_DURATION_MS}
            max={MAX_SCENE_DURATION_MS}
            step={250}
            value={sceneDuration}
            onPointerDown={() => beginHistoryCoalescing()}
            onPointerUp={() => endHistoryCoalescing()}
            onChange={(e) =>
              setSceneDuration(project.id, Number(e.target.value))
            }
            className="w-full accent-[var(--calqo-accent)]"
          />
          <label className="flex items-center justify-between gap-2 text-[12px] text-[var(--calqo-text-2)]">
            <span>{t('animate.inspector.fps')}</span>
            <select
              aria-label={t('animate.inspector.fps')}
              value={fps}
              onChange={(e) =>
                setClipFps(
                  project.id,
                  Number(e.target.value) as ClipSettings['fps'],
                )
              }
              className="field px-2 py-1 text-[12px] text-[var(--calqo-text)]"
            >
              {FPS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Section>

      {!layer && (
        <CameraControls
          projectId={project.id}
          artboard={artboard}
          sceneDuration={sceneDuration}
        />
      )}
      {!layer && animated && (
        <FormatMotion project={project} artboard={artboard} />
      )}

      {/* Per-layer slots --------------------------------------------------- */}
      {!layer ? (
        <p className="text-[12px] text-[var(--calqo-text-3)]">
          {selectedIds.length > 1
            ? t('animate.inspector.multiple', { count: selectedIds.length })
            : t('animate.inspector.empty')}
        </p>
      ) : (
        <>
          <div
            className="grid grid-cols-2 rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-track)] p-0.5"
            role="tablist"
            aria-label={t('animate.keyframes.authoringMode')}
          >
            {(['effects', 'keyframes'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={authoringMode === mode}
                onClick={() => setAuthoringChoice({ layerId: layer.id, mode })}
                className={cn(
                  'h-6 rounded-[8px] px-2 text-[11.5px] font-medium transition-colors',
                  authoringMode === mode
                    ? 'bg-[var(--calqo-control)] font-semibold text-[var(--calqo-text)] shadow-[var(--calqo-control-shadow)]'
                    : 'text-[var(--calqo-text-3)] hover:text-[var(--calqo-text-2)]',
                )}
              >
                {t(`animate.keyframes.modes.${mode}`)}
              </button>
            ))}
          </div>

          {authoringMode === 'effects' ? (
            <>
              {layer.animation?.mode === 'custom' && (
                <p className="text-[11px] text-[var(--calqo-text-3)]">
                  {t('animate.keyframes.replacesKeyframes')}
                </p>
              )}
              {SLOTS.map((slot) => (
                <SlotSection
                  key={slot}
                  slot={slot}
                  layerKind={layer.type as PresetLayerKind}
                  sceneDuration={sceneDuration}
                  current={animation?.[slot] ?? null}
                  onSelectKind={(kind) =>
                    commit(slot, kind ? defaultPresetInstance(kind) : null)
                  }
                  onParamChange={(patch) => {
                    // Coalescing boundaries are owned by the slider's pointer down/up;
                    // discrete selects (direction/easing) are single undoable edits.
                    const result = updateLayerPresetParams(
                      project.id,
                      layer.id,
                      slot,
                      patch,
                    );
                    // The sliders keep each knob inside the scene, so a rejection
                    // here means a real conflict (an enter/exit overlap) the
                    // author needs to see rather than a silently dropped drag.
                    if (!result.ok)
                      setToast(t(`animate.errors.${result.code}`));
                  }}
                  onHover={(kind) => previewSlot(slot, kind)}
                  onHoverEnd={endPreview}
                />
              ))}
            </>
          ) : (
            <section className="flex flex-col gap-3 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-3">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]">
                  <Diamond size={13} fill="currentColor" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[12px] font-semibold text-[var(--calqo-text)]">
                    {t('animate.keyframes.title')}
                  </h3>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
                    {editableMotion
                      ? t('animate.keyframes.instructions')
                      : t('animate.keyframes.description')}
                  </p>
                </div>
              </div>
              {editableMotion ? (
                <>
                  <p className="rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-hover)] px-2.5 py-2 text-[11.5px] text-[var(--calqo-text-2)]">
                    {t('animate.keyframes.count', {
                      count: motionKeyframeTimes(layer.animation, sceneDuration)
                        .length,
                    })}
                  </p>
                  <div
                    className="flex flex-col gap-1.5"
                    aria-label={t('animate.curve.segments')}
                  >
                    <h4 className="text-[11px] font-medium text-[var(--calqo-text-2)]">
                      {t('animate.curve.segments')}
                    </h4>
                    {motionSegments(layer.animation, sceneDuration).map(
                      (segment) => (
                        <div
                          key={segment.index}
                          className="flex items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--calqo-text-3)]"
                        >
                          <button
                            type="button"
                            onClick={() => seek(segment.to)}
                            className="hover:text-[var(--calqo-text)]"
                          >
                            {t('animate.curve.segment', {
                              from: (segment.from / 1000).toFixed(2),
                              to: (segment.to / 1000).toFixed(2),
                            })}
                          </button>
                          <EasingPicker
                            label={t('animate.params.easing')}
                            value={segment.easing}
                            defaultValue={DEFAULT_SEGMENT_EASING}
                            onChange={(easing) => {
                              const result = setLayerMotionSegmentEasing(
                                project.id,
                                layer.id,
                                segment.index,
                                easing,
                              );
                              if (!result.ok)
                                setToast(t(`animate.errors.${result.code}`));
                            }}
                          />
                        </div>
                      ),
                    )}
                  </div>
                </>
              ) : (
                <>
                  {layer.animation && (
                    <p className="text-[11px] text-[var(--calqo-text-3)]">
                      {t('animate.keyframes.replacesEffects')}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const result = createLayerMotion(project.id, layer.id);
                      if (!result.ok)
                        setToast(t(`animate.errors.${result.code}`));
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-[var(--calqo-radius-sm)] bg-[var(--calqo-accent)] px-3 py-2 text-[12px] font-medium text-[var(--calqo-text-on-accent)] hover:brightness-110"
                  >
                    <Diamond size={12} />
                    {t('animate.keyframes.create')}
                  </button>
                </>
              )}
            </section>
          )}
          <AnimatedProperties
            key={layer.id}
            project={project}
            artboard={artboard}
            layer={layer}
            sceneDuration={sceneDuration}
          />
          {artboard.layers.some(({ id }) => id === layer.id) && (
            <LayerDepth projectId={project.id} layer={layer} />
          )}
          {layer.animation && (
            <button
              type="button"
              onClick={() => clearLayerAnimation(project.id, layer.id)}
              className="mt-1 inline-flex items-center gap-1.5 self-start rounded-[var(--calqo-radius-sm)] px-2 py-1 text-[12px] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]"
            >
              <Trash2 size={13} />
              {t('animate.inspector.clearLayer')}
            </button>
          )}
        </>
      )}

      {selectedIds.length > 0 && (
        <MotionReuse
          project={project}
          artboard={artboard}
          selectedIds={selectedIds}
        />
      )}

      <ScenesPanel />

      <ThemeButtons only="motion" />

      {animated && (
        <button
          type="button"
          onClick={() => clearArtboardAnimation(project.id)}
          className="inline-flex items-center gap-1.5 self-start rounded-[var(--calqo-radius-sm)] px-2 py-1 text-[11.5px] text-[var(--calqo-text-3)] hover:text-[var(--calqo-text-2)]"
        >
          {t('animate.inspector.clearArtboard')}
        </button>
      )}
    </div>
  );
}

interface SlotSectionProps {
  slot: PresetSlot;
  layerKind: PresetLayerKind;
  /** Scene length in ms — the ceiling every timing knob is measured against. */
  sceneDuration: number;
  current: PresetInstance | null;
  onSelectKind: (kind: PresetKind | null) => void;
  onParamChange: (patch: Partial<PresetInstance>, coalesce: boolean) => void;
  onHover: (kind: PresetKind) => void;
  onHoverEnd: () => void;
}

function SlotSection({
  slot,
  layerKind,
  sceneDuration,
  current,
  onSelectKind,
  onParamChange,
  onHover,
  onHoverEnd,
}: SlotSectionProps) {
  const { t } = useTranslation('editor');
  /** ms rendered as ms below a second and as seconds above it, so a long
   * typewriter reads "8.5 s" instead of "8500 ms". */
  const timing = (value: number): string => {
    const ms = Math.round(value);
    if (ms < 1000) return t('animate.params.ms', { value: ms });
    const seconds = ms / 1000;
    return t('animate.params.seconds', {
      value: seconds.toFixed(Number.isInteger(seconds) ? 0 : 1),
    });
  };
  // Timing knobs run to the scene length rather than a fixed cap: a typewriter
  // over a long paragraph needs seconds, not milliseconds. Each knob leaves room
  // for the other so the pair always fits the scene — the command layer rejects
  // a slot window that runs past it (`validatePresetAnimation`).
  const timingStep = sceneDuration > COARSE_STEP_ABOVE_MS ? 100 : 50;
  const durationMax = Math.max(
    MIN_PRESET_DURATION_MS,
    sceneDuration - (current?.delay ?? 0),
  );
  const delayMax = Math.max(0, sceneDuration - (current?.duration ?? 0));
  // The enter slot on a text/list layer also offers the text-reveal presets
  // (typewriter / word-rise) when they are enabled (AN-3.5).
  const kinds: readonly PresetKind[] = useMemo(() => {
    if (slot === 'emphasis') return EMPHASIS_PRESET_KINDS;
    if (slot !== 'enter') return ENTER_EXIT_PRESET_KINDS;
    const textReveals = TEXT_PRESET_KINDS.filter(
      (kind) =>
        isPresetEnabled(kind) && presetSupportsLayerKind(kind, layerKind),
    );
    return [
      ...(presetSupportsLayerKind('grow', layerKind) ? ['grow' as const] : []),
      ...ENTER_EXIT_PRESET_KINDS,
      ...textReveals,
    ];
  }, [slot, layerKind]);
  const meta = current ? PRESET_CATALOG[current.kind] : null;

  return (
    <div role="region" aria-label={t(`animate.slots.${slot}`)}>
      <Section
        title={t(`animate.slots.${slot}`)}
        defaultOpen={slot === 'enter' || Boolean(current)}
        summary={t(
          current ? `animate.presets.${current.kind}` : 'animate.slots.none',
        )}
      >
        <div className="flex flex-col gap-2 p-1.5">
          <div
            className="grid grid-cols-3 gap-1.5"
            role="radiogroup"
            aria-label={t(`animate.slots.${slot}`)}
          >
            <PresetCard
              label={t('animate.slots.none')}
              active={!current}
              onClick={() => onSelectKind(null)}
            />
            {kinds.map((kind) => (
              <PresetCard
                key={kind}
                label={t(`animate.presets.${kind}`)}
                active={current?.kind === kind}
                onClick={() => onSelectKind(kind)}
                onMouseEnter={() => onHover(kind)}
                onFocus={() => onHover(kind)}
                onMouseLeave={onHoverEnd}
                onBlur={onHoverEnd}
              />
            ))}
          </div>

          {current && meta && (
            <div className="flex flex-col gap-2 pt-1">
              {meta.directional && (
                <ParamRow label={t('animate.params.direction')}>
                  <select
                    aria-label={t('animate.params.direction')}
                    value={current.direction ?? 'up'}
                    onChange={(e) =>
                      onParamChange(
                        { direction: e.target.value as PresetDirection },
                        false,
                      )
                    }
                    className="field px-2 py-1 text-[12px] text-[var(--calqo-text)]"
                  >
                    {DIRECTIONS.map((dir) => (
                      <option key={dir} value={dir}>
                        {t(`animate.directions.${dir}`)}
                      </option>
                    ))}
                  </select>
                </ParamRow>
              )}
              {meta.usesDistance && (
                <SliderRow
                  label={t('animate.params.distance')}
                  value={current.distance ?? meta.defaults.distance ?? 0}
                  min={0}
                  max={500}
                  step={4}
                  display={t('animate.params.px', {
                    value: Math.round(current.distance ?? 0),
                  })}
                  onChange={(value, coalesce) =>
                    onParamChange({ distance: value }, coalesce)
                  }
                />
              )}
              {meta.usesStrength && (
                <SliderRow
                  label={t('animate.params.strength')}
                  value={current.strength ?? 100}
                  min={PRESET_STRENGTH.min}
                  max={PRESET_STRENGTH.max}
                  step={5}
                  display={`${Math.round(current.strength ?? 100)}%`}
                  onChange={(value, coalesce) =>
                    onParamChange({ strength: value }, coalesce)
                  }
                />
              )}
              {(TEXT_PRESET_KINDS as readonly PresetKind[]).includes(current.kind) && (
                <ParamRow label={t('animate.params.split')}>
                  <select
                    aria-label={t('animate.params.split')}
                    value={resolvePreset(current).split}
                    onChange={(e) =>
                      onParamChange(
                        { split: e.target.value as RevealSplit },
                        false,
                      )
                    }
                    className="field px-2 py-1 text-[12px] text-[var(--calqo-text)]"
                  >
                    {REVEAL_SPLITS.map((split) => (
                      <option key={split} value={split}>
                        {t(`animate.splits.${split}`)}
                      </option>
                    ))}
                  </select>
                </ParamRow>
              )}
              <SliderRow
                label={t('animate.params.duration')}
                value={current.duration}
                min={MIN_PRESET_DURATION_MS}
                max={durationMax}
                step={timingStep}
                display={timing(current.duration)}
                onChange={(value, coalesce) =>
                  onParamChange({ duration: value }, coalesce)
                }
              />
              <SliderRow
                label={t('animate.params.delay')}
                value={current.delay}
                min={0}
                max={delayMax}
                step={timingStep}
                display={timing(current.delay)}
                onChange={(value, coalesce) =>
                  onParamChange({ delay: value }, coalesce)
                }
              />
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--calqo-text-2)]">
                <span>{t('animate.params.easing')}</span>
                <EasingPicker
                  label={t('animate.params.easing')}
                  value={current.easing ?? meta.defaults.easing}
                  defaultValue={meta.defaults.easing}
                  onChange={(easing: Easing) =>
                    onParamChange({ easing }, false)
                  }
                />
              </div>
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}

function PresetCard({
  label,
  active,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      className={cn(
        'min-h-7 rounded-[8px] px-1.5 py-1 text-[11.5px] leading-tight transition-colors',
        active
          ? 'bg-[var(--calqo-accent-soft)] font-medium text-[var(--calqo-accent)] ring-1 ring-inset ring-[var(--calqo-accent-ring)]'
          : 'bg-[var(--calqo-track)] text-[var(--calqo-text-2)] hover:text-[var(--calqo-text)]',
      )}
    >
      {label}
    </button>
  );
}

function ParamRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex items-center justify-between gap-2 text-[12px] text-[var(--calqo-text-2)]">
      <span>{label}</span>
      {children}
    </label>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number, coalesce: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-[12px] text-[var(--calqo-text-2)]">
        <span>{label}</span>
        <span className="tabular-nums text-[var(--calqo-text)]">{display}</span>
      </div>
      <GlassSlider
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={() => beginHistoryCoalescing()}
        onPointerUp={() => endHistoryCoalescing()}
        onChange={(e) => onChange(Number(e.target.value), true)}
        className="w-full accent-[var(--calqo-accent)]"
      />
    </div>
  );
}
