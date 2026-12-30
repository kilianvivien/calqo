import { current, isDraft, produce, type Draft } from 'immer';
import {
  ARTBOARD_PRESETS,
  artboardSchema,
  createArtboard,
  layerAnimationSchema,
  DEFAULT_SCENE_DURATION_MS,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type GroupLayer,
  type LayerAnimation,
  type PaintValue,
} from '@/lib/schema';
import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import { resizeCopy } from '@/editor/resize/magicResize';
import {
  applyLayerPatch,
  boundingBox,
  clipMaskProblem,
  flattenLayers,
  isGroupLayer,
  moveInArray,
  removeLayer,
  updateLayer,
  walkSiblings,
  type LayerPatch,
} from '@/editor/utils/layers';
import {
  validatePresetAnimation,
  type AnimationValidationCode,
} from '@/editor/animation/validate';
import type { PresetLayerKind, PresetSlot } from '@/editor/animation/presets';
import { basicOutline, outlineOfLayer } from '@/editor/animation/morph';
import { paintPropsFor } from '@/editor/animation/paint';
import {
  isEmptyAnimation,
  withDistance,
  isMotionProp,
  propertyValueAt,
  removePropertyKeyframe,
  removePropertyTrack,
  setPropertyKeyframe,
  type TrackEdit,
} from '@/editor/animation/tracks';
import { validateSceneSequence } from '@/editor/animation/sceneSequence';
import {
  copyPaint,
  hasMotionKeyframeAt,
  isEditableMotion,
  motionKeyframeTimes,
  motionPoseAt,
  removeMotionKeyframe,
  rescaleCustomWindows,
  upsertMotionKeyframe,
} from '@/editor/animation/keyframes';
import {
  applyAddContentLocale,
  applyCarousel,
  applySetActiveContentLocale,
  editProject,
} from '@/editor/commands/projectCommands';
import {
  detectListOverflow,
  detectTextOverflow,
} from '@/editor/i18n-content/translationPipeline';
import { applyThemeToDraft } from '@/editor/themes/applyTheme';
import { DESIGN_THEMES } from '@/editor/themes/catalog';
import {
  applyMotionToDraft,
  handMadeMotion,
  MOTION_THEMES,
} from '@/editor/themes/motionThemes';
import { createId } from '@/lib/utils/ids';
import { misplacedFieldHints } from './fieldHints';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import {
  applyOperationsInputSchema,
  MAX_BATCH_BYTES,
  MAX_LAYERS_PER_ARTBOARD,
  McpOperationError,
  type ApplyOperationsInput,
  type ApplyOperationsResult,
  type McpErrorCode,
  type McpOperation,
} from './operationSchemas';

/** Executes validated MCP operation batches through the normal command path:
 * every batch is simulated on a clone first (atomicity), then committed as one
 * undoable `editProject` recipe so agent edits behave like user edits. */

function fail(
  code: McpErrorCode,
  message: string,
  recoverable = true,
  details?: unknown,
): never {
  throw new McpOperationError({ code, message, recoverable, details });
}

/** The project's `updatedAt` doubles as the optimistic-concurrency revision:
 * every mutation restamps it, so an agent holding an old value is stale. */
export function projectRevision(project: CalqoProject): string {
  return project.updatedAt;
}

export function resolveMcpProject(projectId?: string): CalqoProject {
  const id =
    projectId ?? workspaceStore.getState().activeProjectId ?? undefined;
  if (!id) {
    fail(
      'PROJECT_NOT_FOUND',
      'No project is open. Call calqo_create_project first.',
    );
  }
  const project = projectStore.getState().projects[id];
  if (!project) {
    fail('PROJECT_NOT_FOUND', `Project "${id}" is not open in Calqo.`, true, {
      openProjectIds: Object.keys(projectStore.getState().projects),
    });
  }
  return project;
}

export function resolveMcpArtboard(
  project: CalqoProject,
  artboardId?: string,
): CalqoArtboard {
  const id =
    artboardId ??
    (workspaceStore.getState().activeProjectId === project.id
      ? selectionStore.getState().activeArtboardId
      : undefined) ??
    project.artboards[0]?.id;
  const artboard = project.artboards.find((candidate) => candidate.id === id);
  if (!artboard) {
    fail(
      'ARTBOARD_NOT_FOUND',
      `Artboard "${id}" does not exist in this project.`,
      true,
      {
        artboardIds: project.artboards.map((candidate) => candidate.id),
      },
    );
  }
  return artboard;
}

/** Every id already used anywhere in the project (layers, list rows, artboards). */
function collectUsedIds(project: CalqoProject): Set<string> {
  const used = new Set<string>();
  for (const artboard of project.artboards) {
    used.add(artboard.id);
    for (const layer of flattenLayers(artboard.layers)) {
      used.add(layer.id);
      if (layer.type === 'list')
        layer.items.forEach((item) => used.add(item.id));
      if (layer.type === 'chart')
        for (const { id } of [...layer.data.columns, ...layer.data.rows])
          used.add(id);
    }
  }
  return used;
}

/** Honour agent-provided ids when they are free; mint replacements on
 * collision (recorded in `idMap` so the agent can keep referencing its own
 * handles). Mutates the (already cloned) layer tree in place. */
function reassignCollidingIds(
  layer: CalqoLayer,
  used: Set<string>,
  idMap: Record<string, string>,
): void {
  const claim = (id: string, prefix: string): string => {
    if (id && !used.has(id)) {
      used.add(id);
      return id;
    }
    const minted = createId(prefix);
    used.add(minted);
    if (id) idMap[id] = minted;
    return minted;
  };
  layer.id = claim(layer.id, 'layer');
  if (layer.type === 'list') {
    layer.items.forEach((item) => {
      item.id = claim(item.id, 'item');
    });
  }
  if (layer.type === 'chart') {
    for (const column of layer.data.columns) column.id = claim(column.id, 'col');
    for (const row of layer.data.rows) row.id = claim(row.id, 'row');
  }
  if (isGroupLayer(layer)) {
    layer.children.forEach((child) => reassignCollidingIds(child, used, idMap));
  }
}

