import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import {
  discardAssets,
  drawCampaignCodes,
} from '@/editor/commands/campaignCommands';
import { buildPost, gapsOf, recordName } from '@/editor/campaign/build';
import { pickSamples, templateFormat } from '@/editor/campaign/draft';
import type {
  CalqoArtboard,
  CalqoAssetRef,
  CalqoProject,
  Campaign,
  CampaignRecord,
} from '@/lib/schema';
import { ArtboardThumbnail } from '@/editor/canvas/ArtboardThumbnail';

/** Three records as finished posts, before anything is made. */
export function PreviewPosts({
  project,
  campaign,
  template,
}: {
  project: CalqoProject;
  campaign: Campaign;
  template: CalqoArtboard;
}) {
  const { t } = useTranslation('editor');
  const samples = useMemo(
    () => pickSamples(campaign, template),
    [campaign, template],
  );
  const [shown, setShown] = useState<{
    project: CalqoProject;
    boards: { board: CalqoArtboard; record: CampaignRecord }[];
  } | null>(null);

  useEffect(() => {
    let gone = false;
    const codes: CalqoAssetRef[] = [];
    const sample = { ...campaign, records: samples };
    const drawn = drawCampaignCodes(project, sample, codes).then((qr) => {
      if (gone) return;
      const full = { ...project, assets: [...project.assets, ...codes] };
      setShown({
        project: full,
        boards: samples.map((record) => ({
          record,
          board: buildPost(
            full,
            sample,
            record,
            templateFormat(template, template.name),
            qr,
          ),
        })),
      });
    });
    return () => {
      gone = true;
      // Codes drawn for a preview are drawn again for the real posts.
      void drawn.finally(() => discardAssets(codes)).catch(() => {});
    };
  }, [campaign, project, samples, template]);

  return (
    <section aria-label={t('campaign.preview')} className="space-y-3">
      <h3 className="font-medium">{t('campaign.preview')}</h3>
      {shown?.boards.map(({ board, record }) => {
        const gaps = gapsOf(campaign, record, template);
        return (
          <figure
            key={record.id}
            className={`rounded-[12px] border p-2 ${
              gaps.length
                ? 'border-[var(--calqo-danger)]'
                : 'border-[var(--calqo-divider)]'
            }`}
          >
            <div className="grid place-items-center">
              <ArtboardThumbnail
                project={shown.project}
                artboard={board}
                maxWidth={280}
                maxHeight={220}
              />
            </div>
            <figcaption className="mt-1.5 truncate text-[11.5px]">
              {recordName(campaign, record)}
              {gaps.length > 0 && (
                <span className="flex items-center gap-1 text-[var(--calqo-danger)]">
                  <AlertTriangle size={12} aria-hidden="true" />
                  {t('campaign.missingFields', {
                    count: gaps.length,
                    list: gaps
                      .map(
                        ({ column }) =>
                          campaign.columns.find(({ id }) => id === column)
                            ?.name,
                      )
                      .join(', '),
                  })}
                </span>
              )}
            </figcaption>
          </figure>
        );
      })}
    </section>
  );
}
