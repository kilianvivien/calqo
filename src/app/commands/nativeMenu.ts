import i18n from '@/lib/i18n';
import { platformRuntime } from '@/lib/platform/runtime';
import {
  appCommandDefinitions,
  getAppCommandState,
  inAnimateMode,
  invokeAppCommandSync,
  type AppCommandId,
} from './appCommands';
import { desktopFileStore } from '@/lib/state/desktopFileStore';
import { openNativeProjectPath } from '@/editor/export/calqoFile';
import {
  restoreAccess,
  unavailableDocument,
} from '@/editor/export/documentSession';
import { isAbort } from '@/lib/state/progressStore';
import { useUiStore } from '@/lib/state/uiStore';
import { mcpStore } from '@/lib/state/mcpStore';

// The native menu bar is built in Rust (src-tauri/src/lib.rs) so it has the
// standard macOS App/Edit/Window submenus, predefined items, and a native About.
// This module is the thin web side of that contract: it routes menu selections
// back into the command router, pushes the resolved app locale (Rust rebuilds the
// menu in that language), and keeps each item's enabled state in sync.

let enabledTimer: number | null = null;

async function tauriInvoke(
  command: string,
  args?: Record<string, unknown>,
): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke(command, args);
}

async function pushMenuEnabled(): Promise<void> {
  const states: Record<string, boolean> = {};
  for (const definition of appCommandDefinitions) {
    states[definition.id] = getAppCommandState(definition.id).enabled;
  }
  await Promise.all([
    tauriInvoke('set_menu_enabled', { states }),
    tauriInvoke('set_menu_checked', {
      states: {
        'ai.toggleAgentDrawing': mcpStore.getState().settings.enabled,
        'view.toggleSnap': useUiStore.getState().snapEnabled,
        'view.animate': inAnimateMode(),
        'view.theme': useUiStore.getState().theme === 'dark',
      },
    }),
  ]);
}

async function pushMenuLocale(): Promise<void> {
  const paths = desktopFileStore.getState().recent;
  const names = paths.map((path) => path.split('/').pop());
  const recent = paths.map((path, i) =>
    names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : path,
  );
  await tauriInvoke('set_menu_locale', {
    locale: i18n.language,
    recent,
    recentLabels: [
      i18n.t('editor:recentFiles.open'),
      i18n.t('editor:recentFiles.clear'),
    ],
  });
  // Rebuilding the menu resets every item to enabled, so re-apply state.
  await pushMenuEnabled();
}

export function scheduleNativeMenuRefresh(): void {
  if (!platformRuntime.capabilities.nativeMenus) return;
  if (enabledTimer) window.clearTimeout(enabledTimer);
  enabledTimer = window.setTimeout(() => {
    enabledTimer = null;
    void pushMenuEnabled().catch((error) => {
      console.error('[Calqo] failed to update native menu state', error);
    });
  }, 50);
}

export function installNativeMenus(): () => void {
  if (!platformRuntime.capabilities.nativeMenus) return () => {};

  let unlisten: (() => void) | null = null;
  let disposed = false;

  void (async () => {
    const { listen } = await import('@tauri-apps/api/event');
    const dispose = await listen<AppCommandId | `recent.${string}`>(
      'calqo-menu',
      async ({ payload }) => {
        if (!payload.startsWith('recent.'))
          return invokeAppCommandSync(payload as AppCommandId);
        const state = desktopFileStore.getState();
        if (payload === 'recent.clear') return state.clearRecent();
        const path = state.recent[Number(payload.slice(7))];
        if (!path || !(await restoreAccess(path))) return unavailableDocument();
        await openNativeProjectPath(path).catch((error) => {
          if (!isAbort(error)) unavailableDocument();
        });
      },
    );
    if (disposed) dispose();
    else unlisten = dispose;
  })();

  const onLanguageChanged = () => {
    void pushMenuLocale().catch((error) => {
      console.error('[Calqo] failed to localize native menu', error);
    });
  };

  void pushMenuLocale().catch((error) => {
    console.error('[Calqo] failed to localize native menu', error);
  });
  i18n.on('languageChanged', onLanguageChanged);
  const unsubscribeRecent = desktopFileStore.subscribe((state, previous) => {
    if (
      state.recent !== previous.recent &&
      (state.recent.length !== previous.recent.length ||
        state.recent.some((path, i) => previous.recent[i] !== path))
    )
      onLanguageChanged();
  });
  const unsubscribeMcp = mcpStore.subscribe((state, previous) => {
    if (state.settings.enabled !== previous.settings.enabled) {
      scheduleNativeMenuRefresh();
    }
  });

  const unsubscribeUi = useUiStore.subscribe((state, previous) => {
    if (
      state.snapEnabled !== previous.snapEnabled ||
      state.theme !== previous.theme
    )
      scheduleNativeMenuRefresh();
  });
  // Edit commands depend on whether a text field has focus.
  document.addEventListener('focusin', scheduleNativeMenuRefresh);
  document.addEventListener('focusout', scheduleNativeMenuRefresh);

  return () => {
    disposed = true;
    unsubscribeUi();
    document.removeEventListener('focusin', scheduleNativeMenuRefresh);
    document.removeEventListener('focusout', scheduleNativeMenuRefresh);
    unlisten?.();
    i18n.off('languageChanged', onLanguageChanged);
    unsubscribeRecent();
    unsubscribeMcp();
    if (enabledTimer) window.clearTimeout(enabledTimer);
  };
}