interface NormalizedBatch {
  operations: McpOperation[];
  idMap: Record<string, string>;
  /** Pre-minted artboard ids for addArtboard ops, in op order. */
  artboardIds: string[];
}

/** Resolve final ids for everything the batch creates, before any apply, so
 * the simulate and commit passes produce identical documents. */
function normalizeBatch(
  project: CalqoProject,
  operations: McpOperation[],
): NormalizedBatch {
  const used = collectUsedIds(project);
  const idMap: Record<string, string> = {};
  const artboardIds: string[] = [];
  const normalized = operations.map((operation) => {
    if (operation.type === 'addLayer') {
      const layer = structuredClone(operation.layer);
      reassignCollidingIds(layer, used, idMap);
      return { ...operation, layer };
    }
    if (operation.type === 'addArtboard') {
      const id = createId('ab');
      used.add(id);
      artboardIds.push(id);
    }
    return operation;
  });
  // A clip that names a re-minted layer has to follow it. This needs the final
  // map, because the source may come later in the batch.
  for (const [index, operation] of normalized.entries()) {
    if (operation.type === 'addLayer') {
      for (const layer of flattenLayers([operation.layer])) {
        if (layer.layerMask?.kind === 'clip')
          layer.layerMask.sourceId = mappedId(layer.layerMask.sourceId, idMap);
      }
    } else if (
      operation.type === 'updateLayer' &&
      operation.patch.layerMask?.kind === 'clip'
    ) {
      const { layerMask } = operation.patch;
      normalized[index] = {
        ...operation,
        patch: {
          ...operation.patch,
          layerMask: {
            ...layerMask,
            sourceId: mappedId(layerMask.sourceId, idMap),
          },
        },
      };
    }
  }
  return { operations: normalized, idMap, artboardIds };
}

/** Remap operation references through the collision id map so an agent batch
 * that adds a layer and immediately updates it keeps working after re-minting. */
function mappedId(id: string, idMap: Record<string, string>): string {
  return idMap[id] ?? id;
}

interface ApplyOutcome {
  changedLayerIds: string[];
  addedTopLevelIds: string[];
  createdArtboardIds: string[];
  warnings: string[];
  /** Artboard to focus after commit (setActiveArtboard op). */
  focusArtboardId: string | null;
}

function countLayers(layers: CalqoLayer[]): number {
  return flattenLayers(layers).length;
}

function warnIfOutOfBounds(
  layer: CalqoLayer,
  artboard: CalqoArtboard | Draft<CalqoArtboard>,
  warnings: string[],
): void {
  if (
    layer.x + layer.w < 0 ||
    layer.y + layer.h < 0 ||
    layer.x > artboard.width ||
    layer.y > artboard.height
  ) {
    warnings.push(
      `Layer "${layer.name}" (${layer.id}) is entirely outside artboard bounds ` +
        `${artboard.width}x${artboard.height}.`,
    );
  }
}

function warnIfTextOverflows(
  layer: CalqoLayer,
  activeLocale: string,
  warnings: string[],
): void {
  const overflow =
    layer.type === 'text'
      ? detectTextOverflow(layer, activeLocale)
      : layer.type === 'list'
        ? detectListOverflow(layer, activeLocale)
        : undefined;
  if (!overflow?.hasOverflow) return;
  warnings.push(
    `Text in layer "${layer.name}" (${layer.id}) overflows its ${layer.w}x${layer.h} box ` +
      `for locale "${activeLocale}"; ${overflow.suggestedAction === 'reduce-font' ? 'reduce the font size or enlarge the box' : 'enlarge the box or shorten the copy'}.`,
  );
}

function sceneDurationOfArtboard(
  artboard: CalqoArtboard | Draft<CalqoArtboard>,
): number {
  return artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
}

/** Find a layer anywhere in the tree (top-level or nested in a group). */
function findLayerDeep(
  layers: CalqoLayer[],
  id: string,
): CalqoLayer | undefined {
  return flattenLayers(layers).find((layer) => layer.id === id);
}

/** Agent-facing message for a preset-animation validation failure. */
function presetValidationMessage(
  code: AnimationValidationCode,
  slot?: PresetSlot,
): string {
  const where = slot ? ` (${slot} slot)` : '';
  switch (code) {
    case 'preset-disabled':
      return `That preset is not enabled yet${where}. Text-reveal presets are gated.`;
    case 'unsupported-slot':
      return `That preset cannot be used in the ${slot ?? 'given'} slot.`;
    case 'unsupported-layer-kind':
      return `That preset does not support this layer kind${where}.`;
    case 'window-exceeds-scene':
      return `The preset's timing falls outside the scene duration${where}. Shorten the duration/delay or lengthen the scene.`;
    case 'slot-window-overlap':
      return 'The enter and exit animations overlap in time; adjust their durations or delays.';
    case 'invalid':
    default:
      return `The animation is invalid${where}.`;
  }
}

