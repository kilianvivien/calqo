import { releaseUnusedPreviews } from '@/editor/canvas/imagePreviews';
import { chartTexts } from '@/editor/charts/chartLayers';
import { timeStage } from '@/lib/diagnostics/stageTimings';
import {
  DEFAULT_STAR_INNER,
  parametricPolygonPoints,
  type PolygonSpec,
} from '@/editor/utils/shapeParams';
import { resizeCopy } from '@/editor/resize/magicResize';
import { normalizeEdit } from './editNormalize';
import {
  applyBrandChanges,
  brandChanges,
  type BrandVariables,
} from '@/editor/brand/variables';
import { pathBox } from '../paths/geometry';
import { produce, type Draft } from 'immer';
import { compute, assetStorage, dialog, storage } from '@/lib/adapters';
import { windowLink } from '@/lib/adapters/window/windowLink';
import i18n from '@/lib/i18n';
import { isTauri } from '@/lib/platform/runtime';
import {
  remapProjectAssetIds,
} from '@/editor/assets/assetRemap';
import { prepareSvgImport } from '@/editor/assets/svgImport';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import { replaceSvgText } from '@/editor/assets/svgText';
import {
  ANIM_CAPS,
  safeImportProject,
  type ArtboardPreset,
  type ResizeHints,
  createArtboard,
  createDefaultProject,
  DEFAULT_SCENE_DURATION_MS,
  MAX_SCENE_DURATION_MS,
  MIN_SCENE_DURATION_MS,
  type BackgroundFill,
  type CalqoArtboard,
  type CalqoAssetRef,
  type CalqoLayer,
  type CalqoProject,
  type ClipSettings,
  type CreateProjectOptions,
  type GlossaryEntry,
  type GroupLayer,
  type ImageBackgroundRemovalPass,
  type ImageFilters,
  type MaskStroke,
  type ImageLayer,
  type CutoutEdit,
  retouchEditSchema,
  type RetouchEdit,
  type RetouchStroke,
  type Easing,
  layerAnimationSchema,
  type LayerAnimation,
  type ListLayer,
  type ListItem,
  type LocaleCode,
  type PaintProp,
  type PaintValue,
  type PresetInstance,
  type SceneEntry,
  type SceneTransitionKind,
  shapeLayerSchema,
  type PathSegment,
  type ShapeLayer,
  type StrokeLook,
  type StrokeStyle,
  type TextLayer,
} from '@/lib/schema';
import { rasterBudgetError, COLLECTION_LIMITS, documentBudgetError, DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import {
  validatePresetAnimation,
  type AnimationValidationCode,
} from '@/editor/animation/validate';
import {
  validateSceneSequence,
  type SceneSequenceIssue,
} from '@/editor/animation/sceneSequence';
import type { PresetLayerKind, PresetSlot } from '@/editor/animation/presets';
import { invalidateProjectClips } from '@/editor/animation/compiler';
import { animationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import {
  copyPaint,
  createEditableMotion,
  motionPoseAt,
  removeMotionKeyframe,
  rescaleCustomWindows,
  setMotionPosePosition,
  setMotionSegmentEasing,
  upsertMotionKeyframe,
  type MotionPose,
} from '@/editor/animation/keyframes';
import {
  addPropertyTrack,
  isEmptyAnimation,
  propertyTracks,
  removePropertyKeyframe,
  removePropertyTrack,
  setPropertyEasing,
  setPropertyKeyframe,
  type TrackEdit,
  type TrackProp,
} from '@/editor/animation/tracks';
import { parseItemKey } from '@/editor/animation/timeline';
import type { TranslationResult } from '@/editor/ai/AIProvider';
import {
  decodeListRowId,
  detectListOverflow,
  detectTextOverflow,
} from '@/editor/i18n-content/translationPipeline';
import {
  ARTBOARD_PRESETS,
  type ArtboardPresetId,
} from '@/lib/schema/presets';
import {
  brushProfileWidths,
  pressuresToWidths,
  type BrushProfile,
} from '@/editor/canvas/freehandGeometry';
import { createId } from '@/lib/utils/ids';
import { whenSettled } from '@/lib/utils/interaction';
import { SVG_MIME } from '@/lib/utils/svg';
import { historyStore } from '@/lib/state/historyStore';
import { withProgress } from '@/lib/state/progressStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { claimProject, releaseProject } from '@/lib/state/projectOwner';
import { useUiStore } from '@/lib/state/uiStore';
import { desktopFileStore } from '@/lib/state/desktopFileStore';
import {
  applyLayerPatch,
  boundingBox,
  cloneLayerWithNewIds,
  cloneLayersWithNewIds,
  flattenLayers,
  findLayer,
  findLayerInArtboard,
  isGroupLayer,
  moveInArray,
  removeLayer,
  scaleAutoLayout,
  scaleTextEffects,
  scaleTypography,
  updateLayer,
  type LayerPatch,
} from '@/editor/utils/layers';
import {
  alignBoxes,
  arrangeableBoxes,
  boundsOf,
  distributeBoxes,
  stackBoxes,
  type AlignMode,
  type Axis,
  type Box,
} from '@/editor/utils/arrange';
import { removeBackgroundFromBlob } from '@/editor/images/backgroundRemoval';
import {
  bakeRasterEdits,
  clearImageEditState,
  colorKeyOpsFromPasses,
  readImageEditState,
  resetImageEditState,
  writeImageEditState,
} from '@/editor/images/raster';
import type { BrushStyle } from '@/lib/state/uiStore';

const AUTOSAVE_DELAY = 700;
const pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();
/** Cancels for autosaves that are due but waiting for the user to pause. */
const waitingSaves = new Map<string, () => void>();
const activeSaves = new Map<string, Promise<boolean>>();

function stopWaiting(id: string): void {
  waitingSaves.get(id)?.();
  waitingSaves.delete(id);
}

/** Serialize writes per project and drain edits made while a write is pending.
 * A failed save remains in memory; callers must not close it as if it succeeded. */
export function saveProject(id: string): Promise<boolean> {
  stopWaiting(id);
  const timer = pendingSaves.get(id);
  if (timer) {
    clearTimeout(timer);
    pendingSaves.delete(id);
  }
  const active = activeSaves.get(id);
  if (active) return active;
  const task = (async () => {
    // Start after registering the task so synchronous adapter failures cannot
    // leave a completed promise registered as an active save.
    await Promise.resolve();
    while (true) {
  const project = projectStore.getState().projects[id];
      if (!project) return true;
  projectStore.getState().setSaveState(id, 'saving');
  try {
    await timeStage('persist', () => storage.saveProject(project));
      } catch {
        if (projectStore.getState().projects[id]) {
    projectStore.getState().setSaveState(id, 'error');
  }
        return false;
      }
      if (projectStore.getState().projects[id] === project) {
        projectStore.getState().setSaveState(id, 'saved');
        const pending = pendingSaves.get(id);
        if (pending) clearTimeout(pending);
        pendingSaves.delete(id);
        return true;
      }
    }
  })().finally(() => activeSaves.delete(id));
  activeSaves.set(id, task);
  return task;
}

/** Debounced autosave; coalesces rapid edits into one write. */
function scheduleAutosave(id: string): void {
  stopWaiting(id);
  const existing = pendingSaves.get(id);
  if (existing) clearTimeout(existing);
  pendingSaves.set(
    id,
    setTimeout(() => {
      // A long drag or slider move is one change: save it when it ends.
      const cancel = whenSettled(() => void saveProject(id));
      if (pendingSaves.has(id)) waitingSaves.set(id, cancel);
    }, AUTOSAVE_DELAY),
  );
}

interface EditOptions {
  undoable?: boolean;
}

export function activeArtboardId(project: CalqoProject): string | null {
  return (
    selectionStore.getState().activeArtboardId ??
    project.artboards[0]?.id ??
    null
  );
}

function getArtboard(
  project: CalqoProject | Draft<CalqoProject>,
  artboardId: string,
): CalqoArtboard | Draft<CalqoArtboard> | undefined {
  return project.artboards.find((artboard) => artboard.id === artboardId);
}

/** While a continuous interaction (e.g. a slider drag) runs, collapse all of its
 * edits into one undo step: the first snapshot captures the pre-interaction
 * state and later edits skip the history push (plan Phase J). */
let historyCoalescing = false;
let coalesceSnapshotTaken = false;

export function beginHistoryCoalescing(): void {
  historyCoalescing = true;
  coalesceSnapshotTaken = false;
}

export function endHistoryCoalescing(): void {
  historyCoalescing = false;
  coalesceSnapshotTaken = false;
}

function snapshotForHistory(id: string): void {
  if (historyCoalescing) {
    if (coalesceSnapshotTaken) return;
    coalesceSnapshotTaken = true;
  }
  const project = projectStore.getState().projects[id];
  if (project) historyStore.getState().push(id, project);
}

function replaceFromHistory(project: CalqoProject): void {
  // Files that were exported stay exported when an edit is undone.
  const files = new Map(
    projectStore
      .getState()
      .projects[project.id]?.campaigns?.map((item) => [item.id, item.files]),
  );
  if (project.campaigns?.some((item) => files.has(item.id)))
    project = {
      ...project,
      campaigns: project.campaigns.map((item) =>
        files.has(item.id) ? { ...item, files: files.get(item.id) } : item,
      ),
    };
  projectStore.getState().replaceProject(project, 'unsaved');
  desktopFileStore.getState().markUnsaved(project.id);
  scheduleAutosave(project.id);
  const selected = selectionStore.getState().selectedLayerIds;
  const artboard = project.artboards.find(
    (candidate) => candidate.id === selectionStore.getState().activeArtboardId,
  ) ?? project.artboards[0];
  const valid = selected.filter((id) => findLayerInArtboard(artboard, id));
  selectionStore.getState().setSelection(valid);
}

// Boards are immutable between transactions. Cache link membership so ordinary
// edits do not walk every layer in every inactive artboard.
const linkedLayers = new WeakMap<CalqoArtboard, CalqoLayer[]>();

// Propagate only content changes within the originating undo transaction.
// Layout, typography, filters and focal points belong to each individual size.
function syncLinkedContent(before: CalqoProject, after: Draft<CalqoProject>) {
  const previous = new Map<string, CalqoLayer>();
  for (const board of before.artboards) {
    let links = linkedLayers.get(board);
    if (!links) {
      links = flattenLayers(board.layers).filter((layer) => layer.resizeLink);
      linkedLayers.set(board, links);
    }
    for (const layer of links) previous.set(layer.id, layer);
  }
  if (!previous.size) return;
  const linked = after.artboards
    .flatMap((board) => flattenLayers(board.layers as CalqoLayer[]))
    .filter((l) => l.resizeLink);
  const changes = new Map<string, CalqoLayer>();
  for (const layer of linked) {
    const original = previous.get(layer.id);
    if (!original || original.resizeLink !== layer.resizeLink) continue;
    if (
      (layer.type === 'text' &&
        original.type === 'text' &&
        JSON.stringify(layer.text) !== JSON.stringify(original.text)) ||
      (layer.type === 'image' &&
        original.type === 'image' &&
        layer.assetId !== original.assetId)
    )
      changes.set(layer.resizeLink!, layer);
  }
  for (const layer of linked) {
    const changed = changes.get(layer.resizeLink!);
    if (!changed || layer === changed) continue;
    if (layer.type === 'text' && changed.type === 'text') {
      layer.text = { ...changed.text };
      delete layer.overflow;
    } else if (layer.type === 'image' && changed.type === 'image') {
      clearImageEditState(layer);
      layer.assetId = changed.assetId;
      delete layer.crop;
    }
  }
}

/** The single mutation entry point: apply an immer change, then autosave. */
export function editProject(
  id: string,
  recipe: (draft: Draft<CalqoProject>) => void,
  options: EditOptions = {},
): void {
  if (options.undoable) snapshotForHistory(id);
  const before = projectStore.getState().projects[id];
  projectStore.getState().patchProject(id, draft => {
    recipe(draft);
    syncLinkedContent(before, draft);
  });
  const after = projectStore.getState().projects[id];
  const fixes = after && normalizeEdit(before, after);
  if (fixes) {
    projectStore.getState().patchProject(id, (draft) => {
      draft.artboards.forEach((board, i) => {
        const next = fixes.artboards.get(board.id);
        if (next) draft.artboards[i] = next;
      });
      if (fixes.components) draft.components = fixes.components;
    });
  }
  desktopFileStore.getState().markUnsaved(id);
  scheduleAutosave(id);
}

/** Put other content in an open project, as one step that undo takes back. The
 * project keeps its identity and its name. */
export function replaceProjectContent(id: string, content: CalqoProject): void {
  const current = projectStore.getState().projects[id];
  if (!current) return;
  snapshotForHistory(id);
  animationPlaybackStore.getState().stopAndReset();
  invalidateProjectClips(id);
  replaceFromHistory({
    ...content,
    id,
    name: current.name,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  });
}

export function undoProject(id: string): void {
  const current = projectStore.getState().projects[id];
  if (!current) return;
  const previous = historyStore.getState().undo(id, current);
  if (previous) {
    // Undo restores document state only; stop transient playback and drop any
    // stale compiled clips so the next frame recompiles (§6.5).
    animationPlaybackStore.getState().stopAndReset();
    invalidateProjectClips(id);
    replaceFromHistory(previous);
  }
}

export function redoProject(id: string): void {
  const current = projectStore.getState().projects[id];
  if (!current) return;
  const next = historyStore.getState().redo(id, current);
  if (next) {
    animationPlaybackStore.getState().stopAndReset();
    invalidateProjectClips(id);
    replaceFromHistory(next);
  }
}

export function canUndoProject(id: string | null): boolean {
  if (!id) return false;
  return (historyStore.getState().histories[id]?.past.length ?? 0) > 0;
}

export function canRedoProject(id: string | null): boolean {
  if (!id) return false;
  return (historyStore.getState().histories[id]?.future.length ?? 0) > 0;
}

/** Create a fresh project, persist it, and open it in a new active tab. */
export async function createProject(
  options?: CreateProjectOptions,
): Promise<string> {
  const project = createDefaultProject(options);
  await claimProject(project.id);
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(project.id, true);
  selectionStore.getState().setActiveArtboard(project.artboards[0]?.id ?? null);
  selectionStore.getState().clearSelection();
  // A fresh project should land on its canvas, never the overview.
  useUiStore.getState().setOverviewMode(false);
  await saveProject(project.id);
  return project.id;
}

/** Adopt an externally produced document (import / AI) into the workspace. */
export async function adoptProject(project: CalqoProject): Promise<string> {
  await claimProject(project.id);
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(project.id, true);
  selectionStore.getState().setActiveArtboard(project.artboards[0]?.id ?? null);
  selectionStore.getState().clearSelection();
  useUiStore.getState().setOverviewMode(false);
  await saveProject(project.id);
  return project.id;
}

export function renameProject(id: string, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  editProject(id, (draft) => {
    draft.name = trimmed;
  });
}

/** Rename a project whether it is already open in memory or only persisted in
 * local storage. Project managers use this because their rows come from the
 * storage summary list, not necessarily from open tabs. */
export async function renameStoredProject(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) return;

  if (projectStore.getState().projects[id]) {
    renameProject(id, trimmed);
    await saveProject(id);
    return;
  }

  if (!(await claimProject(id))) return openElsewhere(id);
  try {
    const project = await storage.getProject(id);
    if (!project) return;
    await storage.saveProject({
      ...project,
      name: trimmed,
      updatedAt: new Date().toISOString(),
    });
  } finally {
    // It may have been opened meanwhile.
    if (!workspaceStore.getState().openTabIds.includes(id)) releaseProject(id);
  }
}

/**
 * Duplicate a project that may only live in storage (project-manager row). The
 * copy gets its own asset rows (blobs cloned under fresh ids)
 * so deleting either project never strands the other's images. The duplicate is
 * persisted but not opened — the caller refreshes its list. Returns the new id.
 */
export async function duplicateStoredProject(id: string): Promise<string | null> {
  const source =
    projectStore.getState().projects[id] ?? (await storage.getProject(id));
  if (!source) return null;

  const newProjectId = createId('proj');
  const idMap = new Map<string, string>();
  for (const ref of source.assets) {
    const blob = await assetStorage.getAssetBlob(ref.id);
    if (!blob) continue;
    const newRef = await assetStorage.saveAsset(newProjectId, blob, {
      name: ref.name,
      mimeType: ref.mimeType,
      kind: ref.kind,
      width: ref.width,
      height: ref.height,
    });
    idMap.set(ref.id, newRef.id);
  }

  const now = new Date().toISOString();
  const copy: CalqoProject = {
    ...remapProjectAssetIds(source, idMap),
    id: newProjectId,
    name: `${source.name} copy`,
    createdAt: now,
    updatedAt: now,
  };
  await storage.saveProject(copy);
  return copy.id;
}

/** The project is a tab of another window. Bring that window to the front, or
 * say so where the system does not allow it. */
function openElsewhere(projectId: string): void {
  windowLink.send({ type: 'show', projectId });
  if (!isTauri)
    useUiStore.getState().setToast(i18n.t('windows.elsewhere', { ns: 'editor' }));
}

/** Load a saved project into the workspace (or just focus it if already open). */
export async function openProject(id: string): Promise<void> {
  const inMemory = projectStore.getState().projects[id];
  if (inMemory) {
    workspaceStore.getState().openTab(id, true);
    return;
  }
  // A window that is just closing lets go in a moment.
  if (!(await claimProject(id, 400))) return openElsewhere(id);
  const project = await withProgress('open', () =>
    storage.getProject(id),
  ).catch((error: unknown) => {
    releaseProject(id);
    throw error;
  });
  if (!project) return releaseProject(id);
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(id, true);
  selectionStore.getState().setActiveArtboard(project.artboards[0]?.id ?? null);
  selectionStore.getState().clearSelection();
}

/** Whether a project has edits that have not yet been persisted. */
export function isProjectDirty(id: string): boolean {
  const state = projectStore.getState().saveState[id];
  return state === 'unsaved' || state === 'saving' || state === 'error';
}

/** Close a tab, but warn via a native dialog first when the project has unsaved
 * changes. Returns whether the project was closed. The confirmation text is
 * passed in so the caller owns localization. */
export async function requestCloseProject(
  id: string,
  prompt?: { title?: string; message: string },
): Promise<boolean> {
  if (prompt && isProjectDirty(id)) {
    const confirmed = await dialog.confirm(prompt);
    if (!confirmed) return false;
  }
  return closeProject(id);
}

/** Close a tab, flushing any pending save first so nothing is lost. */
export async function closeProject(id: string): Promise<boolean> {
  if (!(await saveProject(id))) return false;
  const disk = desktopFileStore.getState().files[id];
  if (disk?.path && disk.diskState !== 'saved') {
    const { saveNativeProjectFile } = await import('@/editor/export/calqoFile');
    if (!(await saveNativeProjectFile(id))) return false;
    if (desktopFileStore.getState().files[id]?.diskState !== 'saved')
      return false;
  }
  if (isProjectDirty(id)) return false;
  releaseProjectTab(id);
  return true;
}

/** Release only after local persistence and the disk-save decision are complete. */
export function releaseProjectTab(id: string): void {
  animationPlaybackStore.getState().stopAndReset();
  invalidateProjectClips(id);
  workspaceStore.getState().closeTab(id);
  projectStore.getState().removeProject(id);
  desktopFileStore.getState().clearFile(id);
  historyStore.getState().clear(id);
  // Once the closed canvas is gone, nothing should hold its photos.
  setTimeout(releaseUnusedPreviews, 400);
}

/** Permanently delete a project from storage and the workspace. */
export async function deleteProject(id: string): Promise<void> {
  if (!(await claimProject(id))) return openElsewhere(id);
  const pending = pendingSaves.get(id);
  if (pending) clearTimeout(pending);
  pendingSaves.delete(id);
  stopWaiting(id);
  await activeSaves.get(id);
  await storage.deleteProject(id);
  releaseProject(id);
  desktopFileStore.getState().clearFile(id);
  workspaceStore.getState().closeTab(id);
  projectStore.getState().removeProject(id);
  historyStore.getState().clear(id);
}

/** Flush all pending autosaves immediately (e.g. on page unload). */
export async function flushPendingSaves(): Promise<void> {
  const ids = new Set([
    ...pendingSaves.keys(),
    ...activeSaves.keys(),
    ...Object.keys(projectStore.getState().projects).filter(isProjectDirty),
  ]);
  await Promise.all([...ids].map((id) => saveProject(id)));
}

/** On startup, reopen the tabs that were open last session by loading their
 * documents from storage; silently drop any that no longer exist. The active
 * one comes first, so it can be used while the others load. */
export async function hydrateWorkspace(): Promise<void> {
  const { openTabIds, activeProjectId } = workspaceStore.getState();
  const order = [...openTabIds].sort(
    (a, b) => Number(b === activeProjectId) - Number(a === activeProjectId),
  );
  const missing = new Set<string>();
  for (const id of order) {
    try {
      // After a reload, the old page may still hold it for a moment.
      const mine = await claimProject(id, 1_500);
      const project = mine ? await storage.getProject(id) : null;
      if (!project) missing.add(id);
      // Closed while loading, or already open with newer edits.
      else if (
        workspaceStore.getState().openTabIds.includes(id) &&
        !projectStore.getState().projects[id]
      ) {
        projectStore.getState().upsertProject(project);
      }
    } catch (err) {
      missing.add(id);
      console.error(`[Calqo] failed to load project ${id}`, err);
    }
  }

  const current = workspaceStore.getState();
  if (missing.size) {
    const open = current.openTabIds.filter((id) => !missing.has(id));
    const active =
      current.activeProjectId && open.includes(current.activeProjectId)
        ? current.activeProjectId
        : (open[0] ?? null);
    current.hydrate({
      openTabIds: open,
      activeProjectId: active,
      modeByProject: current.modeByProject,
    });
    for (const id of missing) desktopFileStore.getState().clearFile(id);
  }
  workspaceStore.getState().setRestoring(false);
}

function baseLayer(name: string, x: number, y: number, w: number, h: number) {
  return {
    id: createId('layer'),
    name,
    x,
    y,
    w,
    h,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
  };
}

export function createTextLayer(
  project: CalqoProject,
  x: number,
  y: number,
): CalqoLayer {
  return {
    ...baseLayer('Text', x, y, 360, 96),
    type: 'text',
    text: { [project.activeContentLocale]: 'Double-click to edit' },
    style: {
      // Brand-profile workspace defaults seed the heading font (Brand Lite).
      fontFamily: useUiStore.getState().brandFontDefaults?.heading ?? 'Inter',
      fontSize: 48,
      fontWeight: 700,
      fontStyle: 'normal',
      textDecoration: 'none',
      color: '#111827',
      align: 'left',
      lineHeight: 1.1,
      letterSpacing: 0,
    },
  };
}

/** Place text copied from another app as one editable layer. */
export function addPastedText(
  projectId: string,
  artboardId: string,
  value: import('../clipboard/styledText').StyledText,
  point: { x: number; y: number },
): void {
  const project = projectStore.getState().projects[projectId];
  const board = project && getArtboard(project, artboardId);
  if (!project || !board) return;
  const layer = createTextLayer(project, point.x, point.y) as TextLayer;
  const locale = project.activeContentLocale;
  const lines = value.text.split('\n').length;
  layer.name = value.text.trim().split('\n')[0].slice(0, 40) || layer.name;
  layer.text = { [locale]: value.text };
  if (value.runs.length) layer.runs = { [locale]: value.runs };
  layer.style = {
    ...layer.style,
    // Long passages read as body text, short ones as a heading.
    fontSize: value.text.length > 120 || lines > 3 ? 28 : 48,
    fontWeight: value.base.fontWeight ?? 400,
    fontStyle: value.base.fontStyle ?? 'normal',
    textDecoration: value.base.textDecoration ?? 'none',
    ...(value.base.fontFamily ? { fontFamily: value.base.fontFamily } : {}),
    ...(value.base.color ? { color: value.base.color } : {}),
    ...(value.align ? { align: value.align } : {}),
  };
  layer.w = Math.min(
    Math.round(board.width * 0.7),
    Math.max(360, Math.round(board.width * 0.95 - point.x)),
  );
  const perLine = Math.max(1, layer.w / (layer.style.fontSize * 0.55));
  const rows = value.text
    .split('\n')
    .reduce(
      (sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)),
      0,
    );
  layer.h = Math.ceil(rows * layer.style.fontSize * layer.style.lineHeight);
  editProject(
    projectId,
    (draft) => void getArtboard(draft, artboardId)?.layers.push(layer),
    { undoable: true },
  );
  selectionStore.getState().selectOne(layer.id);
}

