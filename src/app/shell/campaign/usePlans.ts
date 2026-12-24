import { useEffect, useRef, useState } from 'react';
import {
  discardAssets,
  drawCampaignCodes,
} from '@/editor/commands/campaignCommands';
import { planCampaign, type PostPlan } from '@/editor/campaign/plan';
import type { CalqoAssetRef, CalqoProject, Campaign } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';

export interface Plans {
  plans: PostPlan[];
  /** The project with artwork that only the plans use so far. */
  project: CalqoProject;
  codes: CalqoAssetRef[];
}

const NOTHING: ReadonlySet<string> = new Set();

/** What a refresh would change, worked out again when anything changes. */
export function usePlans(
  project: CalqoProject,
  campaign: Campaign,
  replace: ReadonlySet<string> = NOTHING,
): { result: Plans | null; failed: boolean } {
  const [result, setResult] = useState<Plans | null>(null);
  const [failed, setFailed] = useState(false);
  const drawn = useRef<CalqoAssetRef[]>([]);

  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    void (async () => {
      // Codes drawn before are found again by name instead of drawn twice.
      const base = {
        ...project,
        assets: [
          ...project.assets,
          ...drawn.current.filter(
            ({ id }) => !project.assets.some((asset) => asset.id === id),
          ),
        ],
      };
      const added: CalqoAssetRef[] = [];
      const qr = await drawCampaignCodes(base, campaign, added);
      drawn.current.push(...added);
      const full = { ...base, assets: [...base.assets, ...added] };
      const plans = await planCampaign(full, campaign, qr, {
        replace,
        signal: abort.signal,
      });
      if (!abort.signal.aborted)
        setResult({ plans, project: full, codes: drawn.current });
    })().catch((error) => {
      if (abort.signal.aborted) return;
      console.error('[Calqo] campaign could not be compared', error);
      setFailed(true);
    });
    return () => abort.abort();
  }, [project, campaign, replace]);

  const { id } = project;
  useEffect(
    () => () => {
      const known = new Set(
        projectStore.getState().projects[id]?.assets.map((asset) => asset.id),
      );
      void discardAssets(drawn.current.filter((asset) => !known.has(asset.id)));
      drawn.current = [];
    },
    [id],
  );
  return { result, failed };
}