/** Agent-facing message when a property track cannot take an edit. */
function trackEditMessage(
  reason: Extract<TrackEdit, { ok: false }>['reason'],
  prop: string,
): string {
  switch (reason) {
    case 'kind':
      return 'Only closed shapes and paths can morph. Lines, arrows and brush strokes have no outline.';
    case 'open':
      return 'One outline is open and the other is closed, so they cannot morph into each other.';
    case 'parts':
      return 'The outlines have a different number of separate parts (such as holes), so they cannot morph into each other.';
    case 'points':
      return 'The two outlines together have too many points to morph.';
    case 'unsupported':
      return `This layer does not have the property "${prop}", or the value has the wrong type.`;
    case 'last':
      return 'A track keeps a keyframe at its start and end. Use removeLayerPropertyTrack to stop animating the property.';
    case 'missing':
      return `There is no such keyframe for "${prop}" on this layer.`;
  }
}

/** Agent-facing message when compact keyframe editing meets an animation it
 * cannot extend. Both modes are recoverable, but only by an explicit choice the
 * agent has to make — never by silently discarding the user's motion. */
function motionModeConflictMessage(animation: LayerAnimation): string {
  return animation.mode === 'preset'
    ? 'This layer is animated with effect presets, and presets and keyframes are mutually exclusive. Call clearLayerAnimation first if you mean to replace them.'
    : "This layer's custom windows are not Calqo's compact keyframe lane. Call clearLayerAnimation first to start a lane, or keep editing it with setLayerCustomWindows.";
}

/** Apply a normalized batch to a project document (clone during simulation,
 * immer draft during commit). Throws `McpOperationError` on the first invalid
 * operation — callers rely on the simulate pass to keep commits atomic. */
