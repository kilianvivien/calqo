import type { PathSegment } from '@/lib/schema';
import { combinePaths } from '@/editor/paths/combine';
import { pathData } from '@/editor/paths/geometry';
import { readProfile } from './icc';
import {
  decompose,
  DesignReadError,
  pathBox,
  rectPath,
  usable,
  type Box,
  type Clip,
  type DesignNode,
  type DesignNote,
  type DesignPage,
  type DesignSource,
  type Matrix,
  type Picture,
} from './model';
import type { PsdBox, PsdLayer } from './psdDecode';
import {
  canAdjust,
  clippingRuns,
  drawOutline,
  maskCanvas,
  paintLayers,
  pixelCanvas,
  type PaintSource,
} from './psdPaint';
import {
  blendOf,
  colorReader,
  fade,
  fillOf,
  readText,
  strokeOf,
  styleOf,
} from './psdStyle';
import { canvasBlob, canvasOf, cropToInk } from './raster';
import { openCodec, type Codec } from './psdCodec';

/** Layers that had to become one picture. */
interface Flattened {
  /** Empty when the file's merged picture already shows them. */
  flat: PsdLayer[];
  names: string[];
  note: DesignNote;
}
type Item = PsdLayer | Flattened;

const passes = (layer: PsdLayer) =>
  !!layer.children && layer.blendMode === 'pass through';
const label = (type: string) =>
  type.replace(/(^|[\s/])\w/g, (letter) => letter.toUpperCase());
/** Every layer in a list, groups not counted. */
function* leaves(layers: PsdLayer[]): Generator<PsdLayer> {
  for (const layer of layers)
    if (layer.children) yield* leaves(layer.children);
    else yield layer;
}
const shows = (layers: PsdLayer[]): boolean =>
  layers.some(
    (layer) => !layer.hidden && (!layer.children || shows(layer.children)),
  );

/** Outline of a vector mask or shape, in document pixels. */
export function outlineOf(
  mask: NonNullable<PsdLayer['vectorMask']>,
  page: PsdBox,
): Clip | null {
  const parts: { operation: string; nodes: PathSegment[]; even: boolean }[] =
    [];
  for (const path of mask.paths) {
    const { knots } = path;
    if (knots.length < 2) continue;
    const nodes = knots.map(({ points }, i): PathSegment => {
      // Files store fractions of the page, which leaves tiny remainders.
      const p = points.map((v) => Math.round(v * 1000) / 1000);
      const node: PathSegment = { x: p[2], y: p[3] };
      if (p[0] !== p[2] || p[1] !== p[3])
        Object.assign(node, { inX: p[0] - p[2], inY: p[1] - p[3] });
      if (p[4] !== p[2] || p[5] !== p[3])
        Object.assign(node, { outX: p[4] - p[2], outY: p[5] - p[3] });
      if (!i) node.move = true;
      if (i === knots.length - 1 && !path.open) node.close = true;
      return node;
    });
    const last = parts.at(-1);
    // Paths without an operation of their own continue the shape before them.
    if (last && !path.operation) last.nodes.push(...nodes);
    else
      parts.push({
        operation: path.operation ?? 'combine',
        nodes,
        even: path.fillRule !== 'non-zero',
      });
  }
  if (!parts.length) return null;
  const everything = rectPath(page.x, page.y, page.w, page.h);
  if (parts[0].operation === 'subtract' || mask.fillStartsWithAllPixels)
    parts.unshift({ operation: 'combine', nodes: everything, even: false });
  let result: Clip = {
    nodes: parts[0].nodes,
    rule: parts[0].even ? 'evenodd' : 'nonzero',
  };
  const merge = (
    action: 'unite' | 'subtract' | 'intersect' | 'exclude',
    other: Clip,
  ) => {
    result = {
      nodes: combinePaths({
        action,
        parts: [result, other].map((clip) => ({
          d: pathData(clip.nodes),
          fillRule: clip.rule,
        })),
      }),
      rule: 'nonzero',
    };
  };
  for (const { operation, nodes, even } of parts.slice(1))
    merge(
      operation === 'subtract'
        ? 'subtract'
        : operation === 'intersect'
          ? 'intersect'
          : operation === 'exclude'
            ? 'exclude'
            : 'unite',
      { nodes, rule: even ? 'evenodd' : 'nonzero' },
    );
  if (mask.invert) {
    const shape = result;
    result = { nodes: everything, rule: 'nonzero' };
    merge('subtract', shape);
  }
  return { ...result, nodes: usable(result.nodes) };
}

