import {
  DEFAULT_SCENE_DURATION_MS,
  type CalqoArtboard,
  type CalqoLayer,
  type GroupLayer,
  type ImageLayer,
  type LayerAnimation,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { assetStorage } from '@/lib/adapters';
import { createId } from '@/lib/utils/ids';
import { fillBehindSubject, subjectSource } from '@/editor/images/photoDepth';
import {
  blobToImageData,
  imageDataToPngBlob,
} from '@/editor/images/raster/rasterCodec';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import { activeArtboardId, editProject } from './projectCommands';

function currentBoard(id: string) {
  const project = projectStore.getState().projects[id];
  return project?.artboards.find((b) => b.id === activeArtboardId(project));
}

/** Do not apply a delayed raster result to another board or overwrite edits. */
async function insertPicture(
  projectId: string,
  board: CalqoArtboard,
  name: string,
  blob: Blob,
  width: number,
  height: number,
  compose: (assetId: string) => GroupLayer,
  replace?: ImageLayer,
) {
  const asset = await assetStorage.saveAsset(projectId, blob, {
    name: name + '.png',
    mimeType: 'image/png',
    kind: 'raster',
    width,
    height,
  });
  const current = currentBoard(projectId);
  if (
    current?.id !== board.id ||
    (replace && !current.layers.includes(replace))
  ) {
    await assetStorage.deleteAsset(asset.id);
    throw Error('The selection changed.');
  }
  const group = compose(asset.id);
  editProject(
    projectId,
    (draft) => {
      const target = draft.artboards.find((b) => b.id === board.id)!;
      draft.assets.push(asset);
      const layers = target.layers as CalqoLayer[];
      if (replace)
        layers.splice(
          layers.findIndex((l) => l.id === replace.id),
          1,
          group,
        );
      else layers.push(group);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(group.id);
}

function drift(duration: number, x: number, scale: number): LayerAnimation {
  const keys = (a: number, b: number) => [
    { t: 0, value: a },
    { t: 0.5, value: b },
    { t: 1, value: a },
  ];
  return {
    mode: 'custom',
    windows: [
      {
        start: 0,
        duration,
        tracks: [
          { prop: 'dx', keyframes: keys(0, x) },
          { prop: 'scaleX', keyframes: keys(1, scale) },
          { prop: 'scaleY', keyframes: keys(1, scale) },
        ],
      },
    ],
  };
}

export async function makePhotoDepth(
  projectId: string,
  layer: ImageLayer,
  name: string,
) {
  const board = currentBoard(projectId);
  const source = subjectSource(layer);
  if (!board || !source || layer.locked || !board.layers.includes(layer))
    throw Error('Select a cutout first.');
  const decode = async (id: string) => {
    const blob = await assetStorage.getAssetBlob(id);
    if (!blob) throw Error('Missing photo.');
    return blobToImageData(blob);
  };
  const [photo, subject] = await Promise.all([
    decode(source),
    decode(layer.assetId),
  ]);
  const { width, height } = photo;
  const travel = fillBehindSubject(photo, subject);
  const duration = board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
  const {
    x,
    y,
    w,
    h,
    opacity,
    rotation,
    animation,
    space,
    blendMode,
    layerMask,
    visible,
  } = layer;
  await insertPicture(
    projectId,
    board,
    name,
    await imageDataToPngBlob(photo),
    width,
    height,
    (assetId) => {
      const front: ImageLayer = {
        ...layer,
        x: 0,
        y: 0,
        opacity: 1,
        rotation: 0,
        resizeLink: undefined,
        resizeHints: undefined,
        role: undefined,
        still: undefined,
        effects: undefined,
        frame: undefined,
        space: undefined,
        layerMask: undefined,
        blendMode: undefined,
        animation: drift(duration, (w * travel) / 2, 1 + travel),
      };
      const back: ImageLayer = {
        ...front,
        id: createId('layer'),
        name,
        assetId,
        rasterEdits: undefined,
        backgroundRemoval: undefined,
        sticker: undefined,
        frame: layer.frame,
        animation: drift(duration, (-w * travel) / 2, 1 + travel),
      };
      return {
        type: 'group',
        id: createId('layer'),
        name,
        x,
        y,
        w,
        h,
        opacity,
        rotation,
        animation,
        role: layer.role,
        resizeLink: layer.resizeLink,
        resizeHints: layer.resizeHints,
        still: layer.still,
        effects: layer.effects,
        space,
        blendMode,
        layerMask,
        visible,
        locked: false,
        expanded: true,
        children: [back, front],
      };
    },
    layer,
  );
}

/** Snapshot instead of a live reference so circular board links are impossible. */
export async function makeMockup(
  projectId: string,
  sourceId: string,
  phone: boolean,
) {
  const project = projectStore.getState().projects[projectId];
  const board = currentBoard(projectId);
  const source = project?.artboards.find((b) => b.id === sourceId);
  if (!board || !source || board === source)
    throw Error('Choose a different board.');
  const pixelRatio = Math.min(2, 2560 / Math.max(source.width, source.height));
  const blob = await exportArtboardRaster({
    artboard: source,
    locale: project.activeContentLocale,
    format: 'png',
    transparent: false,
    pixelRatio,
  });
  const aspect = phone ? 9 / 19.5 : source.width / source.height;
  const h = Math.min(board.height * 0.72, (board.width * 0.72) / aspect);
  const w = h * aspect;
  const border = Math.min(w, h) * (phone ? 0.045 : 0.06);
  const radius = phone ? w * 0.13 : 0;
  const base = {
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    name: source.name,
  };
  await insertPicture(
    projectId,
    board,
    source.name,
    blob,
    Math.round(source.width * pixelRatio),
    Math.round(source.height * pixelRatio),
    (assetId) => ({
      ...base,
      type: 'group',
      id: createId('layer'),
      expanded: true,
      x: (board.width - w) / 2,
      y: (board.height - h) / 2,
      w,
      h,
      space: { tiltY: -24, tiltX: 8 },
      children: [
        {
          ...base,
          type: 'shape',
          shape: 'rect',
          id: createId('layer'),
          x: 0,
          y: 0,
          w,
          h,
          cornerRadius: radius,
          fill: { type: 'solid', color: phone ? '#17171b' : '#ffffff' },
        },
        {
          ...base,
          type: 'image',
          assetId,
          id: createId('layer'),
          x: border,
          y: border,
          w: w - 2 * border,
          h: h - 2 * border,
          fit: phone ? 'cover' : 'contain',
          ...(phone
            ? { mask: { shape: 'rounded', radius: radius - border } }
            : {}),
        },
      ],
    }),
  );
}