export function applyBatchToProject(
  project: CalqoProject | Draft<CalqoProject>,
  artboardId: string,
  batch: NormalizedBatch,
): ApplyOutcome {
  const outcome: ApplyOutcome = {
    changedLayerIds: [],
    addedTopLevelIds: [],
    createdArtboardIds: [],
    warnings: [],
    focusArtboardId: null,
  };
  const artboard = project.artboards.find(
    (candidate) => candidate.id === artboardId,
  );
  if (!artboard) {
    fail('ARTBOARD_NOT_FOUND', `Artboard "${artboardId}" does not exist.`);
  }
  const layers = () => artboard.layers as CalqoLayer[];
  let artboardCursor = 0;

  for (const [index, operation] of batch.operations.entries()) {
    // Explicit annotation so TS narrows on the never-returning call.
    const opFail: (
      code: McpErrorCode,
      message: string,
      details?: unknown,
    ) => never = (code, message, details) =>
      fail(
        code,
        `operations[${index}] (${operation.type}): ${message}`,
        true,
        details,
      );

    switch (operation.type) {
      case 'addLayer': {
        if (
          countLayers(layers()) + countLayers([operation.layer]) >
          MAX_LAYERS_PER_ARTBOARD
        ) {
          opFail(
            'VALIDATION_FAILED',
            `Adding this layer would exceed the ${MAX_LAYERS_PER_ARTBOARD}-layer cap per artboard. Delete or group layers first.`,
          );
        }
        const layer = structuredClone(operation.layer);
        const insertAt = Math.min(
          operation.index ?? layers().length,
          layers().length,
        );
        layers().splice(insertAt, 0, layer);
        warnIfOutOfBounds(layer, artboard, outcome.warnings);
        warnIfTextOverflows(
          layer,
          project.activeContentLocale,
          outcome.warnings,
        );
        outcome.changedLayerIds.push(layer.id);
        outcome.addedTopLevelIds.push(layer.id);
        break;
      }
      case 'updateLayer': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const updated = updateLayer(layers(), layerId, (layer) => {
          applyLayerPatch(layer, operation.patch as LayerPatch);
          warnIfOutOfBounds(layer, artboard, outcome.warnings);
          warnIfTextOverflows(
            layer,
            project.activeContentLocale,
            outcome.warnings,
          );
        });
        if (!updated)
          opFail(
            'LAYER_NOT_FOUND',
            `Layer "${layerId}" not found on this artboard.`,
          );
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'deleteLayers': {
        for (const rawId of operation.layerIds) {
          const layerId = mappedId(rawId, batch.idMap);
          const removed = removeLayer(layers(), layerId);
          if (!removed)
            opFail(
              'LAYER_NOT_FOUND',
              `Layer "${layerId}" not found on this artboard.`,
            );
          outcome.changedLayerIds.push(layerId);
        }
        break;
      }
      case 'reorderLayer': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const from = layers().findIndex((layer) => layer.id === layerId);
        if (from < 0) {
          opFail(
            'LAYER_NOT_FOUND',
            `Layer "${layerId}" is not a top-level layer of this artboard.`,
          );
        }
        const to = Math.min(operation.toIndex, layers().length - 1);
        artboard.layers = moveInArray(layers(), from, to);
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'groupLayers': {
        const ids = operation.layerIds.map((id) => mappedId(id, batch.idMap));
        const ordered = layers().filter((layer) => ids.includes(layer.id));
        if (ordered.length !== ids.length) {
          const found = new Set(ordered.map((layer) => layer.id));
          opFail(
            'LAYER_NOT_FOUND',
            `Layers must be top-level on this artboard.`,
            {
              missing: ids.filter((id) => !found.has(id)),
            },
          );
        }
        const box = boundingBox(ordered);
        const topIndex = Math.max(
          ...ordered.map((layer) =>
            layers().findIndex((candidate) => candidate.id === layer.id),
          ),
        );
        const children = ordered
          .map((layer) => {
            const removed = removeLayer(layers(), layer.id);
            if (removed) {
              removed.x -= box.x;
              removed.y -= box.y;
            }
            return removed;
          })
          .filter((layer): layer is CalqoLayer => Boolean(layer));
        const group: GroupLayer = {
          id: createId('layer'),
          name: operation.name ?? 'Group',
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
        const insertAt = Math.min(
          topIndex - children.length + 1,
          layers().length,
        );
        layers().splice(Math.max(0, insertAt), 0, group);
        outcome.changedLayerIds.push(group.id);
        outcome.addedTopLevelIds.push(group.id);
        break;
      }
      case 'ungroupLayer': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const index = layers().findIndex((layer) => layer.id === layerId);
        const group = index >= 0 ? layers()[index] : null;
        if (!group || !isGroupLayer(group)) {
          opFail(
            'LAYER_NOT_FOUND',
            `Layer "${layerId}" is not a top-level group.`,
          );
        }
        const children = group.children.map((child) => {
          child.x += group.x;
          child.y += group.y;
          outcome.changedLayerIds.push(child.id);
          return child;
        });
        layers().splice(index, 1, ...children);
        break;
      }
      case 'addArtboard': {
        if (project.artboards.length >= DOCUMENT_LIMITS.artboards) {
          opFail(
            'VALIDATION_FAILED',
            `The project already has ${DOCUMENT_LIMITS.artboards} artboards.`,
          );
        }
        const created = createArtboard(operation.preset, operation.name);
        created.id = batch.artboardIds[artboardCursor++] ?? created.id;
        project.artboards.push(created);
        outcome.createdArtboardIds.push(created.id);
        break;
      }
      case 'resizeArtboard': {
        const abId = operation.artboardId ?? artboard.id;
        const at = project.artboards.findIndex((item) => item.id === abId);
        if (at < 0) {
          opFail('ARTBOARD_NOT_FOUND', `Artboard "${abId}" does not exist.`);
        }
        if (
          project.artboards.length + operation.presets.length >
          DOCUMENT_LIMITS.artboards
        ) {
          opFail(
            'VALIDATION_FAILED',
            `A project holds at most ${DOCUMENT_LIMITS.artboards} artboards.`,
          );
        }
        const draft = project.artboards[at];
        const source = (
          isDraft(draft) ? current(draft) : draft
        ) as CalqoArtboard;
        const copies = operation.presets.map((preset) => {
          const parsed = artboardSchema.safeParse(
            resizeCopy(source, ARTBOARD_PRESETS[preset], [
              ...project.contentLocales,
            ]),
          );
          if (!parsed.success) {
            opFail(
              'VALIDATION_FAILED',
              `This artboard cannot be resized to "${preset}": ${parsed.error.issues[0]?.message ?? 'schema error'}.`,
            );
          }
          return parsed.data;
        });
        project.artboards.splice(at + 1, 0, ...copies);
        for (const copy of copies) {
          outcome.createdArtboardIds.push(copy.id);
          for (const layer of flattenLayers(copy.layers))
            warnIfTextOverflows(
              layer,
              project.activeContentLocale,
              outcome.warnings,
            );
        }
        break;
      }
      case 'applyTheme':
      case 'applyMotionTheme': {
        const missing = operation.artboardIds?.find(
          (id) => !project.artboards.some((item) => item.id === id),
        );
        if (missing)
          opFail('ARTBOARD_NOT_FOUND', `Artboard "${missing}" does not exist.`);
        for (const board of project.artboards)
          if (!operation.artboardIds || operation.artboardIds.includes(board.id))
            outcome.changedLayerIds.push(
              ...flattenLayers(board.layers as CalqoLayer[]).map((l) => l.id),
            );
        if (operation.type === 'applyMotionTheme') {
          const kept = operation.replaceCustom
            ? 0
            : handMadeMotion(project, operation.artboardIds).length;
          if (kept)
            outcome.warnings.push(
              `${kept} layer(s) kept the motion the user set by hand.`,
            );
          applyMotionToDraft(project, {
            theme: MOTION_THEMES.find((item) => item.id === operation.theme)!,
            pace: operation.pace,
            intensity: operation.intensity,
            artboardIds: operation.artboardIds,
            replaceCustom: operation.replaceCustom,
          });
          break;
        }
        const summary = applyThemeToDraft(project, {
          theme: DESIGN_THEMES.find((item) => item.id === operation.theme)!,
          variant: operation.variant,
          shuffle: operation.shuffle,
          artboardIds: operation.artboardIds,
        });
        if (summary.linked)
          outcome.warnings.push(
            `${summary.linked} layer(s) kept their brand colors or styles.`,
          );
        if (summary.shared)
          outcome.warnings.push(
            `${summary.shared} component(s) also used elsewhere were left as they are.`,
          );
        break;
      }
      case 'setCarousel': {
        const missing = operation.artboardIds.filter(
          (id) => !project.artboards.some((item) => item.id === id),
        );
        if (missing.length) {
          opFail(
            'ARTBOARD_NOT_FOUND',
            `Artboard "${missing[0]}" does not exist.`,
          );
        }
        if (
          !applyCarousel(project, operation.artboardIds, operation.carousel)
        ) {
          opFail(
            'VALIDATION_FAILED',
            'A carousel needs at least two artboards of the same size that are not part of another carousel.',
          );
        }
        break;
      }
      case 'setActiveArtboard': {
        const exists = project.artboards.some(
          (candidate) => candidate.id === operation.artboardId,
        );
        if (!exists) {
          opFail(
            'ARTBOARD_NOT_FOUND',
            `Artboard "${operation.artboardId}" does not exist.`,
          );
        }
        outcome.focusArtboardId = operation.artboardId;
        break;
      }
      case 'setArtboardBackground': {
        const abId = operation.artboardId ?? artboard.id;
        const target = project.artboards.find((candidate) => candidate.id === abId);
        if (!target) {
          opFail('ARTBOARD_NOT_FOUND', `Artboard "${abId}" does not exist.`);
        }
        target.background = structuredClone(operation.background);
        break;
      }
      case 'addContentLocale': {
        applyAddContentLocale(project, operation.locale, {
          copyFrom: operation.copyFrom,
        });
        break;
      }
      case 'setActiveContentLocale': {
        if (!project.contentLocales.includes(operation.locale)) {
          opFail(
            'VALIDATION_FAILED',
            `Content locale "${operation.locale}" is not registered. Add it with addContentLocale first.`,
            { contentLocales: project.contentLocales },
          );
        }
        applySetActiveContentLocale(project, operation.locale);
        break;
      }
      case 'setLayerPreset': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const layer = findLayerDeep(layers(), layerId);
        if (!layer) {
          opFail('LAYER_NOT_FOUND', `Layer "${layerId}" not found on this artboard.`);
        }
        // Preset authoring replaces any custom animation (strict either/or, §4.1).
        const candidate: Extract<LayerAnimation, { mode: 'preset' }> =
          layer.animation?.mode === 'preset'
            ? { ...layer.animation }
            : { mode: 'preset', ...copyPaint(layer.animation) };
        if (operation.preset) candidate[operation.slot as PresetSlot] = operation.preset;
        else delete candidate[operation.slot as PresetSlot];
        const empty = isEmptyAnimation(candidate);
        if (!empty) {
          const validation = validatePresetAnimation(
            candidate,
            layer.type as PresetLayerKind,
            sceneDurationOfArtboard(artboard),
          );
          if (!validation.ok) {
            opFail(
              'VALIDATION_FAILED',
              presetValidationMessage(validation.code, validation.slot),
            );
          }
        }
        updateLayer(layers(), layerId, (target) => {
          if (empty) delete target.animation;
          else target.animation = candidate;
        });
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'setLayerCustomWindows': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const layer = findLayerDeep(layers(), layerId);
        if (!layer) {
          opFail('LAYER_NOT_FOUND', `Layer "${layerId}" not found on this artboard.`);
        }
        const candidate: LayerAnimation = {
          mode: 'custom',
          windows: operation.windows,
          ...copyPaint(layer.animation),
        };
        const parsed = layerAnimationSchema.safeParse(candidate);
        if (!parsed.success) {
          opFail('VALIDATION_FAILED', `Custom windows are invalid: ${parsed.error.issues[0]?.message ?? 'schema error'}.`);
        }
        const sceneDur = sceneDurationOfArtboard(artboard);
        for (const window of operation.windows) {
          const end = window.start + window.duration;
          if (window.start < 0 || end > sceneDur) {
            opFail(
              'VALIDATION_FAILED',
              `A custom window [${window.start}, ${end}]ms falls outside the ${sceneDur}ms scene.`,
            );
          }
        }
        updateLayer(layers(), layerId, (target) => {
          target.animation = parsed.data;
        });
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'setLayerMotionKeyframe': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const layer = findLayerDeep(layers(), layerId);
        if (!layer) {
          opFail('LAYER_NOT_FOUND', `Layer "${layerId}" not found on this artboard.`);
        }
        const sceneDur = sceneDurationOfArtboard(artboard);
        if (operation.timeMs > sceneDur) {
          opFail(
            'VALIDATION_FAILED',
            `timeMs ${operation.timeMs} falls outside the ${sceneDur}ms scene.`,
          );
        }
        if (
          layer.animation &&
          !isEmptyAnimation({ ...layer.animation, paint: undefined }) &&
          !isEditableMotion(layer.animation, sceneDur)
        ) {
          opFail('VALIDATION_FAILED', motionModeConflictMessage(layer.animation));
        }
        // Unspecified properties inherit the pose the layer already shows at
        // this time, so a partial pose is a targeted edit and an empty one is
        // an inert insertion — the same semantics as the app's keyframe lane.
        const pose = {
          ...motionPoseAt(layer.animation, sceneDur, operation.timeMs),
          ...operation.pose,
        };
        const candidate = upsertMotionKeyframe(
          layer.animation,
          sceneDur,
          operation.timeMs,
          pose,
          operation.easing,
        );
        const parsed = layerAnimationSchema.safeParse(candidate);
        if (!parsed.success) {
          opFail(
            'VALIDATION_FAILED',
            `The pose is invalid: ${parsed.error.issues[0]?.message ?? 'schema error'}.`,
          );
        }
        updateLayer(layers(), layerId, (target) => {
          target.animation = parsed.data;
        });
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'deleteLayerMotionKeyframe': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const layer = findLayerDeep(layers(), layerId);
        if (!layer) {
          opFail('LAYER_NOT_FOUND', `Layer "${layerId}" not found on this artboard.`);
        }
        const sceneDur = sceneDurationOfArtboard(artboard);
        if (!isEditableMotion(layer.animation, sceneDur)) {
          opFail(
            'VALIDATION_FAILED',
            'This layer has no keyframe lane to delete a pose from.',
          );
        }
        if (!hasMotionKeyframeAt(layer.animation, sceneDur, operation.timeMs)) {
          opFail(
            'VALIDATION_FAILED',
            `No pose at ${Math.round(operation.timeMs)}ms. Existing poses: ` +
              `${motionKeyframeTimes(layer.animation, sceneDur).join(', ')}ms.`,
          );
        }
        const next = removeMotionKeyframe(layer.animation, sceneDur, operation.timeMs);
        if (!next) {
          opFail(
            'VALIDATION_FAILED',
            'The first and last poses define the scene and cannot be deleted, ' +
              'and a lane keeps at least two poses. Use clearLayerAnimation to remove the motion.',
          );
        }
        updateLayer(layers(), layerId, (target) => {
          target.animation = next;
        });
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'setLayerPropertyKeyframe':
      case 'deleteLayerPropertyKeyframe':
      case 'removeLayerPropertyTrack': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const layer = findLayerDeep(layers(), layerId);
        if (!layer) {
          opFail('LAYER_NOT_FOUND', `Layer "${layerId}" not found on this artboard.`);
        }
        const sceneDur = sceneDurationOfArtboard(artboard);
        const { prop } = operation;
        if ('timeMs' in operation && operation.timeMs > sceneDur) {
          opFail(
            'VALIDATION_FAILED',
            `timeMs ${operation.timeMs} falls outside the ${sceneDur}ms scene.`,
          );
        }
        if (
          isMotionProp(prop) &&
          layer.animation &&
          !isEmptyAnimation({ ...layer.animation, paint: undefined }) &&
          !isEditableMotion(layer.animation, sceneDur)
        ) {
          opFail('VALIDATION_FAILED', motionModeConflictMessage(layer.animation));
        }
        let edit: TrackEdit;
        if (operation.type === 'setLayerPropertyKeyframe') {
          let value: PaintValue | null =
            operation.value ??
            propertyValueAt(layer, prop, sceneDur, operation.timeMs);
          if (operation.morphTo) {
            if ('shape' in operation.morphTo)
              value = basicOutline(operation.morphTo.shape);
            else {
              const target = findLayerDeep(
                layers(),
                mappedId(operation.morphTo.layerId, batch.idMap),
              );
              value = target ? outlineOfLayer(target) : null;
              if (!value) opFail('VALIDATION_FAILED', trackEditMessage('kind', prop));
            }
          }
          edit =
            value === null
              ? { ok: false, reason: 'unsupported' }
              : setPropertyKeyframe(
                  layer,
                  prop,
                  sceneDur,
                  operation.timeMs,
                  value,
                  operation.easing,
                );
        } else if (operation.type === 'deleteLayerPropertyKeyframe') {
          edit = removePropertyKeyframe(
            layer.animation,
            prop,
            sceneDur,
            operation.timeMs,
          );
        } else edit = removePropertyTrack(layer.animation, prop, sceneDur);
        if (!edit.ok) {
          const supported = paintPropsFor(layer);
          opFail(
            'VALIDATION_FAILED',
            trackEditMessage(edit.reason, prop),
            edit.reason === 'unsupported' ? { supported } : undefined,
          );
        }
        const { animation } = edit;
        const parsed = animation && layerAnimationSchema.safeParse(animation);
        if (parsed && !parsed.success) {
          opFail(
            'VALIDATION_FAILED',
            `The value does not fit "${prop}": ${parsed.error.issues[0]?.message ?? 'schema error'}.`,
          );
        }
        updateLayer(layers(), layerId, (target) => {
          if (parsed) target.animation = parsed.data;
          else delete target.animation;
        });
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'clearLayerAnimation': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const updated = updateLayer(layers(), layerId, (target) => {
          delete target.animation;
        });
        if (!updated) {
          opFail('LAYER_NOT_FOUND', `Layer "${layerId}" not found on this artboard.`);
        }
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'setCamera': {
        const abId = operation.artboardId ?? artboard.id;
        const target = project.artboards.find((a) => a.id === abId);
        if (!target)
          opFail('ARTBOARD_NOT_FOUND', `Artboard "${abId}" does not exist.`);
        if (operation.camera) target.camera = operation.camera;
        else delete target.camera;
        break;
      }
      case 'setLayerDistance': {
        const layerId = mappedId(operation.layerId, batch.idMap);
        const layer = layers().find((own) => own.id === layerId);
        if (!layer)
          opFail(
            'LAYER_NOT_FOUND',
            `Layer "${layerId}" is not a top-level layer of this artboard.`,
          );
        const next = withDistance(layer.animation, operation.distance);
        if (next) layer.animation = next;
        else delete layer.animation;
        outcome.changedLayerIds.push(layerId);
        break;
      }
      case 'setSceneDuration': {
        const abId = operation.artboardId ?? artboard.id;
        const target = project.artboards.find((a) => a.id === abId);
        if (!target) {
          opFail('ARTBOARD_NOT_FOUND', `Artboard "${abId}" does not exist.`);
        }
        const duration = Math.round(operation.durationMs);
        const previous = sceneDurationOfArtboard(target);
        // Stretch custom windows with the scene, exactly as the user command
        // does: otherwise shrinking leaves out-of-scene windows the project
        // schema rejects, and growing breaks compact keyframe alignment.
        rescaleCustomWindows(
          target.layers as CalqoLayer[],
          previous > 0 ? duration / previous : 1,
        );
        target.timing = { duration };
        break;
      }
      case 'setClipFps': {
        project.clipSettings = {
          ...(project.clipSettings ?? { fps: 30 }),
          fps: operation.fps,
        };
        break;
      }
      case 'setClipScenes':
      case 'reorderScene':
      case 'setSceneTransition': {
        const fps = project.clipSettings?.fps ?? 30;
        const current = project.clipSettings?.scenes
          ? project.clipSettings.scenes.map((s) => ({ ...s }))
          : [];
        let next = current;
        if (operation.type === 'setClipScenes') {
          next = operation.scenes.map((s) => ({ ...s }));
        } else if (operation.type === 'reorderScene') {
          if (
            operation.from < 0 ||
            operation.from >= current.length ||
            operation.to < 0 ||
            operation.to >= current.length
          ) {
            opFail('VALIDATION_FAILED', `Scene index out of range (have ${current.length} scenes).`);
          }
          const [moved] = next.splice(operation.from, 1);
          next.splice(operation.to, 0, moved);
        } else {
          if (operation.index < 0 || operation.index >= current.length) {
            opFail('VALIDATION_FAILED', `Scene index out of range (have ${current.length} scenes).`);
          }
          next[operation.index] = {
            ...next[operation.index],
            transition: operation.transition,
            transitionDurationMs:
              operation.transition === 'cut' ? undefined : operation.transitionDurationMs,
          };
        }
        const candidate = { ...project, clipSettings: { fps, scenes: next } } as CalqoProject;
        const issues = validateSceneSequence(candidate);
        if (issues.length > 0) {
          opFail(
            'VALIDATION_FAILED',
            `Scene sequence is invalid: ${issues.map((i) => i.message).join('; ')}.`,
            { issues },
          );
        }
        if (next.length === 0) {
          if (project.clipSettings) project.clipSettings.scenes = undefined;
        } else {
          project.clipSettings = { ...(project.clipSettings ?? { fps }), fps, scenes: next };
        }
        break;
      }
    }
  }
  return outcome;
}

