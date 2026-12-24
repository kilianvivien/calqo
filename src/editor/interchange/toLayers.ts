import type {
  CalqoAssetRef,
  CalqoLayer,
  CalqoProject,
  GroupLayer,
  PathSegment,
  TextLayer,
  TextRun,
} from '@/lib/schema';
import { UNLINED_HALO } from '@/editor/canvas/stickerOutline';
import {
  COLLECTION_LIMITS,
  DOCUMENT_LIMITS,
  TEXT_RUN_LIMIT,
} from '@/lib/schema/budgets';
import { assetStorage } from '@/lib/adapters';
import { readImageSize } from '@/lib/utils/imageHeader';
import { createId } from '@/lib/utils/ids';
import { SVG_MIME } from '@/lib/utils/svg';
import {
  asRect,
  decompose,
  DesignReadError,
  mergeClips,
  pathBox,
  apply,
  walkNodes,
  type Box,
  type Clip,
  type DesignNode,
  type DesignNote,
  type DesignPage,
  type Outcome,
  type TextStyle,
} from './model';
import { bakeMatrix, canvasBlob, canvasOf } from './raster';
import { ascent, middleShift, textWidth } from './textMetrics';
import { webFontsReady } from '@/lib/utils/webFonts';

export interface ReportEntry {
  /** Absent for something that has no layer. */
  layerId?: string;
  artboardId?: string;
  name: string;
  outcome: Outcome;
  notes: DesignNote[];
}
export interface Report {
  file: string;
  entries: ReportEntry[];
}

const RANK: Outcome[] = ['editable', 'converted', 'rasterized', 'skipped'];
export const worst = (notes: DesignNote[]): Outcome =>
  notes.reduce<Outcome>(
    (most, note) =>
      RANK.indexOf(note.outcome) > RANK.indexOf(most) ? note.outcome : most,
    'editable',
  );

/** Saves pictures as they are needed, once per content, and takes them all
 * back if the import does not go through. */
export class AssetStage {
  readonly assets: CalqoAssetRef[] = [];
  private readonly known = new Map<string, CalqoAssetRef>();
  constructor(
    readonly projectId: string,
    /** Assets the project already has. */
    private readonly used = 0,
  ) {}

  async add(
    blob: Blob,
    name: string,
    width: number,
    height: number,
  ): Promise<CalqoAssetRef> {
    if (blob.size > DOCUMENT_LIMITS.assetBytes)
      throw new DesignReadError('tooLarge');
    const digest = await crypto.subtle.digest(
      'SHA-256',
      await blob.arrayBuffer(),
    );
    const key = [...new Uint8Array(digest)].join();
    const same = this.known.get(key);
    if (same) return same;
    this.check();
    const ref = await assetStorage.saveAsset(this.projectId, blob, {
      kind: blob.type === SVG_MIME ? 'svg' : 'raster',
      mimeType: blob.type,
      name,
      width: Math.round(width),
      height: Math.round(height),
    });
    this.assets.push(ref);
    this.known.set(key, ref);
    return ref;
  }

  /** A reference to a picture the file only links to. The missing-image
   * tools find it and offer to relink it. */
  missing(name: string, width: number, height: number): CalqoAssetRef {
    const same = this.known.get(`link:${name}`);
    if (name && same) return same;
    this.check();
    const id = createId('asset');
    const ref: CalqoAssetRef = {
      id,
      storageKey: id,
      createdAt: new Date().toISOString(),
      kind: 'raster',
      mimeType: 'image/png',
      name: name || 'image',
      width: Math.round(width),
      height: Math.round(height),
    };
    this.assets.push(ref);
    this.known.set(`link:${name}`, ref);
    return ref;
  }

  private check() {
    if (this.used + this.assets.length >= DOCUMENT_LIMITS.assets)
      throw new DesignReadError('tooComplex');
  }

  /** Drop what was added here and is not used after all. */
  async prune(project: CalqoProject): Promise<void> {
    const used = new Set(project.assets.map((asset) => asset.id));
    await Promise.allSettled(
      this.assets
        .filter((asset) => !used.has(asset.id))
        .map((asset) => assetStorage.deleteAsset(asset.id)),
    );
  }

  async discard(): Promise<void> {
    await Promise.allSettled(
      this.assets.map((asset) => assetStorage.deleteAsset(asset.id)),
    );
    this.assets.length = 0;
    this.known.clear();
  }
}