/** Build a new list layer with two starter rows seeded for the active locale. */
export function createListLayer(
  project: CalqoProject,
  x: number,
  y: number,
): CalqoLayer {
  const locale = project.activeContentLocale;
  const items: ListItem[] = [
    { id: createId('item'), text: { [locale]: 'Double-click to edit' } },
    { id: createId('item'), text: { [locale]: '' } },
  ];
  return {
    ...baseLayer('List', x, y, 360, 160),
    type: 'list',
    items,
    marker: { kind: 'bullet', color: '#111827' },
    markerGap: 8,
    style: {
      // Brand-profile workspace defaults seed the body font (Brand Lite).
      fontFamily: useUiStore.getState().brandFontDefaults?.body ?? 'Inter',
      fontSize: 36,
      fontWeight: 500,
      fontStyle: 'normal',
      textDecoration: 'none',
      color: '#111827',
      align: 'left',
      lineHeight: 1.25,
      letterSpacing: 0,
    },
  };
}

export interface ShapeStyleDefaults {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  brushOpacity?: number;
  brushDynamics?: number;
  brushSize?: number;
  brushStyle?: BrushStyle;
}

export { BRUSH_STYLE_IDS } from '@/lib/schema/brushes';

export type PolygonPreset = 'triangle' | 'diamond' | 'badge' | 'star';

/** Strokes whose width should default to a thicker, line-like weight. */
const LINE_LIKE = new Set<ShapeLayer['shape']>(['line', 'arrow', 'freehand']);

function shapeName(shape: ShapeLayer['shape']): string {
  if (shape === 'line') return 'Line';
  if (shape === 'arrow') return 'Arrow';
  if (shape === 'path') return 'Path';
  if (shape === 'freehand') return 'Drawing';
  if (shape === 'ellipse') return 'Ellipse';
  return 'Rectangle';
}

export function createShapeLayer(
  shape: ShapeLayer['shape'],
  x: number,
  y: number,
  w: number,
  h: number,
  defaults?: ShapeStyleDefaults,
): CalqoLayer {
  const fill = defaults?.fill ?? '#FFFFFF';
  const strokeColor = defaults?.stroke ?? '#007AFF';
  const baseWidth = defaults?.strokeWidth ?? 2;
  const strokeWidth = LINE_LIKE.has(shape) ? Math.max(baseWidth, 4) : baseWidth;
  const layer: ShapeLayer = {
    ...baseLayer(shapeName(shape), x, y, w, h),
    type: 'shape',
    shape,
    fill: { type: 'solid', color: LINE_LIKE.has(shape) ? 'transparent' : fill },
    stroke: {
      color: strokeColor,
      width: strokeWidth,
      ...(defaults?.strokeStyle && defaults.strokeStyle !== 'solid'
        ? { style: defaults.strokeStyle }
        : {}),
    },
    cornerRadius: shape === 'rect' ? 18 : undefined,
    ...(shape === 'path' ? { pathSegments: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } : {}),
  };
  if (shape === 'line' || shape === 'arrow') {
    layer.h = Math.max(1, h);
    layer.points = [0, 0, Math.max(1, w), Math.max(1, h)];
  }
  if (shape === 'arrow') {
    layer.arrow = { start: false, end: true, pointerLength: 16, pointerWidth: 16 };
  }
  return layer;
}

/** Build an arrow layer between two artboard points (drag interaction). */
export function createArrowLayer(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  defaults?: ShapeStyleDefaults,
): CalqoLayer {
  const layer = createShapeLayer('arrow', x1, y1, Math.max(1, Math.abs(x2 - x1)), Math.max(1, Math.abs(y2 - y1)), defaults);
  if (layer.type === 'shape') {
    layer.points = [0, 0, x2 - x1, y2 - y1];
  }
  return layer;
}

/** Build a freehand stroke from a flat list of absolute artboard points,
 * normalised to a layer box (brush / hand-drawing tool). `pressures` carries
 * one 0–1 force sample per point pair when the input device reported real
 * pressure (Apple Pencil / stylus); it becomes per-point widths. */
export function createFreehandLayer(
  absolutePoints: number[],
  defaults?: ShapeStyleDefaults,
  pressures?: number[],
): CalqoLayer | null {
  if (absolutePoints.length < 4) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < absolutePoints.length; i += 2) {
    minX = Math.min(minX, absolutePoints[i]);
    maxX = Math.max(maxX, absolutePoints[i]);
    minY = Math.min(minY, absolutePoints[i + 1]);
    maxY = Math.max(maxY, absolutePoints[i + 1]);
  }
  const relative = absolutePoints.map((value, i) =>
    i % 2 === 0 ? value - minX : value - minY,
  );
  const layer = createShapeLayer(
    'freehand',
    minX,
    minY,
    Math.max(1, maxX - minX),
    Math.max(1, maxY - minY),
    defaults,
  );
  if (layer.type === 'shape') {
    const style = defaults?.brushStyle ?? 'smooth';
    const brush = BRUSH_STYLES[style];
    // Broad tools (highlighter) scale up from the nominal brush size at
    // creation only — restyling an existing stroke never compounds the scale.
    const baseWidth = (defaults?.brushSize ?? 6) * (brush.widthScale ?? 1);
    layer.points = relative;
    layer.fill = { type: 'solid', color: 'transparent' };
    Object.assign(
      layer,
      brushStyleLayerPatch(style, {
        color: defaults?.stroke ?? '#111827',
        width: baseWidth,
      }),
    );
    if (layer.blendMode === 'normal') delete layer.blendMode;
    layer.opacity = (brush.opacity * (defaults?.brushOpacity ?? 100)) / 100;
    const widths = brushWidths(
      style,
      relative,
      baseWidth,
      pressures,
      defaults?.brushDynamics,
    );
    if (widths) layer.pointWidths = widths;
  }
  return layer;
}

export function brushWidths(
  style: BrushStyle,
  points: number[],
  baseWidth: number,
  pressures?: number[],
  dynamics = 100,
) {
  const brush = BRUSH_STYLES[style];
  const pairs = points.length / 2;
  let widths: number[] | null = null;
  if (pressures && pressures.length > 0) {
    // Align the trace to the point pairs: capture can be a sample ahead or
    // behind the pointer positions, so truncate or pad with the last value.
    const trace = pressures.slice(0, pairs);
    while (trace.length < pairs) trace.push(trace[trace.length - 1]);
    widths = pressuresToWidths(trace, baseWidth);
  }
  if (brush.profile) {
    widths = brushProfileWidths(
      brush.profile,
      points,
      widths ?? new Array<number>(pairs).fill(baseWidth),
    );
  }
  // A dashed stroke must stay a stroked line — a filled ribbon cannot dash —
  // so it keeps its constant width even under stylus pressure.
  if (brush.style === 'dashed' || !widths) return undefined;
  return widths.map((w) => baseWidth + ((w - baseWidth) * dynamics) / 100);
}

/** Freehand feel per brush style: smoothing, line cap, opacity, blend, dashing,
 * an optional expressive stroke look (Phase R), plus the traits that give each
 * brush its own body on the canvas — a width `profile` (rendered as a
 * variable-width ribbon via `pointWidths`) and a `widthScale` for tools that
 * are physically broader than a pen at the same nominal size. */
export const BRUSH_STYLES: Record<
  BrushStyle,
  {
    tension: number;
    cap: 'round' | 'square';
    opacity: number;
    blendMode?: 'multiply';
    style?: 'dashed';
    look?: StrokeLook;
    profile?: BrushProfile;
    widthScale?: number;
  }
> = {
  // Clean, even ink — the neutral baseline the others depart from.
  smooth: { tension: 0.4, cap: 'round', opacity: 1 },
  // Chisel-nib marker: broad on one diagonal, thin on the other (calligraphy).
  marker: { tension: 0.18, cap: 'square', opacity: 1, profile: 'chisel' },
  // Ink pen: strokes ease in from and out to a fine point.
  'felt-tip': { tension: 0.25, cap: 'round', opacity: 1, profile: 'taper' },
  // Broad translucent band that darkens what it crosses.
  highlighter: { tension: 0, cap: 'square', opacity: 0.4, blendMode: 'multiply', widthScale: 1.6 },
  'marker-underline': { tension: 0, cap: 'square', opacity: 0.85, blendMode: 'multiply', widthScale: 1.25 },
  // Tapered luminous stroke with a soft halo.
  'glow-pen': { tension: 0.4, cap: 'round', opacity: 1, look: 'glow', profile: 'taper' },
  // Dusty chalk: soft, semi-opaque, crumbly-edged, multiplies into the page.
  chalk: { tension: 0.3, cap: 'round', opacity: 0.55, blendMode: 'multiply', profile: 'grain' },
  // Waxy crayon: gently irregular body doubled by the sketch look's ghost.
  crayon: { tension: 0.3, cap: 'round', opacity: 0.85, look: 'sketch', profile: 'grain-soft' },
  pencil: { tension: 0.2, cap: 'round', opacity: 0.72, profile: 'grain-soft', widthScale: 0.42 },
  wash: { tension: 0.4, cap: 'round', opacity: 0.24, profile: 'petal', widthScale: 2.4, blendMode: 'multiply' },
  quill: { tension: 0.3, cap: 'round', opacity: 1, profile: 'reverse' },
  flick: { tension: 0.3, cap: 'round', opacity: 1, profile: 'flick' },
  petal: { tension: 0.3, cap: 'round', opacity: 1, profile: 'petal', widthScale: 1.7 },
  ripple: { tension: 0.3, cap: 'round', opacity: 1, profile: 'ripple' },
  beads: { tension: 0.3, cap: 'round', opacity: 1, profile: 'beads', widthScale: 1.5 },
  dry: { tension: 0.1, cap: 'square', opacity: 0.8, profile: 'dry', widthScale: 1.35 },
  flat: { tension: 0, cap: 'square', opacity: 1, widthScale: 1.8 },
  dashed: { tension: 0.4, cap: 'round', opacity: 1, style: 'dashed' },
};

export function brushStyleLayerPatch(
  brushStyle: BrushStyle,
  base?: StrokeStyle,
  /** Pass the layer's stroke geometry to also recompute `pointWidths` for the
   * new style's width profile (or clear it when the style has none). Original
   * pressure data is not kept on the layer, so the profile rides a constant
   * base width. */
  geometry?: { points?: number[] },
): Pick<ShapeLayer, 'brushStyle' | 'tension' | 'opacity'> & {
  stroke: StrokeStyle;
  blendMode: NonNullable<ShapeLayer['blendMode']>;
  pointWidths?: number[] | null;
} {
  const brush = BRUSH_STYLES[brushStyle];
  const color = base?.color ?? '#111827';
  const width = base?.width ?? 6;
  const patch: ReturnType<typeof brushStyleLayerPatch> = {
    brushStyle,
    tension: brush.tension,
    opacity: brush.opacity,
    blendMode: brush.blendMode ?? 'normal',
    stroke: {
      color,
      width,
      cap: brush.cap,
      ...(brush.style ? { style: brush.style } : {}),
      ...(brush.look ? { look: brush.look, altColor: color, intensity: 0.7 } : {}),
    },
  };
  if (geometry) {
    const points = geometry.points ?? [];
    const pairs = Math.floor(points.length / 2);
    patch.pointWidths =
      brush.profile && pairs >= 2
        ? brushProfileWidths(brush.profile, points, new Array<number>(pairs).fill(width))
        : null;
  }
  return patch;
}

/** Build a closed custom polygon from absolute artboard points (pen tool). */
export function createCustomPolygonLayer(
  absolutePoints: number[],
  defaults?: ShapeStyleDefaults,
): CalqoLayer | null {
  if (absolutePoints.length < 6) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < absolutePoints.length; i += 2) {
    minX = Math.min(minX, absolutePoints[i]);
    maxX = Math.max(maxX, absolutePoints[i]);
    minY = Math.min(minY, absolutePoints[i + 1]);
    maxY = Math.max(maxY, absolutePoints[i + 1]);
  }
  const relative = absolutePoints.map((value, i) =>
    i % 2 === 0 ? value - minX : value - minY,
  );
  const layer = createShapeLayer(
    'polygon',
    minX,
    minY,
    Math.max(1, maxX - minX),
    Math.max(1, maxY - minY),
    defaults,
  );
  if (layer.type === 'shape') {
    layer.name = 'Polygon';
    layer.points = relative;
  }
  return layer;
}

