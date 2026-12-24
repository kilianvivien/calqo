import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { GlassButton, GlassIconButton, ModalOverlay } from '@/components/glass';
import {
  discardAssets,
  removeCampaign,
} from '@/editor/commands/campaignCommands';
import { dialog } from '@/lib/adapters';
import type { CalqoAssetRef } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { fieldClass } from '@/app/shell/fieldClass';
import { ExportView } from './ExportView';
import { ReviewView } from './ReviewView';
import { SetupView } from './SetupView';
import { SheetView } from './SheetView';

type View = 'sheet' | 'setup' | 'review' | 'export';

/** Campaigns (1.3): one template and a table make many finished posts. */
export function CampaignDialog() {
  const open = useUiStore((s) =>
    s.toolDialog?.kind === 'campaign' ? s.toolDialog : null,
  );
  const project = useActiveProject();
  return open && project ? (
    <Inner key={project.id} wanted={open.campaignId} />
  ) : null;
}

function Inner({ wanted }: { wanted?: string }) {
  const { t } = useTranslation('editor');
  const project = useActiveProject()!;
  const campaigns = project.campaigns ?? [];
  const [id, setId] = useState<string | null>(() => {
    const active = project.artboards.find(
      (board) => board.id === selectionStore.getState().activeArtboardId,
    );
    const known = [wanted, active?.campaign?.id, campaigns[0]?.id].find(
      (item) => item && campaigns.some((campaign) => campaign.id === item),
    );
    return known ?? null;
  });
  const [view, setView] = useState<View>(id ? 'sheet' : 'setup');
  const [busy, setBusy] = useState(false);
  const campaign = campaigns.find((item) => item.id === id) ?? null;

  // Files picked for a campaign that was never applied belong to nobody.
  const [pending, setPending] = useState<CalqoAssetRef[]>([]);
  const latest = useRef(pending);
  latest.current = pending;
  const projectId = project.id;
  useEffect(
    () => () => {
      const known = new Set(
        projectStore
          .getState()
          .projects[projectId]?.assets.map((asset) => asset.id),
      );
      void discardAssets(
        latest.current.filter((asset) => !known.has(asset.id)),
      );
    },
    [projectId],
  );
  const full = useMemo(
    () =>
      pending.length
        ? { ...project, assets: [...project.assets, ...pending] }
        : project,
    [pending, project],
  );

  const close = useCallback(() => {
    if (!busy) useUiStore.getState().setToolDialog(null);
  }, [busy]);
  const shared = { project: full, pending, setPending };

  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="campaign-title"
      className="glass glass-strong flex h-[min(860px,92vh)] w-[min(1080px,calc(100vw-2rem))] flex-col rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <header className="mb-3 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id="campaign-title"
            className="truncate text-[16px] font-semibold"
          >
            {campaign && view !== 'setup' ? campaign.name : t('campaign.title')}
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--calqo-text-3)]">
            {t('campaign.subtitle')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[12.5px]">
          {campaigns.length > 1 && view === 'sheet' && (
            <select
              aria-label={t('campaign.choose')}
              className={`${fieldClass} !mt-0 max-w-[200px]`}
              value={id ?? ''}
              onChange={(event) => setId(event.target.value)}
            >
              {campaigns.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
          {campaign && view === 'sheet' && (
            <>
              <GlassButton
                onClick={() => {
                  setId(null);
                  setView('setup');
                }}
              >
                {t('campaign.new')}
              </GlassButton>
              <GlassButton
                onClick={() =>
                  void dialog
                    .confirm({
                      title: t('campaign.removeTitle'),
                      message: t('campaign.removeMessage', {
                        name: campaign.name,
                      }),
                      confirmLabel: t('campaign.remove'),
                    })
                    .then((yes) => {
                      if (!yes) return;
                      const rest = campaigns.filter((item) => item.id !== id);
                      removeCampaign(project.id, campaign.id);
                      setId(rest[0]?.id ?? null);
                      if (!rest.length) setView('setup');
                    })
                }
              >
                {t('campaign.remove')}
              </GlassButton>
            </>
          )}
          <GlassIconButton
            label={t('export.close')}
            onClick={close}
            disabled={busy}
          >
            <X size={15} />
          </GlassIconButton>
        </div>
      </header>
      {view === 'setup' || !campaign ? (
        <SetupView
          key={id ?? 'new'}
          {...shared}
          campaign={campaign}
          onCancel={() => {
            if (campaign) setView('sheet');
            else if (campaigns.length) {
              setId(campaigns[0].id);
              setView('sheet');
            } else close();
          }}
          onDone={(next, review) => {
            setId(next);
            setView(review ? 'review' : 'sheet');
          }}
        />
      ) : view === 'review' ? (
        <ReviewView
          {...shared}
          campaign={campaign}
          onBack={() => setView('sheet')}
        />
      ) : view === 'export' ? (
        <ExportView
          project={project}
          campaign={campaign}
          onBusy={setBusy}
          onBack={() => setView('sheet')}
        />
      ) : (
        <SheetView
          project={project}
          campaign={campaign}
          onEdit={() => setView('setup')}
          onReview={() => setView('review')}
          onExport={() => setView('export')}
          onOpen={(board) => {
            useUiStore.getState().setOverviewMode(false);
            selectionStore.getState().setActiveArtboard(board);
            selectionStore.getState().clearSelection();
            close();
          }}
        />
      )}
    </ModalOverlay>
  );
}