interface ValidationIssueDetail {
  path: string;
  message: string;
  code: string;
}

function issuePath(path: PropertyKey[]): string {
  if (path.length === 0) return '(root)';
  return path
    .map((part, index) =>
      typeof part === 'number'
        ? `[${part}]`
        : `${index === 0 ? '' : '.'}${String(part)}`,
    )
    .join('');
}

/** Zod's union error normally collapses to `layer: Invalid input`. Select the
 * closest union branch and expose its leaf paths so an agent sees e.g.
 * `operations[2].layer.stroke.width` without probe/bisect calls. */
function detailedValidationIssues(
  issues: Array<Record<string, unknown>>,
  parentPath: PropertyKey[] = [],
): ValidationIssueDetail[] {
  const flattened = issues.flatMap((issue) => {
    // Zod reports paths inside a union branch relative to the union itself.
    const path = [
      ...parentPath,
      ...(Array.isArray(issue.path) ? (issue.path as PropertyKey[]) : []),
    ];
    if (issue.code === 'invalid_union' && Array.isArray(issue.errors)) {
      const candidates = issue.errors
        .map((branch) =>
          detailedValidationIssues(
            Array.isArray(branch)
              ? (branch as Array<Record<string, unknown>>)
              : [],
            path,
          ),
        )
        .filter((candidate) => candidate.length > 0)
        .sort((a, b) => a.length - b.length);
      if (candidates[0]) return candidates[0];
    }
    return [
      {
        path: issuePath(path),
        message:
          typeof issue.message === 'string' ? issue.message : 'Invalid input',
        code: typeof issue.code === 'string' ? issue.code : 'custom',
      },
    ];
  });
  return flattened.filter(
    (issue, index) =>
      flattened.findIndex(
        (candidate) =>
          candidate.path === issue.path && candidate.message === issue.message,
      ) === index,
  );
}

