import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ARTBOARD_PRESET_LIST,
  SCREEN_PRESET_LIST,
  type ArtboardPreset,
} from '@/lib/schema/presets';

/** Every preset in a list or grid, with the screens under a heading. */
export function PresetItems({
  children,
}: {
  children: (preset: ArtboardPreset) => ReactNode;
}) {
  const { t } = useTranslation('editor');
  const items = (presets: ArtboardPreset[]) =>
    presets.map((preset) => (
      <Fragment key={preset.id}>{children(preset)}</Fragment>
    ));
  return (
    <>
      {items(ARTBOARD_PRESET_LIST)}
      <span className="col-span-full px-2 pt-1.5 text-[10.5px] font-semibold text-[var(--calqo-text-3)]">
        {t('presets.screens')}
      </span>
      {items(SCREEN_PRESET_LIST)}
    </>
  );
}
