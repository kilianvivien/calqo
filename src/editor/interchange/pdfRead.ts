import {
  AnnotationMode,
  getDocument,
  OPS,
  PDFWorker,
  VerbosityLevel,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { BlendMode, PathSegment, StrokeStyle } from '@/lib/schema';
import { BLEND_MODES } from '@/lib/schema';
import {
  INTERCHANGE_LIMITS as LIMITS,
  DOCUMENT_LIMITS,
} from '@/lib/schema/budgets';
import {
  decompose,
  determinant,
  DesignReadError,
  linearFill,
  mergeClips,
  multiply,
  normalColor,
  pathBox,
  radialFill,
  rectPath,
  surrounds,
  transformPath,
  usable,
  type Clip,
  type DesignNode,
  type DesignNote,
  type DesignPage,
  type DesignSource,
  type Matrix,
  type NoteCode,
  type TextLine,
  type TextStyle,
} from './model';
import { fontFace } from './fonts';
import { inspectPdf } from './pdfInspect';
import { canvasBlob, canvasOf, cropToInk } from './raster';

/** Decoders and font data that pdf.js asks for by name. They are part of the
 * app, so nothing is downloaded from elsewhere. */
const DATA = import.meta.glob<string>(
  [
    '/node_modules/pdfjs-dist/cmaps/*.bcmap',
    // Not the Liberation fonts beside them: those are under the GPL. The system's
    // own Helvetica or Arial takes their place.
    '/node_modules/pdfjs-dist/standard_fonts/*.pfb',
    '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm',
  ],
  // Separate files, so an offline copy and a strict content policy both work.
  { query: '?url&no-inline', import: 'default' },
);
class BundledData {
  async fetch({ filename }: { kind: string; filename: string }) {
    const key = Object.keys(DATA).find((path) => path.endsWith(`/${filename}`));
    if (!key) throw new Error(`Not bundled: ${filename}`);
    const response = await fetch(await DATA[key]());
    if (!response.ok) throw new Error(`Unavailable: ${filename}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

type OperatorList = { fnArray: number[]; argsArray: unknown[][] };
interface Glyph {
  unicode: string;
  width: number;
  isSpace?: boolean;
}
interface Font {
  name: string;
  type3?: boolean;
  isType3Font?: boolean;
  vertical?: boolean;
  bold?: boolean;
  black?: boolean;
  italic?: boolean;
  fontMatrix?: number[];
  missingFile?: boolean;
}
type Paint =
  | { kind: 'color'; color: string }
  | { kind: 'shading'; id: string; matrix: Matrix | null }
  | { kind: 'pattern' };
interface State {
  ctm: Matrix;
  /** Page space of the enclosing form, where patterns are anchored. */
  base: Matrix;
  fill: Paint;
  stroke: Paint;
  fillAlpha: number;
  strokeAlpha: number;
  blend: string;
  masked: boolean;
  /** The same array means the same clip, which keeps its objects together. */
  clips: Clip[];
  lineWidth: number;
  cap: number;
  join: number;
  dash: number[];
  font: Font | null;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  horizontal: number;
  leading: number;
  rise: number;
  mode: number;
  textMatrix: Matrix;
  x: number;
  y: number;
  lineX: number;
  lineY: number;
}

const PAINTS = new Set<number>([
  OPS.stroke,
  OPS.closeStroke,
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
]);
const TEXT = new Set<number>([
  OPS.showText,
  OPS.showSpacedText,
  OPS.nextLineShowText,
  OPS.nextLineSetSpacingShowText,
]);
const IMAGES = new Set<number>([
  OPS.paintImageMaskXObject,
  OPS.paintImageMaskXObjectGroup,
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageXObjectRepeat,
  OPS.paintImageMaskXObjectRepeat,
  OPS.paintSolidColorImageMask,
]);

interface TextRun {
  matrix: Matrix;
  size: number;
  text: string;
  width: number;
  style: TextStyle;
  stroke?: StrokeStyle;
}
/** A child while the page is read: text is joined into blocks afterwards, and
 * neighbours that share a clip into one group. */
type Item = { clips: Clip[]; at: number } & (
  | { node: DesignNode }
  | { run: TextRun; base: Pick<DesignNode, 'opacity' | 'blend'> }
  | { raster: { from: number; to: number; code: NoteCode; prelude: number } }
);
interface Frame {
  type: 'page' | 'group' | 'mask' | 'content';
  name: string;
  hidden: boolean;
  items: Item[];
  at: number;
  outer: State | null;
}

class PageReader {
  private readonly frames: Frame[] = [];
  private readonly stack: State[] = [];
  private state: State;
  private pendingClip: 'nonzero' | 'evenodd' | null = null;
  /** Where the current soft mask was drawn, so a picture includes it. */
  private maskFrom = -1;
  private readonly merged = new Map<Clip[], Clip | null>();
  private count = 0;
  private segments = 0;
  private pixels = 0;
  readonly notes: DesignNote[] = [];

  constructor(
    private readonly page: PDFPageProxy,
    private readonly list: OperatorList,
    transform: Matrix,
    private readonly layers: {
      isVisible(group: unknown): boolean;
      getGroup(id: string): { name: string | null } | null;
    } | null,
    private readonly rasterize: (
      range: { from: number; to: number; prelude: number },
      signal: AbortSignal,
    ) => ReturnType<Extract<DesignNode, { kind: 'picture' }>['load']>,
  ) {
    const black: Paint = { kind: 'color', color: '#000000' };
    this.state = {
      ctm: transform,
      base: transform,
      fill: black,
      stroke: black,
      fillAlpha: 1,
      strokeAlpha: 1,
      blend: 'source-over',
      masked: false,
      clips: [],
      lineWidth: 1,
      cap: 0,
      join: 0,
      dash: [],
      font: null,
      fontSize: 0,
      charSpacing: 0,
      wordSpacing: 0,
      horizontal: 1,
      leading: 0,
      rise: 0,
      mode: 0,
      textMatrix: [1, 0, 0, 1, 0, 0],
      x: 0,
      y: 0,
      lineX: 0,
      lineY: 0,
    };
    this.push('page', '', false, 0);
  }

  private push(type: Frame['type'], name: string, hidden: boolean, at: number) {
    if (this.frames.length > LIMITS.nesting)
      throw new DesignReadError('tooComplex');
    this.frames.push({ type, name, hidden, at, items: [], outer: null });
    return this.frames.at(-1)!;
  }
  private get top() {
    return this.frames.at(-1)!;
  }

  async read(signal: AbortSignal): Promise<DesignNode[]> {
    const { fnArray, argsArray } = this.list;
    if (fnArray.length > LIMITS.operations)
      throw new DesignReadError('tooComplex');
    for (let i = 0; i < fnArray.length; i++) {
      if (i % 2000 === 1999) {
        // Leave room for input, and for Cancel.
        await new Promise((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
      await this.step(i, fnArray[i], argsArray[i] ?? []);
    }
    while (this.frames.length > 1) this.endFrame(fnArray.length - 1);
    return this.finish(this.frames[0].items);
  }

  private async step(i: number, fn: number, args: unknown[]) {
    const s = this.state;
    const n = args as number[];
    switch (fn) {
      case OPS.save:
        this.stack.push({ ...s });
        return;
      case OPS.restore:
        this.state = this.stack.pop() ?? s;
        return;
      case OPS.transform:
        s.ctm = multiply(s.ctm, n as unknown as Matrix);
        return;
      case OPS.setLineWidth:
        s.lineWidth = n[0];
        return;
      case OPS.setLineCap:
        s.cap = n[0];
        return;
      case OPS.setLineJoin:
        s.join = n[0];
        return;
      case OPS.setDash:
        s.dash = args[0] as number[];
        return;
      case OPS.setGState:
        for (const [key, value] of args[0] as [string, unknown][]) {
          if (key === 'LW') s.lineWidth = value as number;
          else if (key === 'LC') s.cap = value as number;
          else if (key === 'LJ') s.join = value as number;
          else if (key === 'D') s.dash = (value as [number[], number])[0];
          else if (key === 'CA') s.strokeAlpha = value as number;
          else if (key === 'ca') s.fillAlpha = value as number;
          else if (key === 'BM') s.blend = value as string;
          else if (key === 'SMask') s.masked = !!value;
          else if (key === 'Font') {
            const [name, size] = value as [string, number];
            await this.setFont(name, size);
          }
        }
        return;
      case OPS.setFillRGBColor:
        s.fill = { kind: 'color', color: String(args[0]) };
        return;
      case OPS.setStrokeRGBColor:
        s.stroke = { kind: 'color', color: String(args[0]) };
        return;
      case OPS.setFillTransparent:
        s.fill = { kind: 'color', color: 'transparent' };
        return;
      case OPS.setStrokeTransparent:
        s.stroke = { kind: 'color', color: 'transparent' };
        return;
      case OPS.setFillColorN:
      case OPS.setStrokeColorN: {
        const paint: Paint =
          args[0] === 'Shading'
            ? {
                kind: 'shading',
                id: String(args[1]),
                matrix: args[2] as Matrix | null,
              }
            : { kind: 'pattern' };
        if (fn === OPS.setFillColorN) s.fill = paint;
        else s.stroke = paint;
        return;
      }
      case OPS.clip:
        this.pendingClip = 'nonzero';
        return;
      case OPS.eoClip:
        this.pendingClip = 'evenodd';
        return;
      case OPS.constructPath:
        await this.path(i, n[0], (args[1] as (Float32Array | null)[])[0]);
        return;
      case OPS.shadingFill:
        await this.shade(i, String(args[0]));
        return;
      case OPS.paintFormXObjectBegin: {
        this.stack.push({ ...s });
        if (args[0]) s.ctm = multiply(s.ctm, args[0] as Matrix);
        s.base = s.ctm;
        this.clipBox(args[1] as number[] | null);
        return;
      }
      case OPS.paintFormXObjectEnd:
        this.state = this.stack.pop() ?? s;
        return;
      case OPS.beginGroup:
        this.beginGroup(i, args[0] as Parameters<PageReader['beginGroup']>[1]);
        return;
      case OPS.endGroup:
        this.endType(i, 'group', 'mask');
        return;
      case OPS.beginMarkedContent:
        this.push('content', '', false, i);
        return;
      case OPS.beginMarkedContentProps: {
        let name = '';
        let hidden = false;
        if (args[0] === 'OC' && this.layers) {
          const group = args[1] as { type?: string; id?: string } | null;
          hidden = !this.layers.isVisible(group);
          if (group?.type === 'OCG' && group.id)
            name = this.layers.getGroup(group.id)?.name ?? '';
        }
        this.push('content', name, hidden, i);
        return;
      }
      case OPS.endMarkedContent:
        this.endType(i, 'content');
        return;
      case OPS.beginText:
        s.textMatrix = [1, 0, 0, 1, 0, 0];
        s.x = s.y = s.lineX = s.lineY = 0;
        return;
      case OPS.setCharSpacing:
        s.charSpacing = n[0];
        return;
      case OPS.setWordSpacing:
        s.wordSpacing = n[0];
        return;
      case OPS.setHScale:
        s.horizontal = n[0] / 100;
        return;
      case OPS.setLeading:
        s.leading = -n[0];
        return;
      case OPS.setTextRise:
        s.rise = n[0];
        return;
      case OPS.setTextRenderingMode:
        s.mode = n[0];
        return;
      case OPS.setFont:
        await this.setFont(String(args[0]), n[1]);
        return;
      case OPS.setTextMatrix:
        s.textMatrix = (Array.isArray(args[0]) || ArrayBuffer.isView(args[0])
          ? args[0]
          : args) as unknown as Matrix;
        s.x = s.y = s.lineX = s.lineY = 0;
        return;
      case OPS.setLeadingMoveText:
        s.leading = n[1];
        this.moveText(n[0], n[1]);
        return;
      case OPS.moveText:
        this.moveText(n[0], n[1]);
        return;
      case OPS.nextLine:
        this.moveText(0, s.leading);
        return;
    }
    if (TEXT.has(fn)) {
      if (fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText)
        this.moveText(0, s.leading);
      this.text(i, args.at(-1) as (Glyph | number)[]);
    } else if (IMAGES.has(fn)) await this.image(i, fn, args);
  }

  private moveText(x: number, y: number) {
    this.state.x = this.state.lineX += x;
    this.state.y = this.state.lineY += y;
  }

  private async setFont(name: string, size: number) {
    this.state.font = await this.object<Font>(name);
    this.state.fontSize = size;
  }

  private object<T>(id: string): Promise<T | null> {
    const store = id.startsWith('g_') ? this.page.commonObjs : this.page.objs;
    return new Promise((resolve) => {
      if (store.has(id)) resolve(store.get(id) as T);
      else store.get(id, (value: T) => resolve(value));
    });
  }

  private clipBox(box: number[] | null, matrix?: Matrix | null) {
    if (!box) return;
    const nodes = rectPath(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    this.state.clips = [
      ...this.state.clips,
      {
        nodes: transformPath(
          nodes,
          matrix ? multiply(this.state.ctm, matrix) : this.state.ctm,
        ),
        rule: 'nonzero',
      },
    ];
  }

  private add(item: Item) {
    if (++this.count > LIMITS.nodes) throw new DesignReadError('tooComplex');
    this.top.items.push(item);
  }
  private get base(): Pick<DesignNode, 'opacity' | 'blend'> {
    return this.looks(this.state.fillAlpha, this.state.blend);
  }
  private looks(alpha: number, blend: string) {
    const known =
      blend !== 'source-over' && BLEND_MODES.includes(blend as BlendMode);
    return {
      ...(alpha < 1 ? { opacity: Math.max(0, alpha) } : {}),
      ...(known ? { blend: blend as BlendMode } : {}),
    };
  }
  private raster(i: number, code: NoteCode, from = i) {
    const prelude = this.state.masked ? this.maskFrom : -1;
    this.add({
      clips: [],
      at: i,
      raster: { from, to: i, code: this.state.masked ? 'mask' : code, prelude },
    });
  }

  private beginGroup(
    i: number,
    group: { smask?: unknown; bbox?: number[]; matrix?: Matrix },
  ) {
    const { state } = this;
    const frame = this.push(group.smask ? 'mask' : 'group', '', false, i);
    if (group.smask) this.maskFrom = i;
    frame.outer = { ...state };
    this.stack.push({ ...state });
    // The group as a whole takes the outer opacity, mask and clip.
    state.fillAlpha = state.strokeAlpha = 1;
    state.blend = 'source-over';
    state.masked = false;
    state.clips = [];
    // The form inside applies the matrix itself.
    if (group.bbox) this.clipBox(group.bbox, group.matrix);
  }

  private endType(i: number, ...types: Frame['type'][]) {
    // Marked content may straddle a group. Close what it left open.
    let index = this.frames.length - 1;
    while (index > 0 && !types.includes(this.frames[index].type)) index--;
    if (index < 1) return;
    while (this.frames.length > index) this.endFrame(i);
  }

  private endFrame(i: number) {
    const frame = this.frames.pop()!;
    if (frame.outer) this.state = this.stack.pop() ?? this.state;
    if (frame.type === 'mask' || !frame.items.length) return;
    const outer = frame.outer;
    if (outer?.masked) {
      this.raster(i, 'mask', frame.at);
      return;
    }
    const looks = outer ? this.looks(outer.fillAlpha, outer.blend) : {};
    const plain = !frame.name && !frame.hidden && !Object.keys(looks).length;
    if (plain) {
      // Nothing to keep the objects together for.
      const clips = outer?.clips ?? [];
      const shared = new Map<Clip[], Clip[]>();
      for (const item of frame.items) {
        if (clips.length && !('raster' in item)) {
          if (!shared.has(item.clips))
            shared.set(item.clips, [...clips, ...item.clips]);
          item.clips = shared.get(item.clips)!;
        }
        this.top.items.push(item);
      }
      return;
    }
    this.add({
      clips: outer?.clips ?? [],
      at: i,
      node: {
        kind: 'group',
        name: frame.name,
        ...(frame.hidden ? { hidden: true } : {}),
        ...looks,
        children: this.finish(frame.items),
      },
    });
  }

  private async path(i: number, paint: number, data: Float32Array | null) {
    const { state: s } = this;
    const nodes = data ? pathNodes(data) : [];
    this.segments += nodes.length;
    if (this.segments > LIMITS.segments)
      throw new DesignReadError('tooComplex');
    const world = transformPath(usable(nodes), s.ctm);
    if (PAINTS.has(paint) && world.length) {
      const fills = paint !== OPS.stroke && paint !== OPS.closeStroke;
      const strokes = !(paint === OPS.fill || paint === OPS.eoFill);
      const even = [
        OPS.eoFill,
        OPS.eoFillStroke,
        OPS.closeEOFillStroke,
      ].includes(paint as never);
      if (
        [OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(
          paint as never,
        )
      )
        world[world.length - 1].close = true;
      if (s.masked) this.raster(i, 'mask');
      else await this.shape(i, world, fills, strokes, even);
    }
    if (this.pendingClip) {
      s.clips = [...s.clips, { nodes: world, rule: this.pendingClip }];
      this.pendingClip = null;
    }
  }

  private async shape(
    i: number,
    nodes: PathSegment[],
    fills: boolean,
    strokes: boolean,
    even: boolean,
  ) {
    const { state: s } = this;
    let { clips } = s;
    if (clips.length && !strokes) {
      // Writers often clip to a shape and fill a rectangle behind it. The
      // shape itself is easier to edit.
      if (!this.merged.has(clips)) this.merged.set(clips, mergeClips(clips));
      const clip = this.merged.get(clips);
      if (clip === null) return;
      if (clip && surrounds(nodes, clip.nodes)) {
        nodes = clip.nodes;
        even = clip.rule === 'evenodd';
        clips = [];
      }
    }
    const notes: DesignNote[] = [];
    // One layer has one opacity, so differing ones go into the colors.
    const same = !fills || !strokes || s.fillAlpha === s.strokeAlpha;
    const alpha = same ? (fills ? s.fillAlpha : s.strokeAlpha) : 1;
    let fill: Extract<DesignNode, { kind: 'path' }>['fill'] = null;
    if (fills) {
      if (s.fill.kind === 'pattern') return this.raster(i, 'pattern');
      if (s.fill.kind === 'shading') {
        const found = await this.gradient(s.fill, nodes);
        if (!found) return this.raster(i, 'mesh');
        fill = found.fill as Extract<DesignNode, { kind: 'path' }>['fill'];
        if (!found.exact)
          notes.push({ code: 'gradient', outcome: 'converted' });
      } else {
        const color = normalColor(s.fill.color, same ? 1 : s.fillAlpha);
        if (color && color !== 'transparent') fill = { type: 'solid', color };
      }
    }
    let stroke: StrokeStyle | undefined;
    if (strokes) {
      if (s.stroke.kind === 'pattern') return this.raster(i, 'pattern');
      stroke = this.stroke(s.ctm, same ? 1 : s.strokeAlpha, notes);
      if (s.stroke.kind === 'shading' && stroke) {
        const found = await this.gradient(s.stroke, nodes);
        const first =
          found && 'stops' in found.fill ? found.fill.stops[0] : null;
        if (first) stroke.color = first.color;
        notes.push({ code: 'strokePaint', outcome: 'converted' });
      }
    }
    if (!fill && !stroke) return;
    this.add({
      clips,
      at: i,
      node: {
        ...this.looks(alpha, s.blend),
        kind: 'path',
        name: '',
        nodes,
        rule: even ? 'evenodd' : 'nonzero',
        fill,
        ...(stroke ? { stroke } : {}),
        ...(notes.length ? { notes } : {}),
      },
    });
  }

  private stroke(
    m: Matrix,
    alpha: number,
    notes: DesignNote[],
  ): StrokeStyle | undefined {
    const { state: s } = this;
    const color =
      s.stroke.kind === 'color'
        ? normalColor(s.stroke.color, alpha)
        : '#000000';
    if (!color || color === 'transparent') return undefined;
    const scale = Math.sqrt(Math.abs(determinant(m)));
    const uneven = Math.abs(Math.hypot(m[0], m[1]) - Math.hypot(m[2], m[3]));
    if (uneven > 0.02 * scale)
      notes.push({ code: 'strokeScale', outcome: 'converted' });
    const dash = (s.dash ?? []).map((value) => value * scale);
    return {
      color,
      // PDF draws a zero width as the thinnest line.
      width: Math.max(0.5, s.lineWidth * scale),
      cap: (['butt', 'round', 'square'] as const)[s.cap] ?? 'butt',
      join: (['miter', 'round', 'bevel'] as const)[s.join] ?? 'miter',
      ...(dash.some((value) => value > 0)
        ? { dash: dash.length % 2 ? [...dash, ...dash] : dash }
        : {}),
    };
  }

  private async gradient(
    paint: Extract<Paint, { kind: 'shading' }>,
    nodes: PathSegment[],
    m = paint.matrix
      ? multiply(this.state.base, paint.matrix)
      : this.state.base,
  ) {
    const raw = await this.object<
      ArrayBuffer | { buffer: ArrayBuffer } | unknown[]
    >(paint.id);
    const shading = raw && readShading(raw);
    if (!shading) return null;
    const box = pathBox(nodes);
    if (shading.kind === 'axial') {
      const fill = linearFill(shading.from, shading.to, m, shading.stops, box);
      return fill && { fill, exact: true };
    }
    const { from, to, r0, r1 } = shading;
    const [inner, outer] = r0 < r1 ? [r0, r1] : [r1, r0];
    const stops =
      r0 < r1
        ? shading.stops
        : shading.stops
            .map((stop) => ({ ...stop, offset: 1 - stop.offset }))
            .reverse();
    const result = radialFill(r0 < r1 ? to : from, outer, inner, m, stops, box);
    if (!result) return null;
    const concentric = Math.hypot(from.x - to.x, from.y - to.y) < 0.02 * outer;
    return { fill: result.fill, exact: result.exact && concentric };
  }

  /** Fill the current clip with a gradient. */
  private async shade(i: number, id: string) {
    const { state: s } = this;
    if (s.masked) return this.raster(i, 'mask');
    const inner = s.clips.at(-1);
    if (!inner?.nodes.length) return this.raster(i, 'mesh');
    const found = await this.gradient(
      { kind: 'shading', id, matrix: null },
      inner.nodes,
      s.ctm,
    );
    if (!found) return this.raster(i, 'mesh');
    this.add({
      clips: s.clips.slice(0, -1),
      at: i,
      node: {
        ...this.base,
        kind: 'path',
        name: '',
        nodes: inner.nodes,
        rule: inner.rule,
        fill: found.fill as Extract<DesignNode, { kind: 'path' }>['fill'],
        ...(found.exact
          ? {}
          : { notes: [{ code: 'gradient', outcome: 'converted' }] }),
      },
    });
  }

  private async image(i: number, fn: number, args: unknown[]) {
    const { state: s } = this;
    if (s.masked) return this.raster(i, 'mask');
    if (fn !== OPS.paintImageXObject && fn !== OPS.paintInlineImageXObject)
      return this.raster(i, 'pattern');
    const image =
      fn === OPS.paintImageXObject
        ? await this.object<PdfImage>(String(args[0]))
        : (args[0] as PdfImage);
    if (!image?.width || !image.height) return;
    this.pixels += image.width * image.height;
    if (
      image.width * image.height > LIMITS.imagePixels ||
      this.pixels > LIMITS.totalPixels
    )
      throw new DesignReadError('tooLarge');
    this.add({
      clips: s.clips,
      at: i,
      node: {
        ...this.base,
        kind: 'image',
        name: '',
        // PDF pictures fill the unit square, bottom row first.
        matrix: multiply(s.ctm, [
          1 / image.width,
          0,
          0,
          -1 / image.height,
          0,
          1,
        ]),
        width: image.width,
        height: image.height,
        load: async () => imageBlob(image),
      },
    });
  }

  private text(i: number, glyphs: (Glyph | number)[]) {
    const { state: s } = this;
    const { font } = s;
    if (!font || !s.fontSize) return;
    const unit = (font.fontMatrix?.[0] ?? 0.001) * s.fontSize;
    let text = '';
    let width = 0;
    let known = true;
    for (const glyph of glyphs) {
      if (typeof glyph === 'number') {
        const gap = (-glyph * s.fontSize) / 1000;
        // Word gaps are often only a shift.
        if (gap > s.fontSize * 0.2 && text && !text.endsWith(' ')) text += ' ';
        width += gap;
        continue;
      }
      if (/[\uE000-\uF8FF\uFFFD\0]/.test(glyph.unicode) || !glyph.unicode)
        known = false;
      text += glyph.unicode;
      width +=
        glyph.width * unit +
        s.charSpacing +
        (glyph.isSpace ? s.wordSpacing : 0);
    }
    width *= s.horizontal;
    const place = multiply(multiply(s.ctm, s.textMatrix), [
      s.horizontal,
      0,
      0,
      -1,
      s.x,
      s.y + s.rise,
    ]);
    s.x += width;
    // Hidden text sits on scans for searching.
    if (s.mode === 3 || !text) return;
    if (s.masked) return this.raster(i, 'mask');
    if (font.type3 || font.isType3Font || font.vertical || !known)
      return this.raster(i, 'glyphs');
    if (s.mode > 3) return this.raster(i, 'mask');
    const fills = s.mode === 0 || s.mode === 2;
    if (fills && s.fill.kind !== 'color') return this.raster(i, 'gradient');
    const m = decompose(place);
    if (!m || s.fontSize < 0) return this.raster(i, 'textTransform');
    const notes: DesignNote[] = [];
    const color = s.fill.kind === 'color' ? normalColor(s.fill.color) : null;
    const face = fontFace(font.name, {
      bold: font.bold,
      black: font.black,
      italic: font.italic,
    });
    this.add({
      clips: s.clips,
      at: i,
      base: this.base,
      run: {
        matrix: place,
        size: s.fontSize,
        text,
        width: width / s.horizontal,
        style: {
          ...face,
          size: s.fontSize,
          underline: false,
          color: fills ? (color ?? '#000000') : 'transparent',
          letterSpacing: s.charSpacing,
        },
        ...(s.mode ? { stroke: this.stroke(s.ctm, 1, notes) } : {}),
      },
    });
  }

  /** Join text, merge neighbouring pictures and group what shares a clip. */
  private finish(items: Item[]): DesignNode[] {
    const nodes: { node: DesignNode; clips: Clip[] }[] = [];
    let block: TextBlock | null = null;
    let last: Extract<Item, { raster: unknown }>['raster'] | null = null;
    for (const item of items) {
      if ('run' in item) {
        last = null;
        if (block?.accepts(item)) {
          block.append(item.run);
          continue;
        }
        block = new TextBlock(item);
        nodes.push({ node: block.node, clips: item.clips });
        continue;
      }
      block = null;
      if ('raster' in item) {
        if (last) {
          last.to = item.raster.to;
          if (last.prelude < 0) last.prelude = item.raster.prelude;
          continue;
        }
        const range = (last = item.raster);
        nodes.push({
          clips: [],
          node: {
            kind: 'picture',
            name: '',
            notes: [{ code: range.code, outcome: 'rasterized' }],
            load: (signal) => this.rasterize(range, signal),
          },
        });
        continue;
      }
      last = null;
      nodes.push(item);
    }
    const out: DesignNode[] = [];
    for (let i = 0; i < nodes.length;) {
      const { clips } = nodes[i];
      let end = i + 1;
      while (clips.length && end < nodes.length && nodes[end].clips === clips)
        end++;
      const children = nodes.slice(i, end).map(({ node }) => node);
      if (!clips.length) out.push(...children);
      else if (children.length === 1)
        out.push({ ...children[0], clips } as DesignNode);
      else out.push({ kind: 'group', name: '', clips, children });
      i = end;
    }
    return out;
  }
}

/** Lines of one text object that read as one block. */
class TextBlock {
  readonly node: Extract<DesignNode, { kind: 'text' }>;
  private end = 0;
  private spacing = 0;
  private readonly inverse: Matrix;
  private readonly first: TextRun;
  private readonly clips: Clip[];
  private readonly look: string;

  constructor({ run, base, clips }: Extract<Item, { run: unknown }>) {
    this.first = run;
    this.clips = clips;
    this.look = JSON.stringify([base, run.stroke]);
    const m = run.matrix;
    const det = determinant(m);
    this.inverse = [
      m[3] / det,
      -m[1] / det,
      -m[2] / det,
      m[0] / det,
      (m[2] * m[5] - m[3] * m[4]) / det,
      (m[1] * m[4] - m[0] * m[5]) / det,
    ];
    this.node = {
      ...base,
      kind: 'text',
      // Named after its text once that is complete.
      name: '',
      matrix: m,
      lines: [
        {
          x: 0,
          y: 0,
          anchor: 'start',
          runs: [{ text: run.text, style: run.style }],
        },
      ],
      ...(run.stroke ? { stroke: run.stroke } : {}),
    };
    this.end = run.width;
  }

  accepts({ run, base, clips }: Extract<Item, { run: unknown }>): boolean {
    if (
      clips !== this.clips ||
      JSON.stringify([base, run.stroke]) !== this.look
    )
      return false;
    const { size } = this.first;
    const relative = multiply(this.inverse, run.matrix);
    // Same direction and size.
    if (
      Math.abs(relative[0] - relative[3]) > 0.02 ||
      Math.abs(relative[1]) > 0.02 ||
      Math.abs(relative[0] * run.size - size) > 0.02 * size
    )
      return false;
    const at = { x: relative[4], y: relative[5] };
    const line = this.node.lines.at(-1)!;
    const drop = at.y - line.y;
    if (Math.abs(drop) < 0.05 * size) {
      const gap = at.x - this.end;
      return gap > -0.3 * size && gap < 1.2 * size;
    }
    // The next line starts at the left edge, at the same distance as before.
    return (
      drop > 0.8 * size &&
      drop < 2.2 * size &&
      Math.abs(at.x - this.node.lines[0].x) < 0.05 * size &&
      (!this.spacing || Math.abs(drop - this.spacing) < 0.05 * size)
    );
  }

  append(run: TextRun) {
    const relative = multiply(this.inverse, run.matrix);
    const [x, y] = [relative[4], relative[5]];
    const line: TextLine = this.node.lines.at(-1)!;
    const style = { ...run.style, size: this.first.size };
    if (Math.abs(y - line.y) < 0.05 * this.first.size) {
      const previous = line.runs.at(-1)!;
      const spaced =
        x - this.end > 0.15 * this.first.size &&
        !/\s$/.test(previous.text) &&
        !/^\s/.test(run.text);
      const text = (spaced ? ' ' : '') + run.text;
      if (JSON.stringify(previous.style) === JSON.stringify(style))
        previous.text += text;
      else line.runs.push({ text, style });
    } else {
      this.spacing ||= y - line.y;
      this.node.lines.push({
        x,
        y,
        anchor: 'start',
        runs: [{ text: run.text, style }],
      });
    }
    this.end = x + run.width * relative[0];
  }
}

/** pdf.js packs a path as numbers: a command, then its coordinates. */
function pathNodes(data: Float32Array): PathSegment[] {
  const nodes: PathSegment[] = [];
  let start = 0;
  const curve = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x: number,
    y: number,
  ) => {
    const from = nodes.at(-1);
    if (!from) return;
    from.outX = x1 - from.x;
    from.outY = y1 - from.y;
    nodes.push({ x, y, inX: x2 - x, inY: y2 - y });
  };
  for (let i = 0; i < data.length;) {
    const code = data[i++];
    const last = nodes.at(-1);
    if (last?.close && code !== 0) {
      // Drawing goes on from where the closed contour began.
      const { x, y } = nodes[start];
      start = nodes.length;
      nodes.push({ x, y, move: true });
    }
    if (code === 0) {
      start = nodes.length;
      nodes.push({ x: data[i++], y: data[i++], move: true });
    } else if (code === 1) nodes.push({ x: data[i++], y: data[i++] });
    else if (code === 2) {
      curve(
        data[i],
        data[i + 1],
        data[i + 2],
        data[i + 3],
        data[i + 4],
        data[i + 5],
      );
      i += 6;
    } else if (code === 3) {
      const from = nodes.at(-1) ?? { x: 0, y: 0 };
      const [cx, cy, x, y] = data.subarray(i, i + 4);
      curve(
        from.x + (2 / 3) * (cx - from.x),
        from.y + (2 / 3) * (cy - from.y),
        x + (2 / 3) * (cx - x),
        y + (2 / 3) * (cy - y),
        x,
        y,
      );
      i += 4;
    } else if (code === 4) {
      if (nodes.length - start > 1) nodes.at(-1)!.close = true;
    } else break;
  }
  return nodes;
}

/** Decode a gradient. Meshes have no Calqo equivalent. */
function readShading(raw: ArrayBuffer | { buffer: ArrayBuffer } | unknown[]) {
  const point = (value: unknown) => {
    const [x, y] = value as number[];
    return { x, y };
  };
  if (Array.isArray(raw)) {
    if (raw[0] !== 'RadialAxial') return null;
    const stops = (raw[3] as [number, string][]).map(([offset, color]) => ({
      offset,
      color,
    }));
    return raw[1] === 'axial'
      ? {
          kind: 'axial' as const,
          stops,
          from: point(raw[4]),
          to: point(raw[5]),
        }
      : {
          kind: 'radial' as const,
          stops,
          from: point(raw[4]),
          to: point(raw[5]),
          r0: Number(raw[6]),
          r1: Number(raw[7]),
        };
  }
  const buffer = raw instanceof ArrayBuffer ? raw : raw.buffer;
  const view = new DataView(buffer);
  const kind = view.getUint8(0);
  if (kind !== 1 && kind !== 2) return null;
  const [coords, colors, count] = [4, 8, 12].map((at) =>
    view.getUint32(at, true),
  );
  let at = 20;
  const c = Array.from({ length: coords * 2 }, (_, i) =>
    view.getFloat32(at + i * 4, true),
  );
  at += coords * 8 + colors * 4;
  const stops = Array.from({ length: count }, (_, i) => ({
    offset: view.getFloat32(at + i * 8, true),
    color: `#${view
      .getUint32(at + i * 8 + 4, true)
      .toString(16)
      .padStart(6, '0')}`,
  }));
  return kind === 1
    ? {
        kind: 'axial' as const,
        stops,
        from: { x: c[0], y: c[1] },
        to: { x: c[2], y: c[3] },
      }
    : {
        kind: 'radial' as const,
        stops,
        from: { x: c[0], y: c[1] },
        to: { x: c[3], y: c[4] },
        r0: c[2],
        r1: c[5],
      };
}

interface PdfImage {
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  data?: Uint8Array | Uint8ClampedArray;
  kind?: number;
}
async function imageBlob(image: PdfImage): Promise<Blob> {
  const canvas = canvasOf(image.width, image.height);
  const context = canvas.getContext('2d')!;
  if (image.bitmap) context.drawImage(image.bitmap, 0, 0);
  else if (image.data) {
    const pixels = context.createImageData(image.width, image.height);
    const { data } = image;
    if (image.kind === 3) pixels.data.set(data.subarray(0, pixels.data.length));
    else if (image.kind === 2)
      for (let i = 0, j = 0; i < pixels.data.length; i += 4, j += 3) {
        pixels.data[i] = data[j];
        pixels.data[i + 1] = data[j + 1];
        pixels.data[i + 2] = data[j + 2];
        pixels.data[i + 3] = 255;
      }
    else {
      const row = (image.width + 7) >> 3;
      for (let y = 0; y < image.height; y++)
        for (let x = 0; x < image.width; x++) {
          const on = (data[y * row + (x >> 3)] >> (7 - (x & 7))) & 1;
          pixels.data.fill(
            on ? 255 : 0,
            (y * image.width + x) * 4,
            (y * image.width + x) * 4 + 3,
          );
          pixels.data[(y * image.width + x) * 4 + 3] = 255;
        }
    }
    context.putImageData(pixels, 0, 0);
  }
  return canvasBlob(canvas);
}

export async function openPdf(
  bytes: Uint8Array<ArrayBuffer>,
  fileName: string,
  format: 'pdf' | 'ai',
  signal: AbortSignal,
): Promise<DesignSource> {
  // pdf.js takes the bytes over, so look at them first.
  const facts = await inspectPdf(bytes);
  if (facts.encrypted) throw new DesignReadError('encrypted');
  const port = new Worker(
    new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url),
    { type: 'module' },
  );
  const worker = PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS });
  const task = getDocument({
    data: bytes,
    worker,
    verbosity: VerbosityLevel.ERRORS,
    // Only the bundled data and no form scripts. Fonts that are not embedded
    // fall back to the browser's own, without looking them up by name.
    BinaryDataFactory: BundledData,
    useWorkerFetch: false,
    useSystemFonts: false,
    enableXfa: false,
    disableWorkerRendering: true,
    // Font names come with these.
    fontExtraProperties: true,
    maxImageSize: LIMITS.imagePixels,
  } as Parameters<typeof getDocument>[0]);
  const close = () => {
    void task.destroy().finally(() => port.terminate());
  };
  signal.addEventListener('abort', close, { once: true });
  let pdf: PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (error) {
    close();
    signal.throwIfAborted();
    throw new DesignReadError(
      (error as Error)?.name === 'PasswordException' ? 'encrypted' : 'damaged',
    );
  }
  signal.removeEventListener('abort', close);
  try {
    if (pdf.numPages > LIMITS.pages) throw new DesignReadError('tooComplex');
    const pages: DesignSource['pages'] = [];
    const labels = await pdf.getPageLabels().catch(() => null);
    for (let i = 1; i <= pdf.numPages; i++) {
      signal.throwIfAborted();
      const { width, height } = (await pdf.getPage(i)).getViewport({
        scale: 1,
      });
      pages.push({ name: labels?.[i - 1] || String(i), width, height });
    }
    if (format === 'ai') {
      const text = await (await pdf.getPage(1)).getTextContent();
      const words = text.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ');
      if (/saved\s+without\s+PDF\s+Content/i.test(words))
        throw new DesignReadError('aiWithoutPdf');
    }
    const name = fileName.replace(/\.(pdf|ait?)$/i, '') || 'PDF';
    return {
      format,
      name,
      points: true,
      colors: facts.colors,
      pages,
      close,
      read: (index, options) =>
        readPage(pdf, index, options, name, facts.notes),
      async thumbnail(index, edge, stop) {
        const page = await pdf.getPage(index + 1);
        const { width, height } = pages[index];
        const canvas = await render(
          page,
          edge / Math.max(width, height),
          stop,
          {
            background: '#ffffff',
          },
        );
        return canvasBlob(canvas);
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

async function render(
  page: PDFPageProxy,
  scale: number,
  signal: AbortSignal,
  options: {
    background: string;
    operationsFilter?: (index: number, list: OperatorList) => boolean;
  },
): Promise<HTMLCanvasElement> {
  signal.throwIfAborted();
  const viewport = page.getViewport({ scale });
  const canvas = canvasOf(viewport.width, viewport.height);
  const job = page.render({
    // Given only a canvas, pdf.js would make it opaque.
    canvas: null,
    canvasContext: canvas.getContext('2d'),
    viewport,
    annotationMode: AnnotationMode.DISABLE,
    ...options,
  } as Parameters<PDFPageProxy['render']>[0]);
  const stop = () => job.cancel();
  signal.addEventListener('abort', stop, { once: true });
  try {
    await job.promise;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
  return canvas;
}

async function readPage(
  pdf: PDFDocumentProxy,
  index: number,
  {
    appearance,
    scale,
    signal,
  }: { appearance: boolean; scale: number; signal: AbortSignal },
  name: string,
  notes: DesignNote[],
): Promise<DesignPage> {
  const page = await pdf.getPage(index + 1);
  const viewport = page.getViewport({ scale });
  const { width, height } = viewport;
  if (
    Math.max(width, height) > DOCUMENT_LIMITS.dimension ||
    width * height > DOCUMENT_LIMITS.rasterPixels
  )
    throw new DesignReadError('tooLarge');
  const base: Omit<DesignPage, 'nodes'> = {
    name: pdf.numPages > 1 ? `${name} ${index + 1}` : name,
    width,
    height,
    background: '#FFFFFF',
    notes,
  };
  // More than the page's own pixels where that fits, so pictures stay sharp.
  const detail = Math.max(
    1,
    Math.min(
      4,
      4096 / Math.max(width, height),
      Math.sqrt(16_000_000 / (width * height)),
    ),
  );
  if (appearance)
    return {
      ...base,
      nodes: [
        {
          kind: 'picture',
          name: base.name,
          notes: [{ code: 'appearance', outcome: 'rasterized' }],
          async load(stop) {
            const canvas = await render(page, scale * detail, stop, {
              background: '#ffffff',
            });
            const size = { width: canvas.width, height: canvas.height };
            return {
              blob: await canvasBlob(canvas),
              ...size,
              box: { x: 0, y: 0, w: width, h: height },
            };
          },
        },
      ],
    };

  // The list is only handed out while drawing, so draw a tiny empty page.
  let list: OperatorList | undefined;
  const tiny = await render(
    page,
    32 / Math.max(width / scale, height / scale),
    signal,
    {
      background: 'rgba(0,0,0,0)',
      operationsFilter: (i, operators) => {
        list = operators;
        return operators.fnArray[i] === OPS.dependency;
      },
    },
  );
  tiny.width = tiny.height = 0;
  if (!list) return { ...base, nodes: [] };
  const operators = list;
  const layers = await pdf.getOptionalContentConfig().catch(() => null);
  const paints = (fn: number) =>
    fn === OPS.constructPath ||
    fn === OPS.shadingFill ||
    TEXT.has(fn) ||
    IMAGES.has(fn);
  const reader = new PageReader(
    page,
    operators,
    viewport.transform as unknown as Matrix,
    layers as never,
    async ({ from, to, prelude }, stop) => {
      const canvas = await render(page, scale * detail, stop, {
        background: 'rgba(0,0,0,0)',
        operationsFilter: (i) => {
          const fn = operators.fnArray[i];
          if (!paints(fn)) return true;
          // A path that only sets a clip always counts.
          if (
            fn === OPS.constructPath &&
            operators.argsArray[i][0] === OPS.endPath
          )
            return true;
          return i >= (prelude < 0 ? from : prelude) && i <= to;
        },
      });
      const cut = cropToInk(canvas);
      canvas.width = canvas.height = 0;
      if (!cut) return null;
      const size = { width: cut.canvas.width, height: cut.canvas.height };
      const { x, y, w, h } = cut.box;
      return {
        blob: await canvasBlob(cut.canvas),
        ...size,
        box: { x: x / detail, y: y / detail, w: w / detail, h: h / detail },
      };
    },
  );
  return { ...base, nodes: await reader.read(signal) };
}