/** Layer types of the batch's target project, best effort: hints must never
 * replace the real validation error with a lookup failure. */
function layerTypeLookup(
  raw: unknown,
  project?: CalqoProject,
): (id: string) => string | undefined {
  let types: Map<string, string> | undefined;
  return (id) => {
    if (!types) {
      types = new Map();
      try {
        const target =
          project ??
          resolveMcpProject(
            raw && typeof raw === 'object' && 'projectId' in raw
              ? ((raw as { projectId?: string }).projectId ?? undefined)
              : undefined,
          );
        for (const board of target.artboards)
          for (const layer of flattenLayers(board.layers))
            types.set(layer.id, layer.type);
      } catch {
        // No project to consult; fall back to schema-only hints.
      }
    }
    return types.get(id);
  };
}

function parseInput(raw: unknown): ApplyOperationsInput {
  let size: number;
  try {
    size = JSON.stringify(raw)?.length ?? 0;
  } catch {
    fail('VALIDATION_FAILED', 'Input is not serializable JSON.');
  }
  if (size > MAX_BATCH_BYTES) {
    fail(
      'VALIDATION_FAILED',
      `Batch payload is ${size} bytes; the cap is ${MAX_BATCH_BYTES}. Split the work into smaller batches.`,
    );
  }
  const parsed = applyOperationsInputSchema.safeParse(raw);
  if (!parsed.success) {
    // Lead with a hint that says where a misplaced field belongs.
    const issues = [
      ...misplacedFieldHints(raw, layerTypeLookup(raw)),
      ...detailedValidationIssues(
        parsed.error.issues as unknown as Array<Record<string, unknown>>,
      ),
    ];
    const first = issues[0];
    fail(
      'VALIDATION_FAILED',
      first
        ? `Operation batch failed validation at ${first.path}: ${first.message}`
        : 'Operation batch failed validation.',
      true,
      { issues },
    );
  }
  return parsed.data;
}

