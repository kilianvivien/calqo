import { BrowserMenu, CommandMenu } from '../commands/CommandMenu';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Clapperboard,
  Download,
  FilePlus2,
  Files,
  PenTool,
  Redo2,
  Share,
  Sparkles,
  Undo2,
} from 'lucide-react';
import {
  GlassButton,
  GlassIconButton,
  GlassSegmentedControl,
} from '@/components/glass';
import { isTauri } from '@/lib/platform/runtime';
import {
  invokeAppCommandSync,
  openAppSettings,
} from '@/app/commands/appCommands';
import { useHistoryStore } from '@/lib/state/historyStore';
import { useProjectStore } from '@/lib/state/projectStore';
import {
  useWorkspaceStore,
  type WorkspaceMode,
} from '@/lib/state/workspaceStore';
import { isAiEnabled, useAiSettingsStore } from '@/editor/ai/aiSettings';
import { renameProject } from '@/editor/commands/projectCommands';
import { importProjectFile } from '@/editor/export/calqoFile';
import { isAbort } from '@/lib/state/progressStore';
import {
  ImportRecoveryModal,
  type ImportRecovery,
} from './ImportRecoveryModal';

/** The AI actions under one name, in place of an unlabelled icon for each. */
function AiMenu() {
  const { t } = useTranslation('editor');
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const enabled = useAiSettingsStore((s) => isAiEnabled(s.settings));
  return (
    <div className="relative">
      <GlassButton
        ref={trigger}
        variant="ghost"
        className="gap-1.5 px-2.5"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Sparkles size={15} />
        {t('ai.menu')}
      </GlassButton>
      {open && (
        <div className="absolute right-0 top-full z-[100] mt-2 w-[250px]">
          <CommandMenu
            trigger={trigger}
            sections={[['ai.design', 'ai.translate']]}
            onClose={close}
            navigation={
              !enabled && (
                <button
                  type="button"
                  role="menuitem"
                  className="mb-1 w-full rounded-md border-b border-[var(--calqo-divider)] px-2 py-1.5 text-left text-[12.5px] font-medium text-[var(--calqo-accent)] hover:bg-[var(--calqo-hover)]"
                  onClick={() => {
                    trigger.current?.focus();
                    close();
                    openAppSettings('ai');
                  }}
                >
                  {t('ai.setup')}
                </button>
              )
            }
          />
        </div>
      )}
    </div>
  );
}

/** The document at the left and centre, what you do with it at the right. The
 * rest is in the menus, the shortcuts and ⌘K. */
