import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Pencil, RefreshCw } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import { recordName } from '@/editor/campaign/build';
import { fieldTargets } from '@/editor/campaign/fields';
import { editedParts } from '@/editor/campaign/merge';
import { campaignBoards } from '@/editor/campaign/plan';
import { useMissingAssetsStore } from '@/editor/assets/missingAssetsStore';
import { openIssues, runPreflight } from '@/editor/preflight/preflight';
import type { CalqoArtboard, CalqoProject, Campaign } from '@/lib/schema';
import { fieldClass } from '@/app/shell/fieldClass';
import { useIssueText } from '@/app/shell/useIssueText';
import { PostThumb } from './PostThumb';
import { usePlans } from './usePlans';

type Filter = 'all' | 'warnings' | 'edited' | 'outdated';

/** Warnings per artboard, a few at a time so that the sheet stays usable. */
function useWarnings(project: CalqoProject, boards: CalqoArtboard[]) {
  const text = useIssueText();
  const missing = useMissingAssetsStore((s) => s.byProject[project.id]);
  const [found, setFound] = useState<Map<string, string[]>>(new Map());
  useEffect(() => {
    let gone = false;
    void (async () => {
      const next = new Map<string, string[]>();
      for (const board of boards) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (gone) return;
        const issues = openIssues(
          project,
          runPreflight(project, {
            artboardIds: [board.id],
            missingAssetIds: new Set(missing?.map(({ assetId }) => assetId)),
          }),
        ).filter(({ severity }) => severity !== 'info');
        next.set(board.id, issues.map(text));
      }
      setFound(next);
    })();
    return () => {
      gone = true;
    };
  }, [project, boards, missing, text]);
  return found;
}