const clipTargets = (project: CalqoProject) => {
  const problems = new Map<string, string>();
  for (const artboard of project.artboards)
    walkSiblings(artboard.layers, (layer, siblings) => {
      const problem = clipMaskProblem(layer, siblings);
      if (problem) problems.set(layer.id, `"${layer.name}": ${problem}`);
    });
  return problems;
};

/** The schema cannot see across layers, so check here that a batch leaves no
 * new dangling reference. Problems that were already in the project stay the
 * user's: they never block an unrelated edit. */
function checkReferences(
  before: CalqoProject,
  after: CalqoProject,
  batch: NormalizedBatch,
  outcome: ApplyOutcome,
): void {
  const usedBefore = collectAssetUsage(before);
  const roles = new Map(after.assets.map((asset) => [asset.id, asset.role]));
  const missing = [...collectAssetUsage(after).keys()].filter(
    (id) => !roles.has(id) && !usedBefore.has(id),
  );
  if (missing.length) {
    fail(
      'VALIDATION_FAILED',
      `No project asset has the id "${missing[0]}". Use an id from the project's assets. To add new artwork, pass SVG markup to calqo_insert_svg or an image file to calqo_insert_image.`,
      true,
      { missingAssetIds: missing },
    );
  }
  const lutBefore = new Set<string>();
  const luts = (project: CalqoProject, visit: (id: string) => void) => {
    for (const artboard of project.artboards)
      for (const layer of flattenLayers(artboard.layers))
        if (layer.type === 'image' && layer.filters?.lut)
          visit(layer.filters.lut.assetId);
  };
  luts(before, (id) => lutBefore.add(id));
  luts(after, (id) => {
    if (!lutBefore.has(id) && roles.get(id) !== 'lut')
      fail('VALIDATION_FAILED', `Asset "${id}" is not a LUT.`);
  });

  // A clip the batch wrote must work. One it merely orphaned gets a warning.
  const written = new Set<string>();
  for (const operation of batch.operations) {
    if (operation.type === 'addLayer')
      for (const layer of flattenLayers([operation.layer]))
        written.add(layer.id);
    else if (operation.type === 'updateLayer' && operation.patch.layerMask)
      written.add(mappedId(operation.layerId, batch.idMap));
  }
  const known = clipTargets(before);
  for (const [id, problem] of clipTargets(after)) {
    if (written.has(id))
      fail('VALIDATION_FAILED', `Clip mask on layer ${problem}.`);
    if (!known.has(id))
      outcome.warnings.push(`Clip mask on layer ${problem}, so it is ignored.`);
  }
}

