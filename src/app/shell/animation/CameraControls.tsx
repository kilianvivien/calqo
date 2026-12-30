import { useTranslation } from 'react-i18next';
import {
  CAMERA_TILT,
  LAYER_DISTANCE,
  type CalqoArtboard,
  type CalqoLayer,
  type Camera,
  type CameraPose,
} from '@/lib/schema';
import { DEFAULT_LENS, RESTING_CAMERA } from '@/editor/animation/space';
import { setCamera, setLayerDistance } from '@/editor/commands/spaceCommands';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { cn } from '@/lib/utils/cn';
import {
  MoreOptions,
  NumberGrid,
  Section,
  SliderField,
} from '../inspector/inspectorFields';
import { TiltPad } from '../space/TiltPad';
import { EasingPicker } from './EasingCurve';

const MOVES = ['push', 'pull', 'pan', 'orbit'] as const;

/** Ready-made camera moves, in proportion to the board. */
function cameraMove(
  kind: (typeof MOVES)[number],
  { width, height }: Pick<CalqoArtboard, 'width' | 'height'>,
): Camera {
  const rest = { ...RESTING_CAMERA };
  const near = { ...rest, z: Math.round(Math.max(width, height) * 0.2) };
  const side = Math.round(width * 0.06);
  switch (kind) {
    case 'push':
      return { from: rest, to: near };
    case 'pull':
      return { from: near, to: rest };
    case 'pan':
      return { from: { ...rest, x: -side }, to: { ...rest, x: side } };
    case 'orbit':
      return { from: { ...rest, tiltY: -14 }, to: { ...rest, tiltY: 14 } };
  }
}

const samePath = (a: Camera, b: Camera) =>
  (['from', 'to'] as const).every((end) =>
    (Object.keys(RESTING_CAMERA) as (keyof CameraPose)[]).every(
      (key) => a[end][key] === b[end][key],
    ),
  );

/** The camera of a scene. It only moves in the animation, never in the still. */
export function CameraControls({
  projectId,
  artboard,
  sceneDuration,
}: {
  projectId: string;
  artboard: CalqoArtboard;
  sceneDuration: number;
}) {
  const { t } = useTranslation('editor');
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const pause = useAnimationPlaybackStore((s) => s.pause);
  const { camera } = artboard;
  const lens =
    Math.max(artboard.width, artboard.height) * (camera?.lens ?? DEFAULT_LENS);
  const set = (next: Camera | null) => setCamera(projectId, next, artboard.id);
  const pose = (end: 'from' | 'to', patch: Partial<CameraPose>) => {
    if (!camera) return;
    // Show the end that is being changed.
    pause();
    seek(end === 'from' ? 0 : camera.back ? sceneDuration / 2 : sceneDuration - 1);
    set({ ...camera, [end]: { ...camera[end], ...patch } });
  };
  const current = MOVES.find(
    (kind) => camera && samePath(camera, cameraMove(kind, artboard)),
  );
  return (
    <Section
      title={t('camera.title')}
      defaultOpen={!!camera}
      summary={t(
        camera ? `camera.moves.${current ?? 'custom'}` : 'camera.moves.none',
      )}
    >
      <div className="flex flex-col gap-2 py-1">
        <div
          role="radiogroup"
          aria-label={t('camera.title')}
          className="grid grid-cols-3 gap-1.5 px-1.5"
        >
          {(['none', ...MOVES] as const).map((kind) => {
            const active = kind === 'none' ? !camera : kind === current;
            return (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() =>
                  set(
                    kind === 'none'
                      ? null
                      : {
                          ...cameraMove(kind, artboard),
                          ...(camera?.easing ? { easing: camera.easing } : {}),
                          ...(camera?.back ? { back: true } : {}),
                          ...(camera?.lens ? { lens: camera.lens } : {}),
                        },
                  )
                }
                className={cn(
                  'rounded-[var(--calqo-radius-sm)] border px-1.5 py-2 text-[11px] font-medium transition-colors',
                  active
                    ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]'
                    : 'border-[var(--calqo-divider)] text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]',
                )}
              >
                {t(`camera.moves.${kind}`)}
              </button>
            );
          })}
        </div>
        {camera ? (
          <>
            <label className="flex items-center justify-between gap-2 px-2 text-[12px] text-[var(--calqo-text-2)]">
              {t('camera.back')}
              <input
                type="checkbox"
                checked={!!camera.back}
                onChange={(event) =>
                  set({ ...camera, back: event.target.checked })
                }
                className="accent-[var(--calqo-accent)]"
              />
            </label>
            <div className="flex items-center justify-between gap-2 px-2 text-[12px] text-[var(--calqo-text-2)]">
              {t('animate.params.easing')}
              <EasingPicker
                label={t('animate.params.easing')}
                value={camera.easing ?? 'ease-in-out'}
                defaultValue="ease-in-out"
                onChange={(easing) => set({ ...camera, easing })}
              />
            </div>
            <p className="px-2 text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
              {t('camera.hint')}
            </p>
            <MoreOptions id="camera-path" label={t('camera.path')}>
              {(['from', 'to'] as const).map((end) => (
                <div
                  key={end}
                  role="group"
                  aria-label={t(`camera.${end}`)}
                  className="flex flex-col gap-1"
                >
                  <span className="px-2 text-[11.5px] font-medium text-[var(--calqo-text-2)]">
                    {t(`camera.${end}`)}
                  </span>
                  <div className="px-2">
                    <TiltPad
                      label={t('camera.angle')}
                      hint={t('space.tiltHint')}
                      tilt={camera[end]}
                      limit={CAMERA_TILT.max}
                      onChange={(tilt) => pose(end, tilt)}
                    />
                  </div>
                  <SliderField
                    label={t('camera.near')}
                    value={Math.round((camera[end].z / lens) * 100)}
                    min={-60}
                    max={60}
                    onChange={(share) =>
                      pose(end, { z: Math.round((share / 100) * lens) })
                    }
                  />
                  <NumberGrid
                    fields={[
                      {
                        label: 'X',
                        value: camera[end].x,
                        onChange: (x) => pose(end, { x }),
                      },
                      {
                        label: 'Y',
                        value: camera[end].y,
                        onChange: (y) => pose(end, { y }),
                      },
                    ]}
                  />
                </div>
              ))}
            </MoreOptions>
          </>
        ) : null}
      </div>
    </Section>
  );
}

/** How far a layer stands from the board. Only the camera shows it. */
export function LayerDepth({
  projectId,
  layer,
}: {
  projectId: string;
  layer: CalqoLayer;
}) {
  const { t } = useTranslation('editor');
  return (
    <Section title={t('camera.depthTitle')} defaultOpen>
      <SliderField
        label={t('camera.depth')}
        value={layer.animation?.distance ?? 0}
        min={LAYER_DISTANCE.min / 2}
        max={LAYER_DISTANCE.max / 2}
        step={10}
        onChange={(distance) => setLayerDistance(projectId, layer.id, distance)}
      />
      <p className="px-2 pb-1 text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]">
        {t('camera.depthHint')}
      </p>
    </Section>
  );
}
