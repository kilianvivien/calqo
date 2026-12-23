import {
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames as Op,
  PDFRef,
  PDFNumber,
} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { gradientEndpoints } from '@/editor/canvas/shapeStyle';
import { isRichText, runsFor } from '@/editor/typography/richText';
import { resolveLocaleValue } from '@/editor/i18n-content/translationPipeline';
import { contours, handle, pathBox } from '@/editor/paths/geometry';
import type { PathSegment, StrokeStyle, TextLayer } from '@/lib/schema';
import { exportBudget } from '@/editor/export/exportBudget';
import {
  colorParts,
  type Clip,
  type DesignNode,
  type DesignPage,
  type Matrix,
} from './model';
import { drawToBlob } from './raster';

/** Inter is part of the app. Its license allows embedding. */
const INTER = import.meta.glob<string>(
  '/node_modules/@fontsource/inter/files/inter-latin-[1-9]00-normal.woff',
  { query: '?url', import: 'default' },
);

type Argument = Parameters<typeof PDFOperator.of>[1] extends
  (infer T)[] | undefined
  ? T
  : never;
const num = (value: number) => PDFNumber.of(Number(value.toFixed(5)));
const BLENDS: Record<string, string> = {
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  darken: 'Darken',
  lighten: 'Lighten',
  'color-dodge': 'ColorDodge',
  'color-burn': 'ColorBurn',
  'hard-light': 'HardLight',
  'soft-light': 'SoftLight',
  difference: 'Difference',
  exclusion: 'Exclusion',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
};
type Gradient = Extract<
  Extract<DesignNode, { kind: 'path' }>['fill'],
  { type: 'linear' | 'radial' }
>;

/** Whether every run only changes weight, color or underline. */
function simpleRuns(layer: TextLayer, locale: string): boolean {
  const known = ['start', 'end', 'color', 'fontWeight', 'textDecoration'];
  return (
    !isRichText({ ...layer, runs: undefined }) &&
    (!layer.runs ||
      (!layer.style.letterSpacing &&
        runsFor(layer, locale).every((run) =>
          Object.entries(run).every(
            ([key, value]) => value === undefined || known.includes(key),
          ),
        )))
  );
}

/** Both handles of the curve between two anchors, or null for a line. */
function curve(from: PathSegment, to: PathSegment) {
  if (!from.outX && !from.outY && !to.inX && !to.inY) return null;
  const a = handle(from, 'out');
  const b = handle(to, 'in');
  return [a.x, a.y, b.x, b.y] as const;
}

/** Drawing commands and the resources they use. */
class Content {
  readonly ops: PDFOperator[] = [];
  readonly resources: Record<string, Record<string, PDFRef>> = {};
  private count = 0;
  op(name: Op, ...args: (Argument | number)[]) {
    this.ops.push(
      PDFOperator.of(
        name,
        args.map((arg) => (typeof arg === 'number' ? num(arg) : arg)),
      ),
    );
  }
  use(kind: string, ref: PDFRef): PDFName {
    const names = (this.resources[kind] ??= {});
    const known = Object.keys(names).find((name) => names[name] === ref);
    const name = known ?? `${kind.slice(0, 2)}${++this.count}`;
    names[name] = ref;
    return PDFName.of(name);
  }
}

/** Writes pages of vector artwork. Coordinates stay in pixels from the top left,
 * one point each, like the other PDF export. */
export class PdfWriter {
  private readonly budget = exportBudget();
  private readonly fonts = new Map<string, PDFFont>();
  private readonly images = new Map<string, PDFRef>();
  private readonly states = new Map<string, PDFRef>();
  private size = { width: 0, height: 0 };

  private constructor(
    private readonly doc: PDFDocument,
    private readonly characters: Set<number>,
  ) {}

  static async create(liveText: boolean): Promise<PdfWriter> {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setProducer('Calqo');
    doc.setCreator('Calqo');
    const writer = new PdfWriter(doc, new Set());
    if (liveText)
      for (const code of (await writer.font(400)).getCharacterSet())
        writer.characters.add(code);
    return writer;
  }

  /** Whether this text can stay text: only Inter can be embedded. */
  canWrite(layer: TextLayer, locale: string): boolean {
    const { style } = layer;
    return (
      style.fontFamily === 'Inter' &&
      style.fontStyle === 'normal' &&
      !style.shadow &&
      style.align !== 'justify' &&
      !layer.textEffects &&
      !layer.sticker &&
      simpleRuns(layer, locale) &&
      [...resolveLocaleValue(layer.text, locale)].every(
        (char) => char === '\n' || this.characters.has(char.codePointAt(0)!),
      )
    );
  }

