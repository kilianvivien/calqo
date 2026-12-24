import { produce, type Draft } from 'immer';
import { z } from 'zod';
import {
  createDefaultProject,
  layerSchema,
  safeImportProject,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type GroupLayer,
} from '@/lib/schema';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { adoptProject, applyDesign } from '@/editor/commands/projectCommands';
import { recordInstanceSizes } from '@/editor/components/components';
import { applyAutoLayoutTree } from '@/editor/layout/autoLayout';
import { matchFonts } from '@/editor/interchange/fonts';
import { DesignReadError, type DesignSource } from '@/editor/interchange/model';
import { drawToBlob } from '@/editor/interchange/raster';
import type {
  PageFacts,
  PreparedDesign,
  PrepareOptions,
} from '@/editor/interchange/session';
import { AssetStage } from '@/editor/interchange/toLayers';
import { scaleLayerTree } from '@/editor/utils/layers';
import { projectStore } from '@/lib/state/projectStore';
import { createId } from '@/lib/utils/ids';
import { PackageError, readPackage, type FigPackage } from './archive';
import { walkFigma } from './format';
import { convertFigma, type FigmaDesign } from './fromFigma';
import {
  addFromFigma,
  boardFor,
  updateFromFigma,
  type Choice,
} from './reconcile';
import { webFontsReady } from '@/lib/utils/webFonts';

const frameOf = ({ manifest }: FigPackage, index: number) => {
  const { node, link } = manifest.pages[index];
  return { source: `${manifest.file.id}/${node.id}`, link };
};

/** Opens a package from the Calqo plugin for Figma, for the import window. */
export function openFigma(
  bytes: Uint8Array<ArrayBuffer>,
  name: string,
): DesignSource {
  let figma: FigPackage;
  try {
    figma = readPackage(bytes);
  } catch (error) {
    if (!(error instanceof PackageError)) throw error;
    throw new DesignReadError(
      error.code === 'other'
        ? 'unknown'
        : error.code === 'newer'
          ? 'newer'
          : error.code,
    );
  }
  const { pages, app } = figma.manifest;
  if (app) figma.copies = true;
  const render = (index: number) => {
    const data = figma.renders[index];
    if (!data) throw new DesignReadError('empty');
    return new Blob([data], { type: 'image/png' });
  };
  return {
    figma,
    ...(app
      ? {}
      : {
          linked: (project: CalqoProject, index: number) =>
            boardFor(project, frameOf(figma, index)),
        }),
    format: 'figma',
    name: name.replace(/(\.calqo-figma)?\.zip$/i, '') || name,
    pages: pages.map(({ node, width, height }) => ({
      name: node.name,
      width,
      height,
    })),
    points: false,
    colors: ['sRGB'],
    // Only used for the appearance. Editable layers do not pass through here.
    async read(index) {
      const { node, width, height, render: size } = pages[index];
      return {
        name: node.name,
        width,
        height,
        background: 'transparent',
        notes: [],
        nodes: [
          {
            kind: 'picture',
            name: node.name,
            notes: [{ code: 'appearance', outcome: 'rasterized' }],
            load: async () => ({
              blob: render(index),
              width: size?.width ?? Math.round(width),
              height: size?.height ?? Math.round(height),
              box: { x: 0, y: 0, w: width, h: height },
            }),
          },
        ],
      };
    },
    async thumbnail(index, edge) {
      const { width, height } = pages[index];
      const scale = Math.min(2, edge / Math.max(width, height));
      return (await drawToBlob(render(index), width * scale, height * scale))
        .blob;
    },
    close() {},
  };
}

/** What the user should know before the frames are converted. */
export async function figmaFacts(
  figma: FigPackage,
  indexes: number[],
): Promise<PageFacts> {
  const families = new Set<string>();
  const images = new Set<string>();
  let objects = 0;
  const { manifest } = figma;
  for (const node of walkFigma([
    ...indexes.map((index) => manifest.pages[index].node),
    ...manifest.components.map((component) => component.node),
  ])) {
    if (!('children' in node)) objects++;
    if (node.type === 'text')
      for (const { family } of node.segments) families.add(family);
    if (node.type === 'picture') images.add(node.image);
    if ('fills' in node)
      for (const fill of node.fills)
        if (fill.type === 'image') images.add(fill.image);
  }
  if (objects > LIMITS.nodes) throw new DesignReadError('tooComplex');
  let memory = 0;
  for (const image of images) {
    const size = manifest.images[image];
    if (!size) continue;
    if (size.width * size.height > LIMITS.imagePixels)
      throw new DesignReadError('tooLarge');
    memory += size.width * size.height * 4;
  }
  if (memory / 4 > LIMITS.totalPixels) throw new DesignReadError('tooLarge');
  const matches = await matchFonts(families);
  return {
    pages: [],
    figma: { source: figma, indexes },
    objects,
    memory,
    links: [],
    fonts: [...families]
      .sort()
      .map((family) => ({ family, match: matches.get(family) ?? null })),
  };
}