export function polygonPoints(preset: PolygonPreset, w: number, h: number): number[] {
  if (preset === 'triangle') return [w / 2, 0, w, h, 0, h];
  if (preset === 'diamond') return [w / 2, 0, w, h / 2, w / 2, h, 0, h / 2];
  if (preset === 'badge') {
    const cutX = w * 0.18;
    return [
      cutX, 0,
      w - cutX, 0,
      w, h / 2,
      w - cutX, h,
      cutX, h,
      0, h / 2,
    ];
  }
  return parametricPolygonPoints(presetPolygonSpec('star')!, w, h);
}

/** Parametric spec behind a polygon preset, so its sides / star depth stay
 * editable. The badge is a custom outline and has none. */
export function presetPolygonSpec(
  preset: PolygonPreset,
): PolygonSpec | undefined {
  if (preset === 'triangle') return { kind: 'polygon', sides: 3 };
  if (preset === 'diamond') return { kind: 'polygon', sides: 4 };
  if (preset === 'star')
    return { kind: 'star', sides: 5, innerRatio: DEFAULT_STAR_INNER };
  return undefined;
}

function polygonName(preset: PolygonPreset): string {
  if (preset === 'badge') return 'Badge';
  return preset.charAt(0).toUpperCase() + preset.slice(1);
}

export function createPolygonShapeLayer(
  preset: PolygonPreset,
  x: number,
  y: number,
  w: number,
  h: number,
  defaults?: ShapeStyleDefaults,
): CalqoLayer {
  const layer = createShapeLayer('polygon', x, y, w, h, defaults);
  if (layer.type === 'shape') {
    layer.name = polygonName(preset);
    layer.points = polygonPoints(preset, w, h);
    const spec = presetPolygonSpec(preset);
    if (spec) layer.polygon = spec;
  }
  return layer;
}

export function createAssetLayer(
  asset: CalqoAssetRef,
  x: number,
  y: number,
  color?: string,
): CalqoLayer {
  const w = asset.width ?? 360;
  const h = asset.height ?? 240;
  if (asset.kind === 'svg') {
    return {
      ...baseLayer(asset.name, x, y, w, h),
      type: 'svg',
      assetId: asset.id,
      ...(color ? { color } : {}),
    };
  }
  return {
    ...baseLayer(asset.name, x, y, w, h),
    type: 'image',
    assetId: asset.id,
    fit: 'cover',
    ...(asset.focalPoint ? { focalPoint: asset.focalPoint } : {}),
  };
}

/** Place one generated picture, centered and filling as much of the artboard as
 * its shape allows. Names stay generic: a prompt may be private, and projects
 * are shared (roadmap-1.0 B10). */
export async function addGeneratedImage(
  projectId: string,
  artboardId: string,
  image: import('../ai/imaging/apiImage').ApiImage,
  shape: { width: number; height: number },
  name: string,
): Promise<string> {
  const current = () => {
    const project = projectStore.getState().projects[projectId];
    const artboard = project?.artboards.find((ab) => ab.id === artboardId);
    if (!project || !artboard)
      throw new Error('The target artboard is no longer open.');
    return { project, artboard };
  };
  if (current().project.assets.length >= DOCUMENT_LIMITS.assets)
    throw new Error('Project limit');
  if (image.blob.size > DOCUMENT_LIMITS.assetBytes)
    throw new Error('Image too large');
  const asset = await assetStorage.saveAsset(projectId, image.blob, {
    name: `${name}.${image.blob.type.split('/')[1]}`,
    mimeType: image.blob.type,
    kind: 'raster',
    width: image.width,
    height: image.height,
  });
  try {
    const { project, artboard } = current();
    const scale = Math.min(
      artboard.width / shape.width,
      artboard.height / shape.height,
    );
    const w = Math.round(shape.width * scale),
      h = Math.round(shape.height * scale);
    const layer = createAssetLayer(asset, 0, 0) as ImageLayer;
    Object.assign(layer, {
      name,
      x: Math.round((artboard.width - w) / 2),
      y: Math.round((artboard.height - h) / 2),
      w,
      h,
      fit: 'cover',
    });
    if (
      documentBudgetError({
        ...project,
        assets: [...project.assets, asset],
        artboards: project.artboards.map((ab) =>
          ab === artboard ? { ...ab, layers: [...ab.layers, layer] } : ab,
        ),
      })
    )
      throw new Error('Project limit');
    editProject(
      projectId,
      (draft) => {
        draft.assets.push(asset);
        getArtboard(draft, artboardId)!.layers.push(layer);
      },
      { undoable: true },
    );
    if (activeArtboardId(project) === artboardId)
      selectionStore.getState().selectOne(layer.id);
    return layer.id;
  } catch (error) {
    await assetStorage.deleteAsset(asset.id);
    throw error;
  }
}

export function addImportedAssetLayer(
  projectId: string,
  asset: CalqoAssetRef,
  x: number,
  y: number,
  color?: string,
): void {
  const layer = createAssetLayer(asset, x, y, color);
  editProject(
    projectId,
    (draft) => {
      if (!draft.assets.some((existing) => existing.id === asset.id)) {
        draft.assets.push(asset);
      }
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      artboard?.layers.push(layer);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(layer.id);
}

/** Add a converted design and its saved pictures, as one undoable edit. */
export function placeDesign(
  projectId: string,
  artboardId: string,
  layer: CalqoLayer,
  assets: CalqoAssetRef[],
): void {
  editProject(
    projectId,
    (draft) => {
      draft.assets.push(...assets);
      getArtboard(draft, artboardId)?.layers.push(layer);
    },
    { undoable: true },
  );
  if (activeArtboardId(projectStore.getState().projects[projectId]) === artboardId)
    selectionStore.getState().selectOne(layer.id);
}

/** Take over a project that an import has prepared from this one, as one
 * undoable edit. Only what differs is replaced. */
export function applyDesign(
  projectId: string,
  next: CalqoProject,
  select?: { artboardId: string; layerId: string },
): void {
  const now = projectStore.getState().projects[projectId];
  if (!now) return;
  const differs = (a: unknown, b: unknown) =>
    JSON.stringify(a) !== JSON.stringify(b);
  const boards = new Map(next.artboards.map((board) => [board.id, board]));
  editProject(
    projectId,
    (draft) => {
      const known = new Set(draft.assets.map((asset) => asset.id));
      draft.assets.push(...next.assets.filter(({ id }) => !known.has(id)));
      for (const key of [
        'variables',
        'typographyStyles',
        'components',
      ] as const)
        if (differs(now[key], next[key]))
          Object.assign(draft, { [key]: next[key] });
      draft.artboards.forEach((board, i) => {
        const found = boards.get(board.id);
        if (found && differs(now.artboards[i], found))
          draft.artboards[i] = found;
      });
    },
    { undoable: true },
  );
  if (select && activeArtboardId(projectStore.getState().projects[projectId]) === select.artboardId)
    selectionStore.getState().selectOne(select.layerId);
}

/** Import one SVG into a specific artboard, as one undoable edit. */
export async function importSvgFile(
  projectId: string,
  artboardId: string,
  file: File,
  options: {
    point?: { x: number; y: number };
    maxSingleSvgEdge?: number;
    editablePaths?: boolean;
  } = {},
): Promise<void> {
  const { frame, parts } = await prepareSvgImport(file, file.name);
  const project = projectStore.getState().projects[projectId];
  if (!project?.artboards.some((artboard) => artboard.id === artboardId))
    throw new Error('The target artboard is no longer open.');

  const assets: CalqoAssetRef[] = [];
  let layerIds: string[];

  try {
    const current = projectStore.getState().projects[projectId];
    const artboard = current && getArtboard(current, artboardId);
    if (!artboard) throw new Error('The target artboard is no longer open.');

    const maxEdge =
      parts.length === 1 && !parts[0].imageSize
        ? (options.maxSingleSvgEdge ?? Infinity)
        : Infinity;
    const scale = Math.min(
      1,
      artboard.width / frame.width,
      artboard.height / frame.height,
      maxEdge / Math.max(frame.width, frame.height),
    );
    const maxX = artboard.width - frame.width * scale;
    const maxY = artboard.height - frame.height * scale;
    const x = Math.max(0, Math.min(options.point?.x ?? maxX / 2, maxX));
    const y = Math.max(0, Math.min(options.point?.y ?? maxY / 2, maxY));
    const layers: CalqoLayer[] = [];
    const promote =
      options.editablePaths !== false &&
      parts.some((p) => !p.imageSize)
        ? (await import('../paths/svgPaths')).editableSvg
        : null;
    for (const part of parts) {
      if (promote && !part.imageSize) {
        const paths = promote(
          await part.blob.text(),
          part.name,
          x + part.frame.x * scale,
          y + part.frame.y * scale,
          scale,
        );
        if (paths) {
          for (const path of paths)
            layers.push({ ...path, visible: !part.hidden });
          continue;
        }
      }
      if (current.assets.length + assets.length >= DOCUMENT_LIMITS.assets)
        throw Error('SVG would exceed the project asset limit.');
      const { width, height } = part.imageSize ?? part.frame;
      const asset = await assetStorage.saveAsset(projectId, part.blob, {
        kind: part.imageSize ? 'raster' : 'svg',
        mimeType: part.blob.type,
        name: part.name,
        width,
        height,
      });
      assets.push(asset);
      const layer = createAssetLayer(
        asset,
        x + part.frame.x * scale,
        y + part.frame.y * scale,
      );
      layer.w = part.frame.width * scale;
      layer.h = part.frame.height * scale;
      layer.visible = !part.hidden;
      if (layer.type === 'image' && part.fit) layer.fit = part.fit;
      layers.push(layer);
    }
    const latest = projectStore.getState().projects[projectId];
    if (!latest || !getArtboard(latest, artboardId))
      throw Error('The target artboard is no longer open.');
    const budgetError = documentBudgetError({
      ...latest,
      assets: [...latest.assets, ...assets],
      artboards: latest.artboards.map((candidate) =>
        candidate.id === artboardId
          ? { ...candidate, layers: [...candidate.layers, ...layers] }
          : candidate,
      ),
    });
    if (budgetError) throw new Error(budgetError);
    layerIds = layers.filter((layer) => layer.visible).map((layer) => layer.id);
    editProject(
      projectId,
      (draft) => {
        draft.assets.push(...assets);
        getArtboard(draft, artboardId)?.layers.push(...layers);
      },
      { undoable: true },
    );
  } catch (error) {
    await Promise.allSettled(
      assets.map((asset) => assetStorage.deleteAsset(asset.id)),
    );
    throw error;
  }
  if (
    workspaceStore.getState().activeProjectId === projectId &&
    activeArtboardId(projectStore.getState().projects[projectId]) === artboardId
  ) {
    selectionStore.getState().setSelection(layerIds);
  }
}

export function replaceLayerAsset(
  projectId: string,
  layerId: string,
  asset: CalqoAssetRef,
): void {
  editProject(
    projectId,
    (draft) => {
      if (!draft.assets.some((existing) => existing.id === asset.id)) {
        draft.assets.push(asset);
      }
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type === 'image' && asset.kind === 'raster') {
          layer.assetId = asset.id;
          // Preserve the layer's box, fit, mask, focal point, and filters so a
          // swap is non-destructive. The pixel-space crop is image-specific, so
          // drop it — the fit/focal cover crop recomputes for the new image.
          delete layer.crop;
          clearImageEditState(layer);
        }
        if (layer.type === 'svg' && asset.kind === 'svg') {
          layer.assetId = asset.id;
          delete layer.qr;
        }
      });
    },
    { undoable: true },
  );
}

/** Replace the lettering of one SVG layer, keeping its layout and leaving
 * other layers that reference the same asset independent. */
export async function editSvgLayerText(
  projectId: string,
  artboardId: string,
  layerId: string,
  assetId: string,
  values: readonly string[],
): Promise<void> {
  const getTarget = () => {
    const project = projectStore.getState().projects[projectId];
    const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
    const layer = findLayerInArtboard(artboard, layerId);
    if (!project || layer?.type !== 'svg' || layer.locked || layer.assetId !== assetId) {
      throw new Error('The SVG layer changed while editing.');
    }
    return project;
  };
  const project = getTarget();
  const source = project.assets.find((asset) => asset.id === assetId && asset.kind === 'svg');
  const blob = source && await assetStorage.getAssetBlob(assetId);
  if (!source || !blob) throw new Error('The original SVG is unavailable.');
  const markup = await blob.text();
  const updated = replaceSvgText(markup, values);
  if (updated === null) throw new Error('The SVG text could not be updated.');
  if (updated === markup) return;

  getTarget();
  const replacement = await assetStorage.saveAsset(
    projectId,
    new Blob([updated], { type: SVG_MIME }),
    {
      kind: 'svg',
      mimeType: SVG_MIME,
      name: source.name,
      width: source.width,
      height: source.height,
    },
  );
  try {
    const current = getTarget();
    const shared = (collectAssetUsage(current).get(assetId)?.length ?? 0) > 1;
    if (shared && current.assets.length >= DOCUMENT_LIMITS.assets) {
      throw new Error('The project has reached its asset limit.');
    }
    editProject(projectId, (draft) => {
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers, layerId, (layer) => {
        if (layer.type !== 'svg') return;
        layer.assetId = replacement.id;
        delete layer.qr;
      });
      // Older asset blobs remain available to undo, like other asset swaps.
      if (!shared) draft.assets = draft.assets.filter((asset) => asset.id !== assetId);
      draft.assets.push(replacement);
    }, { undoable: true });
  } catch (error) {
    await assetStorage.deleteAsset(replacement.id).catch(() => undefined);
    throw error;
  }
}

/**
 * Remove every layer that renders a given asset (image/svg layers and shapes
 * with an image fill), reset image backgrounds and asset list markers that
 * reference it, and drop the manifest entry — one undoable step. Used by the
 * repair-assets flow when the user chooses deletion over relinking.
 */
export function removeLayersForAsset(projectId: string, assetId: string): void {
  editProject(
    projectId,
    (draft) => {
      const rendersAsset = (layer: CalqoLayer): boolean => {
        if ((layer.type === 'image' || layer.type === 'svg') && layer.assetId === assetId) {
          return true;
        }
        return (
          layer.type === 'shape' &&
          layer.fill.type === 'image' &&
          layer.fill.assetId === assetId
        );
      };
      const prune = (layers: CalqoLayer[]): CalqoLayer[] =>
        layers
          .filter((layer) => !rendersAsset(layer))
          .map((layer) => {
            if (isGroupLayer(layer)) layer.children = prune(layer.children);
            if (layer.type === 'image' && layer.filters?.lut?.assetId === assetId) {
              delete layer.filters.lut;
            }
            // Keep the words: a missing text fill falls back to the text colour.
            if (
              layer.type === 'text' &&
              layer.textEffects?.fill?.type === 'image' &&
              layer.textEffects.fill.assetId === assetId
            ) {
              delete layer.textEffects.fill;
            }
            if (layer.layerMask?.kind === 'brush' && layer.layerMask.subject?.assetId === assetId) {
              delete layer.layerMask;
            }
            if (layer.type === 'image' && layer.rasterEdits?.some(edit =>
              edit.source.assetId === assetId ||
              (edit.kind === 'cutout' && (edit.params.subject.assetId === assetId || edit.result.assetId === assetId)) ||
              ('patch' in edit.params && edit.params.patch.assetId === assetId)
            )) {
              // Keep the baked image when the user explicitly removes its missing inputs.
              delete layer.rasterEdits;
            }
            // List markers keep their rows; fall back to a plain bullet.
            if (
              layer.type === 'list' &&
              layer.marker.kind === 'asset' &&
              layer.marker.assetId === assetId
            ) {
              layer.marker = { ...layer.marker, kind: 'bullet', assetId: undefined };
            }
            return layer;
          });
      for (const campaign of draft.campaigns ?? [])
        for (const record of campaign.records)
          for (const [column, image] of Object.entries(record.images ?? {}))
            if (image.assetId === assetId) delete record.images![column];
      draft.artboards.forEach((artboard) => {
        artboard.layers = prune(artboard.layers as CalqoLayer[]);
        if (
          artboard.background.type === 'image' &&
          artboard.background.assetId === assetId
        ) {
          artboard.background = { type: 'solid', color: '#FFFFFF' };
        }
      });
      draft.assets = draft.assets.filter((ref) => ref.id !== assetId);
    },
    { undoable: true },
  );
  selectionStore.getState().clearSelection();
}

export async function applyImageBackgroundRemovalPasses(
  projectId: string,
  layerId: string,
  passes: ImageBackgroundRemovalPass[],
): Promise<void> {
  const project = projectStore.getState().projects[projectId];
  if (!project) return;
  const artboardId = activeArtboardId(project);
  const artboard = project.artboards.find((candidate) => candidate.id === artboardId);
  const layer = findLayer(artboard?.layers ?? [], layerId);
  if (!layer || layer.type !== 'image') return;

  if (layer.rasterEdits?.length) throw Error('Reset raster edits before colour removal');
  const { sourceAssetId } = readImageEditState(layer);
  const sourceBlob = await assetStorage.getAssetBlob(sourceAssetId);
  if (!sourceBlob) throw new Error('Original image asset is missing.');
  const processed = await removeBackgroundFromBlob(sourceBlob, passes);
  const result = await assetStorage.saveAsset(projectId, processed.blob, {
    name: `${layer.name} transparent.png`,
    mimeType: 'image/png',
    kind: 'raster',
    width: processed.width,
    height: processed.height,
  });

  editProject(
    projectId,
    (draft) => {
      if (!draft.assets.some((existing) => existing.id === result.id)) {
        draft.assets.push(result);
      }
      const targetArtboardId = activeArtboardId(draft as CalqoProject);
      if (!targetArtboardId) return;
      const target = getArtboard(draft, targetArtboardId);
      if (!target) return;
      updateLayer(target.layers as CalqoLayer[], layerId, (candidate) => {
        if (candidate.type !== 'image') return;
        writeImageEditState(candidate, {
          sourceAssetId,
          resultAssetId: result.id,
          ops: colorKeyOpsFromPasses(passes),
        });
      });
    },
    { undoable: true },
  );
}

export function resetImageBackgroundRemoval(projectId: string, layerId: string) {
  resetImageEdits(projectId, layerId);
}

