import { assetStorage } from '@/lib/adapters';
import { documentBudgetError } from '@/lib/schema/budgets';
import type { CalqoAssetRef, SvgLayer } from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import {
  parseSvgRoot,
  readSvgViewport,
  sanitizeSvg,
  SVG_MIME,
} from '@/lib/utils/svg';
import { editProject } from '@/editor/commands/projectCommands';
import { flattenLayers } from '@/editor/utils/layers';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import {
  insertSvgInputSchema,
  MAX_LAYERS_PER_ARTBOARD,
  McpOperationError,
  type InsertSvgInput,
} from './operationSchemas';
import {
  projectRevision,
  resolveMcpArtboard,
  resolveMcpProject,
} from './executor';

/** Agents send SVG as text. Calqo sanitizes it exactly like an uploaded file
 * and keeps it as one svg layer, so the artwork stays a single editable,
 * recolourable object instead of being split into paths. */

function fail(message: string, details?: unknown): never {
  throw new McpOperationError({
    code: 'VALIDATION_FAILED',
    message,
    recoverable: true,
    details,
  });
}

function assertRevision(projectId: string, expected?: string): void {
  if (!expected) return;
  const project = projectStore.getState().projects[projectId];
  const actual = project ? projectRevision(project) : null;
  if (actual !== expected) {
    throw new McpOperationError({
      code: 'REVISION_MISMATCH',
      message: 'The project changed since the agent last read it.',
      recoverable: true,
      details: { expected, actual },
    });
  }
}

function parseInput(raw: unknown): InsertSvgInput {
  const parsed = insertSvgInputSchema.safeParse(raw);
  if (!parsed.success) {
    fail('Invalid insert_svg input.', {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.') || '(root)',
        message: issue.message,
      })),
    });
  }
  return parsed.data;
}

/** Sanitized markup with a stable intrinsic size for the renderer. */
export function prepareAgentSvg(markup: string): {
  svg: string;
  width: number;
  height: number;
} {
  const clean = sanitizeSvg(markup);
  const root = clean ? parseSvgRoot(clean) : null;
  if (!root) {
    fail(
      'svg must be one well-formed <svg> element (no DOCTYPE). Escape quotes inside the JSON string or use single quotes for attributes.',
    );
  }
  if (!root.querySelector('*')) fail('The SVG contains no artwork.');
  const { frame } = readSvgViewport(root);
  // Percentage or missing sizes render unreliably once stored as an asset.
  root.setAttribute('width', String(frame.width));
  root.setAttribute('height', String(frame.height));
  return {
    svg: new XMLSerializer().serializeToString(root),
    width: frame.width,
    height: frame.height,
  };
}

/** Requested geometry, or the intrinsic size fitted inside the artboard. */
function placement(
  input: InsertSvgInput,
  intrinsic: { width: number; height: number },
  artboard: { width: number; height: number },
) {
  const ratio = intrinsic.height / intrinsic.width;
  let w = input.w;
  let h = input.h;
  if (w === undefined && h === undefined) {
    const scale = Math.min(
      1,
      artboard.width / intrinsic.width,
      artboard.height / intrinsic.height,
    );
    w = intrinsic.width * scale;
    h = intrinsic.height * scale;
  } else if (w === undefined) w = h! / ratio;
  else if (h === undefined) h = w * ratio;
  return {
    x: input.x ?? (artboard.width - w) / 2,
    y: input.y ?? (artboard.height - h!) / 2,
    w,
    h: h!,
  };
}

export interface InsertAgentSvgResult {
  ok: true;
  projectId: string;
  artboardId: string;
  revision: string;
  asset: Pick<CalqoAssetRef, 'id' | 'kind' | 'name' | 'width' | 'height'>;
  layerId: string;
  warnings: string[];
}

/** Store sanitized SVG markup and add it as one svg layer in one undo step.
 * The stored blob is removed again if the commit is refused. */
export async function executeInsertAgentSvg(
  raw: unknown,
  beforeCommit?: () => void,
): Promise<InsertAgentSvgResult> {
  const input = parseInput(raw);
  const initialProject = resolveMcpProject(input.projectId);
  const initialArtboard = resolveMcpArtboard(initialProject, input.artboardId);
  assertRevision(initialProject.id, input.baseRevision);
  if (flattenLayers(initialArtboard.layers).length >= MAX_LAYERS_PER_ARTBOARD)
    fail(
      `Adding this SVG would exceed the ${MAX_LAYERS_PER_ARTBOARD}-layer cap per artboard.`,
    );

  const prepared = prepareAgentSvg(input.svg);
  const name = input.name ?? 'SVG';
  const asset = await assetStorage.saveAsset(
    initialProject.id,
    new Blob([prepared.svg], { type: SVG_MIME }),
    {
      name: /\.svg$/i.test(name) ? name : `${name}.svg`,
      mimeType: SVG_MIME,
      kind: 'svg',
      width: prepared.width,
      height: prepared.height,
    },
  );

  try {
    beforeCommit?.();
    const project = resolveMcpProject(initialProject.id);
    const artboard = resolveMcpArtboard(project, initialArtboard.id);
    assertRevision(project.id, input.baseRevision);
    if (flattenLayers(artboard.layers).length >= MAX_LAYERS_PER_ARTBOARD)
      fail(
        `Adding this SVG would exceed the ${MAX_LAYERS_PER_ARTBOARD}-layer cap per artboard.`,
      );

    const layer: SvgLayer = {
      id: createId('layer'),
      name,
      type: 'svg',
      assetId: asset.id,
      ...placement(input, prepared, artboard),
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      ...(input.color ? { color: input.color } : {}),
    };
    const budgetError = documentBudgetError({
      ...project,
      assets: [...project.assets, asset],
      artboards: project.artboards.map((candidate) =>
        candidate.id === artboard.id
          ? { ...candidate, layers: [...candidate.layers, layer] }
          : candidate,
      ),
    });
    if (budgetError) fail(budgetError);

    const warnings: string[] = [];
    if (
      layer.x + layer.w < 0 ||
      layer.y + layer.h < 0 ||
      layer.x > artboard.width ||
      layer.y > artboard.height
    ) {
      warnings.push(
        `SVG layer (${layer.id}) is entirely outside artboard bounds ${artboard.width}x${artboard.height}.`,
      );
    }

    editProject(
      project.id,
      (draft) => {
        draft.assets.push(asset);
        draft.artboards
          .find((candidate) => candidate.id === artboard.id)
          ?.layers.push(layer);
      },
      { undoable: true },
    );

    if (
      workspaceStore.getState().activeProjectId === project.id &&
      selectionStore.getState().activeArtboardId === artboard.id
    ) {
      selectionStore.getState().setSelection([layer.id]);
    }
    const committed = projectStore.getState().projects[project.id];
    return {
      ok: true,
      projectId: project.id,
      artboardId: artboard.id,
      revision: projectRevision(committed ?? project),
      asset: {
        id: asset.id,
        kind: asset.kind,
        name: asset.name,
        width: asset.width,
        height: asset.height,
      },
      layerId: layer.id,
      warnings,
    };
  } catch (error) {
    await assetStorage.deleteAsset(asset.id).catch(() => undefined);
    throw error;
  }
}