interface PreparedBatch {
  project: CalqoProject;
  artboard: CalqoArtboard;
  batch: NormalizedBatch;
  /** Fully simulated next document. Committing this result avoids interpreting
   * every operation a second time while retaining all-or-nothing validation. */
  simulatedProject: CalqoProject;
  /** Outcome of the simulation pass (same ops, cloned project). */
  simulated: ApplyOutcome;
}

/** Validate + simulate a batch without touching live state. */
export function prepareApplyOperations(raw: unknown): PreparedBatch {
  const input = parseInput(raw);
  const project = resolveMcpProject(input.projectId);
  const artboard = resolveMcpArtboard(project, input.artboardId);
  if (input.baseRevision && input.baseRevision !== projectRevision(project)) {
    fail(
      'REVISION_MISMATCH',
      'The project changed since the agent last read it.',
      true,
      {
        expected: input.baseRevision,
        actual: projectRevision(project),
      },
    );
  }
  // A layer silently drops unknown keys, so typography placed beside a text
  // layer or a text colour patched outside `style` would otherwise no-op.
  const hints = misplacedFieldHints(raw, layerTypeLookup(raw, project));
  if (hints.length) {
    fail(
      'VALIDATION_FAILED',
      `Operation batch failed validation at ${hints[0].path}: ${hints[0].message}`,
      true,
      { issues: hints },
    );
  }
  const batch = normalizeBatch(project, input.operations);
  let simulated!: ApplyOutcome;
  const simulatedProject = produce(project, (draft) => {
    simulated = applyBatchToProject(draft, artboard.id, batch);
  });
  checkReferences(project, simulatedProject, batch, simulated);
  return { project, artboard, batch, simulatedProject, simulated };
}

/** Validate, simulate, then commit a batch as one undoable step. */
export function executeApplyOperations(raw: unknown): ApplyOperationsResult {
  const { project, artboard, batch, simulatedProject, simulated } =
    prepareApplyOperations(raw);

  editProject(
    project.id,
    (draft) => {
      // The structurally shared simulation already passed complete validation.
      // Commit it through the normal command path so history, autosave, dirty
      // state, selection, and the final revision stamp behave exactly as before.
      Object.assign(draft, simulatedProject);
    },
    { undoable: true },
  );

  if (
    simulated.focusArtboardId &&
    workspaceStore.getState().activeProjectId === project.id
  ) {
    selectionStore.getState().setActiveArtboard(simulated.focusArtboardId);
    selectionStore.getState().clearSelection();
  } else if (
    simulated.addedTopLevelIds.length > 0 &&
    workspaceStore.getState().activeProjectId === project.id &&
    selectionStore.getState().activeArtboardId === artboard.id
  ) {
    // Select what the agent just added so the change is visible on canvas.
    selectionStore.getState().setSelection(simulated.addedTopLevelIds);
  }

  const committed = projectStore.getState().projects[project.id];
  return {
    ok: true,
    projectId: project.id,
    artboardId: artboard.id,
    revision: committed ? projectRevision(committed) : projectRevision(project),
    changedLayerIds: [...new Set(simulated.changedLayerIds)],
    idMap: batch.idMap,
    ...(simulated.createdArtboardIds.length
      ? { createdArtboardIds: simulated.createdArtboardIds }
      : {}),
    warnings: simulated.warnings,
  };
}

/** Dry-run a batch: returns validity + warnings instead of mutating anything.
 * Validation failures come back as a structured result (not a thrown error) so
 * agents can inspect them cheaply. */
export function executeValidateOperations(raw: unknown): {
  ok: true;
  valid: boolean;
  warnings: string[];
  idMap: Record<string, string>;
  error?: McpOperationError['payload'];
} {
  try {
    const { batch, simulated } = prepareApplyOperations(raw);
    return {
      ok: true,
      valid: true,
      warnings: simulated.warnings,
      idMap: batch.idMap,
    };
  } catch (error) {
    if (error instanceof McpOperationError) {
      return {
        ok: true,
        valid: false,
        warnings: [],
        idMap: {},
        error: error.payload,
      };
    }
    throw error;
  }
}