export function resetImageEdits(
  projectId: string,
  layerId: string,
): void {
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type !== 'image') return;
        if (layer.locked) return;
        const discarded = new Set<string>();
        if (layer.rasterEdits?.some((edit) => edit.kind !== 'cutout')) {
          discarded.add(layer.assetId);
          for (const edit of layer.rasterEdits) {
            if ('patch' in edit.params)
              discarded.add(edit.params.patch.assetId);
          }
        }
        resetImageEditState(layer);
        if (discarded.size) {
          const used = collectAssetUsage(draft);
          draft.assets = draft.assets.filter(
            (ref) => !discarded.has(ref.id) || used.has(ref.id),
          );
        }
      });
    },
    { undoable: true },
  );
}

export function addLayerToActiveArtboard(projectId: string, layer: CalqoLayer): void {
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      artboard?.layers.push(layer);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(layer.id);
}

export function updateLayerInActiveArtboard(
  projectId: string,
  layerId: string,
  patch: LayerPatch,
  options: EditOptions = { undoable: true },
): void {
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        applyLayerPatch(layer, patch);
      });
    },
    options,
  );
}

/** Apply one patch to several layers in a single undoable step. Each layer only
 * takes the fields compatible with its type (applyLayerPatch is type-guarded),
 * so a mixed selection stays safe — incompatible fields are ignored. Used for
 * multi-selection bulk edits in the inspector (plan Phase J). */
export function updateLayersInActiveArtboard(
  projectId: string,
  layerIds: string[],
  patch: LayerPatch,
  options: EditOptions = { undoable: true },
): void {
  if (layerIds.length === 0) return;
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      layerIds.forEach((layerId) => {
        updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
          applyLayerPatch(layer, patch);
        });
      });
    },
    options,
  );
}

// ---------------------------------------------------------------------------
// Animation commands (AN-1.3). Preset-authored animation is validated before it
// is committed, so an invalid window/slot/kind never enters the document — the
// same guarantee `safeImportProject` gives AI-authored animation (§4.4). All
// edits route through `editProject` for undo/redo like every other mutation.
// ---------------------------------------------------------------------------

/** Result of an animation command: success, or a structured reason to surface
 * (localized at the UI boundary). */
export type AnimationCommandResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | AnimationValidationCode
        | 'no-layer'
        | 'no-artboard'
        | Extract<TrackEdit, { ok: false }>['reason'];
    };

function activeArtboard(project: CalqoProject, artboardId?: string): CalqoArtboard | undefined {
  const id = artboardId ?? activeArtboardId(project);
  return id ? project.artboards.find((ab) => ab.id === id) : undefined;
}

function sceneDurationOf(artboard: CalqoArtboard): number {
  return artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
}

/** A preset-mode animation for a layer, or a fresh empty one. Custom animation
 * is replaced by preset authoring (the two are a strict either/or, §4.1). */
function presetAnimationOf(
  layer: CalqoLayer,
): Extract<LayerAnimation, { mode: 'preset' }> {
  if (layer.animation?.mode === 'preset') return { ...layer.animation };
  return { mode: 'preset', ...copyPaint(layer.animation) };
}

/**
 * Set, replace, or clear (`instance === null`) one preset slot on a layer.
 * Validates the resulting block against the scene before committing; on failure
 * nothing is written and the reason is returned.
 */
export function setLayerPreset(
  projectId: string,
  layerId: string,
  slot: PresetSlot,
  instance: PresetInstance | null,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };

  const candidate = presetAnimationOf(layer);
  if (instance) candidate[slot] = instance;
  else delete candidate[slot];

  const empty = isEmptyAnimation(candidate);
  if (!empty) {
    const validation = validatePresetAnimation(
      candidate,
      layer.type as PresetLayerKind,
      sceneDurationOf(artboard),
    );
    if (!validation.ok) {
      return { ok: false, code: validation.code };
    }
  }

  editProject(
    projectId,
    (draft) => {
      const ab = getArtboard(draft, artboard.id);
      if (!ab) return;
      updateLayer(ab.layers as CalqoLayer[], layerId, (target) => {
        if (empty) delete target.animation;
        else target.animation = candidate;
      });
    },
    options,
  );
  return { ok: true };
}

/** Merge parameter changes into an existing preset slot (duration/delay/
 * direction/distance/easing). Used by the inspector's sliders; pass a coalescing
 * `options` for pointer-driven gestures so they form one undo step. */
export function updateLayerPresetParams(
  projectId: string,
  layerId: string,
  slot: PresetSlot,
  patch: Partial<PresetInstance>,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  if (layer.animation?.mode !== 'preset') return { ok: false, code: 'no-layer' };
  const current = layer.animation[slot];
  if (!current) return { ok: false, code: 'no-layer' };

  return setLayerPreset(
    projectId,
    layerId,
    slot,
    { ...current, ...patch },
    options,
  );
}

function stripMotion(layer: CalqoLayer) {
  delete layer.animation;
  if (layer.space?.surface) {
    delete layer.space.surface;
    delete layer.space.strength;
    if (!Object.keys(layer.space).length) delete layer.space;
  }
}

/** Remove all animation from a layer. */
export function clearLayerAnimation(
  projectId: string,
  layerId: string,
  options: EditOptions = { undoable: true },
): void {
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        stripMotion(layer);
      });
    },
    options,
  );
}

/** Start Calqo's compact keyframe authoring format. This explicitly replaces a
 * preset animation because `LayerAnimation` keeps preset and custom authoring
 * as mutually exclusive modes. */
export function createLayerMotion(
  projectId: string,
  layerId: string,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  const animation = {
    ...createEditableMotion(sceneDurationOf(artboard)),
    ...copyPaint(layer.animation),
  };

  editProject(
    projectId,
    (draft) => {
      const ab = getArtboard(draft, artboard.id);
      if (!ab) return;
      updateLayer(ab.layers as CalqoLayer[], layerId, (target) => {
        target.animation = animation;
      });
    },
    options,
  );
  return { ok: true };
}

function clampMotionPose(pose: MotionPose): MotionPose {
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, Number.isFinite(value) ? value : 0));
  return {
    dx: clamp(pose.dx, -ANIM_CAPS.offset, ANIM_CAPS.offset),
    dy: clamp(pose.dy, -ANIM_CAPS.offset, ANIM_CAPS.offset),
    scaleX: clamp(Math.abs(pose.scaleX), 0.0001, ANIM_CAPS.scale),
    scaleY: clamp(Math.abs(pose.scaleY), 0.0001, ANIM_CAPS.scale),
    rotation: clamp(pose.rotation, -ANIM_CAPS.rotation, ANIM_CAPS.rotation),
    opacity: clamp(pose.opacity, 0, 1),
  };
}

/** Insert or update the selected layer's transform pose at the playhead. */
export function setLayerMotionKeyframe(
  projectId: string,
  layerId: string,
  timeMs: number,
  pose: MotionPose,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  const duration = sceneDurationOf(artboard);
  const animation = upsertMotionKeyframe(
    layer.animation,
    duration,
    timeMs,
    clampMotionPose(pose),
  );

  editProject(
    projectId,
    (draft) => {
      const ab = getArtboard(draft, artboard.id);
      if (!ab) return;
      updateLayer(ab.layers as CalqoLayer[], layerId, (target) => {
        target.animation = animation;
      });
    },
    options,
  );
  return { ok: true };
}

/** Add a pose without changing the visible result by sampling the current
 * interpolation at the requested playhead time. */
export function addLayerMotionKeyframe(
  projectId: string,
  layerId: string,
  timeMs: number,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  const duration = sceneDurationOf(artboard);
  return setLayerMotionKeyframe(
    projectId,
    layerId,
    timeMs,
    motionPoseAt(layer.animation, duration, timeMs),
    options,
  );
}

/** Delete the pose at the playhead. The two endpoint poses are the minimum
 * valid motion, so deletion is a no-op once only two remain. */
export function deleteLayerMotionKeyframe(
  projectId: string,
  layerId: string,
  timeMs: number,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  const animation = removeMotionKeyframe(
    layer.animation,
    sceneDurationOf(artboard),
    timeMs,
  );
  if (!animation) return { ok: true };

  editProject(
    projectId,
    (draft) => {
      const ab = getArtboard(draft, artboard.id);
      if (!ab) return;
      updateLayer(ab.layers as CalqoLayer[], layerId, (target) => {
        target.animation = animation;
      });
    },
    options,
  );
  return { ok: true };
}

/** Validate one candidate animation against its layer and scene. */
function validateLayerAnimation(
  layer: CalqoLayer,
  animation: LayerAnimation,
  sceneDuration: number,
): AnimationCommandResult {
  if (animation.mode === 'preset') {
    const validation = validatePresetAnimation(
      animation,
      layer.type as PresetLayerKind,
      sceneDuration,
    );
    return validation.ok ? { ok: true } : { ok: false, code: validation.code };
  }
  if (!layerAnimationSchema.safeParse(animation).success) {
    return { ok: false, code: 'invalid' };
  }
  const fits = animation.windows.every(
    (window) => window.start + window.duration <= sceneDuration + 1e-6,
  );
  return fits ? { ok: true } : { ok: false, code: 'window-exceeds-scene' };
}

/**
 * Replace the animation of several layers at once (timeline drags, stagger,
 * pasted motion, saved presets). Every candidate is validated first; if any
 * fails nothing is written. One call is one undo step however many layers it
 * touches. `null` removes a layer's animation.
 */
export function applyLayerAnimations(
  projectId: string,
  animations: ReadonlyMap<string, LayerAnimation | null>,
  options: EditOptions & { artboardId?: string } = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project, options.artboardId);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  if (animations.size === 0) return { ok: true };
  const sceneDuration = sceneDurationOf(artboard);
  for (const [layerId, animation] of animations) {
    const layer = findLayerInArtboard(artboard, layerId);
    if (!layer) return { ok: false, code: 'no-layer' };
    if (animation) {
      const result = validateLayerAnimation(layer, animation, sceneDuration);
      if (!result.ok) return result;
    }
  }
  editProject(
    projectId,
    (draft) => {
      const ab = getArtboard(draft, artboard.id);
      if (!ab) return;
      for (const [layerId, animation] of animations) {
        updateLayer(ab.layers as CalqoLayer[], layerId, (target) => {
          if (animation) target.animation = structuredClone(animation);
          else delete target.animation;
        });
      }
    },
    options,
  );
  return { ok: true };
}

/** Set the easing into one pose of a compact motion. */
export function setLayerMotionSegmentEasing(
  projectId: string,
  layerId: string,
  index: number,
  easing: Easing,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  const animation = setMotionSegmentEasing(
    layer.animation,
    sceneDurationOf(artboard),
    index,
    easing,
  );
  if (!animation) return { ok: false, code: 'invalid' };
  return applyLayerAnimations(projectId, new Map([[layerId, animation]]), options);
}

/** Move only the position of one pose, preserving its other properties. */
export function setLayerMotionPosePosition(
  projectId: string,
  layerId: string,
  timeMs: number,
  dx: number,
  dy: number,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, code: 'no-artboard' };
  const artboard = activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  const clamp = (value: number) =>
    Math.round(Math.max(-ANIM_CAPS.offset, Math.min(ANIM_CAPS.offset, value)) * 100) / 100;
  const animation = setMotionPosePosition(
    layer.animation,
    sceneDurationOf(artboard),
    timeMs,
    clamp(dx),
    clamp(dy),
  );
  if (!animation) return { ok: false, code: 'invalid' };
  return applyLayerAnimations(projectId, new Map([[layerId, animation]]), options);
}

/** Apply one change to a layer's property tracks as one undo step. */
function editLayerTracks(
  projectId: string,
  layerId: string,
  options: EditOptions,
  edit: (layer: CalqoLayer, sceneDuration: number) => TrackEdit,
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  const artboard = project && activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const layer = findLayerInArtboard(artboard, layerId);
  if (!layer) return { ok: false, code: 'no-layer' };
  const result = edit(layer, sceneDurationOf(artboard));
  if (!result.ok) return { ok: false, code: result.reason };
  return applyLayerAnimations(
    projectId,
    new Map([[layerId, result.animation]]),
    options,
  );
}

/** Set one property at one time, adding its track if there is none. */
export function setLayerPropertyKeyframe(
  projectId: string,
  layerId: string,
  prop: TrackProp,
  timeMs: number,
  value: PaintValue,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  return editLayerTracks(projectId, layerId, options, (layer, duration) =>
    setPropertyKeyframe(layer, prop, duration, timeMs, value),
  );
}

export function addLayerPropertyTrack(
  projectId: string,
  layerId: string,
  prop: PaintProp,
  timeMs = 0,
): AnimationCommandResult {
  return editLayerTracks(
    projectId,
    layerId,
    { undoable: true },
    (layer, duration) => addPropertyTrack(layer, prop, duration, timeMs),
  );
}

export function removeLayerPropertyTrack(
  projectId: string,
  layerId: string,
  prop: TrackProp,
): AnimationCommandResult {
  return editLayerTracks(
    projectId,
    layerId,
    { undoable: true },
    (layer, duration) => removePropertyTrack(layer.animation, prop, duration),
  );
}

export function setLayerPropertyEasing(
  projectId: string,
  layerId: string,
  prop: TrackProp,
  timeMs: number,
  easing: Easing,
  options: EditOptions = { undoable: true },
): AnimationCommandResult {
  return editLayerTracks(projectId, layerId, options, (layer, duration) =>
    setPropertyEasing(layer.animation, prop, duration, timeMs, easing),
  );
}

/** Delete the keyframes selected in the timeline. A pose takes every keyframe
 * at its time. Keyframes that a track cannot do without stay. */
export function deleteTimelineKeyframes(
  projectId: string,
  keys: readonly string[],
): AnimationCommandResult {
  const project = projectStore.getState().projects[projectId];
  const artboard = project && activeArtboard(project);
  if (!artboard) return { ok: false, code: 'no-artboard' };
  const duration = sceneDurationOf(artboard);
  const animations = new Map<string, LayerAnimation | null>();
  let kept = false;
  for (const key of keys) {
    const item = parseItemKey(key);
    if (item?.timeMs === undefined) continue;
    const layer = findLayerInArtboard(artboard, item.layerId);
    if (!layer?.animation || layer.locked) continue;
    let animation = animations.get(layer.id) ?? layer.animation;
    const props = propertyTracks(animation, duration)
      .filter(
        (track) =>
          (!item.prop || track.prop === item.prop) &&
          track.keyframes.some((k) => k.time === item.timeMs),
      )
      .map((track) => track.prop);
    for (const prop of props) {
      const result = removePropertyKeyframe(
        animation,
        prop,
        duration,
        item.timeMs,
      );
      if (result.ok && result.animation) animation = result.animation;
      else kept = true;
    }
    if (animation !== layer.animation) animations.set(layer.id, animation);
  }
  if (!animations.size) return kept ? { ok: false, code: 'last' } : { ok: true };
  return applyLayerAnimations(projectId, animations);
}

/** Strip animation from every layer in an artboard (and its groups). */
export function clearArtboardAnimation(
  projectId: string,
  artboardId?: string,
  options: EditOptions = { undoable: true },
): void {
  editProject(
    projectId,
    (draft) => {
      const id = artboardId ?? activeArtboardId(draft as CalqoProject);
      if (!id) return;
      const artboard = getArtboard(draft, id);
      if (!artboard) return;
      const strip = (layers: CalqoLayer[]) => {
        for (const layer of layers) {
          stripMotion(layer);
          if (layer.type === 'group') strip(layer.children as CalqoLayer[]);
        }
      };
      strip(artboard.layers as CalqoLayer[]);
      delete artboard.camera;
    },
    options,
  );
}

/** Set the scene (artboard) duration in ms, clamped to the normative bounds. */
export function setSceneDuration(
  projectId: string,
  durationMs: number,
  artboardId?: string,
  options: EditOptions = { undoable: true },
): void {
  const clamped = Math.round(
    Math.min(MAX_SCENE_DURATION_MS, Math.max(MIN_SCENE_DURATION_MS, durationMs)),
  );
  editProject(
    projectId,
    (draft) => {
      const id = artboardId ?? activeArtboardId(draft as CalqoProject);
      if (!id) return;
      const artboard = getArtboard(draft, id);
      if (!artboard) return;
      const previous = artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
      rescaleCustomWindows(
        artboard.layers as CalqoLayer[],
        previous > 0 ? clamped / previous : 1,
      );
      artboard.timing = { duration: clamped };
    },
    options,
  );
}

/** Set the clip frame rate for exports/playback. */
export function setClipFps(
  projectId: string,
  fps: ClipSettings['fps'],
  options: EditOptions = { undoable: true },
): void {
  editProject(
    projectId,
    (draft) => {
      draft.clipSettings = { ...(draft.clipSettings ?? {}), fps };
    },
    options,
  );
}

// ---------------------------------------------------------------------------
// Scene sequencing commands (AN-4.2). A multi-scene clip is an ordered list of
// artboards joined by transitions, persisted in `clipSettings.scenes`. Every
// edit is validated (existing/unique/matching-size artboards, ≤60s total)
// before it is committed, so an invalid sequence never enters the document —
// the same guarantee `safeImportProject` gives an imported clip.
// ---------------------------------------------------------------------------

export type SceneCommandResult =
  | { ok: true }
  | { ok: false; issues: SceneSequenceIssue[] };

/** Replace the clip's scene list, validating it first. Passing an empty list
 * clears the multi-scene clip. */
export function setClipScenes(
  projectId: string,
  scenes: SceneEntry[],
  options: EditOptions = { undoable: true },
): SceneCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, issues: [] };
  const candidate: CalqoProject = {
    ...project,
    clipSettings: { fps: project.clipSettings?.fps ?? 30, scenes },
  };
  const issues = validateSceneSequence(candidate);
  if (issues.length > 0) return { ok: false, issues };

  editProject(
    projectId,
    (draft) => {
      const fps = draft.clipSettings?.fps ?? 30;
      if (scenes.length === 0) {
        if (draft.clipSettings) draft.clipSettings.scenes = undefined;
      } else {
        draft.clipSettings = { ...(draft.clipSettings ?? { fps }), fps, scenes };
      }
    },
    options,
  );
  return { ok: true };
}

/** Current clip scenes (never undefined for convenience). */
function currentScenes(project: CalqoProject): SceneEntry[] {
  return project.clipSettings?.scenes ? [...project.clipSettings.scenes] : [];
}

/** Append an artboard as a new scene at the end of the clip. */
export function addSceneToClip(
  projectId: string,
  artboardId: string,
  options: EditOptions = { undoable: true },
): SceneCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, issues: [] };
  const scenes = currentScenes(project);
  scenes.push({ artboardId, transition: scenes.length === 0 ? undefined : 'cut' });
  return setClipScenes(projectId, scenes, options);
}

