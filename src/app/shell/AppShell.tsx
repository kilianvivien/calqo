import { useEffect, useState } from 'react';
import { GlassPanel } from '@/components/glass';
import { aiSettingsStore, useAiSettingsStore } from '@/editor/ai/aiSettings';
import { useAppleFmStore } from '@/editor/ai/appleFmStore';
import { useSavedSvgStore } from '@/editor/assets/savedSvgStore';
import { useMissingAssetsWatcher } from '@/editor/assets/useMissingAssetsWatcher';
import { loadAssetHealthThresholds } from '@/editor/assets/assetHealthSettings';
import { loadVideoEncoderPreference } from '@/editor/export/videoEncoderSettings';
import {
  registerAppCommandHandlers,
  invokeAppCommandSync,
} from '@/app/commands/appCommands';
import {
  installNativeMenus,
  scheduleNativeMenuRefresh,
} from '@/app/commands/nativeMenu';
import type { SettingsTab } from './AppSettingsModal';
import { AssetHealthToast } from './AssetHealthToast';
import { preloadDialogs } from './dialogLoaders';
import type { NewProjectTab } from './NewProjectModal';
import {
  AppSettingsModal,
  EmojiPickerDialog,
  ExportDialog,
  ExportQueueDialog,
  ExportEditableDialog,
  ThemesDialog,
  GenerateImageDialog,
  InterchangeDialog,
  LazyDialog,
  QrDialog,
  CommandPalette,
  PasteStyleDialog,
  BrushLibraryDialog,
  MediaDialog,
  CampaignDialog,
  VersionsDialog,
  NewProjectModal,
  OptimizeAssetsModal,
  ProjectManagerModal,
  AiDesignDialog,
  ShortcutHelpModal,
  SvgLibraryDialog,
  TranslateDialog,
} from './LazyDialog';
import { AppToast } from './AppToast';
import { TitleBar } from './TitleBar';
import { TabBar } from './TabBar';
import { ToolRail } from './ToolRail';
import { Workspace } from './Workspace';
import { Inspector } from './Inspector';
import { StatusBar } from './StatusBar';
import { ReportPanel } from './interchange/ReportPanel';
import { installDesignDrops } from '@/app/commands/designDrops';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useProjectStore } from '@/lib/state/projectStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { useHistoryStore } from '@/lib/state/historyStore';

/** The app window. The tab strip appears only when there are multiple open
 * projects, matching GeoCarto's quieter one-document chrome. */
