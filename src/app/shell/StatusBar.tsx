import { useTranslation } from 'react-i18next';
import {
  Bot,
  CircleHelp,
  ClipboardCheck,
  FileWarning,
  Settings,
} from 'lucide-react';
import { GlassIconButton } from '@/components/glass';
import { useActiveSaveState } from '@/lib/state/selectors';
import { useReviewCount } from '@/editor/preflight/useReviewCount';
import type { SaveState } from '@/lib/state/projectStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useMissingAssetsStore } from '@/editor/assets/missingAssetsStore';
import { useMcpStore } from '@/lib/state/mcpStore';
import { DragOut } from './DragOut';
import { ZoomControl } from './ZoomControl';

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

/** What needs an eye on it at the left, the view at the right. */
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
  const overview = useUiStore((s) => s.overviewMode);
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
  const setToolDialog = useUiStore((s) => s.setToolDialog);
  const reviewOpen = useUiStore((s) => s.reviewOpen);
  const setReviewOpen = useUiStore((s) => s.setReviewOpen);
  const reviewCount = useReviewCount();
  const state: SaveState = save ?? 'saved';

  const item =
    'flex h-[22px] items-center gap-1.5 rounded-md px-1.5 hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]';

  return (
    <footer data-status-bar className="flex h-7 items-center justify-between border-t border-[var(--calqo-divider)] px-2.5 text-[11.5px] text-[var(--calqo-text-2)]">
      <div className="flex items-center gap-1">
        {activeProjectId && (
          <>
            <span className="flex items-center gap-1.5 px-1.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: DOT_COLOR[state] }}
              />
              {t(`editor:${STATUS_KEY[state]}`)}
            </span>
            <label className={`${item} cursor-pointer`}>
              <input
                type="checkbox"
                checked={snapEnabled}
                onChange={(event) => setSnapEnabled(event.target.checked)}
                className="h-3 w-3 accent-[var(--calqo-accent)]"
              />
              {t('editor:status.snap')}
            </label>
            <button
              type="button"
              data-testid="review-button"
              aria-pressed={reviewOpen}
              onClick={() => setReviewOpen(!reviewOpen)}
              className={`${item} ${reviewOpen ? 'text-[var(--calqo-accent)]' : ''}`}
            >
              <ClipboardCheck size={13} />
              {reviewCount
                ? t('editor:review.badge', { count: reviewCount })
                : t('editor:review.button')}
            </button>
          </>
        )}
        {missingAssetCount > 0 && (
          <button
            type="button"
            onClick={() => setToolDialog({ kind: 'media' })}
            className={`${item} text-[#B7791F]`}
          >
            <FileWarning size={13} />
            {t('editor:repairAssets.badge', { count: missingAssetCount })}
          </button>
        )}
        {(chatEdit || agentServerRunning) && agentClient && (
          <span
            className={[
              'flex items-center gap-1.5 px-1.5 text-[var(--calqo-accent)]',
              agentApplying ? 'animate-pulse' : '',
            ].join(' ')}
          >
            <Bot size={13} />
            {agentApplying
              ? t('editor:status.agentDrawing', { client: agentClient.name })
              : t('editor:status.agentConnected', { client: agentClient.name })}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1">
        {selectedCount > 1 && (
          <span className="px-1.5">
            {t('editor:status.selected', { count: selectedCount })}
          </span>
        )}
        {activeProjectId && !overview && <ZoomControl />}
        <DragOut />
        <GlassIconButton
          label={t('common:shortcuts.open')}
          size={22}
          shortcut="?"
          tooltipPlacement="top"
          onClick={onOpenShortcuts}
        >
          <CircleHelp size={14} />
        </GlassIconButton>
        <GlassIconButton
          label={t('common:settings.open')}
          size={22}
          tooltipPlacement="top"
          onClick={onOpenSettings}
        >
          <Settings size={14} />
        </GlassIconButton>
      </div>
    </footer>
  );
}