/** Remove the scene at `index` from the clip. */
export function removeSceneFromClip(
  projectId: string,
  index: number,
  options: EditOptions = { undoable: true },
): SceneCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, issues: [] };
  const scenes = currentScenes(project);
  if (index < 0 || index >= scenes.length) return { ok: false, issues: [] };
  scenes.splice(index, 1);
  return setClipScenes(projectId, scenes, options);
}

/** Move the scene at `from` to `to`, keeping the rest in order. */
export function moveScene(
  projectId: string,
  from: number,
  to: number,
  options: EditOptions = { undoable: true },
): SceneCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, issues: [] };
  const scenes = currentScenes(project);
  if (from < 0 || from >= scenes.length || to < 0 || to >= scenes.length) {
    return { ok: false, issues: [] };
  }
  const [moved] = scenes.splice(from, 1);
  scenes.splice(to, 0, moved);
  return setClipScenes(projectId, scenes, options);
}

/** Set the transition (and optional duration) that plays into scene `index`. */
export function setSceneTransition(
  projectId: string,
  index: number,
  transition: SceneTransitionKind,
  durationMs: number | undefined,
  options: EditOptions = { undoable: true },
): SceneCommandResult {
  const project = projectStore.getState().projects[projectId];
  if (!project) return { ok: false, issues: [] };
  const scenes = currentScenes(project);
  if (index < 0 || index >= scenes.length) return { ok: false, issues: [] };
  scenes[index] = {
    ...scenes[index],
    transition,
    transitionDurationMs: transition === 'cut' ? undefined : durationMs,
  };
  return setClipScenes(projectId, scenes, options);
}

/** Default gap (artboard px) used by the quick stack commands. */
export const STACK_GAP = 24;

/** Resolve the arrangeable boxes for the current selection in the active
 * artboard — selected, unlocked, visible layers only. */
function selectedArrangeBoxes(projectId: string): { boxes: Box[]; artboardId: string } | null {
  const project = projectStore.getState().projects[projectId];
  if (!project) return null;
  const artboardId = activeArtboardId(project);
  const artboard = project.artboards.find((ab) => ab.id === artboardId);
  if (!artboard || !artboardId) return null;
  const selectedIds = new Set(selectionStore.getState().selectedLayerIds);
  const selected = artboard.layers.filter((layer) => selectedIds.has(layer.id));
  return { boxes: arrangeableBoxes(selected), artboardId };
}

/** Apply per-layer x/y position patches in a single undoable step. */
function applyPositionPatches(
  projectId: string,
  patches: { id: string; x?: number; y?: number }[],
): void {
  if (patches.length === 0) return;
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      patches.forEach(({ id, x, y }) => {
        updateLayer(artboard.layers as CalqoLayer[], id, (layer) => {
          if (x !== undefined) layer.x = x;
          if (y !== undefined) layer.y = y;
        });
      });
    },
    { undoable: true },
  );
}

/** Align the selected layers to their shared bounding box (plan Phase K). */
export function alignSelectedLayers(projectId: string, mode: AlignMode): void {
  const resolved = selectedArrangeBoxes(projectId);
  if (!resolved || resolved.boxes.length < 2) return;
  const reference = boundsOf(resolved.boxes);
  applyPositionPatches(projectId, alignBoxes(resolved.boxes, mode, reference));
}

/** Align the selected layer(s) against the artboard rather than their shared
 * bounding box. Works with a single selection (the mobile "center on canvas"
 * case) as well as many. */
export function alignSelectionToArtboard(projectId: string, mode: AlignMode): void {
  const resolved = selectedArrangeBoxes(projectId);
  if (!resolved || resolved.boxes.length === 0) return;
  const project = projectStore.getState().projects[projectId];
  const artboard = project?.artboards.find((ab) => ab.id === resolved.artboardId);
  if (!artboard) return;
  const reference = { x: 0, y: 0, w: artboard.width, h: artboard.height };
  applyPositionPatches(projectId, alignBoxes(resolved.boxes, mode, reference));
}

/** Distribute the selected layers with equal gaps along an axis (≥3 layers). */
export function distributeSelectedLayers(projectId: string, axis: Axis): void {
  const resolved = selectedArrangeBoxes(projectId);
  if (!resolved || resolved.boxes.length < 3) return;
  applyPositionPatches(projectId, distributeBoxes(resolved.boxes, axis));
}

/** Stack the selected layers into a tidy row/column with a fixed gap. */
export function stackSelectedLayers(
  projectId: string,
  axis: Axis,
  gap = STACK_GAP,
): void {
  const resolved = selectedArrangeBoxes(projectId);
  if (!resolved || resolved.boxes.length < 2) return;
  applyPositionPatches(projectId, stackBoxes(resolved.boxes, axis, gap));
}

/** Nudge every selected (unlocked) layer by a pixel delta in one undoable step.
 * Arrow keys use a small step; Shift+Arrow a large one (plan Phase K). */
export function nudgeSelectedLayers(projectId: string, dx: number, dy: number): void {
  const project = projectStore.getState().projects[projectId];
  if (!project) return;
  const artboardId = activeArtboardId(project);
  const artboard = project.artboards.find((ab) => ab.id === artboardId);
  if (!artboard) return;
  const selectedIds = new Set(selectionStore.getState().selectedLayerIds);
  const patches = artboard.layers
    .filter((layer) => selectedIds.has(layer.id) && !layer.locked)
    .map((layer) => ({ id: layer.id, x: layer.x + dx, y: layer.y + dy }));
  applyPositionPatches(projectId, patches);
}

export function renameLayer(
  projectId: string,
  layerId: string,
  name: string,
): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  updateLayerInActiveArtboard(projectId, layerId, { name: trimmed });
}

export function deleteSelectedLayers(projectId: string): void {
  const ids = selectionStore.getState().selectedLayerIds;
  if (ids.length === 0) return;
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      ids.forEach((id) => removeLayer(artboard.layers as CalqoLayer[], id));
    },
    { undoable: true },
  );
  selectionStore.getState().clearSelection();
}

export function duplicateSelectedLayers(projectId: string): void {
  const ids = selectionStore.getState().selectedLayerIds;
  if (ids.length === 0) return;
  const project = projectStore.getState().projects[projectId];
  const artboardId = project ? activeArtboardId(project) : null;
  const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) return;
  const copies = cloneLayersWithNewIds(ids
    .map((id) => findLayer(artboard.layers, id))
    .filter((layer): layer is CalqoLayer => Boolean(layer)));
  for (const copy of copies) {
    copy.name += ' copy';
    copy.x += 24;
    copy.y += 24;
  }
  if (copies.length === 0) return;
  editProject(
    projectId,
    (draft) => {
      const target = getArtboard(draft, artboard.id);
      target?.layers.push(...copies);
    },
    { undoable: true },
  );
  selectionStore.getState().setSelection(copies.map((copy) => copy.id));
}

/** Duplicate a single layer by id (per-row action in the layers panel). */
export function duplicateLayerById(projectId: string, layerId: string): void {
  const project = projectStore.getState().projects[projectId];
  const artboardId = project ? activeArtboardId(project) : null;
  const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) return;
  const source = findLayer(artboard.layers, layerId);
  if (!source) return;
  const copy = cloneLayerWithNewIds(source);
  copy.name = `${source.name} copy`;
  copy.x = source.x + 24;
  copy.y = source.y + 24;
  editProject(
    projectId,
    (draft) => {
      const target = getArtboard(draft, artboard.id);
      target?.layers.push(copy);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(copy.id);
}

// --- Layer ordering -------------------------------------------------------

/** Reorder a top-level layer within the active artboard (layers-panel drag). */
export function reorderTopLevelLayer(
  projectId: string,
  fromIndex: number,
  toIndex: number,
): void {
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      artboard.layers = moveInArray(
        artboard.layers as CalqoLayer[],
        fromIndex,
        toIndex,
      );
    },
    { undoable: true },
  );
}

type ZOrder = 'forward' | 'backward' | 'front' | 'back';

/** Shift the selected top-level layers in the z-order ([ ] and Cmd+[ ] keys). */
export function shiftSelectionZOrder(projectId: string, order: ZOrder): void {
  const ids = selectionStore.getState().selectedLayerIds;
  if (ids.length === 0) return;
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      const layers = artboard.layers as CalqoLayer[];
      // Recompute against live positions each step so multi-select moves stay
      // consistent as the array shifts under us.
      const move = (id: string, target: number) => {
        const from = artboard.layers.findIndex((layer) => layer.id === id);
        if (from < 0) return;
        const clamped = Math.min(Math.max(target, 0), artboard.layers.length - 1);
        artboard.layers = moveInArray(artboard.layers as CalqoLayer[], from, clamped);
      };
      const ordered = ids
        .map((id) => ({ id, index: layers.findIndex((layer) => layer.id === id) }))
        .filter((entry) => entry.index >= 0)
        .sort((a, b) => a.index - b.index);
      if (ordered.length === 0) return;
      if (order === 'back') {
        ordered.forEach((entry, i) => move(entry.id, i));
      } else if (order === 'front') {
        [...ordered].reverse().forEach((entry, i) => move(entry.id, layers.length - 1 - i));
      } else if (order === 'backward') {
        ordered.forEach((entry) => {
          const from = artboard.layers.findIndex((layer) => layer.id === entry.id);
          move(entry.id, from - 1);
        });
      } else {
        [...ordered].reverse().forEach((entry) => {
          const from = artboard.layers.findIndex((layer) => layer.id === entry.id);
          move(entry.id, from + 1);
        });
      }
    },
    { undoable: true },
  );
}

// --- Grouping -------------------------------------------------------------

/** Group the selected top-level layers into a new group at their bounding box.
 * Child coordinates are rewritten relative to the group origin. */
export function groupSelectedLayers(projectId: string): void {
  const ids = selectionStore.getState().selectedLayerIds;
  if (ids.length < 2) return;
  const project = projectStore.getState().projects[projectId];
  const artboardId = project ? activeArtboardId(project) : null;
  if (!artboardId) return;
  groupLayersInArtboard(projectId, artboardId, ids);
}

/** Group specific top-level layers of an artboard into one group layer. Beyond
 * the selection-driven panel action above, the brush tool uses this to merge
 * the strokes of one drawing session into a single "Drawing". */
export function groupLayersInArtboard(
  projectId: string,
  artboardId: string,
  layerIds: string[],
  name = 'Group',
): void {
  const project = projectStore.getState().projects[projectId];
  const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) return;
  // Only group layers that are direct children of the artboard, in z-order.
  const ordered = artboard.layers.filter((layer) => layerIds.includes(layer.id));
  if (ordered.length < 2) return;
  const box = boundingBox(ordered);
  const groupId = createId('layer');
  editProject(
    projectId,
    (draft) => {
      const target = getArtboard(draft, artboard.id);
      if (!target) return;
      const layers = target.layers as CalqoLayer[];
      const topIndex = Math.max(
        ...ordered.map((layer) => layers.findIndex((candidate) => candidate.id === layer.id)),
      );
      const children = ordered.map((layer) => {
        const removed = removeLayer(layers, layer.id);
        if (removed) {
          removed.x -= box.x;
          removed.y -= box.y;
        }
        return removed;
      }).filter((layer): layer is CalqoLayer => Boolean(layer));
      const group: GroupLayer = {
        id: groupId,
        name,
        type: 'group',
        x: box.x,
        y: box.y,
        w: Math.max(1, box.w),
        h: Math.max(1, box.h),
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        expanded: true,
        children,
      };
      const insertAt = Math.min(topIndex - children.length + 1, layers.length);
      layers.splice(Math.max(0, insertAt), 0, group);
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(groupId);
}

/** Dissolve a group, lifting its children back into the parent at their
 * absolute positions. */
export function ungroupLayer(projectId: string, groupId: string): void {
  const project = projectStore.getState().projects[projectId];
  const artboardId = project ? activeArtboardId(project) : null;
  const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) return;
  const group = findLayer(artboard.layers, groupId);
  if (!group || !isGroupLayer(group)) return;
  const childIds: string[] = [];
  editProject(
    projectId,
    (draft) => {
      const target = getArtboard(draft, artboard.id);
      if (!target) return;
      const layers = target.layers as CalqoLayer[];
      const index = layers.findIndex((layer) => layer.id === groupId);
      if (index < 0) return;
      const live = layers[index];
      if (!isGroupLayer(live)) return;
      const children = live.children.map((child) => {
        child.x += live.x;
        child.y += live.y;
        childIds.push(child.id);
        delete child.back;
        return child;
      });
      layers.splice(index, 1, ...children);
    },
    { undoable: true },
  );
  selectionStore.getState().setSelection(childIds);
}

/** Ungroup the selection if it is exactly one group (keyboard shortcut). */
export function ungroupSelected(projectId: string): void {
  const ids = selectionStore.getState().selectedLayerIds;
  if (ids.length !== 1) return;
  const project = projectStore.getState().projects[projectId];
  const artboardId = project ? activeArtboardId(project) : null;
  const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
  const layer = artboard ? findLayer(artboard.layers, ids[0]) : null;
  if (layer && isGroupLayer(layer)) ungroupLayer(projectId, layer.id);
}

/** Select every top-level layer in the active artboard (Cmd/Ctrl+A). */
export function selectAllLayers(projectId: string): void {
  const project = projectStore.getState().projects[projectId];
  const artboardId = project ? activeArtboardId(project) : null;
  const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) return;
  selectionStore.getState().setSelection(artboard.layers.map((layer) => layer.id));
}

/** Persist a group's expand/collapse state (panel-only, not history-worthy). */
export function setGroupExpanded(
  projectId: string,
  groupId: string,
  expanded: boolean,
): void {
  editProject(projectId, (draft) => {
    draft.artboards.forEach((artboard) => {
      updateLayer(artboard.layers as CalqoLayer[], groupId, (layer) => {
        if (isGroupLayer(layer)) layer.expanded = expanded;
      });
    });
  });
}

// --- Copy / paste ---------------------------------------------------------

/** In-memory layer clipboard, shared across tabs within the session. */
let layerClipboard: CalqoLayer[] = [];

export function copySelectedLayers(projectId: string): void {
  const ids = selectionStore.getState().selectedLayerIds;
  const project = projectStore.getState().projects[projectId];
  const artboardId = project ? activeArtboardId(project) : null;
  const artboard = project?.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) return;
  const copied = ids
    .map((id) => findLayer(artboard.layers, id))
    .filter((layer): layer is CalqoLayer => Boolean(layer))
    .map((layer) => structuredClone(layer));
  if (copied.length > 0) layerClipboard = copied;
}

/** Look of the last layer whose style was copied, never its content or place. */
let copiedStyle: CalqoLayer | null = null;

export const hasCopiedStyle = () => copiedStyle !== null;

export function copyLayerStyle(projectId: string): boolean {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  const [id] = selectionStore.getState().selectedLayerIds;
  const layer = board && id ? findLayer(board.layers, id) : undefined;
  if (!layer) return false;
  copiedStyle = structuredClone(layer);
  return true;
}

/** Parts of a look that can be pasted on their own. */
export const STYLE_PARTS = [
  'fill',
  'stroke',
  'effects',
  'type',
  'adjustments',
] as const;
export type StylePart = (typeof STYLE_PARTS)[number];

const TEXT_EFFECT_PART = {
  fill: 'fill',
  outlines: 'stroke',
  highlight: 'effects',
  shape: 'type',
} as const;
const SHAPE_PART = { fill: 'fill', stroke: 'stroke', cornerRadii: 'stroke' } as const;

/** The parts that pasting would change on the selected layers. */
export function pastableStyleParts(projectId: string): StylePart[] {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find((b) => b.id === activeArtboardId(project));
  if (!copiedStyle || !board) return [];
  const { type } = copiedStyle;
  const words = type === 'text' || type === 'list';
  const parts = new Set<StylePart>();
  for (const id of selectionStore.getState().selectedLayerIds) {
    const layer = findLayer(board.layers, id);
    if (!layer || layer.locked) continue;
    parts.add('effects');
    if (words && (layer.type === 'text' || layer.type === 'list'))
      (['fill', 'stroke', 'type'] as const).forEach((part) => parts.add(part));
    if (type === 'shape' && layer.type === 'shape') parts.add('fill').add('stroke');
    if (type === 'image' && layer.type === 'image') parts.add('adjustments');
    if (type === 'svg' && layer.type === 'svg' && !layer.qr) parts.add('fill');
  }
  return STYLE_PARTS.filter((part) => parts.has(part));
}

/** Give the selected layers the copied look, or some parts of it. Properties a
 * layer type does not have are left alone, so a photo's frame never reaches a
 * headline. */
export function pasteLayerStyle(
  projectId: string,
  parts: readonly StylePart[] = STYLE_PARTS,
): void {
  const source = copiedStyle;
  const ids = selectionStore.getState().selectedLayerIds;
  if (!source || !ids.length || !parts.length) return;
  const wants = (part: StylePart) => parts.includes(part);
  /** Copy the named fields whose part was chosen. Absent ones are removed. */
  const take = <K extends string>(
    from: object,
    to: object,
    fields: Record<K, StylePart>,
  ) => {
    const read = from as Record<string, unknown>;
    const write = to as Record<string, unknown>;
    for (const [key, part] of Object.entries<StylePart>(fields)) {
      if (!wants(part)) continue;
      if (read[key] === undefined) delete write[key];
      else write[key] = structuredClone(read[key]);
    }
  };
  editProject(
    projectId,
    (draft) => {
      const board = getArtboard(
        draft,
        activeArtboardId(draft as CalqoProject) ?? '',
      );
      if (!board) return;
      for (const id of ids)
        updateLayer(board.layers as CalqoLayer[], id, (layer) => {
          if (layer.locked) return;
          take(source, layer, {
            opacity: 'effects',
            blendMode: 'effects',
            effects: 'effects',
            sticker: 'effects',
          });
          // Duotone only works on photos.
          if (layer.type !== 'image' && layer.effects?.stack) {
            layer.effects.stack = layer.effects.stack.filter(
              (effect) => effect.type !== 'duotone',
            );
          }
          if (
            (source.type === 'text' || source.type === 'list') &&
            (layer.type === 'text' || layer.type === 'list')
          ) {
            const same = source.type === 'text' && layer.type === 'text';
            const { color, stroke, shadow, ...type } = structuredClone(
              source.style,
            );
            if (wants('type'))
              layer.style = {
                // Between text and a list, settings the source leaves open stay.
                ...(same ? {} : layer.style),
                ...type,
                color: layer.style.color,
                stroke: layer.style.stroke,
                shadow: layer.style.shadow,
              };
            if (wants('fill')) layer.style.color = color;
            if (wants('stroke') && (same || stroke)) layer.style.stroke = stroke;
            if (wants('effects') && (same || shadow)) layer.style.shadow = shadow;
            for (const key of ['stroke', 'shadow'] as const)
              if (layer.style[key] === undefined) delete layer.style[key];
            if (same && source.type === 'text' && layer.type === 'text') {
              const effects = { ...layer.textEffects };
              take(source.textEffects ?? {}, effects, TEXT_EFFECT_PART);
              if (Object.keys(effects).length) layer.textEffects = effects;
              else delete layer.textEffects;
              take(source, layer, { typographyStyleId: 'type' });
              if (wants('type')) delete layer.runs;
              else if (wants('fill'))
                for (const runs of Object.values(layer.runs ?? {}))
                  for (const run of runs) delete run.color;
            }
          } else if (source.type === 'shape' && layer.type === 'shape')
            take(source, layer, SHAPE_PART);
          else if (source.type === 'image' && layer.type === 'image')
            take(source, layer, {
              filters: 'adjustments',
              frame: 'adjustments',
              mask: 'adjustments',
            });
          else if (source.type === 'svg' && layer.type === 'svg' && !layer.qr)
            take(source, layer, { color: 'fill' });
        });
    },
    { undoable: true },
  );
}

