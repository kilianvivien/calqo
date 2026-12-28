import { LOOP_FADE, type CalqoLayer } from '@/lib/schema';
import { planFormatMotion } from '@/editor/animation/formatMotion';
import { planLoop } from '@/editor/animation/loopMotion';
import { updateLayer } from '@/editor/utils/layers';
import { projectStore } from '@/lib/state/projectStore';
import { editProject } from './projectCommands';

/** Commands that carry motion past the end of a board: back to its start, and on
 * to other formats. */

/** Fade the end of the clip into its first frame. `null` turns that off. */
export function setLoopFade(projectId: string, fadeMs: number | null): void {
  editProject(
    projectId,
    (draft) => {
      const settings = { ...(draft.clipSettings ?? { fps: 30 as const }) };
      if (fadeMs === null) delete settings.loopFade;
      else
        settings.loopFade = Math.round(
          Math.max(LOOP_FADE.min, Math.min(LOOP_FADE.max, fadeMs)),
        );
      draft.clipSettings = settings;
    },
    { undoable: true },
  );
}

/** Change the motion of a board so that it ends as it starts. */
export function closeLoop(projectId: string, artboardId: string): number {
  const board = projectStore
    .getState()
    .projects[projectId]?.artboards.find((own) => own.id === artboardId);
  if (!board) return 0;
  const plan = planLoop(board);
  const changes = plan.animations.size + (plan.camera ? 1 : 0);
  if (!changes) return 0;
  editProject(
    projectId,
    (draft) => {
      const own = draft.artboards.find((b) => b.id === artboardId);
      if (!own) return;
      for (const [id, animation] of plan.animations)
        updateLayer(own.layers as CalqoLayer[], id, (layer) => {
          layer.animation = animation;
        });
      if (plan.camera) own.camera = plan.camera;
      // The motion closes the loop now.
      if (draft.clipSettings) delete draft.clipSettings.loopFade;
    },
    { undoable: true },
  );
  return changes;
}

/** Copy the motion of a board to the same layers on other boards, as one step.
 * Returns how many boards changed. */
export function copyMotionToBoards(
  projectId: string,
  sourceId: string,
  targetIds: readonly string[],
): number {
  const project = projectStore.getState().projects[projectId];
  const source = project?.artboards.find((board) => board.id === sourceId);
  if (!project || !source) return 0;
  const plans = project.artboards.flatMap((board) => {
    const plan =
      targetIds.includes(board.id) &&
      planFormatMotion(source, board, project.contentLocales);
    return plan ? [plan] : [];
  });
  if (!plans.length) return 0;
  editProject(
    projectId,
    (draft) => {
      for (const plan of plans) {
        const board = draft.artboards.find((b) => b.id === plan.artboardId);
        if (!board) continue;
        for (const [id, animation] of plan.animations)
          updateLayer(board.layers as CalqoLayer[], id, (layer) => {
            layer.animation = animation;
          });
        board.timing = { duration: plan.duration };
        if (plan.camera) board.camera = plan.camera;
      }
    },
    { undoable: true },
  );
  return plans.length;
}
