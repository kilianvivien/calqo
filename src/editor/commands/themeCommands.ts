import type { LayerRole } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import {
  applyThemeToDraft,
  type ThemeOptions,
  type ThemeSummary,
} from '@/editor/themes/applyTheme';
import {
  applyMotionToDraft,
  type MotionOptions,
} from '@/editor/themes/motionThemes';
import { themeFaces } from '@/editor/themes/theme';
import { loadCanvasFontFaces } from '@/editor/canvas/canvasFonts';
import { editProject, updateLayerInActiveArtboard } from './projectCommands';

/** Commands for roles and themes (1.3). Each is one undo step. */

/** Restyle boards. The fonts load first, since text is refitted to them. */
export async function applyDesignTheme(
  projectId: string,
  options: ThemeOptions,
): Promise<ThemeSummary | null> {
  await loadCanvasFontFaces(themeFaces(options.theme));
  if (!projectStore.getState().projects[projectId]) return null;
  let summary: ThemeSummary | null = null;
  editProject(
    projectId,
    (draft) => {
      summary = applyThemeToDraft(draft, options);
    },
    { undoable: true },
  );
  return summary;
}

export function applyMotionTheme(
  projectId: string,
  options: MotionOptions,
): void {
  editProject(projectId, (draft) => applyMotionToDraft(draft, options), {
    undoable: true,
  });
}

/** Correct what a layer is for; null goes back to working it out. */
export function setLayerRole(
  projectId: string,
  layerId: string,
  role: LayerRole | null,
): void {
  updateLayerInActiveArtboard(projectId, layerId, { role });
}

/** Keep a layer still when an animation theme is applied. */
export function setLayerStill(
  projectId: string,
  layerId: string,
  still: boolean,
): void {
  updateLayerInActiveArtboard(projectId, layerId, { still });
}
