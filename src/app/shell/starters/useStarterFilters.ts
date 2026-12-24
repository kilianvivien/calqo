import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StarterIndexEntry } from '@/editor/starters/starterService';

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase();

const EMPTY = { query: '', format: 'all', theme: 'all', motion: 'all' };
export type StarterFilters = typeof EMPTY;

/** Search and filters of the starter gallery, on desktop and phone. */
export function useStarterFilters() {
  const { t } = useTranslation('editor');
  const [filters, setFilters] = useState<StarterFilters>(EMPTY);

  const matches = useCallback(
    (
      entry: Pick<StarterIndexEntry, 'name' | 'presets'> &
        Partial<StarterIndexEntry>,
    ) => {
      const { query, format, theme, motion } = filters;
      const text = fold(
        [
          entry.id
            ? t(`starters.names.${entry.id}`, { defaultValue: entry.name })
            : entry.name,
          entry.category ? t(`starters.categories.${entry.category}`) : '',
          entry.theme ? t(`themes.names.${entry.theme}`) : '',
          ...entry.presets.map((id) =>
            t(`presets.${id}`, { defaultValue: id }),
          ),
          ...(entry.tags ?? []),
        ].join(' '),
      );
      return (
        (format === 'all' || entry.presets.includes(format)) &&
        (theme === 'all' || entry.theme === theme) &&
        (motion === 'all' ||
          (motion === 'animated') === Boolean(entry.motion)) &&
        text.includes(fold(query.trim()))
      );
    },
    [filters, t],
  );

  return {
    filters,
    setFilters,
    reset: useCallback(() => setFilters(EMPTY), []),
    matches,
  };
}