export function hasClipboardLayers(): boolean {
  return layerClipboard.length > 0;
}

/** Paste the clipboard into the active artboard with a small offset; new ids
 * are minted so pasted layers are independent of their source. */
export function pasteLayers(projectId: string): void {
  if (layerClipboard.length === 0) return;
  const pasted = cloneLayersWithNewIds(layerClipboard);
  for (const copy of pasted) {
    copy.x += 24;
    copy.y += 24;
  }
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      artboard?.layers.push(...pasted);
    },
    { undoable: true },
  );
  selectionStore.getState().setSelection(pasted.map((layer) => layer.id));
}

// --- Artboards ------------------------------------------------------------

/** Switch the editor to a different artboard and clear the layer selection. */
export function setActiveArtboard(artboardId: string): void {
  selectionStore.getState().setActiveArtboard(artboardId);
  selectionStore.getState().clearSelection();
}

/** Set a solid background colour on an artboard (phone quick-edit / inspector).
 * Replaces any gradient/image background with a flat fill. */
export function setArtboardBackgroundColor(
  projectId: string,
  artboardId: string,
  color: string,
): void {
  setArtboardBackground(projectId, artboardId, { type: 'solid', color });
}

/** Set any background fill (solid, gradient, or image) on an artboard. Image
 * backgrounds reference an asset that must already exist on the project. */
export function setArtboardBackground(
  projectId: string,
  artboardId: string,
  background: BackgroundFill,
  asset?: CalqoAssetRef,
): void {
  editProject(
    projectId,
    (draft) => {
      if (asset && !draft.assets.some((existing) => existing.id === asset.id)) {
        draft.assets.push(asset);
      }
      const target = draft.artboards.find((candidate) => candidate.id === artboardId);
      if (!target) return;
      if (target.carousel?.continuous) {
        const pages = draft.artboards.filter(b => b.carousel?.id === target.carousel?.id);
        const owner = pages.find(b => b.id === target.carousel?.backgroundId) ?? pages[0];
        owner.background = background;
      } else target.background = background;
    },
    { undoable: true },
  );
}

export function addArtboard(
  projectId: string,
  preset: ArtboardPresetId = 'ig-square',
): void {
  const artboard = createArtboard(preset);
  editProject(
    projectId,
    (draft) => {
      draft.artboards.push(artboard);
    },
    { undoable: true },
  );
  setActiveArtboard(artboard.id);
}

export function renameArtboard(
  projectId: string,
  artboardId: string,
  name: string,
): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  editProject(
    projectId,
    (draft) => {
      const target = draft.artboards.find((candidate) => candidate.id === artboardId);
      if (target) target.name = trimmed;
    },
    { undoable: true },
  );
}

export function deleteArtboard(projectId: string, artboardId: string): void {
  const project = projectStore.getState().projects[projectId];
  if (!project || project.artboards.length <= 1) return; // keep at least one
  const remaining = project.artboards.filter((ab) => ab.id !== artboardId);
  editProject(
    projectId,
    (draft) => {
      const removed = draft.artboards.find((ab) => ab.id === artboardId);
      draft.artboards = draft.artboards.filter((ab) => ab.id !== artboardId);
      if (
        removed?.carousel?.backgroundId === artboardId &&
        removed.carousel.continuous
      ) {
        const pages = draft.artboards.filter(
          (ab) => ab.carousel?.id === removed.carousel?.id,
        );
        if (pages.length) {
          pages[0].background = removed.background;
          for (const page of pages)
            if (page.carousel) page.carousel.backgroundId = pages[0].id;
        }
      }
    },
    { undoable: true },
  );
  if (selectionStore.getState().activeArtboardId === artboardId) {
    setActiveArtboard(remaining[0]?.id ?? '');
  }
}

export function reorderArtboard(
  projectId: string,
  fromIndex: number,
  toIndex: number,
): void {
  editProject(
    projectId,
    (draft) => {
      draft.artboards = moveInArray(draft.artboards, fromIndex, toIndex);
    },
    { undoable: true },
  );
}

export interface CarouselSettings {
  continuous: boolean;
  safe: boolean;
}

/** Group artboards into one carousel, or ungroup them with `null`. Shared by
 * the command and the MCP executor. Returns false, changing nothing, when the
 * pages differ in size or belong to another carousel. */
export function applyCarousel(
  project: CalqoProject | Draft<CalqoProject>,
  ids: string[],
  settings: CarouselSettings | null,
): boolean {
  const pages = project.artboards.filter((b) => ids.includes(b.id));
  const first = pages[0];
  if (
    !first ||
    (settings &&
      (pages.length < 2 ||
        pages.some(
          (b) => b.width !== first.width || b.height !== first.height,
        )))
  )
    return false;
  const current = pages.find((b) => b.carousel)?.carousel;
  const id = current?.id ?? createId('carousel');
  const backgroundId =
    current?.continuous && pages.some((b) => b.id === current.backgroundId)
      ? current.backgroundId
      : first.id;
  if (pages.some((b) => b.carousel && b.carousel.id !== id)) return false;
  for (const board of project.artboards) {
    if (settings && ids.includes(board.id))
      board.carousel = { id, backgroundId, ...settings };
    else if (board.carousel?.id === id) delete board.carousel;
  }
  return true;
}

export function configureCarousel(
  projectId: string,
  ids: string[],
  settings: CarouselSettings | null,
) {
  const project = projectStore.getState().projects[projectId];
  if (!project) return false;
  let applied = false;
  const next = produce(project, (draft) => {
    applied = applyCarousel(draft, ids, settings);
  });
  if (!applied) return false;
  editProject(
    projectId,
    (draft) => {
      draft.artboards = next.artboards;
    },
    { undoable: true },
  );
  return true;
}

/** Insert all variants together. Refuse stale AI responses and over-budget
 * projects before taking an undo snapshot. */
export function magicResize(
  projectId: string,
  source: CalqoArtboard,
  targets: ArtboardPreset[],
  linked = false,
  suggestions?: ResizeHints[],
): string[] {
  const project = projectStore.getState().projects[projectId];
  const index = project?.artboards.indexOf(source) ?? -1;
  if (
    !project ||
    index < 0 ||
    !targets.length ||
    project.artboards.length + targets.length > DOCUMENT_LIMITS.artboards ||
    targets.some(
      (t) =>
        !Number.isInteger(t.width) ||
        !Number.isInteger(t.height) ||
        rasterBudgetError(t.width, t.height, 1),
    )
  )
    return [];
  if (
    documentBudgetError({
      ...project,
      artboards: [...project.artboards, ...targets.map(() => source)],
    })
  )
    return [];
  const variants = targets.map((target) =>
    resizeCopy(source, target, project.contentLocales, suggestions),
  );
  const links = linked
    ? flattenLayers(source.layers).map((layer) =>
        layer.type === 'text' || layer.type === 'image'
          ? (layer.resizeLink ?? createId('link'))
          : undefined,
      )
    : [];
  if (linked)
    for (const copy of variants)
      flattenLayers(copy.layers).forEach((layer, i) => {
        if (links[i]) layer.resizeLink = links[i];
      });
  const result = safeImportProject({
    ...project,
    artboards: [...project.artboards, ...variants],
  });
  if (!result.ok) return [];
  editProject(
    projectId,
    (draft) => {
      if (linked)
        flattenLayers(draft.artboards[index].layers as CalqoLayer[]).forEach(
          (layer, i) => {
            if (links[i]) layer.resizeLink = links[i];
          },
        );
      draft.artboards.splice(index + 1, 0, ...variants);
    },
    { undoable: true },
  );
  setActiveArtboard(variants[0].id);
  return variants.map((board) => board.id);
}

/** Duplicate an artboard, optionally retargeting it to a different preset size.
 * Layers are scaled to fit the new bounds and recentred (plan §11.3). Layers
 * that still fall outside the new artboard are flagged with a fit warning. */
export function duplicateArtboard(
  projectId: string,
  artboardId: string,
  targetPreset?: ArtboardPresetId,
): string | null {
  const project = projectStore.getState().projects[projectId];
  const source = project?.artboards.find((ab) => ab.id === artboardId);
  if (!source) return null;
  const preset = targetPreset ? ARTBOARD_PRESETS[targetPreset] : null;
  const newWidth = preset?.width ?? source.width;
  const newHeight = preset?.height ?? source.height;

  const copy = structuredClone(source) as CalqoArtboard;
  copy.id = createId('ab');
  // Only the original follows its frame in Figma.
  delete copy.transfer;
  delete copy.campaign;
  if (preset) delete copy.carousel;
  for (const layer of flattenLayers(copy.layers)) delete layer.resizeLink;
  copy.name = preset ? `${source.name} → ${preset.name}` : `${source.name} copy`;
  copy.preset = preset ? preset.id : source.preset;
  copy.width = newWidth;
  copy.height = newHeight;

  if (preset && (newWidth !== source.width || newHeight !== source.height)) {
    const scale = Math.min(newWidth / source.width, newHeight / source.height);
    const offsetX = (newWidth - source.width * scale) / 2;
    const offsetY = (newHeight - source.height * scale) / 2;
    copy.layers = copy.layers.map((layer) => {
      const scaled = scaleLayerAroundOrigin(layer, scale);
      scaled.x += offsetX;
      scaled.y += offsetY;
      return scaled;
    });
  }

  editProject(
    projectId,
    (draft) => {
      const index = draft.artboards.findIndex((ab) => ab.id === artboardId);
      draft.artboards.splice(index + 1, 0, copy);
    },
    { undoable: true },
  );
  setActiveArtboard(copy.id);
  return copy.id;
}

/** Change an artboard's format/size in place, retargeting it to a preset. Layers
 * are scaled to fit the new bounds and recentred (same math as the duplicate-to-
 * preset path). No-op if the target size matches the current one. */
export function resizeArtboard(
  projectId: string,
  artboardId: string,
  targetPreset: ArtboardPresetId,
): void {
  const project = projectStore.getState().projects[projectId];
  const source = project?.artboards.find((ab) => ab.id === artboardId);
  if (!source) return;
  const preset = ARTBOARD_PRESETS[targetPreset];
  if (preset.width === source.width && preset.height === source.height) return;

  const scale = Math.min(preset.width / source.width, preset.height / source.height);
  const offsetX = (preset.width - source.width * scale) / 2;
  const offsetY = (preset.height - source.height * scale) / 2;

  editProject(
    projectId,
    (draft) => {
      const target = draft.artboards.find((ab) => ab.id === artboardId);
      if (!target) return;
      delete target.carousel;
      target.preset = preset.id;
      target.width = preset.width;
      target.height = preset.height;
      target.layers = target.layers.map((layer) => {
        const scaled = scaleLayerAroundOrigin(layer, scale);
        scaled.x += offsetX;
        scaled.y += offsetY;
        return scaled;
      });
    },
    { undoable: true },
  );
}

/** Scale a layer (and group children) about the artboard origin by a factor. */
function scaleLayerAroundOrigin(layer: CalqoLayer, scale: number): CalqoLayer {
  const next = structuredClone(layer);
  const apply = (target: CalqoLayer) => {
    target.x *= scale;
    target.y *= scale;
    target.w = Math.max(1, target.w * scale);
    target.h = Math.max(1, target.h * scale);
    if (target.type === 'text') {
      target.style.fontSize = Math.max(1, target.style.fontSize * scale);
      if (target.textEffects) scaleTextEffects(target.textEffects, scale);
      scaleTypography(target, scale);
    }
    if (target.type === 'list' || target.type === 'chart') {
      target.style.fontSize = Math.max(1, target.style.fontSize * scale);
    }
    if (target.type === 'shape' && target.points) {
      target.points = target.points.map((value) => value * scale);
      if (target.pointWidths) {
        target.pointWidths = target.pointWidths.map((value) => value * scale);
      }
    }
    if (isGroupLayer(target)) {
      scaleAutoLayout(target, scale);
      target.children.forEach(apply);
    }
  };
  apply(next);
  return next;
}

// --- Content locales & translation ---------------------------------------

/** Walk every text layer in the project (recursing into groups). */
function forEachTextLayer(
  project: CalqoProject | Draft<CalqoProject>,
  fn: (layer: TextLayer) => void,
): void {
  const visit = (layers: CalqoLayer[]) => {
    for (const layer of layers) {
      if (layer.type === 'text') fn(layer as TextLayer);
      else if (isGroupLayer(layer)) visit(layer.children);
    }
  };
  project.artboards.forEach((artboard) => visit(artboard.layers as CalqoLayer[]));
}

/** Walk every list layer in the project (recursing into groups). */
function forEachListLayer(
  project: CalqoProject | Draft<CalqoProject>,
  fn: (layer: ListLayer) => void,
): void {
  const visit = (layers: CalqoLayer[]) => {
    for (const layer of layers) {
      if (layer.type === 'list') fn(layer as ListLayer);
      else if (isGroupLayer(layer)) visit(layer.children);
    }
  };
  project.artboards.forEach((artboard) => visit(artboard.layers as CalqoLayer[]));
}

function allChartTexts(project: CalqoProject | Draft<CalqoProject>) {
  return project.artboards.flatMap((board) =>
    flattenLayers(board.layers as CalqoLayer[]).flatMap((layer) =>
      layer.type === 'chart'
        ? [...layer.data.columns.map((c) => c.name), ...layer.data.rows.map((r) => r.label)].map(
            (text) => ({ text }),
          )
        : [],
    ),
  );
}

/** Switch the active content locale (drives canvas + inspector rendering). Not
 * undoable — it's a view setting, like changing the active artboard. */
export function setActiveContentLocale(
  projectId: string,
  locale: LocaleCode,
): void {
  editProject(projectId, (draft) => {
    applySetActiveContentLocale(draft, locale);
  });
}

/** Command-layer recipe shared with atomic MCP batches. */
export function applySetActiveContentLocale(
  project: CalqoProject | Draft<CalqoProject>,
  locale: LocaleCode,
): void {
  if (project.contentLocales.includes(locale)) {
    project.activeContentLocale = locale;
  }
}

/** Command-layer recipe shared with atomic MCP batches. */
export function applyAddContentLocale(
  project: CalqoProject | Draft<CalqoProject>,
  locale: LocaleCode,
  options: { copyFrom?: LocaleCode } = {},
): void {
  if (!project.contentLocales.includes(locale)) {
    project.contentLocales.push(locale);
  }
  if (options.copyFrom) {
    const source = options.copyFrom;
    forEachTextLayer(project, (layer) => {
      if (layer.text[source] !== undefined && layer.text[locale] === undefined) {
        layer.text[locale] = layer.text[source];
      }
    });
    forEachListLayer(project, (layer) => {
      for (const row of layer.items) {
        if (row.text[source] !== undefined && row.text[locale] === undefined) {
          row.text[locale] = row.text[source];
        }
      }
    });
  }
  if (options.copyFrom)
    for (const { text } of allChartTexts(project))
      if (text[options.copyFrom] !== undefined && text[locale] === undefined)
        text[locale] = text[options.copyFrom];
  // Copied words are not a change made by hand on a campaign's posts.
  if (options.copyFrom)
    for (const { campaign } of project.artboards)
      for (const { text } of Object.values(campaign?.layers ?? {}))
        if (text?.[options.copyFrom] && !text[locale])
          text[locale] = text[options.copyFrom];
  project.activeContentLocale = locale;
}

/** Add a content locale, optionally seeding every text layer from a source
 * locale, then switch to it (plan §13.1). */
export function addContentLocale(
  projectId: string,
  locale: LocaleCode,
  options: { copyFrom?: LocaleCode } = {},
): void {
  editProject(
    projectId,
    (draft) => {
      applyAddContentLocale(draft, locale, options);
    },
    { undoable: true },
  );
}

/** Remove a content locale and its per-layer text. Keeps at least one locale
 * and reassigns the active locale if needed. */
export function removeContentLocale(
  projectId: string,
  locale: LocaleCode,
): void {
  const project = projectStore.getState().projects[projectId];
  if (!project || project.contentLocales.length <= 1) return;
  editProject(
    projectId,
    (draft) => {
      draft.contentLocales = draft.contentLocales.filter((l) => l !== locale);
      forEachTextLayer(draft, (layer) => {
        delete layer.text[locale];
      });
      forEachListLayer(draft, (layer) => {
        for (const row of layer.items) {
          delete row.text[locale];
        }
      });
      for (const { text } of allChartTexts(draft)) delete text[locale];
      for (const { campaign } of draft.artboards)
        for (const { text } of Object.values(campaign?.layers ?? {}))
          delete text?.[locale];
      for (const campaign of draft.campaigns ?? [])
        campaign.fields = campaign.fields.filter(
          (field) => field.locale !== locale,
        );
      if (draft.activeContentLocale === locale) {
        draft.activeContentLocale = draft.contentLocales[0];
      }
    },
    { undoable: true },
  );
}

/** Set a single text layer's value for a specific locale (plan §13.1). */
export function updateTextForLocale(
  projectId: string,
  layerId: string,
  locale: LocaleCode,
  value: string,
): void {
  editProject(
    projectId,
    (draft) => {
      draft.artboards.forEach((artboard) => {
        updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
          if (layer.type === 'text') layer.text[locale] = value;
        });
      });
    },
    { undoable: true },
  );
}

// --- List layer commands --------------------------------------------------