export function TitleBar() {
  const { t } = useTranslation(['common', 'editor']);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [editingName, setEditingName] = useState(false);
  const [importFailure, setImportFailure] = useState<ImportRecovery | null>(
    null,
  );

  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const mode = useWorkspaceStore((s) =>
    activeProjectId ? (s.modeByProject[activeProjectId] ?? 'design') : 'design',
  );
  const setMode = useWorkspaceStore((s) => s.setMode);
  const activeProjectName = useProjectStore((s) =>
    activeProjectId ? s.projects[activeProjectId]?.name : null,
  );
  const canUndo = useHistoryStore(
    (s) => !!activeProjectId && !!s.histories[activeProjectId]?.past.length,
  );
  const canRedo = useHistoryStore(
    (s) => !!activeProjectId && !!s.histories[activeProjectId]?.future.length,
  );

  useEffect(() => {
    const openImport = () => importInputRef.current?.click();
    window.addEventListener('calqo:open-import', openImport);
    return () => window.removeEventListener('calqo:open-import', openImport);
  }, []);

  return (
    <header
      className="flex h-11 items-center gap-3 border-b border-[var(--calqo-divider)] pr-3"
      style={{
        paddingLeft: isTauri ? 'var(--calqo-titlebar-leading)' : '12px',
      }}
      data-tauri-drag-region
    >
      {!isTauri && (
        <div
          className="flex shrink-0 items-center gap-2"
          data-tauri-drag-region
        >
          <BrowserMenu />
          <img
            src="/calqo-icon.png"
            srcSet="/calqo-icon.png 1x, /calqo-icon@2x.png 2x"
            alt=""
            width={22}
            height={22}
            className="rounded-[6px]"
          />
          <span className="text-[13px] font-semibold tracking-tight text-[var(--calqo-text)]">
            {t('app.webName')}
          </span>
        </div>
      )}

      {activeProjectId && (
        <GlassSegmentedControl<WorkspaceMode>
          showLabels
          /* Under Tauri the picker is the first control after the native traffic
             lights, so it needs extra breathing room. */
          className={isTauri ? 'ml-3 shrink-0' : 'shrink-0'}
          ariaLabel={t('editor:animate.mode.toggleLabel')}
          value={mode}
          onChange={(next) => setMode(activeProjectId, next)}
          options={[
            {
              value: 'design',
              label: t('editor:animate.mode.design'),
              hint: t('editor:animate.mode.designHint'),
              icon: <PenTool size={14} />,
            },
            {
              value: 'animate',
              label: t('editor:animate.mode.animate'),
              hint: t('editor:animate.mode.animateHint'),
              icon: <Clapperboard size={14} />,
            },
          ]}
        />
      )}

      {activeProjectId && (
        <div className="flex shrink-0 items-center gap-1">
          <GlassIconButton
            label={t('actions.undo')}
            disabled={!activeProjectId || !canUndo}
            onClick={() => invokeAppCommandSync('edit.undo')}
          >
            <Undo2 size={16} />
          </GlassIconButton>
          <GlassIconButton
            label={t('actions.redo')}
            disabled={!activeProjectId || !canRedo}
            onClick={() => invokeAppCommandSync('edit.redo')}
          >
            <Redo2 size={16} />
          </GlassIconButton>
        </div>
      )}

      <div
        className="flex min-w-0 flex-1 justify-center"
        data-tauri-drag-region
      >
        {editingName && activeProjectId ? (
          <input
            autoFocus
            defaultValue={activeProjectName ?? ''}
            aria-label={t('editor:title.rename')}
            onFocus={(event) => event.target.select()}
            onBlur={(event) => {
              renameProject(activeProjectId, event.target.value);
              setEditingName(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') setEditingName(false);
            }}
            className="w-[34ch] max-w-full rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-accent)] bg-[var(--calqo-glass)] px-3 py-1 text-center text-[13px] font-semibold text-[var(--calqo-text)] outline-none ring-2 ring-[var(--calqo-accent-ring)]"
          />
        ) : (
          <button
            type="button"
            disabled={!activeProjectId}
            title={activeProjectId ? t('editor:title.rename') : undefined}
            onClick={() => activeProjectId && setEditingName(true)}
            className="block max-w-[34ch] truncate rounded-full px-3 py-1 text-center text-[13px] font-semibold text-[var(--calqo-text)] transition-colors hover:bg-[var(--calqo-hover)] disabled:hover:bg-transparent"
          >
            {activeProjectName ?? t('app.name')}
          </button>
        )}
      </div>

      {/* Global actions. */}
      <div
        className="flex shrink-0 items-center justify-end gap-1"
        data-tauri-drag-region
      >
        <GlassIconButton
          label={t('actions.new')}
          onClick={() => invokeAppCommandSync('file.new')}
        >
          <FilePlus2 size={16} />
        </GlassIconButton>
        <GlassIconButton
          label={t('editor:projects.title')}
          onClick={() => invokeAppCommandSync('file.manage')}
        >
          <Files size={16} />
        </GlassIconButton>
        <input
          ref={importInputRef}
          type="file"
          accept=".calqo,application/json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              void importProjectFile(file).catch(async (error) => {
                if (isAbort(error)) return;
                console.error('[Calqo] import failed', error);
                const rawText = await file.text().catch(() => '');
                setImportFailure({
                  filename: file.name,
                  rawText,
                  message:
                    error instanceof Error
                      ? error.message
                      : t('editor:export.importFailed'),
                });
              });
            }
            event.currentTarget.value = '';
          }}
        />
        <span className="mx-1 h-5 w-px bg-[var(--calqo-divider)]" />
        <AiMenu />
        {activeProjectId && (
          <>
            <GlassIconButton
              data-share-anchor
              label={t('editor:title.share')}
              onClick={() => invokeAppCommandSync('file.share')}
            >
              <Share size={16} />
            </GlassIconButton>
            <GlassButton
              variant="primary"
              className="ml-1 shadow-none"
              onClick={() => invokeAppCommandSync('file.export')}
            >
              <Download size={15} />
              {t('actions.export')}
            </GlassButton>
          </>
        )}
      </div>
      <ImportRecoveryModal
        failure={importFailure}
        onClose={() => setImportFailure(null)}
      />
    </header>
  );
}