const emptyPicture = async () => ({
  blob: await canvasBlob(canvasOf(1, 1)),
  width: 1,
  height: 1,
});
interface Context {
  stage: AssetStage;
  locale: string;
  /** Fonts by their name in the file. */
  fonts: Map<string, string>;
  links: Map<string, File>;
  signal: AbortSignal;
  entries: ReportEntry[];
}

export const join = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    w: Math.max(1, Math.max(...boxes.map((b) => b.x + b.w)) - x),
    h: Math.max(1, Math.max(...boxes.map((b) => b.y + b.h)) - y),
  };
};
/** What a layer covers, turned and with its stroke. */
export function cover(layer: CalqoLayer): Box {
  const angle = (layer.rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const pad =
    layer.type === 'shape' && layer.stroke ? layer.stroke.width / 2 : 0;
  const corners = [
    [-pad, -pad],
    [layer.w + pad, -pad],
    [-pad, layer.h + pad],
    [layer.w + pad, layer.h + pad],
  ].map(([x, y]) => ({ x: x * cos - y * sin, y: x * sin + y * cos }));
  const xs = corners.map((p) => p.x + layer.x);
  const ys = corners.map((p) => p.y + layer.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function common(node: DesignNode, name: string) {
  return {
    id: createId('layer'),
    name: (node.name || name).slice(0, 200),
    rotation: 0,
    opacity: node.opacity ?? 1,
    visible: !node.hidden,
    locked: false,
    ...(node.blend ? { blendMode: node.blend } : {}),
    ...(node.effects?.length ? { effects: { stack: node.effects } } : {}),
    ...(node.halo
      ? {
          sticker:
            node.kind === 'path' && !node.stroke
              ? {
                  ...node.halo,
                  width: Math.max(0, node.halo.width - UNLINED_HALO),
                }
              : node.halo,
        }
      : {}),
  };
}

function pathLayer(nodes: PathSegment[], rule: Clip['rule']) {
  const rect = asRect(nodes);
  if (rect && nodes.at(-1)?.close && rect.w >= 1 && rect.h >= 1)
    return { type: 'shape' as const, shape: 'rect' as const, ...rect };
  const { x, y, w, h, pathSegments } = pathBox(nodes);
  return {
    type: 'shape' as const,
    shape: 'path' as const,
    x,
    y,
    w,
    h,
    pathSegments: pathSegments.map((segment) => ({
      ...segment,
      // The first anchor of the first contour needs no flag.
      ...(segment.move ? { move: true } : {}),
    })),
    ...(rule === 'evenodd' ? { fillRule: 'evenodd' as const } : {}),
  };
}

function textLayer(
  node: Extract<DesignNode, { kind: 'text' }>,
  context: Context,
): { layer: TextLayer; notes: DesignNote[] } {
  const notes: DesignNote[] = [];
  const placed = decompose(node.matrix)!;
  const scale = Math.sqrt(placed.sx * placed.sy);
  const lead = node.lines[0].runs[0].style;
  const resolve = (style: TextStyle): TextStyle => {
    const family = context.fonts.get(style.family);
    if (!family || family.toLowerCase() !== style.family.toLowerCase())
      if (!notes.some((note) => note.detail === style.family))
        notes.push({
          code: 'font',
          outcome: 'converted',
          detail: style.family,
        });
    return {
      ...style,
      family: family ?? 'Inter',
      size: style.size * scale,
      letterSpacing: style.letterSpacing * scale,
    };
  };
  const base = resolve(lead);
  if (
    node.lines.some((line) =>
      line.runs.some(
        (run) => Math.abs(run.style.size - lead.size) > 0.01 * lead.size,
      ),
    )
  )
    notes.push({ code: 'textSize', outcome: 'converted' });

  // Work in the node's own direction, in page pixels.
  let text = '';
  const runs: TextRun[] = [];
  const lines = node.lines.map((line, n) => {
    if (n) text += '\n';
    let width = 0;
    for (const run of line.runs) {
      const style = resolve(run.style);
      const start = text.length;
      text += run.text;
      width += textWidth(run.text, { ...style, size: base.size });
      const change: Partial<TextRun> = {};
      if (style.family !== base.family) change.fontFamily = style.family;
      if (style.weight !== base.weight) change.fontWeight = style.weight;
      if (style.italic !== base.italic)
        change.fontStyle = style.italic ? 'italic' : 'normal';
      if (style.underline !== base.underline)
        change.textDecoration = style.underline ? 'underline' : 'none';
      if (style.color !== base.color) change.color = style.color;
      if (Math.abs(style.letterSpacing - base.letterSpacing) > 0.01)
        change.letterSpacing = Math.min(
          400,
          Math.max(-100, style.letterSpacing),
        );
      if (
        Object.keys(change).length &&
        text.length > start &&
        runs.length < TEXT_RUN_LIMIT
      )
        runs.push({ ...change, start, end: text.length });
    }
    const x = line.x * placed.sx;
    return {
      width,
      y: line.y * placed.sy,
      left:
        line.anchor === 'end'
          ? x - width
          : line.anchor === 'middle'
            ? x - width / 2
            : x,
    };
  });
  const { anchor } = node.lines[0];
  const { frame } = node;
  const spacing =
    lines.length > 1
      ? (lines.at(-1)!.y - lines[0].y) / (lines.length - 1)
      : base.size * 1.2;
  const lineHeight = frame
    ? frame.leading * placed.sy
    : spacing > base.size * 0.5
      ? spacing
      : base.size * 1.2;
  // A little room, so rounding never wraps a line.
  const slack = Math.ceil(base.size * 0.1) + 1;
  const widest = Math.max(...lines.map((line) => line.width)) + slack;
  const reference = lines[0];
  const left =
    anchor === 'end'
      ? reference.left + reference.width - widest
      : anchor === 'middle'
        ? reference.left + reference.width / 2 - widest / 2
        : Math.min(...lines.map((line) => line.left));
  // Tall letters of the first line touch the top of a frame.
  const baseline = frame ? frame.y * placed.sy + ascent(base) : reference.y;
  const top = baseline - middleShift(base) - lineHeight / 2;
  const origin = apply(
    node.matrix,
    frame ? frame.x : left / placed.sx,
    top / placed.sy,
  );
  return {
    notes,
    layer: {
      ...common(node, text.replace(/\s+/g, ' ').trim().slice(0, 40)),
      type: 'text',
      ...origin,
      w: frame ? frame.w * placed.sx : widest,
      h: frame
        ? Math.max(frame.h * placed.sy, lineHeight)
        : lineHeight * lines.length,
      rotation: placed.rotation,
      text: { [context.locale]: text },
      style: {
        fontFamily: base.family,
        fontSize: base.size,
        fontWeight: base.weight,
        fontStyle: base.italic ? 'italic' : 'normal',
        textDecoration: base.underline ? 'underline' : 'none',
        color: base.color,
        align: node.justify
          ? 'justify'
          : anchor === 'end'
            ? 'right'
            : anchor === 'middle'
              ? 'center'
              : 'left',
        lineHeight: lineHeight / base.size,
        letterSpacing: base.letterSpacing,
        ...(node.stroke ? { stroke: node.stroke } : {}),
      },
      ...(runs.length ? { runs: { [context.locale]: runs } } : {}),
    },
  };
}

/** One placed picture. Mirrored or skewed ones are drawn that way first. */
async function imageLayer(
  node: Extract<DesignNode, { kind: 'image' }>,
  context: Context,
): Promise<{ layer: CalqoLayer; notes: DesignNote[] }> {
  const file = node.link ? context.links.get(node.link) : undefined;
  const load = file ? async () => file as Blob : node.load;
  const base = {
    ...common(node, 'Image'),
    type: 'image' as const,
    fit: 'stretch' as const,
  };
  const placed = decompose(node.matrix);
  if (!load) {
    // Linked pictures have no pixels to turn, so use the box they cover.
    const { width: w, height: h } = node;
    const corners = [
      apply(node.matrix, 0, 0),
      apply(node.matrix, w, 0),
      apply(node.matrix, 0, h),
      apply(node.matrix, w, h),
    ].map((point) => ({ ...point, w: 0, h: 0 }));
    const box = join(corners);
    const asset = context.stage.missing(node.link ?? '', w, h);
    return {
      notes: [],
      layer: placed
        ? {
            ...base,
            ...apply(node.matrix, 0, 0),
            w: placed.sx * w,
            h: placed.sy * h,
            rotation: placed.rotation,
            assetId: asset.id,
          }
        : { ...base, ...box, assetId: asset.id },
    };
  }
  const blob = await load(context.signal);
  context.signal.throwIfAborted();
  if (placed) {
    const own = file && readImageSize(new Uint8Array(await blob.arrayBuffer()));
    const { width, height } = own ?? node;
    const asset = await context.stage.add(blob, base.name, width, height);
    return {
      notes: [],
      layer:
        asset.kind === 'svg'
          ? {
              ...common(node, 'Image'),
              type: 'svg',
              ...apply(node.matrix, 0, 0),
              w: placed.sx * node.width,
              h: placed.sy * node.height,
              rotation: placed.rotation,
              assetId: asset.id,
            }
          : {
              ...base,
              // A relinked photo may have other proportions than the link's box.
              fit: file ? 'cover' : 'stretch',
              ...apply(node.matrix, 0, 0),
              w: placed.sx * node.width,
              h: placed.sy * node.height,
              rotation: placed.rotation,
              assetId: asset.id,
            },
    };
  }
  const baked = await bakeMatrix(blob, node.width, node.height, node.matrix);
  const asset = await context.stage.add(
    baked.blob,
    base.name,
    baked.width,
    baked.height,
  );
  return {
    notes: [{ code: 'imagePixels', outcome: 'converted' }],
    layer: { ...base, ...baked.box, assetId: asset.id },
  };
}

/** The layer with a mask next to it. Both go in a hidden group when the layer is
 * hidden, or its mask would show. */
function masked(layer: CalqoLayer, source: CalqoLayer): CalqoLayer[] {
  const bound = {
    ...layer,
    layerMask: { kind: 'clip' as const, sourceId: source.id },
  };
  if (layer.visible) return [bound, source];
  return [group(layer.name, [{ ...bound, visible: true }, source], false)];
}
function group(
  name: string,
  children: CalqoLayer[],
  visible = true,
): GroupLayer {
  const box = join(children.map(cover));
  return {
    id: createId('layer'),
    name,
    type: 'group',
    ...box,
    rotation: 0,
    opacity: 1,
    visible,
    locked: false,
    children: children.map((child) => ({
      ...child,
      x: child.x - box.x,
      y: child.y - box.y,
    })),
  };
}

async function convert(
  node: DesignNode,
  context: Context,
): Promise<CalqoLayer[]> {
  const layers = await convertShape(node, context);
  const [target] = layers;
  if (!node.matte || !target) return layers;
  const picture = await node.matte(context.signal);
  context.signal.throwIfAborted();
  const name = `${target.name} · mask`;
  const { box, ...pixels } = picture ?? {
    box: { x: target.x, y: target.y, w: 1, h: 1 },
    ...(await emptyPicture()),
  };
  const asset = await context.stage.add(
    pixels.blob,
    name,
    pixels.width,
    pixels.height,
  );
  const source: CalqoLayer = {
    id: createId('layer'),
    name,
    type: 'image',
    fit: 'stretch',
    ...box,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    assetId: asset.id,
  };
  // A layer takes one mask, so a second one goes around both.
  if (layers.length === 1) return masked(target, source);
  const { opacity, blendMode, visible } = target;
  const wrapped = group(target.name, [
    { ...target, opacity: 1, blendMode: undefined, visible: true },
    ...layers.slice(1),
  ]);
  return masked(
    { ...wrapped, opacity, visible, ...(blendMode ? { blendMode } : {}) },
    source,
  );
}

async function convertShape(
  node: DesignNode,
  context: Context,
): Promise<CalqoLayer[]> {
  context.signal.throwIfAborted();
  const report = (layer: CalqoLayer | null, notes: DesignNote[]) =>
    context.entries.push({
      ...(layer ? { layerId: layer.id } : {}),
      name: layer?.name ?? node.name,
      outcome: worst(notes),
      notes,
    });
  const notes = [...(node.notes ?? [])];
  const clip = node.clips?.length ? mergeClips(node.clips) : undefined;
  if (clip === null) return []; // Clipped away entirely.
  let layer: CalqoLayer;
  switch (node.kind) {
    case 'group': {
      const children: CalqoLayer[] = [];
      for (const child of node.children)
        children.push(...(await convert(child, context)));
      if (!children.length) return [];
      const plain =
        !node.keep &&
        !node.hidden &&
        !node.blend &&
        !node.effects &&
        !node.matte &&
        (node.opacity ?? 1) === 1 &&
        !clip;
      // A wrapper that adds nothing would only bury the layer.
      if (plain && (children.length === 1 || !node.name) && !notes.length) {
        if (children.length === 1 && node.name) children[0].name = node.name;
        return children;
      }
      const box = join(children.map(cover));
      for (const child of children) {
        child.x -= box.x;
        child.y -= box.y;
      }
      layer = {
        ...common(node, 'Group'),
        type: 'group',
        ...box,
        children,
        ...(node.isolated ? { isolated: true } : {}),
      };
      if (notes.length) report(layer, notes);
      break;
    }
    case 'path': {
      if (node.nodes.length > COLLECTION_LIMITS.pathSegments) {
        report(null, [{ code: 'tooComplex', outcome: 'skipped' }]);
        return [];
      }
      layer = {
        ...common(node, 'Path'),
        ...pathLayer(node.nodes, node.rule),
        fill: node.fill ?? { type: 'solid', color: 'transparent' },
        ...(node.stroke ? { stroke: node.stroke } : {}),
      };
      report(layer, notes);
      break;
    }
    case 'text': {
      const result = textLayer(node, context);
      layer = result.layer;
      report(layer, [...notes, ...result.notes]);
      break;
    }
    case 'image': {
      const result = await imageLayer(node, context);
      layer = result.layer;
      const found = !!node.link && context.links.has(node.link);
      report(layer, [
        ...notes.filter((note) => !(found && note.code === 'missingImage')),
        ...result.notes,
      ]);
      break;
    }
    case 'picture': {
      const picture = await node.load(context.signal);
      context.signal.throwIfAborted();
      if (!picture) {
        if (worst(notes) === 'skipped') report(null, notes);
        return [];
      }
      const base = common(node, 'Artwork');
      const asset = await context.stage.add(
        picture.blob,
        base.name,
        picture.width,
        picture.height,
      );
      layer =
        asset.kind === 'svg'
          ? { ...base, type: 'svg', ...picture.box, assetId: asset.id }
          : {
              ...base,
              type: 'image',
              fit: 'stretch',
              ...picture.box,
              assetId: asset.id,
            };
      report(layer, notes);
      for (const name of node.merged ?? [])
        if (name !== node.name)
          context.entries.push({
            layerId: layer.id,
            name,
            outcome: 'rasterized',
            notes: [
              { code: 'merged', outcome: 'rasterized', detail: layer.name },
            ],
          });
      break;
    }
  }
  if (!clip) return [layer];
  const covered = cover(layer);
  const rect = asRect(clip.nodes);
  // An upright clip that cuts nothing off needs no mask.
  if (
    rect &&
    rect.x <= covered.x + 0.5 &&
    rect.y <= covered.y + 0.5 &&
    rect.x + rect.w >= covered.x + covered.w - 0.5 &&
    rect.y + rect.h >= covered.y + covered.h - 0.5
  )
    return [layer];
  // A mask covers the layer's box. An outline reaches past it, so a group gives
  // it room.
  if (layer.type === 'shape' && layer.stroke) {
    const { opacity, blendMode, visible, name } = layer;
    layer = {
      id: createId('layer'),
      name,
      type: 'group',
      rotation: 0,
      opacity,
      visible,
      locked: false,
      ...(blendMode ? { blendMode } : {}),
      ...covered,
      children: [
        {
          ...layer,
          x: layer.x - covered.x,
          y: layer.y - covered.y,
          opacity: 1,
          visible: true,
          blendMode: undefined,
        },
      ],
    };
  }
  const source: CalqoLayer = {
    id: createId('layer'),
    name: `${layer.name} · mask`,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    ...pathLayer(clip.nodes, clip.rule),
    fill: { type: 'solid', color: '#000000' },
  };
  return masked(layer, source);
}

export interface Converted {
  name: string;
  width: number;
  height: number;
  background?: string;
  layers: CalqoLayer[];
}

/** Turn pages into layers, saving their pictures on the way. */
export async function convertPages(
  pages: DesignPage[],
  options: Omit<Context, 'entries'> & { file: string },
): Promise<{ pages: Converted[]; report: Report }> {
  const context: Context = { ...options, entries: [] };
  const faces = new Set<string>();
  for (const page of pages)
    for (const node of walkNodes(page.nodes))
      if (node.kind === 'text')
        for (const { runs } of node.lines)
          for (const { style } of runs)
            faces.add(
              `${style.italic ? 'italic ' : ''}${style.weight} 48px "${context.fonts.get(style.family) ?? 'Inter'}"`,
            );
  // Boxes are measured with the real fonts, so wait for them.
  await webFontsReady();
  await Promise.all(
    [...faces].map((face) => document.fonts?.load(face).catch(() => [])),
  );

  const out: Converted[] = [];
  const told = new Set<string>();
  for (const page of pages) {
    for (const note of page.notes) {
      const key = JSON.stringify(note);
      if (told.has(key)) continue;
      told.add(key);
      context.entries.push({
        name: options.file,
        outcome: note.outcome,
        notes: [note],
      });
    }
    const layers: CalqoLayer[] = [];
    for (const node of page.nodes)
      layers.push(...(await convert(node, context)));
    const { name, width, height, background } = page;
    out.push({ name, width, height, background, layers });
  }
  return {
    pages: out,
    report: { file: options.file, entries: context.entries },
  };
}
