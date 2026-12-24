import type {
  CalqoArtboard,
  CalqoProject,
  Campaign,
  CampaignFormat,
  CampaignRecord,
} from '@/lib/schema';
import {
  buildPost,
  gapsOf,
  localesOf,
  postKey,
  type FieldGap,
  type QrAssets,
} from './build';
import { mergePost, type Change, type Kept } from './merge';

/** Everything a campaign would do to the project, before it does it (1.3). */

export interface PostPlan {
  key: string;
  record: CampaignRecord;
  format: CampaignFormat;
  /** `deleted` was made before and thrown away since. */
  status: 'new' | 'deleted' | 'update' | 'same';
  current?: CalqoArtboard;
  board: CalqoArtboard;
  changes: Change[];
  kept: Kept[];
  gaps: FieldGap[];
}

export const campaignBoards = (project: CalqoProject, id: string) =>
  project.artboards.filter((board) => board.campaign?.id === id);

export async function planCampaign(
  project: CalqoProject,
  campaign: Campaign,
  qr: QrAssets,
  options: {
    replace?: ReadonlySet<string>;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    /** Only these posts, by `postKey`. */
    only?: ReadonlySet<string>;
  } = {},
): Promise<PostPlan[]> {
  const template = project.artboards.find(({ id }) => id === campaign.template);
  const existing = new Map(
    campaignBoards(project, campaign.id).map((board) => [
      postKey(board.campaign!.record, board.campaign!.format),
      board,
    ]),
  );
  const made = new Set(campaign.made);
  const locales = localesOf(project, campaign);
  const jobs = campaign.records.flatMap((record) =>
    campaign.formats.map((format) => ({
      record,
      format,
      key: postKey(record.id, format.id),
    })),
  );
  const wanted = options.only
    ? jobs.filter(({ key }) => options.only!.has(key))
    : jobs;
  const plans: PostPlan[] = [];
  let rest = performance.now();
  for (const { record, format, key } of wanted) {
    // Fitting text takes time, so let the page breathe in between.
    if (performance.now() - rest > 40) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      rest = performance.now();
    }
    options.signal?.throwIfAborted();
    const fresh = buildPost(project, campaign, record, format, qr);
    const gaps = gapsOf(campaign, record, template);
    const current = existing.get(key);
    if (current) {
      const { board, kept, changes } = mergePost(
        current,
        fresh,
        locales,
        options.replace,
      );
      plans.push({
        key,
        record,
        format,
        status: changes.length ? 'update' : 'same',
        current,
        board,
        kept,
        changes,
        gaps,
      });
    } else
      plans.push({
        key,
        record,
        format,
        status: made.has(key) ? 'deleted' : 'new',
        board: fresh,
        kept: [],
        changes: [],
        gaps,
      });
    options.onProgress?.(plans.length, wanted.length);
  }
  return plans;
}
