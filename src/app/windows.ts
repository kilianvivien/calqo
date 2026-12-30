import { freeze } from 'immer';
import { appWindow, windowLink, type ProjectHandoff } from '@/lib/adapters';
import i18n from '@/lib/i18n';
import { isTauri } from '@/lib/platform/runtime';
import { savedWindows, windowId } from '@/lib/platform/windowSession';
import {
  desktopFileStore,
  type DesktopFileMeta,
} from '@/lib/state/desktopFileStore';
import { historyStore } from '@/lib/state/historyStore';
import { mcpStore } from '@/lib/state/mcpStore';
import { claimProject } from '@/lib/state/projectOwner';
import { projectStore } from '@/lib/state/projectStore';
import { useUiStore } from '@/lib/state/uiStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import type { CalqoProject } from '@/lib/schema';
import { aiSettingsStore } from '@/editor/ai/aiSettings';
import { useMotionPresetStore } from '@/editor/animation/motionPresetStore';
import { useSavedSvgStore } from '@/editor/assets/savedSvgStore';
import {
  openProject,
  releaseProjectTab,
  saveProject,
} from '@/editor/commands/projectCommands';
import { waitForNativeSave } from '@/editor/export/calqoFile';

/**
 * Several windows (1.4). Each one has its own tabs. A project moves to another
 * window with its undo history and its file on disk, and preferences follow in
 * every window.
 */

/** How long a new window may take to load and ask for its project. */
const HANDOFF_MS = 15_000;

/** Projects promised to a window that is opening, and until when. */
const promised = new Map<string, number>();

export async function openInNewWindow(projectId: string): Promise<void> {
  promised.set(projectId, performance.now() + HANDOFF_MS);
  await appWindow.openWindow({ projectId });
}

/** The new window is there: save the project, and let go of it. */
async function handOver(projectId: string, to: string): Promise<void> {
  const until = promised.get(projectId);
  if (!until || until < performance.now()) return;
  promised.delete(projectId);
  if (!(await waitForNativeSave(projectId))) return;
  if (!(await saveProject(projectId))) return;
  const history = historyStore.getState().histories[projectId];
  const kept: ProjectHandoff = {
    past: history?.past ?? [],
    future: history?.future ?? [],
    file: desktopFileStore.getState().files[projectId],
    mode: workspaceStore.getState().modeByProject[projectId],
  };
  windowLink.send({ type: 'handoff', projectId, to, kept });
  releaseProjectTab(projectId);
}

/** Ask the window that has this project for it. */
function takeOver(projectId: string): Promise<ProjectHandoff | null> {
  return new Promise((resolve) => {
    const finish = (kept: ProjectHandoff | null) => {
      stop();
      clearTimeout(timer);
      resolve(kept);
    };
    const stop = windowLink.listen((message) => {
      if (
        message.type === 'handoff' &&
        message.projectId === projectId &&
        message.to === windowId()
      )
        finish(message.kept);
    });
    const timer = setTimeout(() => finish(null), HANDOFF_MS);
    windowLink.send({ type: 'want', projectId });
  });
}

/** Open the project that this window was made for. */
async function openRequested(): Promise<void> {
  const url = new URL(location.href);
  const projectId = url.searchParams.get('open');
  if (!projectId) return;
  // A reload restores the tabs instead.
  url.searchParams.delete('open');
  history.replaceState(null, '', url);
  let kept: ProjectHandoff | null = null;
  if (!(await claimProject(projectId))) {
    kept = await takeOver(projectId);
    await claimProject(projectId, 2_000);
  }
  await openProject(projectId);
  if (!kept || !projectStore.getState().projects[projectId]) return;
  const steps = (list: unknown[]) => freeze(list, true) as CalqoProject[];
  historyStore.setState(({ histories }) => ({
    histories: {
      ...histories,
      [projectId]: { past: steps(kept.past), future: steps(kept.future) },
    },
  }));
  if (kept.file) {
    const meta = kept.file as DesktopFileMeta;
    desktopFileStore.setState(({ files }) => ({
      files: { ...files, [projectId]: meta },
    }));
  }
  if (kept.mode === 'animate')
    workspaceStore.getState().setMode(projectId, 'animate');
}

/** After the tabs of this window are back. */
export async function restoreWindows(): Promise<void> {
  await openRequested();
  if (!isTauri || windowId() !== 'main') return;
  for (const id of savedWindows())
    await appWindow
      .openWindow({ id })
      .catch((error: unknown) =>
        console.warn('[Calqo] a window did not come back', error),
      );
}

async function readSetting(key: string): Promise<void> {
  if (key === 'ai.settings') {
    const before = aiSettingsStore.getState().settings;
    aiSettingsStore.setState({ loaded: false });
    await aiSettingsStore.getState().load();
    const { settings } = aiSettingsStore.getState();
    if (settings.storeKey) return;
    // Keys that are not stored live in the window where they were typed.
    const providers = { ...settings.providers };
    for (const id of Object.keys(providers) as (keyof typeof providers)[])
      if (!providers[id].apiKey)
        providers[id] = {
          ...providers[id],
          apiKey: before.providers[id].apiKey,
        };
    aiSettingsStore.setState({ settings: { ...settings, providers } });
    return;
  }
  const again = {
    'mcp.settings': () => {
      mcpStore.setState({ loaded: false });
      return mcpStore.getState().load();
    },
    'svg.saved': () => {
      useSavedSvgStore.setState({ loaded: false });
      return useSavedSvgStore.getState().load();
    },
    'animation.motionPresets': () => {
      useMotionPresetStore.setState({ loaded: false });
      return useMotionPresetStore.getState().load();
    },
  }[key];
  await again?.();
}

const APPEARANCE = ['calqo-theme', 'calqo-transparency'];

export function installWindows(): () => void {
  const onStorage = ({ key, newValue }: StorageEvent) => {
    if (key && APPEARANCE.includes(key)) useUiStore.getState().readAppearance();
    if (key === 'calqo-language' && newValue && newValue !== i18n.language)
      void i18n.changeLanguage(newValue);
  };
  window.addEventListener('storage', onStorage);
  let title = '';
  const nameWindow = () => {
    const id = workspaceStore.getState().activeProjectId;
    const next = (id && projectStore.getState().projects[id]?.name) || 'Calqo';
    if (next === title) return;
    title = next;
    // The web app keeps its own name in the browser tab.
    if (isTauri) void appWindow.setTitle(next).catch(() => undefined);
  };
  nameWindow();
  const unsubscribe = [
    projectStore.subscribe(nameWindow),
    workspaceStore.subscribe(nameWindow),
  ];
  const stop = windowLink.listen((message) => {
    if (message.type === 'want') void handOver(message.projectId, message.from);
    if (message.type === 'setting')
      void readSetting(message.key).catch(() => undefined);
    const wanted =
      message.type === 'show'
        ? message.projectId
        : message.type === 'showFile'
          ? Object.entries(desktopFileStore.getState().files).find(
              ([, meta]) => meta.path === message.path,
            )?.[0]
          : undefined;
    if (wanted && projectStore.getState().projects[wanted]) {
      workspaceStore.getState().setActiveTab(wanted);
      void appWindow.focus().catch(() => undefined);
    }
  });
  return () => {
    window.removeEventListener('storage', onStorage);
    unsubscribe.forEach((end) => end());
    stop();
  };
}
