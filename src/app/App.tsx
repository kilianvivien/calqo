import { lazy, Suspense, useEffect } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { isTauri } from '@/lib/platform/runtime';
import { appWindow } from '@/lib/adapters';
import { useUiStore, applyUiAttributes } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import {
  hydrateWorkspace,
  flushPendingSaves,
  isProjectDirty,
  nudgeSelectedLayers,
  shiftSelectionZOrder,
} from '@/editor/commands/projectCommands';
import { invokeAppCommandSync, pasteIntoProject } from './commands/appCommands';
import { installDockProgress } from './dockProgress';
import { installExportSession } from '@/app/exportSession';
import { installPowerSaving } from './powerSaving';
import { installSnapFeedback } from './snapFeedback';
import { installAppearance } from './appearance';
import { offerRelocation } from './relocation';
import { readPasteEvent } from '@/editor/clipboard/paste';
import { installFinderOpens, installNativeFileDrops } from './commands/nativeFileDrops';
import { initAutoUpdate } from '@/lib/updates/autoUpdate';
import {
  isEditableKeyboardTarget,
  isKeyboardEventInsideModal,
} from './keyboardGuards';

/** Keyboard nudge increments (artboard px): a fine step and a coarse step. */
const NUDGE_SMALL = 1;
const NUDGE_LARGE = 10;
import { ErrorBoundary } from './ErrorBoundary';
import { AppShell } from './shell/AppShell';
import { ConfirmHost } from './shell/ConfirmHost';
import { ProgressNotice } from './shell/ProgressNotice';
import { installDocumentClose } from './commands/documentClose';
import { installWorkspaceViews } from './workspaceViews';
import { installWindows, restoreWindows } from './windows';
import { installPlaybackLink } from './playback/playbackLink';
import { windowLink } from '@/lib/adapters/window/windowLink';
import { installDocumentSession } from '@/editor/export/documentSession';
import { installLaunchPreview } from './launchPreview';
import { PwaUpdatePrompt } from './PwaUpdatePrompt';
import { UpdateBanner } from './shell/UpdateBanner';
import { PwaInstallPrompt } from './PwaInstallPrompt';
import { usePhoneLayout } from '@/lib/hooks/useResponsiveMode';
import { SaveRecoveryBanner } from './shell/SaveRecoveryBanner';
import { WelcomeHost } from './onboarding/WelcomeHost';

const MobileShell = lazy(() =>
  import('./mobile/MobileShell').then((m) => ({ default: m.MobileShell })),
);

