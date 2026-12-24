import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ARTBOARD_PRESET_LIST,
  SCREEN_PRESET_LIST,
  type ArtboardPreset,
  type ArtboardPresetId,
} from '@/lib/schema/presets';

/** Squares, then portraits, then tall, then wide, so equal shapes sit together
 * instead of following the order the presets were added in. */
function shapeRank({ width, height }: ArtboardPreset): number {
  const ratio = width / height;
  if (ratio === 1) return 0;
  if (ratio > 1) return 3;
  return ratio > 0.6 ? 1 : 2;
}
const FORMATS = [...ARTBOARD_PRESET_LIST].sort(
  (a, b) => shapeRank(a) - shapeRank(b),
);
/** One scale for each group, so sizes compare at a glance. */
const SHEET_SCALE = 72 / 1920;
const SCREEN_SCALE = 100 / 1920;

/** Preset cards for choosing a format, social ones first. Shared by the New-project
 * modal, the phone sheet and the empty workspace. */
export function FormatGrid({
  onSelect,
}: {
  onSelect: (preset: ArtboardPresetId) => void;
}) {
  const { t } = useTranslation('editor');
  const cards = (presets: ArtboardPreset[], scale: number) => (
    <div className="format-grid">
      {presets.map((preset) => {
        const label = t(`presets.${preset.id}`, { defaultValue: preset.name });
        return (
          <button
            key={preset.id}
            type="button"
            aria-label={`${label} ${preset.width} x ${preset.height}`}
            onClick={() => onSelect(preset.id as ArtboardPresetId)}
            className="format-card"
          >
            <span className="format-sheet-area">
              <span
                className="format-sheet"
                style={
                  {
                    width: preset.width * scale,
                    height: preset.height * scale,
                  } as CSSProperties
                }
              />
            </span>
            <span className="block text-[12.5px] font-semibold leading-snug text-[var(--calqo-text)]">
              {label}
            </span>
            <span className="mt-0.5 block text-[11.5px] tabular-nums text-[var(--calqo-text-2)]">
              {preset.width} × {preset.height}
            </span>
          </button>
        );
      })}
    </div>
  );
  return (
    <>
      {cards(FORMATS, SHEET_SCALE)}
      <h3 className="mb-2 mt-5 text-[12.5px] font-semibold text-[var(--calqo-text-2)]">
        {t('presets.screens')}
      </h3>
      {cards(SCREEN_PRESET_LIST, SCREEN_SCALE)}
    </>
  );
}
