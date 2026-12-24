import { useTranslation } from 'react-i18next';
import { ARTBOARD_PRESET_LIST } from '@/lib/schema/presets';
import { DESIGN_THEME_IDS } from '@/editor/themes/catalog';
import type { StarterFilters } from './useStarterFilters';

const field =
  'h-9 min-w-0 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] text-[var(--calqo-text)]';

export function StarterFilterBar({
  filters,
  onChange,
}: {
  filters: StarterFilters;
  onChange: (filters: StarterFilters) => void;
}) {
  const { t } = useTranslation('editor');
  const select = (
    key: 'format' | 'theme' | 'motion',
    label: string,
    options: [string, string][],
  ) => (
    <select
      aria-label={label}
      value={filters[key]}
      onChange={(event) => onChange({ ...filters, [key]: event.target.value })}
      className={field}
    >
      {options.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );
  return (
    <div className="mb-3 grid grid-cols-3 gap-2">
      <input
        type="search"
        aria-label={t('starters.search')}
        placeholder={t('starters.search')}
        value={filters.query}
        onChange={(event) =>
          onChange({ ...filters, query: event.target.value })
        }
        className={`${field} col-span-3 px-3`}
      />
      {select('format', t('starters.format'), [
        ['all', t('starters.allFormats')],
        ...ARTBOARD_PRESET_LIST.map((preset): [string, string] => [
          preset.id,
          t(`presets.${preset.id}`, { defaultValue: preset.name }),
        ]),
      ])}
      {select('theme', t('starters.theme'), [
        ['all', t('starters.allThemes')],
        ...DESIGN_THEME_IDS.map((id): [string, string] => [
          id,
          t(`themes.names.${id}`),
        ]),
      ])}
      {select('motion', t('starters.motion'), [
        ['all', t('starters.allMotion')],
        ['animated', t('starters.animated')],
        ['still', t('starters.still')],
      ])}
    </div>
  );
}