const offsetPath = (nodes: PathSegment[], page: PsdBox) =>
  nodes.map((node) => ({ ...node, x: node.x - page.x, y: node.y - page.y }));

class PageReader {
  private readonly color;
  private readonly source: PaintSource;
  constructor(
    private readonly codec: Codec,
    private readonly page: PsdBox,
    private readonly signal: AbortSignal,
  ) {
    const { mode, icc } = codec.document;
    this.color = colorReader(mode === 3 ? icc : undefined);
    this.source = {
      pixels: codec.pixels,
      color: this.color,
      clip: (layer) => this.clipOf(layer),
      signal,
    };
  }

  private clipOf(layer: PsdLayer): Clip | null {
    const { vectorMask: mask } = layer;
    // A shape's own outline is already in its pixels.
    if (!mask || mask.disable || layer.vectorFill) return null;
    return outlineOf(mask, this.page);
  }

  /** Decode, draw and store one picture. */
  private picture(
    draw: (region: Box, signal: AbortSignal) => Promise<HTMLCanvasElement>,
    region: Box = this.page,
  ) {
    return async (signal: AbortSignal): Promise<Picture | null> => {
      const canvas = await draw(region, signal);
      signal.throwIfAborted();
      const found = cropToInk(canvas);
      if (!found) return null;
      const { width, height } = found.canvas;
      return {
        blob: await canvasBlob(found.canvas),
        width,
        height,
        box: {
          x: region.x + found.box.x - this.page.x,
          y: region.y + found.box.y - this.page.y,
          w: width,
          h: height,
        },
      };
    };
  }

  private paint(layers: PsdLayer[], region: Box = this.page) {
    return this.picture(async (box) => {
      const canvas = canvasOf(box.w, box.h);
      await paintLayers(layers, canvas, box, this.source);
      return canvas;
    }, region);
  }

  /** The page as it looks, from the file's own merged picture if it has one. */
  async look(): Promise<HTMLCanvasElement> {
    const { x, y, w, h } = this.page;
    const canvas = canvasOf(w, h);
    const { document } = this.codec;
    const merged =
      document.merged || !document.layers.length
        ? await this.codec.composite()
        : null;
    if (merged) {
      canvas.getContext('2d')!.drawImage(pixelCanvas(merged), -x, -y);
      return canvas;
    }
    await paintLayers(document.layers, canvas, this.page, this.source);
    return canvas;
  }

  /**
   * An adjustment changes everything below it in the nearest group that blends
   * on its own. Those layers become one picture, and the rest stay layers.
   */
  private fold(layers: PsdLayer[], root: boolean): Item[] {
    const ignored = new Set<PsdLayer>();
    const find = (list: PsdLayer[]): PsdLayer[] | null => {
      for (let i = list.length - 1; i >= 0; i--) {
        const layer = list[i];
        if (layer.hidden || ignored.has(layer)) continue;
        if (layer.adjustment && (!layer.clipping || !i)) return [layer];
        if (passes(layer)) {
          const path = find(layer.children!);
          if (path) return [layer, ...path];
        }
      }
      return null;
    };
    for (let path = find(layers); path; path = find(layers)) {
      const adjustment = path.at(-1)!;
      const [below, above] = this.split(layers, path);
      const finished =
        root && !shows(above) && this.codec.document.merged ? 'look' : 'paint';
      if (finished === 'paint' && !canAdjust(adjustment.adjustment!)) {
        ignored.add(adjustment);
        continue;
      }
      const hidden = below.filter((layer) => layer.hidden);
      const flat = below.filter((layer) => !layer.hidden);
      return [
        ...hidden,
        {
          flat: finished === 'look' ? [] : flat,
          note: {
            code: 'adjustment',
            outcome: 'rasterized',
            detail: [...leaves(flat)]
              .filter((layer) => layer.adjustment && !layer.hidden)
              .map((layer) => label(layer.adjustment!.type))
              .join(', '),
          },
          names: [...leaves(flat)]
            .filter((layer) => !layer.hidden)
            .map((layer) => layer.name),
        },
        ...above,
      ];
    }
    return layers;
  }