/** Boxes that follow the text, in the language that is shown. */
function settle(board: CalqoArtboard, locale: string): CalqoArtboard {
  return produce(board, (draft) => {
    applyAutoLayoutTree(draft.layers as Draft<CalqoLayer>[], { locale });
    recordInstanceSizes(draft.layers as CalqoLayer[]);
  });
}

const checked = (project: CalqoProject): CalqoProject => {
  const result = safeImportProject(project);
  if (result.ok) return result.project;
  console.error('[Calqo] Figma design is not valid', result);
  throw new DesignReadError('tooComplex');
};

/** Forget where artboards came from, so nothing offers to update them. */
function unlink(project: CalqoProject, file: string): CalqoProject {
  const own = <T extends { transfer?: { source: string } }>(item: T): T => {
    if (!item.transfer?.source.startsWith(`${file}/`)) return item;
    const { transfer: _, ...rest } = item;
    return rest as T;
  };
  const { variables, components } = project;
  return {
    ...project,
    artboards: project.artboards.map(own),
    ...(components ? { components: components.map(own) } : {}),
    ...(variables
      ? {
          variables: {
            ...variables,
            colors: variables.colors.map(own),
            spacing: variables.spacing.map(own),
          },
        }
      : {}),
  };
}

const layersSchema = z.array(layerSchema);
/** Fill in defaults now, so that hashes match the saved project. */
function normalize(design: FigmaDesign): FigmaDesign {
  const parse = (layers: CalqoLayer[]) => {
    const result = layersSchema.safeParse(layers);
    if (result.success) return result.data as CalqoLayer[];
    console.error('[Calqo] Figma layers are not valid', result.error.issues[0]);
    throw new DesignReadError('tooComplex');
  };
  return {
    ...design,
    boards: design.boards.map((board) => ({
      ...board,
      layers: parse(board.layers),
    })),
    components: design.components.map((component) => ({
      ...component,
      def: { ...component.def, children: parse(component.def.children) },
    })),
  };
}

async function loadFonts(
  { source, indexes }: NonNullable<PageFacts['figma']>,
  fonts: Map<string, string>,
) {
  const faces = new Set<string>();
  const { pages, components } = source.manifest;
  for (const node of walkFigma([
    ...indexes.map((index) => pages[index].node),
    ...components.map((component) => component.node),
  ]))
    if (node.type === 'text')
      for (const { family, weight, italic } of node.segments)
        faces.add(
          `${italic ? 'italic ' : ''}${weight} 48px "${fonts.get(family) ?? 'Inter'}"`,
        );
  await webFontsReady();
  await Promise.all(
    [...faces].map((face) => document.fonts?.load(face).catch(() => [])),
  );
}

