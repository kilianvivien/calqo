import type { Draft } from 'immer';
import type { Camera, CalqoLayer, CalqoProject, GroupLayer } from '@/lib/schema';
import { withDistance } from '@/editor/animation/tracks';
import { boundingBox, findLayer, updateLayer } from '@/editor/utils/layers';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { createId } from '@/lib/utils/ids';
import { activeArtboardId, editProject } from './projectCommands';

/** Commands for layers in space, cards and the camera of a scene. */

const boardOf = (draft: Draft<CalqoProject>, artboardId?: string) => {
  const id = artboardId ?? activeArtboardId(draft as CalqoProject);
  return draft.artboards.find((board) => board.id === id);
};

/** Move the camera during a scene, or keep it still with `null`. */
export function setCamera(
  projectId: string,
  camera: Camera | null,
  artboardId?: string,
): void {
  editProject(
    projectId,
    (draft) => {
      const board = boardOf(draft, artboardId);
      if (!board) return;
      if (camera) board.camera = camera;
      else delete board.camera;
    },
    { undoable: true },
  );
}

/** Set how far a layer stands in front of the board, in px. */
export function setLayerDistance(
  projectId: string,
  layerId: string,
  distance: number,
): void {
  editProject(
    projectId,
    (draft) => {
      const board = boardOf(draft);
      if (!board) return;
      updateLayer(board.layers as CalqoLayer[], layerId, (layer) => {
        const next = withDistance(layer.animation, distance);
        if (next) layer.animation = next;
        else delete layer.animation;
      });
    },
    { undoable: true },
  );
}

/** Whether these layers can become the two sides of a card. */
export function canMakeCard(
  layers: readonly CalqoLayer[],
  ids: readonly string[],
): boolean {
  return (
    ids.length === 2 &&
    ids.every((id) => {
      const layer = layers.find((own) => own.id === id);
      return (
        !!layer && !layer.locked && layer.visible && layer.layerMask?.kind !== 'clip'
      );
    })
  );
}

/** Two layers back to back. The upper one is the front, and stays in place. */
export function makeCard(
  projectId: string,
  layerIds: string[],
  name: string,
): string | null {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    ({ id }) => id === activeArtboardId(project),
  );
  if (!board || !canMakeCard(board.layers, layerIds)) return null;
  const [back, front] = board.layers.filter(({ id }) => layerIds.includes(id));
  const own = boundingBox([front]);
  const other = boundingBox([back]);
  const w = Math.max(1, own.w, other.w);
  const h = Math.max(1, own.h, other.h);
  const id = createId('layer');
  editProject(
    projectId,
    (draft) => {
      const target = boardOf(draft, board.id);
      if (!target) return;
      const layers = target.layers as CalqoLayer[];
      const at = layers.findIndex((layer) => layer.id === front.id);
      const side = (from: CalqoLayer, box: typeof own): CalqoLayer => ({
        ...findLayer(layers, from.id)!,
        x: from.x - box.x + (w - box.w) / 2,
        y: from.y - box.y + (h - box.h) / 2,
      });
      const card: GroupLayer = {
        id,
        name,
        type: 'group',
        x: own.x - (w - own.w) / 2,
        y: own.y - (h - own.h) / 2,
        w,
        h,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        expanded: true,
        children: [{ ...side(back, other), back: true }, side(front, own)],
      };
      layers[at] = card;
      layers.splice(
        layers.findIndex((layer) => layer.id === back.id),
        1,
      );
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(id);
  return id;
}

/** Show the other side of a card, or of any layer. */
export function turnOver(projectId: string, layerId: string): void {
  editProject(
    projectId,
    (draft) => {
      const board = boardOf(draft);
      if (!board) return;
      updateLayer(board.layers as CalqoLayer[], layerId, (layer) => {
        const { tiltY = 0, ...space } = layer.space ?? {};
        layer.space = { ...space, tiltY: tiltY > 0 ? tiltY - 180 : tiltY + 180 };
      });
    },
    { undoable: true },
  );
}
