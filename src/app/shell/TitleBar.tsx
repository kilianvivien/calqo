import { BrowserMenu } from '../commands/CommandMenu';
import { GithubIcon } from '@/components/GithubIcon';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Clapperboard,
  Copy,
  Download,
  FilePlus2,
  Files,
  FolderOpen,
  ImagePlus,
  Languages,
  Moon,
  PenTool,
  Redo2,
  Save,
  Share,
  Sparkles,
  Wand2,
  Sun,
  Undo2,
} from 'lucide-react';
import { GlassButton, GlassIconButton, GlassSegmentedControl } from '@/components/glass';
import { isTauri } from '@/lib/platform/runtime';
import { invokeAppCommandSync } from '@/app/commands/appCommands';
import { useHistoryStore } from '@/lib/state/historyStore';
import { useProjectStore } from '@/lib/state/projectStore';
import { useUiStore } from '@/lib/state/uiStore';
import {
  useWorkspaceStore,
  type WorkspaceMode,
} from '@/lib/state/workspaceStore';
import { isAiEnabled, useAiSettingsStore } from '@/editor/ai/aiSettings';
import {
  renameProject,
} from '@/editor/commands/projectCommands';
import { importProjectFile } from '@/editor/export/calqoFile';
import { isAbort } from '@/lib/state/progressStore';
import {
  ImportRecoveryModal,
  type ImportRecovery,
} from './ImportRecoveryModal';

/** Top chrome: Tauri-ready drag region with a centered document title and
 * global action cluster. */
export function TitleBar() {
  const { t } = useTranslation(['common', 'editor']);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [editingName, setEditingName] = useState(false);
  const [importFailure, setImportFailure] = useState<ImportRecovery | null>(null);

  const theme = useUiStore((s) => s.theme);
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const mode = useWorkspaceStore((s) =>
    activeProjectId ? (s.modeByProject[activeProjectId] ?? 'design') : 'design',
  );
  const setMode = useWorkspaceStore((s) => s.setMode);
  const setAiDialog = useUiStore((s) => s.setAiDialog);
  const aiEnabled = useAiSettingsStore((s) => isAiEnabled(s.settings));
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
      style={{ paddingLeft: isTauri ? 'var(--calqo-titlebar-leading)' : '12px' }}
      data-tauri-drag-region
    >
      {!isTauri && (
        <div className="flex shrink-0 items-center gap-2" data-tauri-drag-region>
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

      <div className="flex min-w-0 flex-1 justify-center" data-tauri-drag-region>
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
        <GlassIconButton
          label={t('editor:export.import')}
          onClick={() => invokeAppCommandSync('file.open')}
        >
          <FolderOpen size={16} />
        </GlassIconButton>
        <GlassIconButton
          label={t('editor:title.saveFile')}
          disabled={!activeProjectId}
          onClick={() => invokeAppCommandSync(isTauri ? 'file.save' : 'file.saveAs')}
        >
          <Save size={16} />
        </GlassIconButton>
        <span className="mx-1 h-5 w-px bg-[var(--calqo-divider)]" />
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
        <GlassIconButton
          label={t('actions.duplicate')}
          disabled={!activeProjectId}
          onClick={() => invokeAppCommandSync('edit.duplicate')}
        >
          <Copy size={16} />
        </GlassIconButton>
        <span className="mx-1 h-5 w-px bg-[var(--calqo-divider)]" />
        <GlassIconButton
          label={
            aiEnabled ? t('editor:ai.promptTemplate') : t('editor:ai.setup')
          }
          onClick={() =>
            aiEnabled
              ? invokeAppCommandSync('ai.promptTemplate')
              : window.dispatchEvent(new CustomEvent('calqo:open-ai-settings'))
          }
        >
          <Sparkles size={16} />
        </GlassIconButton>
        {aiEnabled && (
          <GlassIconButton
            label={t('editor:ai.editDesign')}
            disabled={!activeProjectId}
            onClick={() => invokeAppCommandSync('ai.editDesign')}
          >
            <Wand2 size={16} />
          </GlassIconButton>
        )}
        <GlassIconButton
          label={t('editor:generate.title')}
          disabled={!activeProjectId}
          onClick={() => setAiDialog('generate')}
        >
          <ImagePlus size={16} />
        </GlassIconButton>
        <GlassIconButton
          label={
            aiEnabled ? t('editor:ai.translate') : t('editor:ai.setupTranslate')
          }
          disabled={aiEnabled && !activeProjectId}
          onClick={() =>
            aiEnabled
              ? invokeAppCommandSync('ai.translate')
              : window.dispatchEvent(new CustomEvent('calqo:open-ai-settings'))
          }
        >
          <Languages size={16} />
        </GlassIconButton>
        <span className="mx-1 h-5 w-px bg-[var(--calqo-divider)]" />
        <GlassIconButton
          data-share-anchor
          label={t('editor:title.share')}
          disabled={!activeProjectId}
          onClick={() => invokeAppCommandSync('file.share')}
        >
          <Share size={16} />
        </GlassIconButton>
        <GlassIconButton
          label={t('theme.toggle')}
          onClick={() => invokeAppCommandSync('view.theme')}
        >
          {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
        </GlassIconButton>
        <GlassButton
          variant="primary"
          className="ml-1 shadow-none"
          disabled={!activeProjectId}
          onClick={() => invokeAppCommandSync('file.export')}
        >
          <Download size={15} />
          {t('actions.export')}
        </GlassButton>
        <GlassIconButton
          label={t('editor:title.github')}
          onClick={() => invokeAppCommandSync('help.github')}
        >
          <GithubIcon size={16} />
        </GlassIconButton>
      </div>
      <ImportRecoveryModal
        failure={importFailure}
        onClose={() => setImportFailure(null)}
      />
    </header>
  );
}