/** Every post side by side, with what needs a look. */
export function SheetView({
  project,
  campaign,
  onEdit,
  onReview,
  onExport,
  onOpen,
}: {
  project: CalqoProject;
  campaign: Campaign;
  onEdit: () => void;
  onReview: () => void;
  onExport: () => void;
  onOpen: (board: string) => void;
}) {
  const { t } = useTranslation('editor');
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [locale, setLocale] = useState(project.activeContentLocale);
  const boards = useMemo(
    () => campaignBoards(project, campaign.id),
    [project, campaign.id],
  );
  const warnings = useWarnings(project, boards);
  const { result } = usePlans(project, campaign);
  const outdated = new Set(
    result?.plans.flatMap((plan) =>
      plan.status === 'update' ? [plan.current!.id] : [],
    ),
  );
  const waiting =
    result?.plans.filter(
      ({ status }) => status === 'update' || status === 'new',
    ).length ?? 0;
  const edited = useMemo(
    () =>
      new Set(
        boards.filter((board) => editedParts(board).length).map(({ id }) => id),
      ),
    [boards],
  );
  const view = useMemo(
    () => ({ ...project, activeContentLocale: locale }),
    [project, locale],
  );
  const template = project.artboards.find(({ id }) => id === campaign.template);
  const lostFields =
    template &&
    campaign.fields.some(
      ({ layer }) => !fieldTargets(template).some(({ id }) => id === layer),
    );

  const shown = campaign.records.flatMap((record) => {
    const name = recordName(campaign, record);
    if (!name.toLowerCase().includes(query.trim().toLowerCase())) return [];
    return campaign.formats.flatMap((item) => {
      if (format && item.id !== format) return [];
      const board = boards.find(
        ({ campaign: link }) =>
          link!.record === record.id && link!.format === item.id,
      );
      if (!board) return [];
      if (filter === 'warnings' && !warnings.get(board.id)?.length) return [];
      if (filter === 'edited' && !edited.has(board.id)) return [];
      if (filter === 'outdated' && !outdated.has(board.id)) return [];
      return [{ board, name, format: item.name }];
    });
  });

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12.5px]">
        <input
          type="search"
          aria-label={t('campaign.findProduct')}
          placeholder={t('campaign.findProduct')}
          className={`${fieldClass} !mt-0 !w-[170px]`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label={t('campaign.format')}
          className={`${fieldClass} !mt-0 !w-[160px]`}
          value={format}
          onChange={(event) => setFormat(event.target.value)}
        >
          <option value="">{t('campaign.allFormats')}</option>
          {campaign.formats.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('campaign.show')}
          className={`${fieldClass} !mt-0 !w-[170px]`}
          value={filter}
          onChange={(event) => setFilter(event.target.value as Filter)}
        >
          {(['all', 'warnings', 'edited', 'outdated'] as const).map((value) => (
            <option key={value} value={value}>
              {t(`campaign.filter.${value}`)}
            </option>
          ))}
        </select>
        {project.contentLocales.length > 1 && (
          <select
            aria-label={t('campaign.language')}
            className={`${fieldClass} !mt-0 !w-[90px]`}
            value={locale}
            onChange={(event) => setLocale(event.target.value)}
          >
            {project.contentLocales.map((code) => (
              <option key={code} value={code}>
                {code.toUpperCase()}
              </option>
            ))}
          </select>
        )}
        <span role="status" className="text-[var(--calqo-text-3)]">
          {t('campaign.posts', { count: shown.length })}
        </span>
        <div className="ml-auto flex gap-2">
          <GlassButton onClick={onEdit} disabled={!template}>
            {t('campaign.editData')}
          </GlassButton>
          <GlassButton onClick={onReview} disabled={!template}>
            {waiting
              ? t('campaign.reviewCount', { count: waiting })
              : t('campaign.review')}
          </GlassButton>
          <GlassButton
            variant="primary"
            disabled={!boards.length}
            onClick={onExport}
          >
            {t('campaign.export')}
          </GlassButton>
        </div>
      </div>
      {(!template || lostFields) && (
        <p
          role="alert"
          className="mb-3 flex items-center gap-2 text-[12px] text-[var(--calqo-danger)]"
        >
          <AlertTriangle size={14} aria-hidden="true" />
          {t(template ? 'campaign.lostLayer' : 'campaign.lostTemplate')}
        </p>
      )}
      {shown.length ? (
        <ul
          aria-label={t('campaign.sheet')}
          className="calqo-scroll grid min-h-0 flex-1 auto-rows-max grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3 -m-1 overflow-y-auto p-1"
        >
          {shown.map(({ board, name, format: label }) => {
            const count = warnings.get(board.id)?.length ?? 0;
            return (
              <li key={board.id}>
                <button
                  type="button"
                  className="w-full rounded-[14px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-2 text-left hover:bg-[var(--calqo-hover)]"
                  onClick={() => onOpen(board.id)}
                >
                  <PostThumb project={view} board={board} size={170} />
                  <span className="mt-1.5 block truncate text-[12px] font-medium">
                    {name}
                  </span>
                  <span className="block truncate text-[11px] text-[var(--calqo-text-3)]">
                    {label}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-x-2 text-[10.5px] text-[var(--calqo-text-2)]">
                    {count > 0 && (
                      <span
                        className="flex items-center gap-1"
                        title={warnings.get(board.id)!.join('\n')}
                      >
                        <AlertTriangle size={11} aria-hidden="true" />
                        {t('campaign.warnings', { count })}
                      </span>
                    )}
                    {edited.has(board.id) && (
                      <span className="flex items-center gap-1">
                        <Pencil size={10} aria-hidden="true" />
                        {t('campaign.edited')}
                      </span>
                    )}
                    {outdated.has(board.id) && (
                      <span className="flex items-center gap-1">
                        <RefreshCw size={10} aria-hidden="true" />
                        {t('campaign.outdated')}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-16 text-center text-[13px] text-[var(--calqo-text-3)]">
          {t('campaign.noneShown')}
        </p>
      )}
    </>
  );
}
