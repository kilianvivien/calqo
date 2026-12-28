import { Rotate3d } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CalqoLayer } from '@/lib/schema';
import { updateLayerInActiveArtboard } from '@/editor/commands/projectCommands';
import { restingOverride } from '@/editor/animation/wrapperNode';
import { project } from '@/editor/animation/space';
import { useTiltGesture } from './useTiltGesture';

/** A knob in the middle of a selected layer that stands in space. */
export function TiltHandle({
  projectId,
  layer,
  x,
  y,
  zoom,
}: {
  projectId: string;
  layer: CalqoLayer;
  x: number;
  y: number;
  zoom: number;
}) {
  const { t } = useTranslation('editor');
  const { tiltX = 0, tiltY = 0 } = layer.space ?? {};
  const { ref, handlers } = useTiltGesture<HTMLButtonElement>({
    tilt: { tiltX, tiltY },
    onChange: (tilt) =>
      updateLayerInActiveArtboard(projectId, layer.id, {
        space: { ...layer.space, ...tilt },
      }),
  });
  const rad = (layer.rotation * Math.PI) / 180;
  const flat = {
    x: layer.x + (layer.w * Math.cos(rad) - layer.h * Math.sin(rad)) / 2,
    y: layer.y + (layer.w * Math.sin(rad) + layer.h * Math.cos(rad)) / 2,
  };
  const plane = restingOverride(layer)?.plane;
  const middle = (plane && project(plane, flat.x, flat.y)) || flat;
  return (
    <button
      ref={ref}
      type="button"
      aria-label={`${t('space.handle')}, ${t('space.tiltValue', {
        turn: Math.round(tiltY),
        lean: Math.round(tiltX),
      })}`}
      title={t('space.handleHint')}
      {...handlers}
      className="absolute z-10 flex h-7 w-7 cursor-move touch-none items-center justify-center rounded-full border border-[var(--calqo-accent)] bg-[var(--calqo-control)] text-[var(--calqo-accent)] shadow-[var(--calqo-control-shadow)]"
      style={{ left: x + middle.x * zoom - 14, top: y + middle.y * zoom - 14 }}
    >
      <Rotate3d size={15} aria-hidden="true" />
    </button>
  );
}
