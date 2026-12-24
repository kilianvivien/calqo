import { current, isDraft, type Draft } from 'immer';
import { assetStorage } from '@/lib/adapters';
import type {
  CalqoAssetRef,
  CalqoProject,
  Campaign,
  CampaignAspect,
} from '@/lib/schema';
import { COLLECTION_LIMITS, documentBudgetError } from '@/lib/schema/budgets';
import { projectStore } from '@/lib/state/projectStore';
import { qrKey, qrSpecs, type QrAssets } from '@/editor/campaign/build';
import type { FileResults } from '@/editor/campaign/exportCampaign';
import type { PostPlan } from '@/editor/campaign/plan';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import { editProject } from './projectCommands';
import { qrAsset } from './qrCommands';

/** Commands for campaigns (1.3): one template, a table, many posts. */

/** Draw the QR codes of every record. New files are listed in `added`, so that
 * the ones nobody ends up using can be thrown away. */
export async function drawCampaignCodes(
  project: CalqoProject,
  campaign: Campaign,
  added: CalqoAssetRef[],
): Promise<QrAssets> {
  const template = project.artboards.find(({ id }) => id === campaign.template);
  const out = new Map<string, CalqoAssetRef>();
  if (!template) return out;
  const known = { ...project, assets: [...project.assets, ...added] };
  for (const spec of qrSpecs(campaign, template)) {
    try {
      const asset = await qrAsset(known, spec);
      if (!known.assets.some(({ id }) => id === asset.id)) {
        known.assets.push(asset);
        added.push(asset);
      }
      out.set(qrKey(spec), asset);
    } catch {
      // Too long for a code. The post shows no code rather than a wrong one.
    }
  }
  return out;
}

export async function discardAssets(assets: CalqoAssetRef[]): Promise<void> {
  await Promise.allSettled(
    assets.map(({ id }) => assetStorage.deleteAsset(id)),
  );
}

/** The project after a campaign is applied, or why it cannot be. */
export function applyPlans(
  draft: Draft<CalqoProject> | CalqoProject,
  campaign: Campaign,
  plans: PostPlan[],
  assets: CalqoAssetRef[],
): void {
  for (const { locale } of campaign.fields)
    if (locale && !draft.contentLocales.includes(locale))
      draft.contentLocales.push(locale);
  const campaigns = (draft.campaigns ??= []);
  const at = campaigns.findIndex(({ id }) => id === campaign.id);
  // Results of an export are kept apart from the settings.
  const kept = campaigns[at]?.files;
  const files = (isDraft(kept) ? current(kept) : kept) ?? campaign.files;
  const made = [
    ...new Set([...(campaign.made ?? []), ...plans.map(({ key }) => key)]),
  ].slice(-COLLECTION_LIMITS.made);
  const next = structuredClone({
    ...campaign,
    made,
    ...(files ? { files } : {}),
  });
  if (at < 0) campaigns.push(next);
  else campaigns[at] = next;
  for (const plan of plans) {
    const board = structuredClone(plan.board);
    const index = draft.artboards.findIndex(
      ({ id }) => id === plan.current?.id,
    );
    if (index < 0) draft.artboards.push(board);
    else draft.artboards[index] = board;
  }
  // Posts whose record or format is gone become ordinary artboards.
  const records = new Set(campaign.records.map(({ id }) => id));
  const formats = new Set(campaign.formats.map(({ id }) => id));
  for (const board of draft.artboards)
    if (
      board.campaign?.id === campaign.id &&
      !(
        records.has(board.campaign.record) && formats.has(board.campaign.format)
      )
    )
      delete board.campaign;
  const known = new Set(draft.assets.map(({ id }) => id));
  const used = collectAssetUsage(draft as CalqoProject);
  draft.assets.push(
    ...assets.filter(({ id }) => !known.has(id) && used.has(id)),
  );
}

/** Save the campaign and its chosen posts, as one undo step. */
export async function applyCampaign(
  projectId: string,
  campaign: Campaign,
  plans: PostPlan[],
  assets: CalqoAssetRef[] = [],
): Promise<void> {
  const project = projectStore.getState().projects[projectId];
  if (!project) throw new Error('The project is no longer open.');
  if (
    !project.campaigns?.some(({ id }) => id === campaign.id) &&
    (project.campaigns?.length ?? 0) >= COLLECTION_LIMITS.campaigns
  )
    throw new Error('The project has reached its campaign limit.');
  const next = structuredClone(project);
  applyPlans(next, campaign, plans, assets);
  const problem = documentBudgetError(next);
  if (problem) throw new Error(problem);
  editProject(
    projectId,
    (draft) => applyPlans(draft, campaign, plans, assets),
    { undoable: true },
  );
  const saved = new Set(
    projectStore.getState().projects[projectId].assets.map(({ id }) => id),
  );
  await discardAssets(assets.filter(({ id }) => !saved.has(id)));
}

/** Keep or free one part of a layer when its campaign refreshes. */
export function setCampaignLock(
  projectId: string,
  artboardId: string,
  layerId: string,
  aspect: CampaignAspect,
  locked: boolean,
): void {
  editProject(
    projectId,
    (draft) => {
      const campaign = draft.artboards.find(
        ({ id }) => id === artboardId,
      )?.campaign;
      if (!campaign) return;
      const others = (campaign.locks?.[layerId] ?? []).filter(
        (item) => item !== aspect,
      );
      const next = locked ? [...others, aspect] : others;
      campaign.locks ??= {};
      if (next.length) campaign.locks[layerId] = next;
      else delete campaign.locks[layerId];
      if (!Object.keys(campaign.locks).length) delete campaign.locks;
    },
    { undoable: true },
  );
}

/** Export settings and results are notes about files, not design, so they are
 * not steps to undo. */
export function saveCampaignOutput(
  projectId: string,
  campaignId: string,
  output: NonNullable<Campaign['output']>,
): void {
  editProject(projectId, (draft) => {
    const campaign = draft.campaigns?.find(({ id }) => id === campaignId);
    if (campaign) campaign.output = output;
  });
}

export function recordCampaignFiles(
  projectId: string,
  campaignId: string,
  results: FileResults,
): void {
  editProject(projectId, (draft) => {
    const campaign = draft.campaigns?.find(({ id }) => id === campaignId);
    if (campaign) campaign.files = { ...campaign.files, ...results };
  });
}

/** Forget a campaign. Its posts stay as ordinary artboards. */
export function removeCampaign(projectId: string, campaignId: string): void {
  editProject(
    projectId,
    (draft) => {
      draft.campaigns = draft.campaigns?.filter(({ id }) => id !== campaignId);
      if (!draft.campaigns?.length) delete draft.campaigns;
      for (const board of draft.artboards)
        if (board.campaign?.id === campaignId) delete board.campaign;
    },
    { undoable: true },
  );
}