  private async font(weight: number): Promise<PDFFont> {
    const step = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
    const path = `/node_modules/@fontsource/inter/files/inter-latin-${step}-normal.woff`;
    let font = this.fonts.get(path);
    if (!font) {
      const response = await fetch(await INTER[path]());
      if (!response.ok) throw new Error('Font unavailable');
      font = await this.doc.embedFont(await response.arrayBuffer(), {
        subset: true,
        features: { liga: false, clig: false },
      });
      this.fonts.set(path, font);
    }
    return font;
  }

  async addPage(page: DesignPage, signal: AbortSignal): Promise<void> {
    const { width, height } = page;
    this.size = { width, height };
    const sheet = this.doc.addPage([width, height]);
    const content = new Content();
    // Turn the page over once, so everything else counts from the top.
    content.op(Op.ConcatTransformationMatrix, 1, 0, 0, -1, 0, height);
    for (const node of page.nodes) await this.draw(content, node, signal);
    const stream = this.doc.context.contentStream(content.ops);
    sheet.node.set(PDFName.of('Contents'), this.doc.context.register(stream));
    sheet.node.set(PDFName.of('Resources'), this.resources(content));
  }

  async save(): Promise<Blob> {
    return new Blob([new Uint8Array(await this.doc.save())], {
      type: 'application/pdf',
    });
  }

  private resources(content: Content): PDFDict {
    return this.doc.context.obj(content.resources) as PDFDict;
  }

  private state(values: Record<string, unknown>): PDFRef {
    const key = JSON.stringify(values, (_, value: unknown) =>
      value instanceof PDFRef ? value.toString() : value,
    );
    let ref = this.states.get(key);
    if (!ref) {
      ref = this.doc.context.register(this.doc.context.obj(values as never));
      this.states.set(key, ref);
    }
    return ref;
  }

  /** Artwork drawn on its own first, then placed as one. */
  private form(
    content: Content,
    group: Record<string, string | boolean>,
  ): PDFRef {
    const { width, height } = this.size;
    return this.doc.context.register(
      this.doc.context.formXObject(content.ops, {
        BBox: [0, 0, width, height],
        Resources: this.resources(content),
        Group: { S: 'Transparency', ...group },
      }),
    );
  }

  private async draw(
    out: Content,
    node: DesignNode,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (node.hidden) return;
    const opacity = node.opacity ?? 1;
    const blend = node.blend && BLENDS[node.blend];
    out.op(Op.PushGraphicsState);
    for (const clip of node.clips ?? []) this.clip(out, clip);
    if (opacity < 1 || blend) {
      const state = {
        ...(opacity < 1 ? { ca: opacity, CA: opacity } : {}),
        ...(blend ? { BM: blend } : {}),
      };
      out.op(
        Op.SetGraphicsStateParams,
        out.use('ExtGState', this.state(state)),
      );
      // Overlapping parts must fade as one.
      const inner = new Content();
      await this.body(inner, node, signal);
      const form = this.form(inner, {});
      out.op(Op.DrawObject, out.use('XObject', form));
    } else await this.body(out, node, signal);
    out.op(Op.PopGraphicsState);
  }

  private async body(out: Content, node: DesignNode, signal: AbortSignal) {
    switch (node.kind) {
      case 'group':
        for (const child of node.children) await this.draw(out, child, signal);
        return;
      case 'path':
        this.path(out, node);
        return;
      case 'text':
        await this.text(out, node);
        return;
      case 'image': {
        if (!node.load) return;
        const image = await this.image(
          await node.load(signal),
          node.width,
          node.height,
        );
        const [a, b, c, d, e, f] = node.matrix;
        const { width: w, height: h } = node;
        // PDF pictures fill the unit square, bottom row first.
        this.picture(out, image, [
          a * w,
          b * w,
          -c * h,
          -d * h,
          c * h + e,
          d * h + f,
        ]);
        return;
      }
      case 'picture': {
        const found = await node.load(signal);
        if (!found) return;
        const { x, y, w, h } = found.box;
        const image = await this.image(found.blob, w * 2, h * 2);
        this.picture(out, image, [w, 0, 0, -h, x, y + h]);
      }
    }
  }

  private picture(out: Content, image: PDFRef, matrix: Matrix) {
    out.op(Op.PushGraphicsState);
    out.op(Op.ConcatTransformationMatrix, ...matrix);
    out.op(Op.DrawObject, out.use('XObject', image));
    out.op(Op.PopGraphicsState);
  }