  /** What an adjustment covers, itself included, and what lies above it. */
  private split(
    layers: PsdLayer[],
    path: PsdLayer[],
  ): [PsdLayer[], PsdLayer[]] {
    const at = layers.indexOf(path[0]);
    if (path.length === 1)
      return [layers.slice(0, at + 1), layers.slice(at + 1)];
    const [below, above] = this.split(path[0].children!, path.slice(1));
    return [
      [...layers.slice(0, at), { ...path[0], children: below }],
      [
        ...(above.length ? [{ ...path[0], children: above }] : []),
        ...layers.slice(at + 1),
      ],
    ];
  }

  async nodes(layers: PsdLayer[], root = false): Promise<DesignNode[]> {
    const out: DesignNode[] = [];
    let plain: PsdLayer[] = [];
    const flush = async () => {
      for (const run of clippingRuns(plain)) {
        this.signal.throwIfAborted();
        const node = run.clipped.length
          ? await this.clipped(run.base, run.clipped)
          : await this.node(run.base);
        if (node) out.push(node);
      }
      plain = [];
    };
    for (const item of this.fold(layers, root)) {
      if (!('flat' in item)) {
        plain.push(item);
        continue;
      }
      await flush();
      const { flat, note, names } = item;
      out.push({
        kind: 'picture',
        name: names[0] ?? '',
        notes: [note],
        merged: names,
        load: flat.length ? this.paint(flat) : this.picture(() => this.look()),
      });
    }
    await flush();
    return out;
  }

  /** Layers clipped to the one below them blend inside its shape. */
  private async clipped(
    base: PsdLayer,
    clipped: PsdLayer[],
  ): Promise<DesignNode | null> {
    const { blend, notes } = blendOf(base.blendMode);
    const last = clipped.reduce(
      (found, layer, i) =>
        layer.adjustment && !layer.hidden && canAdjust(layer.adjustment)
          ? i
          : found,
      -1,
    );
    const own = { ...base, opacity: 1, blendMode: 'normal' as const };
    const inside = clipped.slice(0, last + 1);
    const names = [base, ...inside]
      .filter((layer) => !layer.hidden)
      .map((layer) => layer.name);
    const region = this.reach([base]);
    const first: DesignNode | null = inside.length
      ? {
          kind: 'picture',
          name: base.name,
          merged: names,
          notes: [
            {
              code: 'adjustment',
              outcome: 'rasterized',
              detail: inside
                .filter((layer) => layer.adjustment && !layer.hidden)
                .map((layer) => label(layer.adjustment!.type))
                .join(', '),
            },
          ],
          load: this.paint([{ ...own, hidden: false }, ...inside], region),
        }
      : await this.node({ ...own, hidden: false });
    if (!first) return null;
    // The silhouette, without shadows and other styles.
    const shape = this.paint(
      [{ ...own, hidden: false, effects: undefined }],
      region,
    );
    const over: DesignNode[] = [];
    for (const layer of clipped.slice(last + 1)) {
      const node = await this.node(layer);
      if (!node) continue;
      over.push(
        node.matte
          ? {
              kind: 'group',
              name: layer.name,
              children: [node],
              matte: shape,
              keep: true,
              ...(node.blend ? { blend: node.blend } : {}),
            }
          : { ...node, matte: shape },
      );
    }
    if (!over.length)
      return {
        ...first,
        hidden: base.hidden,
        opacity: base.opacity,
        blend,
        notes: [...(first.notes ?? []), ...notes],
      };
    return {
      kind: 'group',
      name: base.name,
      hidden: base.hidden,
      opacity: base.opacity,
      blend,
      notes: [{ code: 'clipping', outcome: 'converted' }, ...notes],
      isolated: true,
      keep: true,
      children: [first, ...over],
    };
  }

  /** The area that layers can paint, with the page. */
  private reach(layers: PsdLayer[]): Box {
    let { x, y } = this.page;
    let right = x + this.page.w;
    let bottom = y + this.page.h;
    for (const { box } of leaves(layers)) {
      if (!box.w || !box.h) continue;
      x = Math.min(x, box.x);
      y = Math.min(y, box.y);
      right = Math.max(right, box.x + box.w);
      bottom = Math.max(bottom, box.y + box.h);
    }
    return { x, y, w: right - x, h: bottom - y };
  }

