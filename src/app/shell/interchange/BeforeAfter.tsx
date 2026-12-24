import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** The original over the result, divided by a line the user can move. */
export function BeforeAfter({
  before,
  after,
  ratio,
  alone,
}: {
  before?: string;
  after?: string;
  ratio: number;
  /** There is no picture of the original to compare with. */
  alone?: boolean;
}) {
  const { t } = useTranslation('editor');
  const [split, setSplit] = useState(50);
  return (
    <figure className="space-y-2">
      <div
        className="relative mx-auto max-w-full overflow-hidden rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-white"
        style={{
          aspectRatio: ratio,
          width: `min(100%, ${Math.round(300 * ratio)}px)`,
        }}
      >
        {after && (
          <img
            src={after}
            alt={t('interchange.after')}
            className="absolute inset-0 h-full w-full"
          />
        )}
        {before && (
          <img
            src={before}
            alt={t('interchange.before')}
            className="absolute inset-0 h-full w-full bg-white"
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
          />
        )}
        {before && (
          <span
            aria-hidden="true"
            className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[var(--calqo-accent)]"
            style={{ left: `${split}%` }}
          />
        )}
      </div>
      {alone ? (
        <figcaption className="text-[11.5px] text-[var(--calqo-text-3)]">
          {t('interchange.noOriginal')}
        </figcaption>
      ) : (
        <figcaption className="flex items-center gap-3 text-[11.5px] text-[var(--calqo-text-3)]">
          {t('interchange.before')}
          <input
            type="range"
            min={0}
            max={100}
            value={split}
            aria-label={t('interchange.split')}
            onChange={(event) => setSplit(Number(event.target.value))}
            className="min-w-0 flex-1 accent-[var(--calqo-accent)]"
          />
          {t('interchange.after')}
        </figcaption>
      )}
    </figure>
  );
}
