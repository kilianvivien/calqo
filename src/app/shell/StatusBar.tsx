import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, CircleHelp, ClipboardCheck, FileWarning, Settings } from 'lucide-react';
import { GlassIconButton } from '@/components/glass';
import { useActiveProject, useActiveSaveState } from '@/lib/state/selectors';
import { openIssues, runPreflight } from '@/editor/preflight/preflight';
import type { SaveState } from '@/lib/state/projectStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useMissingAssetsStore } from '@/editor/assets/missingAssetsStore';
import { useMcpStore } from '@/lib/state/mcpStore';
import { APP_VERSION } from '@/lib/appInfo';

const DOT_COLOR: Record<SaveState, string> = {
  saved: '#28c840',
  saving: '#febc2e',
  unsaved: '#febc2e',
  error: '#ff5f57',
};

const STATUS_KEY: Record<SaveState, string> = {
  saved: 'status.saved',
  saving: 'status.saving',
  unsaved: 'status.unsaved',
  error: 'status.saveFailed',
};

/** Bottom status bar — mono meta in the calm GeoCarto register. */
export function StatusBar({
  onOpenSettings,
  onOpenShortcuts,
}: {
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}) {
  const { t } = useTranslation(['common', 'editor']);
  const save = useActiveSaveState();
  const selectedCount = useSelectionStore((s) => s.selectedLayerIds.length);
  const zoom = useUiStore((s) => s.zoom);
  const snapEnabled = useUiStore((s) => s.snapEnabled);
  const setSnapEnabled = useUiStore((s) => s.setSnapEnabled);
  const chatEdit = useMcpStore((s) => s.chatEdit);
  const agentClient = useMcpStore((s) => s.chatEdit ?? s.connectedClient);
  const agentServerRunning = useMcpStore((s) => s.status === 'running');
  const agentApplying = useMcpStore((s) => s.applying);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const missingAssetCount = useMissingAssetsStore((s) =>
    activeProjectId ? (s.byProject[activeProjectId]?.length ?? 0) : 0,
  );
  const setRepairAssetsOpen = useUiStore((s) => s.setRepairAssetsOpen);
  const reviewOpen = useUiStore((s) => s.reviewOpen);
  const setReviewOpen = useUiStore((s) => s.setReviewOpen);
  const reviewCount = useReviewCount();
  const state: SaveState = save ?? 'saved';

  return (
    <footer className="flex h-7 items-center justify-between border-t border-[var(--calqo-divider)] px-4 mono text-[10.5px] text-[var(--calqo-text-3)]">
      <div className="flex items-center gap-3">
        <span title={t('common:app.versionLabel', { version: APP_VERSION })}>
          v{APP_VERSION}
        </span>
        <span className="h-3 w-px bg-[var(--calqo-divider)]" />
        <span className="flex items-center gap-1.5">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{
              background: DOT_COLOR[state],
              boxShadow: `0 0 6px ${DOT_COLOR[state]}`,
            }}
          />
          {t(`editor:${STATUS_KEY[state]}`)}
        </span>
        <span className="h-3 w-px bg-[var(--calqo-divider)]" />
        <label className="flex cursor-pointer items-center gap-1.5 hover:text-[var(--calqo-text-2)]">
          <input
            type="checkbox"
            checked={snapEnabled}
            onChange={(event) => setSnapEnabled(event.target.checked)}
            className="h-3 w-3 accent-[var(--calqo-accent)]"
          />
          {t('editor:status.snap')}
        </label>
        {missingAssetCount > 0 && (
          <>
            <span className="h-3 w-px bg-[var(--calqo-divider)]" />
            <button
              type="button"
              onClick={() => setRepairAssetsOpen(true)}
              className="flex items-center gap-1.5 text-[#B7791F] hover:underline"
            >
              <FileWarning size={12} />
              {t('editor:repairAssets.badge', { count: missingAssetCount })}
            </button>
          </>
        )}
        {activeProjectId && (
          <>
            <span className="h-3 w-px bg-[var(--calqo-divider)]" />
            <button
              type="button"
              data-testid="review-button"
              aria-pressed={reviewOpen}
              onClick={() => setReviewOpen(!reviewOpen)}
              className={[
                'flex items-center gap-1.5 hover:text-[var(--calqo-text-2)]',
                reviewOpen ? 'text-[var(--calqo-accent)]' : '',
              ].join(' ')}
            >
              <ClipboardCheck size={12} />
              {reviewCount
                ? t('editor:review.badge', { count: reviewCount })
                : t('editor:review.button')}
            </button>
          </>
        )}
        {(chatEdit || agentServerRunning) && agentClient && (
          <>
            <span className="h-3 w-px bg-[var(--calqo-divider)]" />
            <span
              className={[
                'flex items-center gap-1.5 text-[var(--calqo-accent)]',
                agentApplying ? 'animate-pulse' : '',
              ].join(' ')}
            >
              <Bot size={12} />
              {agentApplying
                ? t('editor:status.agentDrawing', { client: agentClient.name })
                : t('editor:status.agentConnected', { client: agentClient.name })}
            </span>
          </>
        )}
      </div>
      <div className="flex items-center gap-3">
        <span>
          {t('editor:status.selection')}: {selectedCount || '—'}
        </span>
        <span>
          {t('editor:status.zoom')}: {Math.round(zoom * 100)}%
        </span>
        <GlassIconButton
          label={t('common:shortcuts.open')}
          size={22}
          shortcut="?"
          onClick={onOpenShortcuts}
        >
          <CircleHelp size={13} />
        </GlassIconButton>
        <GlassIconButton
          label={t('common:settings.open')}
          size={22}
          onClick={onOpenSettings}
        >
          <Settings size={13} />
        </GlassIconButton>
      </div>
    </footer>
  );
}

/** Open errors and warnings, rechecked shortly after the document settles. */
function useReviewCount(): number {
  const project = useActiveProject();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!project) {
      setCount(0);
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        const issues = openIssues(project, runPreflight(project));
        setCount(issues.filter((issue) => issue.severity !== 'info').length);
      } catch {
        setCount(0);
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [project]);
  return count;
}
