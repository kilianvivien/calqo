import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { DESIGN_THEMES } from '@/editor/themes/catalog';
import type { DesignTheme } from '@/editor/themes/theme';

const builtIn = new Set(DESIGN_THEMES.map((theme) => theme.id));

/** Built-in themes have translated names; saved ones keep the user's. */
export function useThemeName() {
  const { t } = useTranslation('editor');
  return useCallback(
    (theme: DesignTheme) =>
      builtIn.has(theme.id) ? t(`themes.names.${theme.id}`) : theme.name,
    [t],
  );
}