  private async image(
    blob: Blob,
    width: number,
    height: number,
  ): Promise<PDFRef> {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      await blob.arrayBuffer(),
    );
    const key = [...new Uint8Array(digest)].join();
    const known = this.images.get(key);
    if (known) return known;
    let source = blob;
    if (blob.type !== 'image/png' && blob.type !== 'image/jpeg') {
      const fit = Math.min(1, 4096 / Math.max(width, height));
      source = (await drawToBlob(blob, width * fit, height * fit)).blob;
    }
    this.budget.pdf(width * height);
    const bytes = await source.arrayBuffer();
    const image =
      source.type === 'image/jpeg'
        ? await this.doc.embedJpg(bytes)
        : await this.doc.embedPng(bytes);
    this.images.set(key, image.ref);
    return image.ref;
  }

  private outline(out: Content, nodes: PathSegment[]) {
    for (const path of contours(nodes)) {
      out.op(Op.MoveTo, path[0].x, path[0].y);
      const line = (from: PathSegment, to: PathSegment) => {
        const handles = curve(from, to);
        if (handles) out.op(Op.AppendBezierCurve, ...handles, to.x, to.y);
        else out.op(Op.LineTo, to.x, to.y);
      };
      for (let i = 1; i < path.length; i++) line(path[i - 1], path[i]);
      const end = path.at(-1)!;
      if (!end.close) continue;
      if (curve(end, path[0])) line(end, path[0]);
      out.op(Op.ClosePath);
    }
  }

  private clip(out: Content, { nodes, rule }: Clip) {
    if (nodes.length) this.outline(out, nodes);
    // An empty clip hides everything.
    else out.op(Op.AppendRectangle, 0, 0, 0, 0);
    out.op(rule === 'evenodd' ? Op.ClipEvenOdd : Op.ClipNonZero);
    out.op(Op.EndPath);
  }

  /** Set a color and its own transparency. Returns false when nothing shows. */
  private color(out: Content, color: string, stroke: boolean): boolean {
    const parts = colorParts(color);
    if (!parts || !parts[3]) return false;
    const [r, g, b, a] = parts;
    out.op(
      stroke ? Op.StrokingColorRgb : Op.NonStrokingColorRgb,
      r / 255,
      g / 255,
      b / 255,
    );
    if (a < 1)
      out.op(
        Op.SetGraphicsStateParams,
        out.use('ExtGState', this.state(stroke ? { CA: a } : { ca: a })),
      );
    return true;
  }

  private stroke(out: Content, stroke: StrokeStyle): boolean {
    if (!(stroke.width > 0) || !this.color(out, stroke.color, true))
      return false;
    out.op(Op.SetLineWidth, stroke.width);
    const cap = { butt: 0, round: 1, square: 2 }[stroke.cap ?? 'butt'];
    const join = { miter: 0, round: 1, bevel: 2 }[stroke.join ?? 'miter'];
    out.op(Op.SetLineCapStyle, cap);
    out.op(Op.SetLineJoinStyle, join);
    if (stroke.dash?.length)
      out.op(
        Op.SetLineDashPattern,
        this.doc.context.obj(stroke.dash.map((n) => num(n))) as never,
        0,
      );
    return true;
  }

  private path(out: Content, node: Extract<DesignNode, { kind: 'path' }>) {
    const { nodes, rule, fill, stroke } = node;
    if (fill?.type === 'solid') {
      out.op(Op.PushGraphicsState);
      if (this.color(out, fill.color, false)) {
        this.outline(out, nodes);
        out.op(rule === 'evenodd' ? Op.FillEvenOdd : Op.FillNonZero);
      }
      out.op(Op.PopGraphicsState);
    } else if (fill) {
      out.op(Op.PushGraphicsState);
      this.clip(out, { nodes, rule });
      this.gradient(out, fill, pathBox(nodes));
      out.op(Op.PopGraphicsState);
    }
    if (!stroke) return;
    out.op(Op.PushGraphicsState);
    if (this.stroke(out, stroke)) {
      this.outline(out, nodes);
      out.op(Op.StrokePath);
    }
    out.op(Op.PopGraphicsState);
  }

  private gradient(
    out: Content,
    fill: Gradient,
    box: { x: number; y: number; w: number; h: number },
  ) {
    const stops = fill.stops.map(({ offset, color }) => ({
      offset,
      parts: colorParts(color) ?? ([0, 0, 0, 0] as const),
    }));
    let coords: number[];
    if (fill.type === 'linear') {
      const { start, end } = gradientEndpoints(
        fill.angle ?? 0,
        box.w,
        box.h,
        false,
      );
      coords = [box.x + start.x, box.y + start.y, box.x + end.x, box.y + end.y];
    } else {
      const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
      coords = [x, y, 0, x, y, Math.max(box.w, box.h) / 2];
    }
    const shading = (gray: boolean) =>
      this.doc.context.register(
        this.doc.context.obj({
          ShadingType: fill.type === 'linear' ? 2 : 3,
          ColorSpace: gray ? 'DeviceGray' : 'DeviceRGB',
          Coords: coords.map(num),
          Extend: [true, true],
          Function: this.ramp(
            stops.map(({ offset, parts }) => ({
              offset,
              values: gray ? [parts[3]] : parts.slice(0, 3).map((n) => n / 255),
            })),
          ),
        } as never),
      );
    if (stops.some(({ parts }) => parts[3] < 1)) {
      // Transparency comes from a second, gray gradient.
      const alpha = new Content();
      alpha.op(Op.ShadingFill, alpha.use('Shading', shading(true)));
      const G = this.form(alpha, { CS: 'DeviceGray' });
      const mask = { SMask: { Type: 'Mask', S: 'Luminosity', G } };
      out.op(Op.SetGraphicsStateParams, out.use('ExtGState', this.state(mask)));
    }
    out.op(Op.ShadingFill, out.use('Shading', shading(false)));
  }

  /** A color function through all stops. */
  private ramp(stops: { offset: number; values: number[] }[]) {
    const list = [...stops];
    if (list[0].offset > 0) list.unshift({ ...list[0], offset: 0 });
    if (list.at(-1)!.offset < 1) list.push({ ...list.at(-1)!, offset: 1 });
    const pieces: { end: number; dict: object }[] = [];
    for (let i = 1; i < list.length; i++) {
      // Two stops at one place are a hard edge, with no ramp between them.
      if (list[i].offset - list[i - 1].offset < 1e-6) continue;
      pieces.push({
        end: list[i].offset,
        dict: {
          FunctionType: 2,
          Domain: [0, 1],
          C0: list[i - 1].values.map(num),
          C1: list[i].values.map(num),
          N: 1,
        },
      });
    }
    if (pieces.length === 1) return pieces[0].dict;
    return {
      FunctionType: 3,
      Domain: [0, 1],
      Functions: pieces.map(({ dict }) => dict),
      Bounds: pieces.slice(0, -1).map(({ end }) => num(end)),
      Encode: pieces.flatMap(() => [0, 1]),
    };
  }

  private async text(
    out: Content,
    node: Extract<DesignNode, { kind: 'text' }>,
  ) {
    const [a, b, c, d, e, f] = node.matrix;
    out.op(Op.PushGraphicsState);
    out.op(Op.ConcatTransformationMatrix, a, b, c, d, e, f);
    const outlined = node.stroke && this.stroke(out, node.stroke);
    for (const line of node.lines) {
      const runs = await Promise.all(
        line.runs.map(async ({ text, style }) => {
          const font = await this.font(style.weight);
          const width =
            font.widthOfTextAtSize(text, style.size) +
            style.letterSpacing * [...text].length;
          return { text, style, font, width };
        }),
      );
      const total = runs.reduce((sum, run) => sum + run.width, 0);
      let x =
        line.x -
        (line.anchor === 'end'
          ? total
          : line.anchor === 'middle'
            ? total / 2
            : 0);
      for (const { text, style, font, width } of runs) {
        out.op(Op.PushGraphicsState);
        if (this.color(out, style.color, false)) {
          const encoded: PDFHexString = font.encodeText(text);
          // Fill first and outline on top, as the canvas does.
          for (const mode of outlined ? [0, 1] : [0]) {
            out.op(Op.BeginText);
            out.op(Op.SetFontAndSize, out.use('Font', font.ref), style.size);
            out.op(Op.SetCharacterSpacing, style.letterSpacing);
            out.op(Op.SetTextRenderingMode, mode);
            out.op(Op.SetTextMatrix, 1, 0, 0, -1, x, line.y);
            out.op(Op.ShowText, encoded);
            out.op(Op.EndText);
          }
          if (style.underline) {
            out.op(
              Op.AppendRectangle,
              x,
              line.y + style.size * 0.1,
              width,
              style.size * 0.07,
            );
            out.op(Op.FillNonZero);
          }
        }
        out.op(Op.PopGraphicsState);
        x += width;
      }
    }
    out.op(Op.PopGraphicsState);
  }
}