/** Set a single list row's value for a specific locale (per-row editor). */
export function updateListItemTextForLocale(
  projectId: string,
  layerId: string,
  rowId: string,
  locale: LocaleCode,
  value: string,
): void {
  editProject(
    projectId,
    (draft) => {
      draft.artboards.forEach((artboard) => {
        updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
          if (layer.type !== 'list') return;
          const row = layer.items.find((r) => r.id === rowId);
          if (row) row.text[locale] = value;
        });
      });
    },
    { undoable: true },
  );
}

/** Append (or insert) a new empty row to a list. Returns the new row id, or
 * null if the layer was not found. */
export function addListItem(
  projectId: string,
  layerId: string,
  atIndex?: number,
): string | null {
  const rowId = createId('item');
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type !== 'list') return;
        const newRow: ListItem = { id: rowId, text: {} };
        if (atIndex === undefined || atIndex >= layer.items.length) {
          layer.items.push(newRow);
        } else {
          layer.items.splice(Math.max(0, atIndex), 0, newRow);
        }
      });
    },
    { undoable: true },
  );
  return rowId;
}

/** Remove a row from a list by id; keeps at least one row. */
export function removeListItem(
  projectId: string,
  layerId: string,
  rowId: string,
): void {
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type !== 'list') return;
        if (layer.items.length <= 1) return;
        layer.items = layer.items.filter((r) => r.id !== rowId);
      });
    },
    { undoable: true },
  );
}

/** Move a list row from one index to another. */
export function reorderListItem(
  projectId: string,
  layerId: string,
  fromIndex: number,
  toIndex: number,
): void {
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type !== 'list') return;
        layer.items = moveInArray(layer.items, fromIndex, toIndex);
      });
    },
    { undoable: true },
  );
}

/** Replace a list layer's marker config. When the marker references an asset,
 * the asset ref is registered on the project manifest (mirroring
 * `replaceLayerAsset`). `marker.assetId` may be set to undefined to clear. */
export function setListMarker(
  projectId: string,
  layerId: string,
  marker: Partial<ListLayer['marker']>,
  asset?: CalqoAssetRef,
): void {
  editProject(
    projectId,
    (draft) => {
      if (asset && !draft.assets.some((existing) => existing.id === asset.id)) {
        draft.assets.push(asset);
      }
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type !== 'list') return;
        layer.marker = { ...layer.marker, ...marker };
      });
    },
    { undoable: true },
  );
}

/** Reconcile a list's rows with the lines typed in the inline editor. Surviving
 * rows keep their id (and other-locale text); new lines append fresh rows;
 * trailing rows are dropped. Only the active locale's text is rewritten for
 * surviving rows. */
export function commitListInlineEdit(
  projectId: string,
  layerId: string,
  locale: LocaleCode,
  lines: string[],
): void {
  // Strip trailing empty lines so an accidental Enter at the end of the inline
  // editor doesn't create empty rows. Keep at least one row.
  const trimmed = lines.length === 0 ? [''] : lines.slice();
  while (trimmed.length > 1 && trimmed[trimmed.length - 1].trim() === '') {
    trimmed.pop();
  }
  editProject(
    projectId,
    (draft) => {
      const artboardId = activeArtboardId(draft as CalqoProject);
      if (!artboardId) return;
      const artboard = getArtboard(draft, artboardId);
      if (!artboard) return;
      updateLayer(artboard.layers as CalqoLayer[], layerId, (layer) => {
        if (layer.type !== 'list') return;
        const next: ListItem[] = trimmed.map((line, index) => {
          const existing = layer.items[index];
          if (existing) {
            existing.text[locale] = line;
            return existing;
          }
          return { id: createId('item'), text: { [locale]: line } };
        });
        layer.items = next;
      });
    },
    { undoable: true },
  );
}

/**
 * Apply a brand profile to a project (Brand Lite): the profile palette becomes
 * the project palette and glossary terms merge into the project glossary
 * (deduplicated by source term) — one undoable step, no layer mutation. Font
 * preferences flow through the workspace defaults the text/list tools read;
 * they are not stored on the document, so everything stays overridable.
 */
export function applyBrandProfile(
  projectId: string,
  profile: {
    palette: string[];
    glossary: GlossaryEntry[];
    headingFont?: string;
    bodyFont?: string;
    variables?: BrandVariables;
  },
): void {
  editProject(
    projectId,
    (draft) => {
      if (profile.palette.length > 0) {
        draft.palette = [...profile.palette];
      }
      // Named colour, spacing and typography variables (1.2).
      if (profile.variables)
        applyBrandChanges(draft, brandChanges(draft as CalqoProject, profile.variables));
      const existing = new Set(
        draft.glossary.map((entry) => entry.source.toLowerCase()),
      );
      for (const entry of profile.glossary) {
        if (existing.has(entry.source.toLowerCase())) continue;
        existing.add(entry.source.toLowerCase());
        draft.glossary.push(structuredClone(entry));
      }
    },
    { undoable: true },
  );
  useUiStore.getState().setBrandFontDefaults({
    heading: profile.headingFont,
    body: profile.bodyFont,
  });
}

/**
 * Insert a brand profile's logo into a project as an image/svg layer. The blob
 * is copied out of the app-brand asset scope into the project's own asset store
 * under a fresh id, so exported `.calqo` files stay self-contained and never
 * reference cross-project assets. Never auto-placed — explicit action only.
 */
export async function insertBrandLogo(
  projectId: string,
  profile: { name: string; logoAssetId?: string },
  position: { x: number; y: number } = { x: 48, y: 48 },
): Promise<boolean> {
  if (!profile.logoAssetId) return false;
  const blob = await assetStorage.getAssetBlob(profile.logoAssetId);
  if (!blob) return false;
  const meta = await assetStorage.getAssetMeta(profile.logoAssetId);
  const asset = await assetStorage.saveAsset(projectId, blob, {
    kind: meta?.kind ?? (blob.type === 'image/svg+xml' ? 'svg' : 'raster'),
    name: meta?.name ?? `${profile.name} logo`,
    mimeType: meta?.mimeType ?? blob.type ?? 'image/png',
    width: meta?.width,
    height: meta?.height,
  });
  addImportedAssetLayer(projectId, asset, position.x, position.y);
  return true;
}

/** Replace the project glossary (translation dialog edits it inline). */
export function updateGlossary(
  projectId: string,
  glossary: GlossaryEntry[],
): void {
  editProject(projectId, (draft) => {
    draft.glossary = glossary;
  });
}

/** Apply a reconciled translation result: write each item into its layer's
 * target-locale text, register the locale, and refresh overflow flags
 * (plan §13.4, §13.6). */
export function applyTranslationResult(
  projectId: string,
  result: TranslationResult,
): void {
  applyTranslationResults(projectId, [result]);
}

/** Apply one or more locales' translations as a single undoable step. */
export function applyTranslationResults(
  projectId: string,
  results: TranslationResult[],
): void {
  const pending = results.filter((result) => result.items.length > 0);
  if (pending.length === 0) return;
  editProject(
    projectId,
    (draft) => {
      for (const result of pending) writeTranslationResult(draft, result);
    },
    { undoable: true },
  );
}

function writeTranslationResult(
  draft: CalqoProject,
  result: TranslationResult,
): void {
  if (!draft.contentLocales.includes(result.targetLocale)) {
    draft.contentLocales.push(result.targetLocale);
  }
  for (const item of result.items) {
    const artboard = draft.artboards.find((ab) => ab.id === item.artboardId);
    if (!artboard) continue;
    const decoded = decodeListRowId(item.layerId);
    if (decoded) {
      updateLayer(artboard.layers as CalqoLayer[], decoded.layerId, (layer) => {
        if (layer.type === 'chart') {
          const found = chartTexts(layer).find(({ id }) => id === decoded.rowId);
          if (found) found.text[result.targetLocale] = item.translatedText;
        }
        if (layer.type !== 'list') return;
        const row = layer.items.find((r) => r.id === decoded.rowId);
        if (!row) return;
        row.text[result.targetLocale] = item.translatedText;
        const overflow = detectListOverflow(layer, result.targetLocale);
        if (overflow) layer.overflow = overflow;
        else delete layer.overflow;
      });
      continue;
    }
    updateLayer(artboard.layers as CalqoLayer[], item.layerId, (layer) => {
      if (layer.type !== 'text') return;
      layer.text[result.targetLocale] = item.translatedText;
      const overflow = detectTextOverflow(layer as TextLayer, result.targetLocale);
      if (overflow) layer.overflow = overflow;
      else delete layer.overflow;
    });
  }
}

/** Recompute overflow flags for every text layer at the active locale. */
export function recomputeOverflow(projectId: string): void {
  editProject(projectId, (draft) => {
    const locale = draft.activeContentLocale;
    forEachTextLayer(draft, (layer) => {
      const overflow = detectTextOverflow(layer, locale);
      if (overflow) layer.overflow = overflow;
      else delete layer.overflow;
    });
    forEachListLayer(draft, (layer) => {
      const overflow = detectListOverflow(layer, locale);
      if (overflow) layer.overflow = overflow;
      else delete layer.overflow;
    });
  });
}

/** Layers that fall outside their artboard bounds — surfaced as fit warnings
 * (plan §11.4). Checks top-level layers only. */
export function artboardOverflowLayerIds(artboard: CalqoArtboard): string[] {
  return artboard.layers
    .filter(
      (layer) =>
        layer.x < -0.5 ||
        layer.y < -0.5 ||
        layer.x + layer.w > artboard.width + 0.5 ||
        layer.y + layer.h > artboard.height + 0.5,
    )
    .map((layer) => layer.id);
}

/** Merge slider changes per image so a mixed selection keeps unrelated edits.
 * Presets and paste replace the entire look, including any previous LUT. */
export function adjustImages(
  projectId: string,
  ids: string[],
  filters: ImageFilters | ((current: ImageFilters) => ImageFilters),
  replace = false,
  atlas?: CalqoAssetRef,
) {
  editProject(
    projectId,
    (draft) => {
      const board = getArtboard(
        draft,
        activeArtboardId(draft as CalqoProject) ?? '',
      );
      if (!board) return;
      let applied = false;
      for (const id of ids)
        updateLayer(board.layers as CalqoLayer[], id, (layer) => {
          if (layer.type !== 'image' || layer.locked) return;
          applied = true;
          const patch =
            typeof filters === 'function'
              ? filters(layer.filters ?? {})
              : filters;
          const next = { ...(replace ? {} : layer.filters), ...patch };
          if (!replace && patch.curves)
            next.curves = { ...layer.filters?.curves, ...patch.curves };
          if (
            next.curves &&
            Object.values(next.curves).every((value) => value === undefined)
          )
            next.curves = undefined;
          if (atlas) next.lut = { assetId: atlas.id };
          if (Object.values(next).every((value) => value === undefined))
            delete layer.filters;
          else layer.filters = next;
        });
      if (applied && atlas) draft.assets.push({ ...atlas, role: 'lut' });
    },
    { undoable: true },
  );
}

export async function applyPhotoAtlas(
  projectId: string,
  ids: string[],
  blob: Blob,
  filters?: ImageFilters,
) {
  const project = projectStore.getState().projects[projectId];
  if (!project) return;
  // Reapplying a look should not add another copy to every portable export.
  const bytes = new Uint8Array(await blob.arrayBuffer());
  for (const candidate of project.assets) {
    if (candidate.role !== 'lut') continue;
    const existing = await assetStorage.getAssetBlob(candidate.id);
    if (existing?.size !== bytes.length) continue;
    const other = new Uint8Array(await existing.arrayBuffer());
    if (bytes.every((v, i) => v === other[i])) {
      adjustImages(
        projectId,
        ids,
        { ...filters, lut: { assetId: candidate.id } },
        !!filters,
      );
      return;
    }
  }
  if (project.assets.length >= DOCUMENT_LIMITS.assets)
    throw Error('Asset limit');
  const ref = await assetStorage.saveAsset(projectId, blob, {
    name: 'LUT.png',
    kind: 'raster',
    mimeType: 'image/png',
  });
  try {
    adjustImages(projectId, ids, filters ?? {}, !!filters, ref);
  } finally {
    if (
      !projectStore
        .getState()
        .projects[projectId]?.assets.some((a) => a.id === ref.id)
    )
      await assetStorage.deleteAsset(ref.id);
  }
}

/** Never save a stroke that would make the project fail its own import budget. */
export function appendMaskStroke(
  projectId: string,
  id: string,
  stroke: MaskStroke,
) {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  const target = board?.layers.find((l) => l.id === id);
  const mask = target?.layerMask;
  if (
    !board ||
    !target ||
    target.locked ||
    mask?.kind !== 'brush' ||
    mask.disabled
  )
    return false;
  const layerMask = { ...mask, maskStrokes: [...mask.maskStrokes, stroke] };
  const layers = board.layers.map((l) =>
    l === target ? { ...l, layerMask } : l,
  );
  const artboards = project.artboards.map((b) =>
    b === board ? { ...board, layers } : b,
  );
  if (documentBudgetError({ ...project, artboards })) return false;
  updateLayerInActiveArtboard(projectId, id, { layerMask });
  return true;
}

/** Apply is deliberately destructive to the target, but keeps its identity,
 * compositing and motion. Retain the source for undo and other consumers. */
export async function applyLayerMask(projectId: string, id: string) {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  if (!board || project.assets.length >= DOCUMENT_LIMITS.assets)
    throw Error('Cannot apply mask');
  const { resolveMasks, maskBinding } = await import('../canvas/layerMask');
  const layer = resolveMasks(board.layers).find((l) => l.id === id);
  if (!layer?.layerMask || layer.locked || layer.layerMask.disabled)
    throw Error('Inactive mask');
  const source = maskBinding(layer)?.source;
  if (layer.layerMask.kind === 'clip' && !source) throw Error('Missing source');
  const { rasterizeEffects } = await import('../export/effectRaster');
  const { dataUrlToBlob } = await import('../export/calqoFile');
  const png = await rasterizeEffects(layer, board, project.activeContentLocale);
  if (!png) throw Error('Missing bitmap');
  const blob = await dataUrlToBlob(png.dataUrl);
  if (blob.size > DOCUMENT_LIMITS.assetBytes) throw Error('Asset limit');
  const ref = await assetStorage.saveAsset(projectId, blob, {
    name: layer.name + '.png',
    kind: 'raster',
    mimeType: 'image/png',
  });
  try {
    if (projectStore.getState().projects[projectId] !== project)
      throw Error('Project changed');
    const { name, rotation, opacity, visible, locked, blendMode, animation } =
      layer;
    const { space, back } = layer;
    const angle = (rotation * Math.PI) / 180;
    editProject(
      projectId,
      (draft) => {
        const b = getArtboard(draft, board.id)!;
        const layers = b.layers as CalqoLayer[];
        layers[layers.findIndex((l) => l.id === id)] = {
          id,
          name,
          rotation,
          opacity,
          visible,
          locked,
          blendMode,
          animation,
          space,
          back,
          type: 'image',
          fit: 'stretch',
          assetId: ref.id,
          x: layer.x + png.x * Math.cos(angle) - png.y * Math.sin(angle),
          y: layer.y + png.x * Math.sin(angle) + png.y * Math.cos(angle),
          w: png.width,
          h: png.height,
        };
        if (
          source &&
          !layers.some(
            (l) =>
              l.layerMask?.kind === 'clip' &&
              l.layerMask.sourceId === source.id,
          )
        ) {
          const original = layers.find((l) => l.id === source.id);
          if (original) original.visible = false;
        }
        draft.assets.push(ref);
      },
      { undoable: true },
    );
  } finally {
    if (
      !projectStore
        .getState()
        .projects[projectId]?.assets.some((a) => a.id === ref.id)
    )
      await assetStorage.deleteAsset(ref.id);
  }
}

type CutoutAction =
  | {
      mode: 'remove' | 'select';
      engine: import('../ai/imaging/cutoutEngines').CutoutEngine;
    }
  | {
      mode: 'refine';
      changes: Pick<
        CutoutEdit['params'],
        'feather' | 'maskStrokes' | 'decontaminate'
      >;
    };

/** Stage blobs first. A failed or cancelled batch never leaves a half-edited
 * document, and intervening edits cannot be overwritten by a slow response. */
