import { useTranslation } from 'react-i18next';
import { setCampaignLock } from '@/editor/commands/campaignCommands';
import { findLayer } from '@/editor/utils/layers';
import { CAMPAIGN_ASPECTS } from '@/lib/schema';
import { useProjectStore } from '@/lib/state/projectStore';
import { useUiStore } from '@/lib/state/uiStore';

/** For a layer of a campaign's post: what a refresh must leave alone. */
export function CampaignLocks({
  projectId,
  layerId,
}: {
  projectId: string;
  layerId: string;
}) {
  const { t } = useTranslation('editor');
  const board = useProjectStore((s) =>
    s.projects[projectId]?.artboards.find(
      (item) => item.campaign?.layers[layerId],
    ),
  );
  if (!board?.campaign) return null;
  const locks = board.campaign.locks?.[layerId] ?? [];
  const image = findLayer(board.layers, layerId)?.type === 'image';
  return (
    <section
      aria-label={t('campaign.locks')}
      className="space-y-1.5 px-2 py-1 text-[12px]"
    >
      <h3 className="font-medium">{t('campaign.locks')}</h3>
      <p className="text-[11px] text-[var(--calqo-text-3)]">
        {t('campaign.locksHint')}
      </p>
      {CAMPAIGN_ASPECTS.filter((aspect) => image || aspect !== 'crop').map(
        (aspect) => (
          <label key={aspect} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={locks.includes(aspect)}
              onChange={(event) =>
                setCampaignLock(
                  projectId,
                  board.id,
                  layerId,
                  aspect,
                  event.target.checked,
                )
              }
            />
            {t(`campaign.lock.${aspect}`)}
          </label>
        ),
      )}
      <button
        type="button"
        className="text-[var(--calqo-accent)]"
        onClick={() =>
          useUiStore
            .getState()
            .setToolDialog({ kind: 'campaign', campaignId: board.campaign!.id })
        }
      >
        {t('campaign.open')}
      </button>
    </section>
  );
}