  private async node(layer: PsdLayer): Promise<DesignNode | null> {
    const { color, page } = this;
    const { blend, notes: blendNotes } = blendOf(layer.blendMode);
    const notes = [...blendNotes];
    const style = styleOf(layer, color);
    notes.push(...style.notes);
    const base = {
      name: layer.name,
      ...(layer.hidden ? { hidden: true } : {}),
      opacity: Math.min(1, Math.max(0, layer.opacity ?? 1)),
      ...(blend ? { blend } : {}),
      ...(style.stack.length ? { effects: style.stack } : {}),
      notes,
    };
    const clip = this.clipOf(layer);
    const clips = clip
      ? { clips: [{ ...clip, nodes: offsetPath(clip.nodes, page) }] }
      : {};
    // A mask that hides nothing is only in the way.
    const { mask } = layer;
    const masks = mask && !(mask.outside === 1 && !(mask.box.w && mask.box.h));
    const matte = masks
      ? {
          matte: this.picture(
            (region) => maskCanvas(layer, region, this.source),
            this.reach([layer]),
          ),
        }
      : {};
    const fill = Math.min(1, Math.max(0, layer.fillOpacity ?? 1));

    if (layer.children) {
      const children = await this.nodes(layer.children);
      if (!children.length) return null;
      const inner = [...leaves(layer.children)];
      const blends = inner.some((leaf) => blendOf(leaf.blendMode).blend);
      // Photoshop fades a group as a whole. Without this, Calqo would fade each
      // layer and let the ones below shine through.
      const faded = base.opacity * fill < 1 && inner.length > 1;
      const isolated = blends ? !passes(layer) : faded;
      if (style.outline?.width)
        notes.push({
          code: 'layerStyle',
          outcome: 'skipped',
          detail: 'Stroke',
        });
      return {
        ...base,
        ...clips,
        ...matte,
        kind: 'group',
        opacity: base.opacity * fill,
        children,
        keep: true,
        ...(isolated ? { isolated } : {}),
      };
    }
    if (layer.adjustment)
      return {
        kind: 'picture',
        name: layer.name,
        // A hidden adjustment changed nothing, but it is still gone.
        notes: [
          {
            code: 'adjustmentLost',
            outcome: 'skipped',
            detail: label(layer.adjustment.type),
          },
        ],
        load: async () => null,
      };

    const outline = style.outline?.width ? style.outline : undefined;
    const vector = this.vector(layer, fill);
    if (vector) {
      const stroke = strokeOf(layer, color);
      notes.push(...vector.notes, ...stroke.notes);
      if (outline && !stroke.stroke) {
        if (outline.position === 'inside')
          notes.push({ code: 'strokePosition', outcome: 'converted' });
        const line = fade(outline.color, outline.opacity);
        return {
          ...base,
          ...matte,
          ...vector.node,
          ...(outline.position === 'outside'
            ? { halo: { color: line, width: outline.width } }
            : { stroke: { color: line, width: outline.width } }),
        };
      }
      return {
        ...base,
        ...matte,
        ...vector.node,
        ...(stroke.stroke ? { stroke: stroke.stroke } : {}),
        ...(outline
          ? {
              halo: {
                color: fade(outline.color, outline.opacity),
                width: outline.width,
              },
            }
          : {}),
      };
    }
    if (layer.text) {
      const text = readText(layer.text, color, fill);
      const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] =
        layer.text.transform ?? [];
      const matrix: Matrix = [a, b, c, d, e - page.x, f - page.y];
      const placed = decompose(matrix);
      if (text && placed && Math.abs(placed.sx / placed.sy - 1) < 0.05) {
        notes.push(...text.notes);
        if (outline?.position === 'inside')
          notes.push({ code: 'strokePosition', outcome: 'converted' });
        const line = outline && fade(outline.color, outline.opacity);
        return {
          ...base,
          ...clips,
          ...matte,
          kind: 'text',
          matrix,
          lines: text.lines,
          ...(text.frame ? { frame: text.frame } : {}),
          ...(text.justify ? { justify: true } : {}),
          ...(outline && line
            ? outline.position === 'outside'
              ? {
                  halo: {
                    color: line,
                    width: outline.width,
                  },
                }
              : { stroke: { color: line, width: outline.width } }
            : {}),
        };
      }
      notes.push({ code: 'textTransform', outcome: 'rasterized' });
    }

