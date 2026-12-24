import { assetStorage } from '@/lib/adapters';
import type { CalqoAssetRef, CalqoProject, QrSpec } from '@/lib/schema';
import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { SVG_MIME } from '@/lib/utils/svg';
import { canonical, sha256 } from '@/editor/figma/hash';
import { qrLabel, qrSvg } from '@/editor/qr/qr';
import { findLayer } from '@/editor/utils/layers';
import { createAssetLayer, editProject } from './projectCommands';

/** Commands for QR codes (1.3). A code is an SVG asset drawn from the settings
 * its layer keeps, so every renderer and export already knows how to show it. */

/** The artwork of a code. The same code is stored once per project. */
export async function qrAsset(
  project: CalqoProject,
  spec: QrSpec,
): Promise<CalqoAssetRef> {
  const svg = qrSvg(spec);
  if (!svg) throw new Error('This QR code has no content or too much of it.');
  const name = `qr-${sha256(canonical(svg)).slice(0, 16)}.svg`;
  for (const asset of project.assets)
    if (asset.name === name && (await assetStorage.getAssetBlob(asset.id)))
      return asset;
  return assetStorage.saveAsset(
    project.id,
    new Blob([svg], { type: SVG_MIME }),
    { kind: 'svg', name, mimeType: SVG_MIME, width: 1000, height: 1000 },
  );
}

/** Add a code to the active artboard, or change the one on a layer. */
export async function saveQr(
  projectId: string,
  spec: QrSpec,
  layerId?: string,
): Promise<boolean> {
  const project = projectStore.getState().projects[projectId];
  if (!project) return false;
  const asset = await qrAsset(project, spec);
  const latest = projectStore.getState().projects[projectId];
  if (!latest) return false;
  const known = latest.assets.some(({ id }) => id === asset.id);
  if (!known && latest.assets.length >= DOCUMENT_LIMITS.assets)
    throw new Error('The project has reached its asset limit.');
  if (layerId) {
    const holds = latest.artboards.find((board) =>
      findLayer(board.layers, layerId),
    );
    if (!holds) return false;
    editProject(
      projectId,
      (draft) => {
        const board = draft.artboards.find(({ id }) => id === holds.id)!;
        const layer = findLayer(board.layers, layerId);
        if (layer?.type !== 'svg' || layer.locked) return;
        layer.assetId = asset.id;
        layer.qr = spec;
        delete layer.color;
        if (!known) draft.assets.push(asset);
      },
      { undoable: true },
    );
    return true;
  }
  const activeId = selectionStore.getState().activeArtboardId;
  const target =
    latest.artboards.find(({ id }) => id === activeId) ?? latest.artboards[0];
  const side = Math.round(Math.min(target.width, target.height) * 0.28);
  const layer = {
    ...createAssetLayer(
      asset,
      Math.round((target.width - side) / 2),
      Math.round((target.height - side) / 2),
    ),
    name: `QR ${qrLabel(spec.content)}`.trim(),
    w: side,
    h: side,
  };
  if (layer.type !== 'svg') return false;
  layer.qr = spec;
  editProject(
    projectId,
    (draft) => {
      if (!known) draft.assets.push(asset);
      draft.artboards.find(({ id }) => id === target.id)?.layers.push(layer);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(layer.id);
  return true;
}
