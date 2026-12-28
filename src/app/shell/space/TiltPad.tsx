import { useTranslation } from 'react-i18next';
import { useTiltGesture, type Tilt } from '@/editor/canvas/useTiltGesture';

/** A small card that turns under the pointer or two fingers. */
export function TiltPad({
  label,
  hint,
  tilt,
  limit,
  onChange,
}: {
  label: string;
  hint: string;
  tilt: Tilt;
  limit?: number;
  onChange: (tilt: Tilt) => void;
}) {
  const { ref, handlers } = useTiltGesture<HTMLDivElement>({
    tilt,
    limit,
    onChange,
  });
  const { t } = useTranslation('editor');
  const most = limit ?? 180;
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={-most}
      aria-valuemax={most}
      aria-valuenow={Math.round(tilt.tiltY)}
      aria-valuetext={t('space.tiltValue', {
        turn: Math.round(tilt.tiltY),
        lean: Math.round(tilt.tiltX),
      })}
      aria-roledescription={t('space.tiltRole')}
      title={hint}
      {...handlers}
      className="field flex h-20 cursor-grab touch-none select-none items-center justify-center overflow-hidden active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-[var(--calqo-accent)]"
      style={{ perspective: 160 }}
    >
      <div
        aria-hidden="true"
        className="h-11 w-16 rounded-[6px] border border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)]"
        style={{
          transform: `rotateX(${tilt.tiltX}deg) rotateY(${tilt.tiltY}deg)`,
        }}
      >
        <div className="m-1.5 h-1.5 w-7 rounded-full bg-[var(--calqo-accent)]" />
      </div>
    </div>
  );
}
