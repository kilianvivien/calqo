import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import { DESIGN_THEMES } from '@/editor/themes/catalog';
import {
  contrast,
  THEME_CONTRAST,
  THEME_EFFECTS,
  THEME_SLOTS,
  type DesignTheme,
  type ThemeVariant,
} from '@/editor/themes/theme';
import { saveTheme } from '@/editor/themes/themeLibrary';
import { fonts } from '@/lib/adapters';
import { ColorSwatchButton } from '../inspector/ColorSwatchButton';
import {
  Section,
  SelectField,
  SliderField,
  TextField,
} from '../inspector/inspectorFields';

const BUILT_IN = DESIGN_THEMES.flatMap((theme) =>
  Object.values(theme.type).map((type) => type.fontFamily),
);

/** Change a theme and save it to the library. The preview follows along. */
export function ThemeEditor({
  theme,
  variant,
  onChange,
  onCancel,
  onSaved,
}: {
  theme: DesignTheme;
  variant: ThemeVariant;
  onChange: (theme: DesignTheme) => void;
  onCancel: () => void;
  onSaved: (theme: DesignTheme) => void;
}) {
  const { t } = useTranslation('editor');
  const [failed, setFailed] = useState(false);
  const [families, setFamilies] = useState(BUILT_IN);
  useEffect(() => {
    void fonts
      .listFonts()
      .then((list) => setFamilies([...BUILT_IN, ...list.map((f) => f.family)]));
  }, []);
  const choices = [
    ...new Set([
      ...families,
      ...Object.values(theme.type).map((f) => f.fontFamily),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  const colors = theme[variant];
  const low = (['light', 'dark'] as const).flatMap((side) =>
    THEME_CONTRAST.filter(
      ([a, b, least]) => contrast(theme[side][a], theme[side][b]) < least,
    ).map(([a, b]) => ({ side, a, b })),
  );
  const font = (key: keyof DesignTheme['type']) => (
    <SelectField
      label={t(`themes.slots.${key}`)}
      value={theme.type[key].fontFamily}
      options={choices.map((family) => ({ value: family, label: family }))}
      onChange={(fontFamily) =>
        onChange({
          ...theme,
          type: { ...theme.type, [key]: { ...theme.type[key], fontFamily } },
        })
      }
    />
  );
  return (
    <div className="space-y-3">
      <Section title={t('themes.customize')}>
        <TextField
          label={t('themes.name')}
          value={theme.name}
          onChange={(name) => onChange({ ...theme, name: name.slice(0, 64) })}
        />
        <p className="eyebrow px-2 pt-1">
          {t('variables.colors')} · {t(`themes.${variant}`)}
        </p>
        <div className="grid grid-cols-2 gap-1 px-2 py-1">
          {THEME_SLOTS.map((slot) => (
            <div key={slot} className="flex items-center gap-2 text-[12px]">
              <ColorSwatchButton
                value={colors[slot]}
                size={24}
                label={t(`themes.slots.${slot}`)}
                onChange={(color) =>
                  onChange({
                    ...theme,
                    [variant]: { ...colors, [slot]: color },
                  })
                }
              />
              <span className="truncate">{t(`themes.slots.${slot}`)}</span>
            </div>
          ))}
        </div>
        {font('headline')}
        {font('supporting')}
        {font('button')}
        <SliderField
          label={t('themes.corners')}
          value={theme.corners}
          min={0}
          max={80}
          onChange={(corners) => onChange({ ...theme, corners })}
        />
        <SliderField
          label={t('themes.stroke')}
          value={theme.stroke}
          min={0}
          max={20}
          onChange={(stroke) => onChange({ ...theme, stroke })}
        />
        <SelectField
          label={t('themes.effect')}
          value={theme.effect}
          options={THEME_EFFECTS.map((effect) => ({
            value: effect,
            label: t(`themes.effects.${effect}`),
          }))}
          onChange={(effect) =>
            onChange({ ...theme, effect: effect as DesignTheme['effect'] })
          }
        />
      </Section>
      {low.length > 0 && (
        <p role="alert" className="px-2 text-[11.5px] text-[var(--calqo-text)]">
          {t('themes.lowContrast', {
            pairs: low
              .map(
                ({ side, a, b }) =>
                  `${t(`themes.slots.${a}`)} / ${t(`themes.slots.${b}`)} (${t(`themes.${side}`)})`,
              )
              .join(', '),
          })}
        </p>
      )}
      {failed && (
        <p role="alert" className="px-2 text-[11.5px]">
          {t('library.failed')}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <GlassButton variant="ghost" onClick={onCancel}>
          {t('typo.cancel')}
        </GlassButton>
        <GlassButton
          disabled={low.length > 0 || !theme.name.trim()}
          onClick={() =>
            void saveTheme(theme).then(onSaved, () => setFailed(true))
          }
        >
          {t('themes.save')}
        </GlassButton>
      </div>
    </div>
  );
}
