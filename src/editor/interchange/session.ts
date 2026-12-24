import { SKETCH_READY } from '@/editor/sketch/version';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoArtboard,
  type CalqoProject,
  type GroupLayer,
} from '@/lib/schema';
import {
  DOCUMENT_LIMITS,
  INTERCHANGE_LIMITS as LIMITS,
} from '@/lib/schema/budgets';
import { useMissingAssetsStore } from '@/editor/assets/missingAssetsStore';
import { projectStore } from '@/lib/state/projectStore';
import { adoptProject, placeDesign } from '@/editor/commands/projectCommands';
import { createId } from '@/lib/utils/ids';
import { isPhoneLayout } from '@/lib/hooks/useResponsiveMode';
import type { FigPackage } from '@/editor/figma/archive';
import type { Change, Choice } from '@/editor/figma/reconcile';
import { matchFonts } from './fonts';
import { detectDesign } from './detect';
import {
  DesignReadError,
  rectPath,
  scalePage,
  walkNodes,
  type DesignPage,
  type DesignSource,
} from './model';
import { AssetStage, convertPages, type Report } from './toLayers';

const getArtboard = (project: CalqoProject, id: string) =>
  project.artboards.find((board) => board.id === id);

/** Read a file from another app far enough to show its pages. */
export async function openDesign(
  file: File,
  signal: AbortSignal,
  phone = isPhoneLayout(),
): Promise<DesignSource> {
  const found = await detectDesign(
    file,
    phone ? LIMITS.phoneFileBytes : LIMITS.fileBytes,
  );
  signal.throwIfAborted();
  if (found.format === 'svg') {
    const { openSvg } = await import('./svgRead');
    return openSvg(found.text, file.name);
  }
  if (found.format === 'psd') {
    const { openPsd } = await import('./psdRead');
    return openPsd(found.bytes, file.name, signal);
  }
  if (found.format === 'figma') {
    const { openFigma } = await import('@/editor/figma/session');
    return openFigma(found.bytes, file.name);
  }
  if (found.format === 'sketch') {
    if (!SKETCH_READY) throw new DesignReadError('sketchFile');
    const { openSketch } = await import('@/editor/sketch/session');
    return openSketch(found.bytes, file.name);
  }
  const { openPdf } = await import('./pdfRead');
  return openPdf(found.bytes, file.name, found.format, signal);
}

