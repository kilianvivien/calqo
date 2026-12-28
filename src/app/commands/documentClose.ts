import { appWindow, dialog } from '@/lib/adapters';
import i18n from '@/lib/i18n';
import {
  desktopFileStore as disk,
  hasDiskChanges,
} from '@/lib/state/desktopFileStore';
import { projectStore } from '@/lib/state/projectStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import {
  isProjectDirty,
  releaseProjectTab,
  requestCloseProject,
  saveProject,
} from '@/editor/commands/projectCommands';
import {
  saveNativeProjectFile,
  waitForNativeSave,
} from '@/editor/export/calqoFile';
import { flushDocumentSession } from '@/editor/export/documentSession';
import { leaveExports } from '@/editor/export/queue/exportQueue';
import { forgetWindow } from '@/lib/platform/windowSession';

let reviewing = false;

function needsReview(id: string) {
  return isProjectDirty(id) || hasDiskChanges(disk.getState().files[id]);
}

export function requestTabClose(id: string) {
  if (dialog.saveChanges) return reviewClose(id);
  const name = projectStore.getState().projects[id]?.name;
  return requestCloseProject(id, {
    title: i18n.t('editor:tabs.unsavedTitle'),
    message: i18n.t('editor:tabs.unsavedMessage', { name }),
  });
}

export function requestQuit() {
  return reviewClose();
}

/** Close this window. The last one ends the app and keeps its tabs. */
async function requestWindowClose() {
  const last = ((await appWindow.countWindows?.()) ?? 1) <= 1;
  return last ? reviewClose() : reviewClose(undefined, finishWindow);
}

/** The other windows stay, so this one is not wanted at the next launch. */
async function finishWindow() {
  leaveExports();
  workspaceStore
    .getState()
    .hydrate({ openTabIds: [], activeProjectId: null, modeByProject: {} });
  await flushDocumentSession();
  forgetWindow();
  await appWindow.finishClose?.();
}

// Don't Save skips the external write. Preserve Calqo's local copy and remove
// that tab from the next session only after every decision succeeds.
async function reviewClose(
  tab?: string,
  finish = () => appWindow.finishQuit?.(),
): Promise<boolean> {
  if (reviewing) return false;
  reviewing = true;
  try {
    const workspace = workspaceStore.getState();
    if (!tab && workspace.restoring) return false;
    const ids = tab ? [tab] : [...workspace.openTabIds];
    const discarded = new Map<string, object>();
    for (const id of ids) {
      if (!(await waitForNativeSave(id))) return false;
      if (isProjectDirty(id) && !(await saveProject(id))) return false;
      const meta = disk.getState().files[id];
      if (!hasDiskChanges(meta)) continue;
      const project = projectStore.getState().projects[id];
      if (!project || !dialog.saveChanges || meta.diskState === 'saving')
        return false;
      const choice = await dialog.saveChanges({
        title: i18n.t('editor:tabs.saveTitle', {
          name: meta.path?.split('/').pop() || project.name,
        }),
        message: i18n.t('editor:tabs.saveDetail'),
        save: i18n.t('common:actions.save'),
        discard: i18n.t('editor:tabs.discard'),
        cancel: i18n.t('common:actions.cancel'),
      });
      if (choice === 'cancel') return false;
      if (choice === 'discard') discarded.set(id, project);
      else if (!(await saveNativeProjectFile(id))) return false;
    }
    await flushDocumentSession();
    // A later edit, a failed write or a new tab invalidates the earlier decision.
    if (
      !tab &&
      workspaceStore.getState().openTabIds.some((id) => !ids.includes(id))
    )
      return false;
    for (const id of ids) {
      if (isProjectDirty(id)) return false;
      if (discarded.has(id)) {
        if (discarded.get(id) !== projectStore.getState().projects[id])
          return false;
      } else if (hasDiskChanges(disk.getState().files[id])) return false;
    }
    if (tab) releaseProjectTab(tab);
    else {
      for (const id of discarded.keys()) releaseProjectTab(id);
      await finish();
    }
    return true;
  } catch (error) {
    console.error('[Calqo] close cancelled', error);
    return false;
  } finally {
    reviewing = false;
  }
}

export function installDocumentClose() {
  if (!appWindow.onReviewClose) return () => {};
  let disposed = false;
  let stop: (() => void) | undefined;
  let last: boolean | undefined;
  const sync = () => {
    const edited = workspaceStore.getState().openTabIds.some(needsReview);
    if (edited === last) return;
    last = edited;
    void appWindow.setDocumentEdited?.(edited).catch(() => {
      last = undefined;
    });
  };
  void appWindow
    .onReviewClose(
      (quitting) => void (quitting ? requestQuit() : requestWindowClose()),
    )
    .then((unlisten) => {
      if (disposed) return unlisten();
      const subscriptions = [
        disk.subscribe(sync),
        workspaceStore.subscribe(sync),
        projectStore.subscribe((s, prev) => {
          if (s.saveState !== prev.saveState) sync();
        }),
      ];
      stop = () => {
        unlisten();
        subscriptions.forEach((unsubscribe) => unsubscribe());
      };
      sync();
    })
    .catch((error) =>
      console.error('[Calqo] close listener unavailable', error),
    );
  return () => {
    disposed = true;
    stop?.();
  };
}
