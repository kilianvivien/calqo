import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { PreflightIssue } from '@/editor/preflight/preflight';

/** Translated message for one issue. */
export function useIssueText() {
  const { t } = useTranslation('editor');
  return useCallback(
    (issue: PreflightIssue) => {
      const params: Record<string, string | number> = { ...issue.params };
      if (typeof params.zone === 'string')
        params.zone = t(`platforms.zones.${params.zone}`);
      if (typeof params.crop === 'string')
        params.crop = t(`platforms.crops.${params.crop}`);
      if (typeof params.platform === 'string')
        params.platform = t(`platforms.names.${params.platform}`);
      return t(`review.kinds.${issue.kind}`, params);
    },
    [t],
  );
}
