import { isDesignFile } from '@/editor/interchange/accept';
import { useUiStore } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';

/** Design files dropped outside the canvas open as a new project. The canvas
 * handles its own drops, and dialogs handle theirs. */
export function installDesignDrops(): () => void {
  const over = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  };
  const drop = (event: DragEvent) => {
    if (event.defaultPrevented || document.querySelector('[aria-modal="true"]'))
      return;
    const empty = !useWorkspaceStore.getState().activeProjectId;
    const file = [...(event.dataTransfer?.files ?? [])].find(
      (candidate) =>
        isDesignFile(candidate.name, candidate.type) ||
        (empty && /\.svg$/i.test(candidate.name)),
    );
    // Never let the browser leave the app for a dropped file.
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    if (file) useUiStore.getState().setToolDialog({ kind: 'open', file });
  };
  window.addEventListener('dragover', over);
  window.addEventListener('drop', drop);
  return () => {
    window.removeEventListener('dragover', over);
    window.removeEventListener('drop', drop);
  };
}