/** Stop a file that takes too long. Cancel keeps its own reason. */
async function limited<T>(
  signal: AbortSignal,
  task: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(
    () => controller.abort(new DesignReadError('tooSlow')),
    LIMITS.milliseconds,
  );
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export interface PageFacts {
  pages: DesignPage[];
  /** Fonts in the file and the app's name for each, if it has one. */
  fonts: { family: string; match: string | null }[];
  links: string[];
  objects: number;
  /** Decoded size of the pictures, in bytes. */
  memory: number;
  /** Frames from Figma or Sketch, which have their own way to layers. */
  figma?: { source: FigPackage; indexes: number[] };
}

/** Read the chosen pages and list what the user should know first. */
export function readPages(
  source: DesignSource,
  indexes: number[],
  options: { appearance: boolean; scale: number },
  signal: AbortSignal,
): Promise<PageFacts> {
  if (indexes.length > LIMITS.selectedPages)
    throw new DesignReadError('tooComplex');
  return limited(signal, async (stop) => {
    if (source.figma && !options.appearance) {
      const { figmaFacts } = await import('@/editor/figma/session');
      return figmaFacts(source.figma, indexes);
    }
    const pages: DesignPage[] = [];
    for (const index of indexes)
      pages.push(await source.read(index, { ...options, signal: stop }));
    const families = new Set<string>();
    const links = new Set<string>();
    let objects = 0;
    let memory = 0;
    for (const page of pages)
      for (const node of walkNodes(page.nodes)) {
        if (node.kind !== 'group') objects++;
        if (node.kind === 'image') {
          memory += node.width * node.height * 4;
          if (!node.load && node.link) links.add(node.link);
        }
        // Drawn at up to twice the page size.
        if (node.kind === 'picture' && options.appearance)
          memory += page.width * page.height * 16;
        if (node.kind === 'text')
          for (const line of node.lines)
            for (const run of line.runs) families.add(run.style.family);
      }
    const matches = await matchFonts(families);
    return {
      pages,
      objects,
      memory,
      links: [...links],
      fonts: [...families]
        .sort()
        .map((family) => ({ family, match: matches.get(family) ?? null })),
    };
  });
}

export type Target =
  | { kind: 'open' }
  | { kind: 'place'; projectId: string; artboardId: string }
  /** Bring changes made in Figma to the artboards a file came from. */
  | { kind: 'update'; projectId: string };

export interface PrepareOptions {
  name: string;
  target: Target;
  /** Replacement by the font's name in the file. */
  fonts: Map<string, string>;
  links: Map<string, File>;
  locale: string;
  signal: AbortSignal;
}

export interface PreparedDesign {
  report: Report;
  /** The boards as they will look, for the comparison. */
  boards: CalqoArtboard[];
  locale: string;
  /** For an update: what changes, and the same update with other choices. */
  changes?: Change[];
  choose?(choices: ReadonlyMap<string, Choice>): PreparedDesign;
  commit(): Promise<{ projectId: string; report: Report }>;
  /** Remove every saved picture. Safe to call after `commit`. */
  discard(): Promise<void>;
}

/** Boards have a color of their own, which placed artwork cannot use. */
function withBackground(page: DesignPage): DesignPage {
  if (!page.backgroundName || !page.background) return page;
  const node: DesignPage['nodes'][number] = {
    kind: 'path',
    name: page.backgroundName,
    nodes: rectPath(0, 0, page.width, page.height),
    rule: 'nonzero',
    fill: { type: 'solid', color: page.background },
  };
  return { ...page, nodes: [node, ...page.nodes] };
}

/** Convert pages and save their pictures, without touching any project. */
export async function prepareDesign(
  facts: PageFacts,
  options: PrepareOptions,
): Promise<PreparedDesign> {
  const { target, name, signal } = options;
  const fonts = new Map<string, string>();
  for (const { family, match } of facts.fonts) {
    const chosen = options.fonts.get(family) ?? match;
    if (chosen) fonts.set(family, chosen);
  }
  if (facts.figma) {
    const { figma } = facts;
    const { prepareFigma } = await import('@/editor/figma/session');
    return limited(signal, (stop) =>
      prepareFigma(figma, fonts, { ...options, signal: stop }),
    );
  }
  const current = () => {
    if (target.kind !== 'place') return null;
    const project = projectStore.getState().projects[target.projectId];
    const board = project && getArtboard(project, target.artboardId);
    if (!project || !board)
      throw new Error('The target artboard is no longer open.');
    return { project, board };
  };
  const place = current();
  const fresh = place
    ? null
    : createDefaultProject({ name, locale: options.locale });
  const locale = place?.project.activeContentLocale ?? options.locale;
  const stage = new AssetStage(
    place?.project.id ?? fresh!.id,
    place?.project.assets.length,
  );
  try {
    const pages = facts.pages.map((page) =>
      place
        ? scalePage(
            withBackground(page),
            Math.min(
              1,
              place.board.width / page.width,
              place.board.height / page.height,
            ),
          )
        : page,
    );
    const { pages: converted, report } = await limited(signal, (stop) =>
      convertPages(pages, {
        stage,
        locale,
        fonts,
        links: options.links,
        signal: stop,
        file: name,
      }),
    );
    if (
      converted.some(
        ({ width, height }) => width * height > DOCUMENT_LIMITS.rasterPixels,
      )
    )
      throw new DesignReadError('tooLarge');
    if (
      !converted.some((page) => page.layers.length) &&
      !facts.pages.some((page) => page.backgroundName)
    )
      throw new DesignReadError('empty');

    const validate = (project: CalqoProject): CalqoProject => {
      const result = safeImportProject(project);
      if (result.ok) return result.project;
      console.error('[Calqo] imported design is not valid', result);
      throw new DesignReadError('tooComplex');
    };
    let boards: CalqoArtboard[];
    let apply: () => Promise<string>;
    if (place && target.kind === 'place') {
      const [page] = converted;
      const group: GroupLayer = {
        id: createId('layer'),
        name,
        type: 'group',
        x: (place.board.width - page.width) / 2,
        y: (place.board.height - page.height) / 2,
        w: page.width,
        h: page.height,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        children: page.layers,
      };
      const checked = validate({
        ...place.project,
        assets: [...place.project.assets, ...stage.assets],
        artboards: place.project.artboards.map((board) =>
          board.id === target.artboardId
            ? { ...board, layers: [...board.layers, group] }
            : board,
        ),
      });
      const placed = getArtboard(checked, target.artboardId)!.layers.at(-1)!;
      boards = [
        {
          ...place.board,
          background: { type: 'solid', color: '#FFFFFF' },
          width: page.width,
          height: page.height,
          layers: [{ ...placed, x: 0, y: 0 }],
        },
      ];
      for (const entry of report.entries) entry.artboardId = target.artboardId;
      apply = async () => {
        current();
        placeDesign(target.projectId, target.artboardId, placed, [
          ...stage.assets,
        ]);
        return target.projectId;
      };
    } else {
      const owners = new Map<string, string>();
      const project = validate({
        ...fresh!,
        assets: stage.assets,
        artboards: converted.map((page) => {
          const id = createId('ab');
          const visit = (layers: typeof page.layers) => {
            for (const layer of layers) {
              owners.set(layer.id, id);
              if (layer.type === 'group') visit(layer.children);
            }
          };
          visit(page.layers);
          return {
            id,
            name: page.name.slice(0, 200),
            preset: 'custom',
            // Boards have whole pixel sizes.
            width: Math.max(1, Math.round(page.width)),
            height: Math.max(1, Math.round(page.height)),
            background: { type: 'solid', color: page.background ?? '#FFFFFF' },
            layers: page.layers,
          } as CalqoArtboard;
        }),
      });
      for (const entry of report.entries)
        if (entry.layerId) entry.artboardId = owners.get(entry.layerId);
      boards = project.artboards;
      apply = () => adoptProject(project);
    }
    signal.throwIfAborted();
    let committed = false;
    return {
      report,
      boards,
      locale,
      async commit() {
        const projectId = await apply();
        committed = true;
        // The user has just accepted the missing pictures.
        useMissingAssetsStore.getState().markPrompted(projectId);
        return { projectId, report };
      },
      async discard() {
        if (!committed) await stage.discard();
      },
    };
  } catch (error) {
    await stage.discard();
    throw error;
  }
}