export async function prepareFigma(
  figma: NonNullable<PageFacts['figma']>,
  fonts: Map<string, string>,
  { target, name, locale: language, signal }: PrepareOptions,
): Promise<PreparedDesign> {
  const { source, indexes } = figma;
  const { manifest } = source;
  const current = () => {
    if (target.kind === 'open') return null;
    const project = projectStore.getState().projects[target.projectId];
    if (!project) throw new Error('The project is no longer open.');
    return project;
  };
  const existing = current();
  const fresh = createDefaultProject({
    name,
    locale: manifest.locale ?? language,
  });
  const base = existing ?? fresh;
  const frames = indexes.map((index) => frameOf(source, index));
  // The text comes back in the language it was sent in.
  const known =
    target.kind === 'update' && boardFor(base, frames[0])?.transfer?.locale;
  const locale =
    known ||
    (manifest.locale && base.contentLocales.includes(manifest.locale)
      ? manifest.locale
      : base.activeContentLocale);

  const stage = new AssetStage(base.id, existing?.assets.length);
  try {
    await loadFonts(figma, fonts);
    const design = normalize(
      await convertFigma(source, indexes, {
        stage,
        locale,
        fonts,
        signal,
        project: existing,
      }),
    );
    if (
      !design.boards.some(
        ({ layers, background }) =>
          layers.length ||
          background.type !== 'solid' ||
          background.color !== 'transparent',
      )
    )
      throw new DesignReadError('empty');
    const report = { file: name, entries: design.entries };
    const withAssets = (project: CalqoProject): CalqoProject => {
      const text = JSON.stringify(project);
      return {
        ...project,
        assets: [
          ...project.assets,
          ...stage.assets.filter(({ id }) => text.includes(`"${id}"`)),
        ],
      };
    };
    const describe = (boards: CalqoArtboard[]) => {
      const owners = new Map<string, string>();
      const visit = (layers: CalqoLayer[], id: string) => {
        for (const layer of layers) {
          owners.set(layer.id, id);
          if (layer.type === 'group') visit(layer.children, id);
        }
      };
      for (const board of boards) visit(board.layers, board.id);
      for (const entry of report.entries)
        entry.artboardId = entry.layerId && owners.get(entry.layerId);
    };

    const build = (choices: ReadonlyMap<string, Choice>) => {
      const project = current() ?? fresh;
      const shown = project.activeContentLocale;
      if (target.kind === 'update') {
        const ids = new Set(frames.map((f) => boardFor(project, f)?.id));
        const { project: next, changes } = updateFromFigma(
          project,
          design,
          locale,
          choices,
        );
        const result = checked(
          withAssets({
            ...next,
            artboards: next.artboards.map((board) => settle(board, shown)),
          }),
        );
        return {
          project: result,
          changes,
          boards: result.artboards.filter((board) => ids.has(board.id)),
        };
      }
      const made = addFromFigma(project, design, locale, () => createId('ab'));
      const added = source.copies
        ? {
            project: unlink(made.project, manifest.file.id),
            boards: unlink(
              { ...made.project, artboards: made.boards },
              manifest.file.id,
            ).artboards,
          }
        : made;
      const boards = added.boards.map((board) => settle(board, locale));
      if (target.kind === 'open') {
        const result = checked(
          withAssets({ ...added.project, artboards: boards }),
        );
        return { project: result, changes: [], boards: result.artboards };
      }
      const [page] = boards;
      const into = project.artboards.find((b) => b.id === target.artboardId);
      if (!into) throw new Error('The target artboard is no longer open.');
      const scale = Math.min(
        1,
        into.width / page.width,
        into.height / page.height,
      );
      const layers = [...page.layers];
      // An artboard has a background of its own, which placed layers lack.
      const { background } = page;
      if (background.type !== 'solid' || background.color !== 'transparent')
        layers.unshift({
          id: createId('layer'),
          name: page.name,
          type: 'shape',
          shape: 'rect',
          x: 0,
          y: 0,
          w: page.width,
          h: page.height,
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          fill: background,
          ...(page.backgroundVariable
            ? { variables: { fill: page.backgroundVariable } }
            : {}),
        });
      const group: GroupLayer = {
        id: createId('layer'),
        name: page.name,
        type: 'group',
        x: 0,
        y: 0,
        w: page.width,
        h: page.height,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        children: layers,
      };
      scaleLayerTree(group, scale, scale);
      group.x = (into.width - group.w) / 2;
      group.y = (into.height - group.h) / 2;
      const result = checked(
        withAssets({
          ...added.project,
          artboards: added.project.artboards.map((board) =>
            board.id === into.id
              ? { ...board, layers: [...board.layers, group] }
              : board,
          ),
        }),
      );
      const placed = result.artboards
        .find((board) => board.id === into.id)!
        .layers.at(-1)!;
      return {
        project: result,
        changes: [],
        select: placed.id,
        boards: [
          {
            ...into,
            background: { type: 'solid' as const, color: '#FFFFFF' },
            width: group.w,
            height: group.h,
            layers: [{ ...placed, x: 0, y: 0 }],
          },
        ],
      };
    };
    signal.throwIfAborted();

    let committed = false;
    const offer = (choices: ReadonlyMap<string, Choice>): PreparedDesign => {
      const made = build(choices);
      describe(target.kind === 'place' ? made.project.artboards : made.boards);
      return {
        report,
        boards: made.boards,
        locale,
        ...(target.kind === 'update'
          ? { changes: made.changes, choose: offer }
          : {}),
        async commit() {
          // The project may have been edited while the window was open.
          const now = build(choices);
          const { project } = now;
          describe(target.kind === 'place' ? project.artboards : now.boards);
          if (target.kind === 'open') await adoptProject(project);
          else
            applyDesign(
              target.projectId,
              project,
              target.kind === 'place'
                ? { artboardId: target.artboardId, layerId: now.select! }
                : undefined,
            );
          committed = true;
          await stage.prune(project);
          return { projectId: project.id, report };
        },
        async discard() {
          if (!committed) await stage.discard();
        },
      };
    };
    return offer(new Map());
  } catch (error) {
    await stage.discard();
    throw error;
  }
}