export function AppShell() {
  const openTabCount = useWorkspaceStore((s) => s.openTabIds.length);
  const aiDialog = useUiStore((s) => s.aiDialog);
  const svgDialog = useUiStore((s) => s.svgDialog);
  const emojiDialog = useUiStore((s) => s.emojiDialog);
  const toolDialog = useUiStore((s) => s.toolDialog?.kind);
  const optimizeOpen = useUiStore((s) => s.optimizeAssetsOpen);
  const showTabs = openTabCount > 1;
  // With nothing open there is nothing to draw on or inspect.
  const editing = useWorkspaceStore((s) => s.activeProjectId !== null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectTab, setNewProjectTab] = useState<NewProjectTab>('blank');
  const [projectsOpen, setProjectsOpen] = useState(false);
  const loadAiSettings = useAiSettingsStore((s) => s.load);
  const loadSavedSvgs = useSavedSvgStore((s) => s.load);

  // Watch the active project for broken asset references (repair flow).
  useMissingAssetsWatcher();

  useEffect(() => {
    void loadAiSettings().then(() => useAppleFmStore.getState().initialize());
    void loadSavedSvgs();
    void loadAssetHealthThresholds();
    void loadVideoEncoderPreference();
  }, [loadAiSettings, loadSavedSvgs]);

  useEffect(() => {
    const unregister = registerAppCommandHandlers({
      openNewProject: () => {
        setNewProjectTab('blank');
        setNewProjectOpen(true);
      },
      openProjects: () => setProjectsOpen(true),
      openExport: () => setExportOpen(true),
      openSettings: (tab = 'general') => {
        setSettingsTab(tab);
        setSettingsOpen(true);
      },
      openShortcuts: () => setShortcutsOpen(true),
      openDiagnostics: () => {
        setSettingsTab('diagnostics');
        setSettingsOpen(true);
      },
      openUpdates: () => {
        setSettingsTab('updates');
        setSettingsOpen(true);
      },
    });
    return unregister;
  }, []);

  useEffect(() => installNativeMenus(), []);

  // Subscribe outside React: these change with every edit, and rendering the
  // whole window for a menu update would slow typing and dragging.
  useEffect(() => {
    const unsubscribe = [
      useWorkspaceStore.subscribe(scheduleNativeMenuRefresh),
      useSelectionStore.subscribe(scheduleNativeMenuRefresh),
      useHistoryStore.subscribe(scheduleNativeMenuRefresh),
      aiSettingsStore.subscribe(scheduleNativeMenuRefresh),
      useProjectStore.subscribe((state, previous) => {
        if (state.saveState !== previous.saveState) scheduleNativeMenuRefresh();
      }),
    ];
    return () => unsubscribe.forEach((stop) => stop());
  }, []);

  useEffect(() => {
    scheduleNativeMenuRefresh();
  }, [settingsOpen, shortcutsOpen, exportOpen, newProjectOpen, projectsOpen]);

  useEffect(() => preloadDialogs(), []);
  useEffect(() => installDesignDrops(), []);

  useEffect(() => {
    const openShortcuts = () => setShortcutsOpen(true);
    const openStarters = () => {
      setNewProjectTab('starters');
      setNewProjectOpen(true);
    };
    const openBlank = () => {
      setNewProjectTab('blank');
      setNewProjectOpen(true);
    };
    const openAiSettings = () => {
      setSettingsTab('ai');
      setSettingsOpen(true);
    };
    window.addEventListener('calqo:open-ai-settings', openAiSettings);
    window.addEventListener('calqo:open-shortcuts', openShortcuts);
    window.addEventListener('calqo:open-starters', openStarters);
    window.addEventListener('calqo:open-blank', openBlank);
    return () => {
      window.removeEventListener('calqo:open-ai-settings', openAiSettings);
      window.removeEventListener('calqo:open-shortcuts', openShortcuts);
      window.removeEventListener('calqo:open-starters', openStarters);
      window.removeEventListener('calqo:open-blank', openBlank);
    };
  }, []);

  return (
    <div className="h-full w-full">
      <GlassPanel
        strong
        className="app-window grid h-full w-full overflow-hidden rounded-none border-0 shadow-none"
        style={{
          gridTemplateRows: showTabs
            ? '44px 36px minmax(0, 1fr) 28px'
            : '44px minmax(0, 1fr) 28px',
        }}
      >
        <TitleBar />
        {showTabs && <TabBar />}

        <div className="flex min-h-0">
          {editing && <ToolRail />}
          <div className="relative min-h-0 min-w-0 flex-1">
            <Workspace />
          </div>
          {editing && <Inspector />}
        </div>

        <StatusBar
          onOpenSettings={() => {
            setSettingsTab('general');
            setSettingsOpen(true);
          }}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
      </GlassPanel>
      <LazyDialog open={settingsOpen}>
        <AppSettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          initialTab={settingsTab}
        />
      </LazyDialog>
      <LazyDialog open={exportOpen}>
        <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
      </LazyDialog>
      <LazyDialog open={aiDialog === 'design'}>
        <AiDesignDialog
          onOpenAgentSettings={() => {
            setSettingsTab('agent');
            setSettingsOpen(true);
          }}
        />
      </LazyDialog>
      <LazyDialog open={svgDialog}>
        <SvgLibraryDialog />
      </LazyDialog>
      <LazyDialog open={emojiDialog}>
        <EmojiPickerDialog />
      </LazyDialog>
      <LazyDialog open={shortcutsOpen}>
        <ShortcutHelpModal
          open={shortcutsOpen}
          onClose={() => setShortcutsOpen(false)}
        />
      </LazyDialog>
      <LazyDialog open={aiDialog === 'translate'}>
        <TranslateDialog />
      </LazyDialog>
      <LazyDialog open={aiDialog === 'generate'}>
        <GenerateImageDialog />
      </LazyDialog>
      <LazyDialog open={newProjectOpen}>
        <NewProjectModal
          open={newProjectOpen}
          initialTab={newProjectTab}
          onClose={() => {
            setNewProjectOpen(false);
            scheduleNativeMenuRefresh();
          }}
        />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'open' || toolDialog === 'place'}>
        <InterchangeDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'exportEditable'}>
        <ExportEditableDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'themes'}>
        <ThemesDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'qr'}>
        <QrDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'palette'}>
        <CommandPalette />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'pasteStyle'}>
        <PasteStyleDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'brushes'}>
        <BrushLibraryDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'exports'}>
        <ExportQueueDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'media'}>
        <MediaDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'campaign'}>
        <CampaignDialog />
      </LazyDialog>
      <LazyDialog open={toolDialog === 'versions'}>
        <VersionsDialog />
      </LazyDialog>
      <ReportPanel />
      <AppToast />
      <LazyDialog open={optimizeOpen}>
        <OptimizeAssetsModal />
      </LazyDialog>
      <AssetHealthToast />
      <LazyDialog open={projectsOpen}>
        <ProjectManagerModal
          open={projectsOpen}
          onClose={() => setProjectsOpen(false)}
          onNew={() => {
            setNewProjectTab('blank');
            setNewProjectOpen(true);
          }}
          onImport={() => invokeAppCommandSync('file.open')}
        />
      </LazyDialog>
    </div>
  );
}