export async function smartCutout(
  projectId: string,
  ids: string[],
  action: CutoutAction,
  options: import('../ai/imaging/engineRegistry').ImagingRunOptions = {},
) {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  if (!board || !ids.length) throw Error('Missing selection');
  const layers = ids
    .map((id) => findLayer(board.layers, id))
    .map((layer) => {
      if (layer?.type !== 'image' || layer.locked)
        throw Error('Unavailable image');
      if (action.mode === 'select' && layer.layerMask)
        throw Error('Mask already present');
      return layer;
    });
  if (
    project.assets.length + layers.length * (action.mode === 'remove' ? 2 : 1) >
    DOCUMENT_LIMITS.assets
  )
    throw Error('Asset limit');
  const staged: CalqoAssetRef[] = [];
  const updates = new Map<string, ImageLayer>();
  const check = () => {
    options.signal?.throwIfAborted();
    if (projectStore.getState().projects[projectId] !== project)
      throw Error('Project changed');
  };
  const save = async (
    blob: Blob,
    name: string,
    width?: number,
    height?: number,
  ) => {
    check();
    if (blob.size > DOCUMENT_LIMITS.assetBytes) throw Error('Asset limit');
    const ref = await assetStorage.saveAsset(projectId, blob, {
      name,
      kind: 'raster',
      mimeType: 'image/png',
      width,
      height,
    });
    staged.push(width === undefined ? { ...ref, role: 'subjectMask' } : ref);
    return ref.id;
  };
  try {
    const { findManifest } = await import('../ai/imaging/bundledManifests');
    for (const [index, layer] of layers.entries()) {
      check();
      const last = layer.rasterEdits?.at(-1);
      const old = last?.kind === 'cutout' ? last : undefined;
      const source =
        action.mode === 'select'
          ? { assetId: layer.assetId }
          : (old?.source ?? { assetId: layer.assetId });
      const blob = await assetStorage.getAssetBlob(source.assetId);
      if (!blob) throw Error('Image missing');
      const progress = (v: number) =>
        options.onProgress?.((index + v) / layers.length);
      progress(0.02);
      let subject = old?.params.subject;
      if (action.mode !== 'refine') {
        const { engine } = action;
        const { capabilities: c } = engine;
        const bitmap = await createImageBitmap(blob);
        const { width, height } = bitmap;
        bitmap.close();
        if (
          width * height > c.maxInputPixels ||
          width > DOCUMENT_LIMITS.dimension ||
          height > DOCUMENT_LIMITS.dimension
        )
          throw Error('Image too large');
        check();
        const alpha = await engine.run(blob, {
          signal: options.signal,
          onProgress: (f) => progress(0.1 + 0.65 * f),
        });
        const assetId = await save(alpha, layer.name + ' mask.png');
        subject = {
          assetId,
          width,
          height,
          engine: engine.id,
          ...(c.packId
            ? { revision: findManifest(c.packId)!.upstream.revision }
            : { provider: c.system ?? (c.provider as 'gemini') }),
        };
      }
      if (!subject) throw Error('No mask');
      const next = { ...layer };
      if (action.mode === 'select') {
        next.layerMask = { kind: 'brush', subject, maskStrokes: [] };
      } else {
        const params = {
          subject,
          ...(action.mode === 'refine'
            ? action.changes
            : { feather: 0, maskStrokes: [], decontaminate: false }),
        };
        const op = {
          id: old?.id ?? createId('op'),
          kind: 'cutout' as const,
          params,
        };
        progress(0.8);
        const result = await bakeRasterEdits(blob, [op]);
        const resultAssetId = await save(
          result.blob,
          layer.name + ' cutout.png',
          result.width,
          result.height,
        );
        writeImageEditState(next, {
          sourceAssetId: source.assetId,
          resultAssetId,
          ops: [op],
        });
      }
      updates.set(layer.id, next);
      progress(1);
    }
    check();
    const artboards = project.artboards.map((b) =>
      b === board
        ? { ...b, layers: b.layers.map((l) => updates.get(l.id) ?? l) }
        : b,
    );
    if (
      documentBudgetError({
        ...project,
        artboards,
        assets: [...project.assets, ...staged],
      })
    )
      throw Error('Project limit');
    editProject(
      projectId,
      (draft) => {
        const target = getArtboard(draft, board.id)!;
        for (const [id, next] of updates)
          updateLayer(target.layers as CalqoLayer[], id, (l) =>
            Object.assign(l, next),
          );
        draft.assets.push(...staged);
      },
      { undoable: true },
    );
  } finally {
    const assets = projectStore.getState().projects[projectId]?.assets;
    await Promise.all(
      staged
        .filter((ref) => !assets?.some((a) => a.id === ref.id))
        .map((ref) => assetStorage.deleteAsset(ref.id)),
    );
  }
}

export function resetSmartCutout(projectId: string, ids: string[]) {
  editProject(
    projectId,
    (draft) => {
      const board = draft.artboards.find(
        (b) => b.id === activeArtboardId(draft as CalqoProject),
      );
      if (!board) return;
      for (const id of ids)
        updateLayer(board.layers as CalqoLayer[], id, (layer) => {
          if (layer.type !== 'image' || layer.locked) return;
          if (layer.layerMask?.kind === 'brush' && layer.layerMask.subject)
            delete layer.layerMask;
          else if (layer.rasterEdits?.at(-1)?.kind === 'cutout') {
            layer.assetId = layer.rasterEdits.pop()!.source.assetId;
            if (!layer.rasterEdits.length) delete layer.rasterEdits;
          }
        });
    },
    { undoable: true },
  );
}

export type RetouchAction =
  | { kind: 'heal'; params: RetouchStroke }
  | {
      kind: 'clone';
      params: Extract<RetouchEdit, { kind: 'clone' }>['params'];
    }
  | {
      kind: 'inpaint' | 'generativeFill';
      engine: import('../ai/imaging/retouchEngines').RetouchEngine;
      strokes: RetouchStroke[];
      prompt?: string;
    }
  | {
      kind: 'expand';
      engine: import('../ai/imaging/retouchEngines').RetouchEngine;
      margins: import('../images/raster/imageGeometry').Margins;
      prompt?: string;
    }
  | {
      kind: 'upscale';
      engine: import('../ai/imaging/generationEngines').UpscaleEngine;
      factor: import('../ai/imaging/imageSize').UpscaleFactor;
    };

/** Why a photo cannot change size. Its mask is drawn in photo or box units, and
 * a group child shares the bounds of its group. */
export function imageResizeBlocker(
  project: CalqoProject | undefined,
  layer: ImageLayer,
  kind: 'expand' | 'upscale',
): 'mask' | 'group' | null {
  const { layerMask } = layer;
  if (
    layerMask?.kind === 'brush' &&
    (layerMask.subject || kind === 'expand')
  )
    return 'mask';
  if (
    kind === 'expand' &&
    !project?.artboards.some((b) => b.layers.some((l) => l.id === layer.id))
  )
    return 'group';
  return null;
}

/** One pointer stroke or one explicitly submitted AI selection per undo step.
 * The current derivative is the only full-size cache needed for consecutive
 * retouches. Previous blobs remain available to history. */
export async function retouchImage(
  projectId: string,
  layerId: string,
  action: RetouchAction,
  options: import('../ai/imaging/engineRegistry').ImagingRunOptions = {},
) {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  const layer = board && findLayer(board.layers, layerId);
  if (!board || layer?.type !== 'image' || layer.locked)
    throw Error('Unavailable image');
  const name = layer.name;
  if (
    (action.kind === 'expand' || action.kind === 'upscale') &&
    imageResizeBlocker(project, layer, action.kind)
  )
    throw Error('Unavailable for this layer');
  const edits = layer.rasterEdits ?? [],
    last = edits.at(-1);
  const consecutive = last && last.kind !== 'cutout';
  const base = {
    id: createId('op'),
    source: consecutive ? last.source : { assetId: layer.assetId },
  };
  const check = () => {
    options.signal?.throwIfAborted();
    if (projectStore.getState().projects[projectId] !== project)
      throw Error('Project changed');
  };
  const staged: CalqoAssetRef[] = [];
  const { blobToImageData, imageDataToPngBlob } =
    await import('../images/raster/rasterCodec');
  async function save(pixels: ImageData, patch = false) {
    return saveBlob(await imageDataToPngBlob(pixels), pixels, patch);
  }
  async function saveBlob(
    blob: Blob,
    { width, height }: { width: number; height: number },
    patch: boolean,
  ) {
    check();
    if (blob.size > DOCUMENT_LIMITS.assetBytes) throw Error('Image too large');
    const ref = await assetStorage.saveAsset(projectId, blob, {
      name:
        name +
        (patch ? ' patch.' : ' retouch.') +
        (blob.type.split('/')[1] || 'png'),
      mimeType: blob.type || 'image/png',
      kind: 'raster',
      width,
      height,
    });
    staged.push(patch ? { ...ref, role: 'retouchPatch' } : ref);
    return ref.id;
  }
  try {
    check();
    const blob = await assetStorage.getAssetBlob(layer.assetId);
    if (!blob) throw Error('Missing photo');
    const image = await blobToImageData(blob);
    let op: RetouchEdit, output: ImageData;
    const { width, height } = image;
    check();
    if (action.kind === 'expand' || action.kind === 'upscale') {
      const { engine, kind } = action;
      const whole = await import('../images/raster/ops/wholeImage');
      const { aspectRatio, OPENAI_SIZE, openAiSize, upscaleSize } =
        await import('../ai/imaging/imageSize');
      const target = kind === 'upscale' && upscaleSize(image, action.factor);
      if (kind === 'upscale' && !target) throw Error('Image too large');
      const pending = retouchEditSchema.parse({
        ...base,
        kind,
        params: {
          patch: { assetId: 'pending' },
          engine: engine.id,
          provider: engine.capabilities.provider,
          sourceWidth: width,
          sourceHeight: height,
          ...(kind === 'expand' ? action.margins : target),
        },
      });
      if (
        documentBudgetError({ ...project, pending }) ||
        edits.length >= COLLECTION_LIMITS.rasterEdits ||
        project.assets.length + (consecutive ? 1 : 2) > DOCUMENT_LIMITS.assets
      )
        throw Error('Project limit');
      check();
      if (pending.kind === 'expand' && action.kind === 'expand') {
        if (action.engine.capability !== 'generativeFill')
          throw Error('Wrong engine');
        const size = {
          width: width + pending.params.left + pending.params.right,
          height: height + pending.params.top + pending.params.bottom,
        };
        if (aspectRatio(size) > OPENAI_SIZE.ratio) throw Error('Too narrow');
        const { expandPrompt } = await import('../ai/imaging/retouchEngines');
        const patch = await action.engine.run(
          {
            ...whole.prepareExpand(image, pending.params, openAiSize(size)),
            prompt: expandPrompt(action.prompt),
          },
          options,
        );
        check();
        pending.params.patch.assetId = await save(patch, true);
        output = whole.compositeExpand(image, pending.params, patch);
      } else if (pending.kind === 'upscale' && action.kind === 'upscale') {
        if (action.engine.capability !== 'upscale') throw Error('Wrong engine');
        options.onProgress?.(0.1);
        const photo = await imageDataToPngBlob(whole.flattenPhoto(image));
        check();
        const patch = await action.engine.run(
          { blob: photo, source: { width, height }, target: pending.params },
          options,
        );
        check();
        pending.params.patch.assetId = await saveBlob(patch.blob, patch, true);
        output = whole.compositeUpscale(
          image,
          pending.params,
          await blobToImageData(patch.blob),
        );
      } else throw Error('Wrong edit');
      op = pending;
    } else if ('engine' in action) {
      const { engine, kind } = action;
      if (engine.capability !== kind) throw Error('Wrong engine');
      const { findManifest } = await import('../ai/imaging/bundledManifests');
      const { preparePatch, compositeRetouch } =
        await import('../images/raster/ops/retouch');
      const c = engine.capabilities;
      const params = {
        strokes: action.strokes,
        engine: engine.id,
        patch: { assetId: 'pending' },
        ...(c.local
          ? { revision: findManifest(c.packId!)?.upstream.revision }
          : { provider: c.provider }),
      };
      const pending = retouchEditSchema.parse({ ...base, kind, params });
      if (!('strokes' in pending.params)) throw Error('Invalid selection');
      if (
        documentBudgetError({ ...project, pending }) ||
        edits.length >= COLLECTION_LIMITS.rasterEdits ||
        project.assets.length + (consecutive ? 1 : 2) > DOCUMENT_LIMITS.assets
      )
        throw Error('Project limit');
      check();
      const patch = await engine.run(
        {
          ...preparePatch(image, pending.params.strokes),
          prompt: action.prompt,
        },
        options,
      );
      check();
      pending.params.patch.assetId = await save(patch, true);
      op = pending;
      output = compositeRetouch(
        image,
        pending.params.strokes,
        undefined,
        patch,
      );
    } else {
      op = retouchEditSchema.parse({ ...base, ...action });
      output = await compute.run<
        import('../compute/jobs').RasterApplyEditsInput,
        ImageData
      >(
        'raster.applyEdits',
        { imageData: image, ops: [op] },
        { signal: options.signal, transfer: [image.data.buffer] },
      );
    }
    check();
    const assetId = await save(output);
    check();
    const geometry = await import('../images/raster/imageGeometry');
    check();
    const next = produce(project, (draft) => {
      const target = findLayer(
        getArtboard(draft, board.id)!.layers,
        layerId,
      ) as ImageLayer;
      if (op.kind === 'expand')
        geometry.expandGeometry(target, { width, height }, op.params);
      else if (op.kind === 'upscale')
        geometry.scaleCrop(target, { width, height }, op.params);
      writeImageEditState(target, {
        sourceAssetId: base.source.assetId,
        resultAssetId: assetId,
        ops: [op],
      });
      if (consecutive && !collectAssetUsage(draft).has(layer.assetId)) {
        draft.assets = draft.assets.filter((a) => a.id !== layer.assetId);
      }
      draft.assets.push(...staged);
    });
    if (documentBudgetError(next)) throw Error('Project limit');
    editProject(
      projectId,
      (draft) => {
        draft.artboards = next.artboards;
        draft.assets = next.assets;
      },
      { undoable: true },
    );
  } finally {
    const assets = projectStore.getState().projects[projectId]?.assets;
    await Promise.all(
      staged
        .filter((ref) => !assets?.some((a) => a.id === ref.id))
        .map((ref) => assetStorage.deleteAsset(ref.id)),
    );
  }
}

/** Geometry stays in artboard space during editing. Normalize only at commit. */
export function savePath(
  projectId: string,
  boardId: string,
  nodes: PathSegment[],
  name: string,
  original?: ShapeLayer,
) {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find((b) => b.id === boardId);
  if (
    !board ||
    activeArtboardId(project) !== boardId ||
    (original && (!board.layers.includes(original) || original.locked))
  )
    throw Error('Path changed');
  const defaults = useUiStore.getState().shapeDefaults;
  const source = original ?? createShapeLayer('path', 0, 0, 1, 1, defaults);
  const next = shapeLayerSchema.parse({
    ...source,
    ...pathBox(nodes),
    name,
    ...(!original && !nodes.at(-1)?.close
      ? { fill: { type: 'solid', color: 'transparent' } }
      : {}),
  });
  commitPath(project, next, original ? [original.id] : [], !!original);
}
function commitPath(
  project: CalqoProject,
  layer: ShapeLayer,
  ids: string[],
  replace: boolean,
) {
  const boardId = activeArtboardId(project)!;
  const next = produce(project, (draft) => {
    const board = getArtboard(draft, boardId)!;
    if (replace)
      board.layers[board.layers.findIndex((l) => l.id === ids[0])] = layer;
    else {
      let index = board.layers.length;
      board.layers.forEach((l, i) => {
        if (ids.includes(l.id)) {
          l.visible = false;
          index = i + 1;
        }
      });
      board.layers.splice(index, 0, layer);
    }
  });
  if (documentBudgetError(next)) throw Error('Path budget');
  editProject(
    project.id,
    (draft) => {
      draft.artboards = next.artboards;
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(layer.id);
}

/**
 * Compute a boolean result without touching the project, for the on-canvas
 * preview shown before applying it. Returns path data in artboard space, or
 * null when the selection can't be combined.
 */
export async function previewPathOperation(
  projectId: string,
  ids: string[],
  action: 'union' | 'subtract' | 'intersect' | 'exclude',
  locale: string,
): Promise<{ d: string; fillRule: 'nonzero' | 'evenodd' } | null> {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  if (!board || ids.length < 2) return null;
  // Same stacking order as pathOperation, so the preview matches the result.
  const layers = board.layers.filter(
    (l): l is ShapeLayer => ids.includes(l.id) && l.type === 'shape',
  );
  if (
    layers.length !== ids.length ||
    layers.some((l) => l.locked || !l.visible || l.shape === 'arrow')
  )
    return null;
  try {
    const { operate } = await import('../paths/operations');
    const { pathData } = await import('../paths/geometry');
    const { nodes, fillRule } = await operate(layers, action, locale);
    return nodes.length >= 2 ? { d: pathData(nodes), fillRule } : null;
  } catch {
    return null;
  }
}

export async function pathOperation(
  projectId: string,
  ids: string[],
  action: import('../paths/operations').PathAction,
  locale: string,
  name: string,
) {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  if (!board) throw Error('Missing artboard');
  // Stacking order defines subtraction: cut upper shapes from the bottom one.
  const layers = board.layers
    .filter((l) => ids.includes(l.id))
    .map((l) => {
      if (
        l.locked ||
        !l.visible ||
        (l.type !== 'shape' && l.type !== 'text') ||
        (l.type === 'shape' && l.shape === 'arrow')
      )
        throw Error('Unsupported layer');
      return l;
    });
  if (!layers.length || layers.length !== ids.length)
    throw Error('Invalid selection');
  const single = action === 'convert' || action === 'simplify';
  if (
    single
      ? ids.length !== 1
      : ids.length < 2 || layers.some((l) => l.type === 'text')
  )
    throw Error('Invalid path operands');
  const { operate } = await import('../paths/operations');
  const { nodes, ...paint } = await operate(layers, action, locale);
  if (
    projectStore.getState().projects[projectId] !== project ||
    activeArtboardId(project) !== board.id ||
    nodes.length < 2
  )
    throw Error('Empty or stale result');
  const first = layers[0];
  const replace = layers.length === 1 && first.type === 'shape';
  const layer = shapeLayerSchema.parse({
    ...baseLayer(name, 0, 0, 1, 1),
    ...(replace
      ? { id: first.id, layerMask: first.layerMask, animation: first.animation }
      : {}),
    opacity: first.opacity,
    effects: first.effects,
    sticker: first.sticker,
    blendMode: first.blendMode,
    type: 'shape',
    shape: 'path',
    ...paint,
    ...pathBox(nodes),
  });
  commitPath(project, layer, ids, replace);
}

/** Put a text layer on a path layer's baseline as one undoable edit (1.0 B7).
 * The text copies the path's box, rotation and normalised segments, so it
 * keeps its shape when the path is later edited or deleted. The path is
 * hidden, not removed, and stays available for undo or further edits. */
export function placeTextOnPath(
  projectId: string,
  textId: string,
  pathId: string,
): void {
  const project = projectStore.getState().projects[projectId];
  const board = project?.artboards.find(
    (b) => b.id === activeArtboardId(project),
  );
  const text = board && findLayer(board.layers, textId);
  const path = board && findLayer(board.layers, pathId);
  if (
    !board ||
    text?.type !== 'text' ||
    path?.type !== 'shape' ||
    path.shape !== 'path' ||
    !path.pathSegments ||
    text.locked ||
    path.locked
  )
    throw Error('Unsupported layers');
  // Both layers must share a parent so the copied box lands in the same space.
  const parentOf = (layers: CalqoLayer[], id: string): CalqoLayer[] | null => {
    if (layers.some((l) => l.id === id)) return layers;
    for (const l of layers)
      if (isGroupLayer(l)) {
        const found = parentOf(l.children, id);
        if (found) return found;
      }
    return null;
  };
  if (parentOf(board.layers, textId) !== parentOf(board.layers, pathId))
    throw Error('Different parents');
  const segments = path.pathSegments;
  editProject(
    projectId,
    (draft) => {
      const layers = getArtboard(draft, board.id)!.layers;
      const target = findLayer(layers, textId);
      const source = findLayer(layers, pathId);
      if (target?.type !== 'text' || !source) return;
      target.x = path.x;
      target.y = path.y;
      target.w = path.w;
      target.h = path.h;
      target.rotation = path.rotation;
      target.textEffects = {
        ...target.textEffects,
        shape: { kind: 'path', segments: structuredClone(segments) },
      };
      source.visible = false;
    },
    { undoable: true },
  );
  selectionStore.getState().selectOne(textId);
}