    const { box } = layer;
    if (!box.w || !box.h) return null;
    if (layer.smart) notes.push({ code: 'smartObject', outcome: 'rasterized' });
    if (layer.vectorFill)
      notes.push({ code: 'pattern', outcome: 'rasterized' });
    if (fill < 1 && style.stack.length)
      notes.push({ code: 'fillOpacity', outcome: 'converted' });
    const pixels = async () => {
      const found = await this.codec.pixels(layer.index, 'layer');
      return found && pixelCanvas(found);
    };
    const shared = {
      ...base,
      ...clips,
      ...matte,
      opacity: base.opacity * fill,
    };
    if (outline) {
      notes.push({ code: 'effect', outcome: 'rasterized' });
      const pad = Math.ceil(outline.width) + 1;
      return {
        ...shared,
        kind: 'picture',
        load: this.picture(
          async (region) => {
            const canvas = canvasOf(region.w, region.h);
            const found = await pixels();
            if (found) canvas.getContext('2d')!.drawImage(found, pad, pad);
            drawOutline(canvas, outline);
            return canvas;
          },
          {
            x: box.x - pad,
            y: box.y - pad,
            w: box.w + 2 * pad,
            h: box.h + 2 * pad,
          },
        ),
      };
    }
    return {
      ...shared,
      kind: 'image',
      matrix: [1, 0, 0, 1, box.x - page.x, box.y - page.y],
      width: box.w,
      height: box.h,
      load: async (signal) => {
        const canvas = (await pixels()) ?? canvasOf(box.w, box.h);
        signal.throwIfAborted();
        return canvasBlob(canvas);
      },
    };
  }

  /** Shape and fill layers. Null when only their pixels can show them. */
  private vector(layer: PsdLayer, opacity: number) {
    const { vectorFill, vectorMask, vectorStroke } = layer;
    if (!vectorFill) return null;
    const { page } = this;
    const clip: Clip | null =
      vectorMask && !vectorMask.disable
        ? outlineOf(vectorMask, page)
        : { nodes: rectPath(page.x, page.y, page.w, page.h), rule: 'nonzero' };
    if (!clip || clip.nodes.length < 2) return null;
    const nodes = offsetPath(clip.nodes, page);
    const found = fillOf(vectorFill, pathBox(nodes), this.color, opacity);
    if (!found) return null;
    return {
      notes: found.notes,
      node: {
        kind: 'path' as const,
        nodes,
        rule: clip.rule,
        fill: vectorStroke?.fillEnabled === false ? null : found.fill,
      },
    };
  }

  /** The color of a bottom layer that only paints the page. */
  async background(layers: PsdLayer[]): Promise<string | null> {
    const [layer] = layers;
    const { page } = this;
    if (
      !layer ||
      layers[1]?.clipping ||
      layer.hidden ||
      layer.children ||
      layer.adjustment ||
      layer.mask ||
      layer.text ||
      layer.effects ||
      layer.vectorMask ||
      (layer.opacity ?? 1) < 1 ||
      (layer.fillOpacity ?? 1) < 1 ||
      blendOf(layer.blendMode).blend
    )
      return null;
    if (layer.vectorFill)
      return layer.vectorFill.type === 'color'
        ? this.color(layer.vectorFill.color)
        : null;
    const { box } = layer;
    if (box.x > page.x || box.y > page.y) return null;
    if (box.x + box.w < page.x + page.w || box.y + box.h < page.y + page.h)
      return null;
    const pixels = await this.codec.pixels(layer.index, 'layer');
    if (!pixels) return null;
    const words = new Uint32Array(pixels.data.buffer);
    if (pixels.data[3] !== 255 || words.some((word) => word !== words[0]))
      return null;
    const [r, g, b] = pixels.data;
    return fade(
      `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
      1,
    );
  }
}

function isTransparent(canvas: HTMLCanvasElement) {
  const { data } = canvas
    .getContext('2d')!
    .getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

const MODES = ['Bitmap', 'Grayscale', 'Indexed', 'RGB', 'CMYK'];

export async function openPsd(
  bytes: Uint8Array<ArrayBuffer>,
  fileName: string,
  signal: AbortSignal,
): Promise<DesignSource> {
  const codec = await openCodec(bytes, signal);
  const { document } = codec;
  const name = fileName.replace(/\.[^.]+$/, '');
  const whole: PsdBox = { x: 0, y: 0, w: document.width, h: document.height };
  // Photoshop artboards are groups with a frame.
  const boards = document.layers.filter((layer) => layer.artboard);
  const pages = boards.length
    ? boards.map((layer) => {
        const { left, top, right, bottom } = layer.artboard!.rect;
        const box = { x: left, y: top, w: right - left, h: bottom - top };
        return { name: layer.name, box, layer };
      })
    : [{ name, box: whole, layer: null }];
  if (pages.some(({ box }) => !(box.w >= 1 && box.h >= 1))) {
    codec.close();
    throw new DesignReadError('damaged');
  }

  const profile = document.icc ? readProfile(document.icc) : null;
  const rgb = document.mode === 3;
  const exact = rgb && (!profile || profile.srgb || !!profile.curves);
  const deep = document.bits > 8;
  const detail = [
    MODES[document.mode],
    `${document.bits}-bit`,
    rgb && profile && !profile.srgb ? profile.name : '',
  ]
    .filter(Boolean)
    .join(', ');
  const consent = !exact
    ? { code: 'approximate' as const, detail }
    : deep || (profile && !profile.srgb)
      ? { code: 'convert' as const, detail }
      : undefined;

  /** Merged pictures, kept while the file is open. */
  const looks = new Map<number, Promise<HTMLCanvasElement>>();
  const look = (index: number, stop: AbortSignal) => {
    const known = looks.get(index);
    if (known) return known;
    const made = new PageReader(codec, pages[index].box, stop).look();
    looks.set(index, made);
    made.catch(() => looks.delete(index));
    return made;
  };

  return {
    format: 'psd',
    name,
    pages: pages.map(({ name: title, box }) => ({
      name: title,
      width: box.w,
      height: box.h,
    })),
    points: false,
    colors: [detail],
    flat: !exact,
    ...(consent ? { consent } : {}),
    async read(index, { appearance, signal: stop }): Promise<DesignPage> {
      const { name: title, box, layer } = pages[index];
      const reader = new PageReader(codec, box, stop);
      const notes: DesignNote[] = consent
        ? [
            {
              code: exact ? 'colorProfile' : 'colorApproximate',
              outcome: 'converted',
              detail,
            },
          ]
        : [];
      const page = { name: title, width: box.w, height: box.h, notes };
      if (appearance || !exact)
        return {
          ...page,
          nodes: [
            {
              kind: 'picture',
              name: title,
              notes: [{ code: 'appearance', outcome: 'rasterized' }],
              load: async (now) => {
                const canvas = await look(index, now);
                const found = cropToInk(canvas);
                if (!found) return null;
                const { width, height } = found.canvas;
                const blob = await canvasBlob(found.canvas);
                return { blob, width, height, box: found.box };
              },
            },
          ],
        };
      const own = layer ? layer.children! : document.layers;
      if (!own.length)
        return {
          ...page,
          nodes: [
            {
              kind: 'picture',
              name: 'Background',
              load: async (now) => {
                const canvas = await look(index, now);
                const { width, height } = canvas;
                // `canvasBlob` empties the canvas it is given.
                const copy = canvasOf(width, height);
                copy.getContext('2d')!.drawImage(canvas, 0, 0);
                return {
                  blob: await canvasBlob(copy),
                  width,
                  height,
                  box: { x: 0, y: 0, w: width, h: height },
                };
              },
            },
          ],
        };
      if (!layer && boards.length) return { ...page, nodes: [] };
      const flat = await reader.background(own);
      const board = layer?.artboard;
      const background =
        flat ??
        (board?.backgroundType === 4
          ? colorReader(document.icc)(board.color)
          : board?.backgroundType === 2
            ? '#000000'
            : undefined);
      if (boards.length && index === 0)
        for (const other of document.layers)
          if (!other.artboard)
            notes.push({
              code: 'outsideArtboards',
              outcome: 'skipped',
              detail: other.name,
            });
      const nodes = await reader.nodes(flat ? own.slice(1) : own, true);
      // On a transparent page, layers blend with each other and not with the
      // color that a board always has.
      const alone =
        !background &&
        [...leaves(own)].some(
          (leaf) => !leaf.hidden && blendOf(leaf.blendMode).blend,
        ) &&
        isTransparent(await look(index, stop));
      return {
        ...page,
        ...(background ? { background } : {}),
        ...(flat ? { backgroundName: own[0].name } : {}),
        nodes: alone
          ? [
              {
                kind: 'group',
                name: title,
                children: nodes,
                isolated: true,
                keep: true,
              },
            ]
          : nodes,
      };
    },
    async thumbnail(index, edge, stop) {
      const canvas = await look(index, stop);
      const scale = Math.min(1, edge / Math.max(canvas.width, canvas.height));
      const small = canvasOf(canvas.width * scale, canvas.height * scale);
      const context = small.getContext('2d')!;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, small.width, small.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(canvas, 0, 0, small.width, small.height);
      return canvasBlob(small);
    },
    close() {
      looks.clear();
      codec.close();
    },
  };
}