export function App() {
  const theme = useUiStore((s) => s.theme);
  const themeChoice = useUiStore((s) => s.themeChoice);
  const transparency = useUiStore((s) => s.transparency);
  const phone = usePhoneLayout();

  // Keep the document attributes in sync with the resolved initial preferences
  // (the store only writes them on user changes).
  useEffect(() => {
    applyUiAttributes(theme, transparency);
  }, [theme, transparency]);

  // macOS draws the traffic lights in the native window's appearance, not the
  // page's, so a Light app on a Dark Mac needs the window told explicitly.
  useEffect(() => {
    void appWindow
      .setTheme(themeChoice === 'auto' ? null : themeChoice)
      .catch((error: unknown) =>
        console.warn('Could not set the window appearance', error),
      );
  }, [themeChoice]);

  useEffect(installAppearance, []);
  useEffect(installDockProgress, []);
  useEffect(installExportSession, []);
  useEffect(installPowerSaving, []);
  useEffect(installSnapFeedback, []);
  useEffect(installWorkspaceViews, []);
  useEffect(installDocumentSession, []);
  useEffect(installDocumentClose, []);
  useEffect(installWindows, []);
  useEffect(installPlaybackLink, []);
  useEffect(() => installNativeFileDrops(), []);

  // Agent drawing (desktop only): listen for forwarded MCP requests and
  // auto-start the embedded server when the settings toggle is enabled.
  useEffect(() => {
    if (!isTauri) return;
    let stop: (() => void) | null = null;
    let disposed = false;
    void import('@/editor/mcp/bridge').then(({ initAgentDrawing }) => {
      if (!disposed) stop = initAgentDrawing();
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  useEffect(() => installLaunchPreview(), []);

  // Auto-update (desktop only): check for a signed release shortly after
  // launch, then on a slow interval.
  useEffect(() => windowLink.whenFirst('updates', initAutoUpdate), []);

  // Reopen last session's tabs from IndexedDB, and flush saves before unload.
  useEffect(() => {
    let disposed = false;
    let stopFinder: (() => void) | undefined;
    void hydrateWorkspace().then(() => {
      if (disposed) return;
      stopFinder = installFinderOpens();
      void restoreWindows();
      void offerRelocation();
    });

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (useWorkspaceStore.getState().openTabIds.some(isProjectDirty)) {
        event.preventDefault();
        event.returnValue = '';
      }
      void flushPendingSaves();
    };
    const onBackground = () => {
      if (document.visibilityState === 'hidden') void flushPendingSaves();
    };
    const onPageHide = () => {
      void flushPendingSaves();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onBackground);

    const onKeyDown = (e: KeyboardEvent) => {
      const typing = isEditableKeyboardTarget(e.target);
      const key = e.key.toLowerCase();
      const id = useWorkspaceStore.getState().activeProjectId;

      if (isKeyboardEventInsideModal(e)) return;

      // AppKit usually consumes the menu shortcut. Handle it here too
      // when the webview receives the key instead.
      if (isTauri && e.metaKey && !e.shiftKey && !e.altKey && key === 'w') {
        e.preventDefault();
        if (!e.repeat) invokeAppCommandSync('file.close');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && key === 'k') {
        e.preventDefault();
        invokeAppCommandSync('view.palette');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'n') {
        e.preventDefault();
        invokeAppCommandSync('file.new');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'o') {
        e.preventDefault();
        invokeAppCommandSync('file.open');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 's') {
        e.preventDefault();
        invokeAppCommandSync(e.shiftKey ? 'file.saveAs' : 'file.save');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'e') {
        e.preventDefault();
        invokeAppCommandSync(e.shiftKey ? 'file.share' : 'file.export');
        return;
      }
      // The field being edited keeps its own undo history.
      if (typing && (e.metaKey || e.ctrlKey) && (key === 'z' || key === 'y'))
        return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && key === 'z') {
        e.preventDefault();
        invokeAppCommandSync('edit.undo');
        return;
      }
      if (
        ((e.metaKey || e.ctrlKey) && e.shiftKey && key === 'z') ||
        ((e.metaKey || e.ctrlKey) && key === 'y')
      ) {
        e.preventDefault();
        invokeAppCommandSync('edit.redo');
        return;
      }
      if (typing) return;
      if (
        key === 'arrowup' ||
        key === 'arrowdown' ||
        key === 'arrowleft' ||
        key === 'arrowright'
      ) {
        e.preventDefault();
        if (id) {
          const step = e.shiftKey ? NUDGE_LARGE : NUDGE_SMALL;
          const dx =
            key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
          const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
          nudgeSelectedLayers(id, dx, dy);
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.altKey && (e.code === 'KeyC' || e.code === 'KeyV')) {
        e.preventDefault();
        invokeAppCommandSync(
          e.code === 'KeyC' ? 'edit.copyStyle' : 'edit.pasteStyle',
        );
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'x') {
        e.preventDefault();
        invokeAppCommandSync('edit.cut');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'c') {
        e.preventDefault();
        invokeAppCommandSync('edit.copy');
        return;
      }
      // The paste event that follows carries the content; see onPaste.
      if ((e.metaKey || e.ctrlKey) && key === 'v') return;
      if ((e.metaKey || e.ctrlKey) && key === 'a') {
        e.preventDefault();
        invokeAppCommandSync('edit.selectAll');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && key === 'g') {
        e.preventDefault();
        invokeAppCommandSync(e.shiftKey ? 'object.ungroup' : 'object.group');
        return;
      }
      if (key === '[') {
        e.preventDefault();
        if (id)
          shiftSelectionZOrder(
            id,
            e.metaKey || e.ctrlKey ? 'back' : 'backward',
          );
        return;
      }
      if (key === ']') {
        e.preventDefault();
        if (id)
          shiftSelectionZOrder(
            id,
            e.metaKey || e.ctrlKey ? 'front' : 'forward',
          );
        return;
      }
      if (key === 'v') useUiStore.getState().setActiveTool('select');
      if (key === 'm') useUiStore.getState().setActiveTool('marquee');
      if (key === 'h') useUiStore.getState().setActiveTool('pan');
      if (key === 't') useUiStore.getState().setActiveTool('text');
      if (key === 'r') useUiStore.getState().setActiveTool('rect');
      if (key === 'e') useUiStore.getState().setActiveTool('ellipse');
      if (e.shiftKey && key === 'l')
        useUiStore.getState().setActiveTool('list');
      else if (key === 'l') useUiStore.getState().setActiveTool('line');
      if (key === 'i') useUiStore.getState().setActiveTool('image');
      if (key === '?' || (e.shiftKey && key === '/')) {
        e.preventDefault();
        invokeAppCommandSync('window.shortcuts');
      }
      if (key === 'delete' || key === 'backspace') {
        e.preventDefault();
        invokeAppCommandSync('edit.delete');
      }
      if ((e.metaKey || e.ctrlKey) && key === 'd') {
        e.preventDefault();
        invokeAppCommandSync('edit.duplicate');
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      if (
        !event.clipboardData ||
        isEditableKeyboardTarget(event.target) ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      )
        return;
      event.preventDefault();
      const content = readPasteEvent(event.clipboardData);
      void pasteIntoProject(content);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);

    return () => {
      disposed = true;
      stopFinder?.();
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onBackground);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  return (
    <ErrorBoundary>
      {phone ? (
        <Suspense
          fallback={
            <div
              className="fixed inset-0"
              style={{ background: 'var(--calqo-workspace)' }}
            />
          }
        >
          <MobileShell />
        </Suspense>
      ) : (
        <AppShell />
      )}
      <ProgressNotice />
      <WelcomeHost />
      <ConfirmHost />
      <SaveRecoveryBanner />
      <UpdateBanner />
      <PwaUpdatePrompt />
      <PwaInstallPrompt />
      {/* Vercel Web Analytics — browser deploy only, not the Tauri shell. */}
      {!isTauri && <Analytics />}
    </ErrorBoundary>
  );
}
