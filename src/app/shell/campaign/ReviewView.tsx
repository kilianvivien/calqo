import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import { applyCampaign } from '@/editor/commands/campaignCommands';
import { postName, recordName } from '@/editor/campaign/build';
import { choiceKey, type Kept } from '@/editor/campaign/merge';
import type { PostPlan } from '@/editor/campaign/plan';
import type { CalqoAssetRef, CalqoProject, Campaign } from '@/lib/schema';
import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import { PostThumb } from './PostThumb';
import { usePlans } from './usePlans';

/** Shows what a refresh changes on every post, before anything changes. */
export function ReviewView({
  project,
  campaign,
  pending,
  onBack,
}: {
  project: CalqoProject;
  campaign: Campaign;
  pending: CalqoAssetRef[];
  onBack: () => void;
}) {
  const { t } = useTranslation('editor');
  const [replace, setReplace] = useState<ReadonlySet<string>>(new Set());
  const { result, failed } = usePlans(project, campaign, replace);
  /** Posts whose tick differs from the default. */
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);

  const toggle = (
    set: (update: (now: ReadonlySet<string>) => ReadonlySet<string>) => void,
    key: string,
  ) =>
    set((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const rows =
    result?.plans.filter(
      ({ status, kept }) => status !== 'same' || kept.length > 0,
    ) ?? [];
  // A post thrown away before is offered again, but not made unasked.
  const ticked = (plan: PostPlan) =>
    (plan.status === 'new' || plan.status === 'update') !==
    flipped.has(plan.key);
  const chosen = rows.filter((plan) => plan.status !== 'same' && ticked(plan));
  const added = chosen.filter(({ current }) => !current).length;
  const tooMany = project.artboards.length + added > DOCUMENT_LIMITS.artboards;

  const apply = async () => {
    if (!result) return;
    setBusy(true);
    setProblem(false);
    try {
      await applyCampaign(project.id, campaign, chosen, [
        ...pending,
        ...result.codes,
      ]);
      onBack();
    } catch (error) {
      console.error('[Calqo] campaign could not be updated', error);
      setProblem(true);
    } finally {
      setBusy(false);
    }
  };
  const keptText = (kept: Kept) =>
    t('campaign.keptPart', {
      layer: kept.layer,
      part: t(`campaign.aspect.${kept.aspect}`),
    });

  return (
    <>
      <p className="mb-3 text-[12.5px]" role="status">
        {failed
          ? t('campaign.failed')
          : result
            ? t('campaign.toApply', { count: chosen.length })
            : t('campaign.comparing')}
      </p>
      <ul className="calqo-scroll min-h-0 flex-1 space-y-2 -m-1 overflow-y-auto p-1 text-[12.5px]">
        {result && !rows.length && (
          <li className="py-16 text-center text-[var(--calqo-text-3)]">
            {t('campaign.upToDate')}
          </li>
        )}
        {rows.map((plan) => (
          <li
            key={plan.key}
            className="flex gap-3 rounded-[14px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-2.5"
          >
            <div className="flex shrink-0 gap-1.5">
              {plan.current && plan.status === 'update' && (
                <div className="w-[92px] opacity-60">
                  <PostThumb
                    project={result!.project}
                    board={plan.current}
                    size={92}
                  />
                </div>
              )}
              <div className="w-[92px]">
                <PostThumb
                  project={result!.project}
                  board={plan.board}
                  size={92}
                />
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <label className="flex items-center gap-2 font-medium">
                {plan.status !== 'same' && (
                  <input
                    type="checkbox"
                    checked={ticked(plan)}
                    onChange={() => toggle(setFlipped, plan.key)}
                  />
                )}
                <span className="truncate">
                  {postName(campaign, plan.record, plan.format)}
                </span>
              </label>
              {(plan.status === 'new' || plan.status === 'deleted') && (
                <p className="text-[11.5px] text-[var(--calqo-text-3)]">
                  {t(`campaign.status.${plan.status}`)}
                </p>
              )}
              <ul className="mt-1 space-y-0.5 text-[11.5px]">
                {plan.changes.map((change) => (
                  <li key={`${change.layerId}-${change.aspect}`}>
                    {t(`campaign.change.${change.aspect}`, {
                      layer: change.layer,
                    })}
                    {change.words?.map(({ locale, before, after }) => (
                      <span
                        key={locale}
                        className="block truncate pl-3 text-[var(--calqo-text-3)]"
                      >
                        {locale.toUpperCase()}: <del>{before}</del> →{' '}
                        <ins className="no-underline">{after}</ins>
                      </span>
                    ))}
                  </li>
                ))}
                {plan.kept.map((kept) => {
                  const key = choiceKey(
                    plan.current!.id,
                    kept.layerId,
                    kept.aspect,
                  );
                  return (
                    <li
                      key={`kept-${key}`}
                      className="flex items-center gap-2 text-[var(--calqo-text-2)]"
                    >
                      <span className="min-w-0 truncate">
                        {t(
                          kept.locked
                            ? 'campaign.lockedPart'
                            : 'campaign.keptPart',
                          {
                            layer: kept.layer,
                            part: t(`campaign.aspect.${kept.aspect}`),
                          },
                        )}
                        {kept.conflict && ` ${t('campaign.conflict')}`}
                      </span>
                      {!kept.locked && (
                        <button
                          type="button"
                          className="shrink-0 text-[var(--calqo-accent)]"
                          aria-label={`${t('campaign.useCampaign')}: ${recordName(campaign, plan.record)}, ${keptText(kept)}`}
                          onClick={() => toggle(setReplace, key)}
                        >
                          {t('campaign.useCampaign')}
                        </button>
                      )}
                    </li>
                  );
                })}
                {plan.current &&
                  [...replace]
                    .filter((key) => key.startsWith(`${plan.current!.id}:`))
                    .map((key) => (
                      <li key={`undo-${key}`}>
                        <button
                          type="button"
                          className="text-[var(--calqo-accent)]"
                          onClick={() => toggle(setReplace, key)}
                        >
                          {t('campaign.keepMine', {
                            part: t(`campaign.aspect.${key.split(':').at(-1)}`),
                          })}
                        </button>
                      </li>
                    ))}
              </ul>
            </div>
          </li>
        ))}
      </ul>
      <footer className="mt-4 flex items-center justify-end gap-2">
        {(problem || tooMany) && (
          <p
            role="alert"
            className="mr-auto text-[12px] text-[var(--calqo-danger)]"
          >
            {t(problem ? 'campaign.failed' : 'campaign.noRoom')}
          </p>
        )}
        <GlassButton onClick={onBack} disabled={busy}>
          {t('campaign.back')}
        </GlassButton>
        <GlassButton
          variant="primary"
          loading={busy}
          disabled={busy || !chosen.length || tooMany}
          onClick={() => void apply()}
        >
          {t('campaign.apply', { count: chosen.length })}
        </GlassButton>
      </footer>
    </>
  );
}
