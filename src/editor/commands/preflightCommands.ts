import type { CalqoLayer } from '@/lib/schema';
import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { applyLayerPatch, findLayer, updateLayer } from '@/editor/utils/layers';
import type { PreflightIssue } from '@/editor/preflight/preflight';
import type { CritiqueSuggestion } from '@/editor/preflight/aiCritique';
import { editProject, setActiveContentLocale } from './projectCommands';

/** Review commands (1.2, Phase 5). */

/** Mark a check as intended. Undoable, and saved with the project. */
export function dismissIssue(projectId: string, issueId: string): void {
  editProject(
    projectId,
    (draft) => {
      draft.preflight ??= { dismissed: [] };
      if (draft.preflight.dismissed.includes(issueId)) return;
      draft.preflight.dismissed.push(issueId);
      if (draft.preflight.dismissed.length > DOCUMENT_LIMITS.layers) draft.preflight.dismissed.shift();
    },
    { undoable: true },
  );
}

/** Bring back one dismissed check, or all of them. */
export function restoreIssues(projectId: string, issueId?: string): void {
  editProject(
    projectId,
    (draft) => {
      if (!draft.preflight) return;
      draft.preflight.dismissed = issueId
        ? draft.preflight.dismissed.filter((id) => id !== issueId)
        : [];
      if (!draft.preflight.dismissed.length) delete draft.preflight;
    },
    { undoable: true },
  );
}

/** Show the artboard, language and layer an issue is about. */
export function focusIssue(
  projectId: string,
  issue: Pick<PreflightIssue, 'artboardId' | 'layerId' | 'otherLayerId' | 'locale'>,
): void {
  const project = projectStore.getState().projects[projectId];
  if (!project) return;
  useUiStore.getState().setOverviewMode(false);
  selectionStore.getState().setActiveArtboard(issue.artboardId);
  if (issue.locale && issue.locale !== project.activeContentLocale && project.contentLocales.includes(issue.locale))
    setActiveContentLocale(projectId, issue.locale);
  const board = project.artboards.find((b) => b.id === issue.artboardId);
  const ids = [issue.layerId, issue.otherLayerId].filter(
    (id): id is string => Boolean(id && board && findLayer(board.layers, id)),
  );
  selectionStore.getState().setSelection(ids);
  if (ids.length) window.dispatchEvent(new CustomEvent('calqo:inspect-layer'));
}

/** Apply one approved AI suggestion as a single undo step. */
export function applyCritiqueSuggestion(
  projectId: string,
  artboardId: string,
  locale: string,
  suggestion: CritiqueSuggestion,
): void {
  const { layerId, change } = suggestion;
  if (!layerId || !change) return;
  editProject(
    projectId,
    (draft) => {
      const board = draft.artboards.find((b) => b.id === artboardId);
      if (!board) return;
      updateLayer(board.layers as CalqoLayer[], layerId, (layer) => {
        applyLayerPatch(layer, {
          x: change.x,
          y: change.y,
          w: change.w,
          h: change.h,
        });
        if (layer.type === 'text' || layer.type === 'list') {
          if (change.fontSize !== undefined) layer.style.fontSize = change.fontSize;
          if (change.color !== undefined) layer.style.color = change.color;
        } else if (change.color !== undefined && layer.type === 'shape') {
          layer.fill = { type: 'solid', color: change.color };
        }
        if (change.text !== undefined && layer.type === 'text') {
          layer.text = { ...layer.text, [locale]: change.text };
          delete layer.overflow;
        }
      });
    },
    { undoable: true },
  );
}
