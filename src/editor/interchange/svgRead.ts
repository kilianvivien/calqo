import {
  BLEND_MODES,
  type BlendMode,
  type PathSegment,
  type StrokeStyle,
} from '@/lib/schema';
import {
  INTERCHANGE_LIMITS as LIMITS,
  DOCUMENT_LIMITS,
} from '@/lib/schema/budgets';
import {
  MAX_SVG_MARKUP_LENGTH,
  extractSvgSize,
  looksLikeSvg,
  parseSvgRoot,
  readSvgViewport,
  sanitizeSvg,
  svgLength,
  SVG_MIME,
  SVG_NS,
  XLINK_NS,
} from '@/lib/utils/svg';
import { readImageSize } from '@/lib/utils/imageHeader';
import { pathData } from '@/editor/paths/geometry';
import { parsePath } from '@/editor/paths/operations';
import { combinePaths } from '@/editor/paths/combine';
import {
  apply,
  decompose,
  determinant,
  DesignReadError,
  IDENTITY,
  linearFill,
  multiply,
  normalColor,
  pathBox,
  radialFill,
  rectPath,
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
import { drawToBlob } from './raster';
import { middleShift, textWidth } from './textMetrics';
import { webFontsReady } from '@/lib/utils/webFonts';
import {
  fitBox,
  inlineStyles,
  parseTransform,
  styleOf,
  type Style,
} from './svgStyle';

const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape';
const SHAPES = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
]);
const CONTAINERS = new Set(['svg', 'g', 'a', 'switch', 'symbol']);
const DRAWN = new Set([...SHAPES, ...CONTAINERS, 'use', 'image', 'text']);

type Picture = {
  blob: Blob | null;
  width: number;
  height: number;
  link?: string;
};
interface Document {
  root: Element;
  names: string[];
  pictures: Picture[];
  notes: DesignNote[];
  width: number;
  height: number;
}

const hrefOf = (element: Element) =>
  element.getAttribute('href') ??
  element.getAttributeNS(XLINK_NS, 'href') ??
  '';
const fragment = (value: string | undefined) =>
  /^url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(value ?? '')?.[1];
const number = (element: Element, name: string, missing = 0) => {
  const value = svgLength(element.getAttribute(name), missing);
  return Number.isFinite(value) ? value : missing;
};

function dataImage(href: string): Blob | null {
  const match = /^data:(image\/[\w.+-]+)?(?:;[\w=-]+)*?(;base64)?,/i.exec(href);
  if (!match) return null;
  try {
    const body = href.slice(match[0].length);
    const binary = match[2]
      ? atob(body.replace(/\s+/g, ''))
      : decodeURIComponent(body);
    const type = match[1]?.toLowerCase();
    const bytes = match[2]
      ? Uint8Array.from(binary, (char) => char.charCodeAt(0))
      : new TextEncoder().encode(binary);
    if (type === SVG_MIME)
      return new Blob([sanitizeSvg(new TextDecoder().decode(bytes))], { type });
    return new Blob([bytes], { type });
  } catch {
    return null;
  }
}

/** Take out what the sanitizer would drop, clean the rest, and remember the
 * names and pictures by number. Nothing is fetched and no script can run: the
 * parsed document is never part of the page. */
async function prepare(raw: string): Promise<Document> {
  if (raw.length > LIMITS.expandedBytes) throw new DesignReadError('tooLarge');
  // Older Illustrator files start with a plain doctype. One that declares
  // entities stays refused.
  const original = parseSvgRoot(raw.replace(/<!DOCTYPE[^>[]*>/i, ''));
  if (!original) throw new DesignReadError('damaged');
  inlineStyles(original);
  const ids = shortIds(original);
  const notes: DesignNote[] = [];
  const pictures: Picture[] = [];
  const names: string[] = [];
  let pixels = 0;
  for (const element of original.querySelectorAll('*')) {
    if (element.localName === 'image') {
      const href = hrefOf(element).trim();
      const blob = dataImage(href);
      const size = blob && (await measureImage(blob));
      if (size) {
        pixels += size.width * size.height;
        if (
          size.width * size.height > LIMITS.imagePixels ||
          pixels > LIMITS.totalPixels
        )
          throw new DesignReadError('tooLarge');
      }
      pictures.push(
        size
          ? { blob, ...size }
          : {
              blob: null,
              width: number(element, 'width'),
              height: number(element, 'height'),
              link: href.startsWith('data:')
                ? undefined
                : decodeLink(href.split(/[\\/]/).pop() ?? ''),
            },
      );
      element.removeAttributeNS(XLINK_NS, 'href');
      element.setAttribute('href', `#calqo-picture-${pictures.length - 1}`);
    } else if (element.localName === 'foreignObject')
      notes.push({ code: 'embeddedHtml', outcome: 'skipped' });
    else if (
      element.localName === 'use' &&
      hrefOf(element) &&
      !hrefOf(element).startsWith('#')
    )
      notes.push({
        code: 'externalLink',
        outcome: 'skipped',
        detail: decodeLink(hrefOf(element).split(/[\\/]/).pop() ?? ''),
      });
    const name =
      element.getAttributeNS(INKSCAPE_NS, 'label')?.trim() ||
      element.getAttribute('data-name')?.trim() ||
      [...element.children]
        .find((child) => child.localName === 'title')
        ?.textContent?.trim() ||
      // Illustrator writes characters an ID cannot hold as _x20_.
      (ids.get(element) ?? '')
        .replace(/_x([0-9A-F]{2,4})_/gi, (_, code: string) =>
          String.fromCharCode(parseInt(code, 16)),
        )
        .replace(/_/g, ' ')
        .trim();
    element.setAttribute('class', `n${names.length}`);
    names.push(name.slice(0, 200));
  }
  const markup = new XMLSerializer().serializeToString(original);
  if (markup.length > MAX_SVG_MARKUP_LENGTH)
    throw new DesignReadError('tooLarge');
  const root = parseSvgRoot(sanitizeSvg(markup));
  if (!root) throw new DesignReadError('damaged');
  const { frame } = readSvgViewport(root);
  if (
    frame.width > DOCUMENT_LIMITS.dimension ||
    frame.height > DOCUMENT_LIMITS.dimension
  )
    throw new DesignReadError('tooLarge');
  return {
    root,
    names,
    pictures,
    notes,
    width: frame.width,
    height: frame.height,
  };
}
/** Rename every ID and what points to it. The sanitizer removes ones that match
 * a property of the page, such as "blur" or "title". Returns the old names. */
function shortIds(root: Element): Map<Element, string> {
  const old = new Map<Element, string>();
  const renamed = new Map<string, string>();
  for (const element of [root, ...root.querySelectorAll('[id]')]) {
    const id = element.id;
    if (!id) continue;
    old.set(element, id);
    element.id = `calqo-${old.size}`;
    if (!renamed.has(id)) renamed.set(id, element.id);
  }
  const target = (id: string) => renamed.get(id) ?? 'calqo-none';
  for (const element of [root, ...root.querySelectorAll('*')])
    for (const attribute of element.attributes) {
      const { value } = attribute;
      if (attribute.localName === 'href' && value.trim().startsWith('#'))
        attribute.value = `#${target(value.trim().slice(1))}`;
      else if (value.includes('url('))
        attribute.value = value.replace(
          /url\(\s*(['"]?)#([^'")]+)\1\s*\)/g,
          (_, _quote, id: string) => `url(#${target(id)})`,
        );
    }
  return old;
}

function decodeLink(name: string) {
  try {
    return decodeURIComponent(name).slice(0, 200);
  } catch {
    return name.slice(0, 200);
  }
}

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Pixel size of an embedded picture, or null when it cannot be shown. */
async function measureImage(blob: Blob) {
  if (blob.type !== SVG_MIME)
    return readImageSize(new Uint8Array(await blob.arrayBuffer()));
  return looksLikeSvg(await blob.text())
    ? extractSvgSize(await blob.text())
    : null;
}

function outline(element: Element): PathSegment[] {
  const n = (name: string, missing = 0) => number(element, name, missing);
  switch (element.localName) {
    case 'path': {
      const d = element.getAttribute('d')?.trim();
      return d && d !== 'none' ? parsePath(d) : [];
    }
    case 'line':
      return [
        { x: n('x1'), y: n('y1'), move: true },
        { x: n('x2'), y: n('y2') },
      ];
    case 'polyline':
    case 'polygon': {
      const values =
        element
          .getAttribute('points')
          ?.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)
          ?.map(Number) ?? [];
      const nodes: PathSegment[] = [];
      for (let i = 0; i + 1 < values.length; i += 2)
        nodes.push({ x: values[i], y: values[i + 1], move: i === 0 });
      if (element.localName === 'polygon' && nodes.length > 1)
        nodes[nodes.length - 1].close = true;
      return nodes;
    }
    case 'circle':
    case 'ellipse': {
      const rx = n(element.localName === 'circle' ? 'r' : 'rx');
      const ry = n(element.localName === 'circle' ? 'r' : 'ry');
      const [x, y] = [n('cx'), n('cy')];
      return rx > 0 && ry > 0
        ? parsePath(
            `M${x + rx} ${y}A${rx} ${ry} 0 0 1 ${x - rx} ${y}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`,
          )
        : [];
    }
    default: {
      const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
      if (!(w > 0 && h > 0)) return [];
      const rx = Math.min(w / 2, n('rx', n('ry')));
      const ry = Math.min(h / 2, n('ry', n('rx')));
      if (!(rx > 0 && ry > 0)) return rectPath(x, y, w, h);
      const arc = `a${rx} ${ry} 0 0 1 `;
      return parsePath(
        `M${x + rx} ${y}h${w - 2 * rx}${arc}${rx} ${ry}v${h - 2 * ry}${arc}${-rx} ${ry}h${2 * rx - w}${arc}${-rx} ${-ry}v${2 * ry - h}${arc}${rx} ${-ry}Z`,
      );
    }
  }
}

class Reader {
  private count = 0;
  private segments = 0;
  private uses = new Set<Element>();
  private readonly ids = new Map<string, Element>();
  private readonly deadline = performance.now() + LIMITS.milliseconds;

  constructor(private readonly doc: Document) {
    for (const element of doc.root.querySelectorAll('[id]'))
      if (!this.ids.has(element.id)) this.ids.set(element.id, element);
  }

  page(): DesignNode[] {
    const { root, width, height } = this.doc;
    const { viewBox } = readSvgViewport(root);
    const base = viewBox
      ? fitBox(viewBox, width, height, root.getAttribute('preserveAspectRatio'))
          .matrix
      : IDENTITY;
    const style = styleOf(root, {});
    return this.children(root, style, base, 0);
  }

  private children(parent: Element, style: Style, m: Matrix, depth: number) {
    const out: DesignNode[] = [];
    for (const child of parent.children) {
      const node = this.element(child, style, m, depth + 1);
      if (node) out.push(node);
      if (node && parent.localName === 'switch') break;
    }
    return out;
  }

  private name(element: Element): string {
    const index = Number(
      /^n(\d+)$/.exec(element.getAttribute('class') ?? '')?.[1],
    );
    return this.doc.names[index] ?? '';
  }

  private element(
    element: Element,
    inherited: Style,
    parent: Matrix,
    depth: number,
  ): DesignNode | null {
    const tag = element.localName;
    if (!DRAWN.has(tag) || (tag === 'symbol' && !this.uses.size)) return null;
    if (depth > LIMITS.nesting || ++this.count > LIMITS.nodes)
      throw new DesignReadError('tooComplex');
    if (performance.now() > this.deadline) throw new DesignReadError('tooSlow');

    const style = styleOf(element, inherited);
    const m = multiply(
      parent,
      parseTransform(element.getAttribute('transform')),
    );
    if (Math.abs(determinant(m)) < 1e-12) return null;
    const opacity = Number(style.opacity ?? 1);
    const blend = style['mix-blend-mode'];
    const base = {
      name: this.name(element),
      ...(Number.isFinite(opacity) && opacity < 1
        ? { opacity: Math.max(0, opacity) }
        : {}),
      ...(style.display === 'none' ||
      (/^(hidden|collapse)$/.test(style.visibility ?? '') &&
        !CONTAINERS.has(tag))
        ? { hidden: true }
        : {}),
      ...(blend &&
      blend !== 'normal' &&
      BLEND_MODES.includes(blend as BlendMode)
        ? { blend: blend as BlendMode }
        : {}),
    };
    const picture = (code: NoteCode): DesignNode => ({
      ...base,
      kind: 'picture',
      notes: [{ code, outcome: 'rasterized' }],
      load: () => this.picture(element, inherited, parent),
    });
    const used = (name: string) => style[name] && style[name] !== 'none';
    if (used('filter')) return picture('effect');
    if (used('mask')) return picture('mask');

    const clips: Clip[] = [];
    if (used('clip-path')) {
      const clip = this.clip(fragment(style['clip-path']), element, m);
      if (clip === 'unsupported') return picture('mask');
      if (clip) clips.push(clip);
    }
    const shared = { ...base, ...(clips.length ? { clips } : {}) };

    if (SHAPES.has(tag)) {
      if (
        ['marker-start', 'marker-mid', 'marker-end'].some(used) &&
        ['path', 'line', 'polyline', 'polygon'].includes(tag)
      )
        return picture('marker');
      return this.shape(element, style, m, shared) ?? null;
    }
    if (tag === 'image') return this.image(element, m, shared);
    if (tag === 'text') {
      if (element.querySelector('textPath')) return picture('textPath');
      const gradient = [element, ...element.querySelectorAll('*')].some((el) =>
        /^url\(/.test(el.getAttribute('fill') ?? ''),
      );
      if (gradient || /^url\(/.test(style.fill ?? ''))
        return picture('gradient');
      const shape = decompose(m);
      if (!shape || Math.abs(shape.sx - shape.sy) > 0.01 * shape.sx)
        return picture('textTransform');
      return this.text(element, style, m, shared);
    }

    let inner = m;
    let source = element;
    if (tag === 'use') {
      const target = this.ids.get(hrefOf(element).slice(1));
      if (!target || this.uses.has(target) || target.contains(element))
        return null;
      inner = multiply(m, [
        1,
        0,
        0,
        1,
        number(element, 'x'),
        number(element, 'y'),
      ]);
      this.uses.add(target);
      try {
        if (target.localName !== 'symbol' && target.localName !== 'svg') {
          const child = this.element(target, style, inner, depth + 1);
          return (
            child && {
              ...shared,
              name: shared.name || child.name,
              kind: 'group',
              children: [child],
            }
          );
        }
        return this.viewport(target, element, style, inner, shared, depth);
      } finally {
        this.uses.delete(target);
      }
    }
    if (tag === 'svg') {
      inner = multiply(m, [
        1,
        0,
        0,
        1,
        number(element, 'x'),
        number(element, 'y'),
      ]);
      return this.viewport(source, element, style, inner, shared, depth);
    }
    source = element;
    const children = this.children(source, style, inner, depth);
    return children.length ? { ...shared, kind: 'group', children } : null;
  }

  /** A nested `<svg>` or a used `<symbol>`, which have their own coordinates. */
  private viewport(
    source: Element,
    sized: Element,
    style: Style,
    m: Matrix,
    shared: { name: string; clips?: Clip[] },
    depth: number,
  ): DesignNode | null {
    const { viewBox } = readSvgViewport(source);
    const own = styleOf(source, style);
    const size = (name: 'width' | 'height') => {
      for (const element of [sized, source]) {
        const value = svgLength(element.getAttribute(name));
        if (value > 0) return value;
      }
      return this.doc[name];
    };
    const [width, height] = [size('width'), size('height')];
    const fit = viewBox
      ? fitBox(
          viewBox,
          width,
          height,
          source.getAttribute('preserveAspectRatio'),
        )
      : null;
    const children = this.children(
      source,
      own,
      fit ? multiply(m, fit.matrix) : m,
      depth,
    );
    if (!children.length) return null;
    const clips = [...(shared.clips ?? [])];
    if (own.overflow !== 'visible')
      clips.push({
        nodes: transformPath(rectPath(0, 0, width, height), m),
        rule: 'nonzero',
      });
    return {
      ...shared,
      name: shared.name || this.name(source),
      clips,
      kind: 'group',
      children,
    };
  }

  private track(nodes: PathSegment[]) {
    this.segments += nodes.length;
    if (this.segments > LIMITS.segments)
      throw new DesignReadError('tooComplex');
    return nodes;
  }

  private clip(
    id: string | undefined,
    target: Element,
    m: Matrix,
  ): Clip | null | 'unsupported' {
    const source = id === undefined ? undefined : this.ids.get(id);
    if (!source || source.localName !== 'clipPath') return null;
    if (source.hasAttribute('clip-path')) return 'unsupported';
    let units = m;
    if (source.getAttribute('clipPathUnits') === 'objectBoundingBox') {
      if (!SHAPES.has(target.localName)) return 'unsupported';
      const box = pathBox(usable(outline(target)));
      units = multiply(m, [box.w, 0, 0, box.h, box.x, box.y]);
    }
    const inner = multiply(
      units,
      parseTransform(source.getAttribute('transform')),
    );
    const parts: Clip[] = [];
    const style = styleOf(source, {});
    for (const child of source.children) {
      let shape: Element | undefined = child;
      let matrix = multiply(
        inner,
        parseTransform(child.getAttribute('transform')),
      );
      if (child.localName === 'use') {
        shape = this.ids.get(hrefOf(child).slice(1));
        if (!shape) continue;
        matrix = multiply(
          multiply(matrix, [
            1,
            0,
            0,
            1,
            number(child, 'x'),
            number(child, 'y'),
          ]),
          parseTransform(shape.getAttribute('transform')),
        );
      }
      if (child.hasAttribute('clip-path') || shape.localName === 'text')
        return 'unsupported';
      if (!SHAPES.has(shape.localName)) continue;
      const nodes = this.track(usable(transformPath(outline(shape), matrix)));
      if (nodes.length)
        parts.push({
          nodes,
          rule:
            styleOf(shape, styleOf(child, style))['clip-rule'] === 'evenodd'
              ? 'evenodd'
              : 'nonzero',
        });
    }
    // An empty clip hides everything.
    if (!parts.length) return { nodes: [], rule: 'nonzero' };
    if (parts.length === 1) return parts[0];
    return {
      nodes: combinePaths({
        action: 'unite',
        parts: parts.map((part) => ({
          d: pathData(part.nodes),
          fillRule: part.rule,
        })),
      }),
      rule: 'nonzero',
    };
  }

  private paint(value: string | undefined, style: Style, opacity?: string) {
    const alpha = Number(opacity ?? 1);
    const raw = value ?? 'none';
    if (raw === 'none') return null;
    const color = /^currentcolor$/i.test(raw)
      ? (style.color ?? '#000000')
      : raw;
    return normalColor(color, Number.isFinite(alpha) ? alpha : 1);
  }

  /** Stops and geometry, following the chain of referenced gradients. */
  private gradient(id: string) {
    const chain: Element[] = [];
    for (
      let el = this.ids.get(id);
      el && !chain.includes(el) && /Gradient$/.test(el.localName);
      el = this.ids.get(hrefOf(el).slice(1))
    )
      chain.push(el);
    if (!chain.length) return null;
    const attribute = (name: string) =>
      chain.find((el) => el.hasAttribute(name))?.getAttribute(name) ?? null;
    const stops = [
      ...(chain.find((el) => el.querySelector('stop'))?.children ?? []),
    ].flatMap((stop) => {
      if (stop.localName !== 'stop') return [];
      const raw = stop.getAttribute('offset')?.trim() ?? '0';
      const offset = parseFloat(raw) / (raw.endsWith('%') ? 100 : 1);
      const style = styleOf(stop, {});
      const color = this.paint(
        style['stop-color'] ?? '#000000',
        style,
        style['stop-opacity'],
      );
      return [
        {
          offset: Math.min(
            1,
            Math.max(0, Number.isFinite(offset) ? offset : 0),
          ),
          color: color ?? '#000000',
        },
      ];
    });
    return { kind: chain[0].localName, attribute, stops };
  }

  private fill(
    style: Style,
    m: Matrix,
    local: PathSegment[],
    world: PathSegment[],
  ) {
    const value = style.fill ?? '#000000';
    const id = fragment(value);
    if (id === undefined) {
      const color = this.paint(value, style, style['fill-opacity']);
      return { fill: color ? { type: 'solid' as const, color } : null };
    }
    const found = this.gradient(id);
    if (!found) {
      if (this.ids.get(id)?.localName === 'pattern')
        return { picture: 'pattern' as const };
      const fallback = /\)\s*(.+)$/.exec(value)?.[1];
      const color = fallback
        ? this.paint(fallback, style, style['fill-opacity'])
        : null;
      return { fill: color ? { type: 'solid' as const, color } : null };
    }
    const { kind, attribute, stops } = found;
    if (!stops.length) return { fill: null };
    const spread = attribute('spreadMethod');
    if (spread && spread !== 'pad') return { picture: 'gradient' as const };
    const alpha = Number(style['fill-opacity'] ?? 1);
    const faded = stops.map((stop) => ({
      ...stop,
      color: normalColor(stop.color, alpha) ?? stop.color,
    }));
    const user = attribute('gradientUnits') === 'userSpaceOnUse';
    const read = (name: string, missing: string) => {
      const raw = (attribute(name) ?? missing).trim();
      const percent = raw.endsWith('%');
      const value = percent ? parseFloat(raw) / 100 : svgLength(raw, 0);
      if (!percent || !user) return Number.isFinite(value) ? value : 0;
      const box = readSvgViewport(this.doc.root);
      const { width, height } = box.viewBox ?? box.frame;
      return value * (/^[xc]?x/.test(name) ? width : height);
    };
    let units: Matrix = m;
    if (!user) {
      const box = pathBox(local);
      units = multiply(m, [box.w, 0, 0, box.h, box.x, box.y]);
    }
    units = multiply(units, parseTransform(attribute('gradientTransform')));
    const box = pathBox(world);
    if (kind === 'linearGradient') {
      const fill = linearFill(
        { x: read('x1', '0%'), y: read('y1', '0%') },
        { x: read('x2', '100%'), y: read('y2', '0%') },
        units,
        faded,
        box,
      );
      return { fill };
    }
    const center = { x: read('cx', '50%'), y: read('cy', '50%') };
    const radial = radialFill(center, read('r', '50%'), 0, units, faded, box);
    const focal =
      (attribute('fx') !== null && read('fx', '0') !== center.x) ||
      (attribute('fy') !== null && read('fy', '0') !== center.y);
    return {
      fill: radial?.fill ?? null,
      approximate: !!radial && (!radial.exact || focal),
    };
  }

  private stroke(
    style: Style,
    m: Matrix,
    notes: DesignNote[],
  ): StrokeStyle | undefined {
    const raw = style.stroke;
    if (!raw || raw === 'none') return undefined;
    const scale = Math.sqrt(Math.abs(determinant(m)));
    const width = svgLength(style['stroke-width'] ?? '1') * scale;
    if (!(width > 0)) return undefined;
    const id = fragment(raw);
    let color: string | null;
    if (id === undefined)
      color = this.paint(raw, style, style['stroke-opacity']);
    else {
      color = this.gradient(id)?.stops[0]?.color ?? '#000000';
      notes.push({ code: 'strokePaint', outcome: 'converted' });
    }
    if (!color) return undefined;
    const shape = decompose(m);
    const even = Math.abs(Math.hypot(m[0], m[1]) - Math.hypot(m[2], m[3]));
    if ((!shape && determinant(m) > 0) || even > 0.02 * scale)
      notes.push({ code: 'strokeScale', outcome: 'converted' });
    const dash = style['stroke-dasharray'];
    const values =
      dash && dash !== 'none'
        ? dash.split(/[\s,]+/).map((v) => svgLength(v) * scale)
        : [];
    const cap = style['stroke-linecap'];
    const join = style['stroke-linejoin'];
    return {
      color,
      width,
      cap: cap === 'round' || cap === 'square' ? cap : 'butt',
      join: join === 'round' || join === 'bevel' ? join : 'miter',
      ...(values.length && values.every((v) => v >= 0) && values.some(Boolean)
        ? { dash: values.length % 2 ? [...values, ...values] : values }
        : {}),
    };
  }

  private shape(
    element: Element,
    style: Style,
    m: Matrix,
    shared: { name: string },
  ): DesignNode | null {
    let local: PathSegment[];
    try {
      local = this.track(usable(outline(element)));
    } catch (error) {
      if (error instanceof DesignReadError) throw error;
      return {
        ...shared,
        kind: 'picture',
        notes: [{ code: 'tooComplex', outcome: 'rasterized' }],
        load: () => this.picture(element, style, multiply(m, invert(element))),
      };
    }
    if (!local.length) return null;
    const nodes = transformPath(local, m);
    const notes: DesignNote[] = [];
    const painted = this.fill(style, m, local, nodes);
    if ('picture' in painted && painted.picture)
      return {
        ...shared,
        kind: 'picture',
        notes: [{ code: painted.picture, outcome: 'rasterized' }],
        load: () => this.picture(element, style, multiply(m, invert(element))),
      };
    if ('approximate' in painted && painted.approximate)
      notes.push({ code: 'gradient', outcome: 'converted' });
    const stroke = this.stroke(style, m, notes);
    const fill = element.localName === 'line' ? null : (painted.fill ?? null);
    if (!fill && !stroke) return null;
    return {
      ...shared,
      kind: 'path',
      nodes,
      rule: style['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero',
      fill: fill as Extract<DesignNode, { kind: 'path' }>['fill'],
      ...(stroke ? { stroke } : {}),
      ...(notes.length ? { notes } : {}),
    };
  }

  private image(
    element: Element,
    m: Matrix,
    shared: { name: string; clips?: Clip[] },
  ): DesignNode | null {
    const index = Number(/^#calqo-picture-(\d+)$/.exec(hrefOf(element))?.[1]);
    const picture = this.doc.pictures[index];
    if (!picture) return null;
    const width = number(element, 'width', picture.width);
    const height = number(element, 'height', picture.height);
    if (!(width > 0 && height > 0)) return null;
    const size = {
      width: picture.width || width,
      height: picture.height || height,
    };
    const place = multiply(m, [
      1,
      0,
      0,
      1,
      number(element, 'x'),
      number(element, 'y'),
    ]);
    const fit = fitBox(
      { x: 0, y: 0, ...size },
      width,
      height,
      element.getAttribute('preserveAspectRatio'),
    );
    const clips = [...(shared.clips ?? [])];
    if (fit.slice)
      clips.push({
        nodes: transformPath(rectPath(0, 0, width, height), place),
        rule: 'nonzero',
      });
    const { blob } = picture;
    return {
      ...shared,
      ...(clips.length ? { clips } : {}),
      name: shared.name || picture.link || '',
      kind: 'image',
      matrix: multiply(place, fit.matrix),
      ...size,
      load: blob ? async () => blob : null,
      ...(blob
        ? {}
        : {
            link: picture.link ?? '',
            notes: [
              {
                code: 'missingImage' as const,
                outcome: 'skipped' as const,
                detail: picture.link,
              },
            ],
          }),
    };
  }

  private text(
    element: Element,
    style: Style,
    m: Matrix,
    shared: { name: string },
  ): DesignNode | null {
    const lines: TextLine[] = [];
    const notes: DesignNote[] = [];
    let [x, y] = [0, 0];
    let fresh = true;
    let space = true;
    const list = (el: Element, name: string) =>
      (el.getAttribute(name) ?? '')
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean);
    const length = (value: string, size: number) =>
      /em$/.test(value) ? parseFloat(value) * size : svgLength(value, 0) || 0;
    const visit = (el: Element, own: Style, underlined: boolean) => {
      const size = svgLength(own['font-size'] ?? '16');
      const decoration =
        own['text-decoration-line'] ?? el.getAttribute('text-decoration');
      const underline = underlined || /underline/.test(decoration ?? '');
      const position = {
        x: list(el, 'x'),
        y: list(el, 'y'),
        dx: list(el, 'dx'),
        dy: list(el, 'dy'),
      };
      if (
        position.x.length > 1 ||
        position.dx.length > 1 ||
        el.hasAttribute('rotate')
      )
        notes.push({ code: 'textSpacing', outcome: 'converted' });
      const before = { x, y };
      if (position.x.length) x = length(position.x[0], size);
      if (position.y.length) y = length(position.y[0], size);
      if (position.dx.length) x += length(position.dx[0], size);
      if (position.dy.length) y += length(position.dy[0], size);
      if (
        position.x.length ||
        position.y.length ||
        position.dy.some((value) => parseFloat(value) !== 0)
      ) {
        // Some editors place every run. One that begins where the last one
        // ended goes on with the same line.
        const line = lines.at(-1);
        const end = line && line.anchor === 'start' && lineEnd(line);
        fresh = !(
          typeof end === 'number' &&
          y === before.y &&
          (own['text-anchor'] ?? 'start') === 'start' &&
          Math.abs(x - end) < size * 0.6
        );
        if (!fresh && end && x - end > size * 0.12 && !space) {
          line!.runs.at(-1)!.text += ' ';
          space = true;
        }
      }
      const textStyle: TextStyle = {
        ...fontOf(own, size),
        underline,
        color:
          this.paint(own.fill ?? '#000000', own, own['fill-opacity']) ??
          'transparent',
      };
      const baseline =
        el.getAttribute('dominant-baseline') ?? style['dominant-baseline'];
      const shift = /^(central|middle)$/.test(baseline ?? '')
        ? middleShift(textStyle)
        : /hanging|before-edge/.test(baseline ?? '')
          ? size * 0.8
          : 0;
      const keep = el.closest('[*|space="preserve"]') !== null;
      for (const child of el.childNodes) {
        if (child.nodeType === 1) {
          const inner = child as Element;
          if (!['tspan', 'a'].includes(inner.localName)) continue;
          const next = styleOf(inner, own);
          if (next.display !== 'none') visit(inner, next, underline);
          continue;
        }
        if (child.nodeType !== 3) continue;
        let text = child.nodeValue ?? '';
        text = keep
          ? text.replace(/[\r\n\t]/g, ' ')
          : text.replace(/\s+/g, ' ');
        if (fresh) space = true;
        if (!keep && space) text = text.replace(/^ /, '');
        if (!text) continue;
        if (!keep) space = text.endsWith(' ');
        if (fresh) {
          const anchor = own['text-anchor'];
          lines.push({
            x,
            y: y + shift,
            anchor: anchor === 'middle' || anchor === 'end' ? anchor : 'start',
            runs: [],
          });
          fresh = false;
        }
        lines.at(-1)!.runs.push({ text, style: textStyle });
      }
    };
    visit(element, style, false);
    const kept = lines.filter((line) => {
      const last = line.runs.at(-1);
      if (last) last.text = last.text.trimEnd();
      return line.runs.some((run) => run.text.trim());
    });
    if (!kept.length) return null;
    const stroke = this.stroke(style, m, notes);
    const blocks = textBlocks(kept).map((block): DesignNode => ({
      name: '',
      kind: 'text',
      matrix: m,
      lines: block,
      ...(stroke ? { stroke } : {}),
      ...(notes.length ? { notes: notes.slice(0, 1) } : {}),
    }));
    if (blocks.length === 1) return { ...blocks[0], ...shared };
    return { ...shared, kind: 'group', children: blocks };
  }

  /** One element on its own, as a small SVG with everything it refers to. Its
   * opacity, blending and parents' clips are applied by the layers. */
  private async picture(element: Element, inherited: Style, parent: Matrix) {
    const { width, height, pictures, root } = this.doc;
    const svg = root.ownerDocument.createElementNS(SVG_NS, 'svg');
    const target = element.cloneNode(true) as Element;
    for (const name of ['opacity', 'mix-blend-mode', 'display', 'visibility'])
      target.removeAttribute(name);
    const group = root.ownerDocument.createElementNS(SVG_NS, 'g');
    group.setAttribute('transform', `matrix(${parent.join(' ')})`);
    for (const [name, value] of Object.entries(inherited))
      if (
        value &&
        ![
          'opacity',
          'display',
          'mix-blend-mode',
          'visibility',
          'clip-path',
        ].includes(name)
      )
        group.setAttribute(name, value);
    group.append(target);
    // Follow references until nothing new turns up.
    const defs = root.ownerDocument.createElementNS(SVG_NS, 'defs');
    const found = new Set<string>();
    const queue: Element[] = [target, group];
    while (queue.length) {
      const next = queue.pop()!;
      for (const node of [next, ...next.querySelectorAll('*')])
        for (const { value } of node.attributes)
          for (const [, a, b] of value.matchAll(
            /url\(\s*['"]?#([^'")]+)|^#(.+)$/g,
          )) {
            const id = a ?? b;
            const source = this.ids.get(id);
            if (!source || found.has(id)) continue;
            found.add(id);
            const copy = source.cloneNode(true) as Element;
            defs.append(copy);
            queue.push(copy);
          }
    }
    svg.append(defs, group);
    for (const image of svg.querySelectorAll('image')) {
      const index = Number(/(\d+)$/.exec(hrefOf(image))?.[1]);
      const blob = pictures[index]?.blob;
      if (blob) image.setAttribute('href', await dataUrl(blob));
      else image.remove();
    }
    const box = measure(svg, group, width, height);
    if (!box) return null;
    svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
    svg.setAttribute('width', String(box.w));
    svg.setAttribute('height', String(box.h));
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], {
      type: SVG_MIME,
    });
    if (blob.size > MAX_SVG_MARKUP_LENGTH) {
      // Too large to stay vector.
      const scale = Math.min(2, 4096 / Math.max(box.w, box.h));
      const png = await drawToBlob(blob, box.w * scale, box.h * scale);
      return { ...png, box };
    }
    return { blob, width: box.w, height: box.h, box };
  }
}

/** Undo the element's own transform, which a picture applies again. */
function invert(element: Element): Matrix {
  const m = parseTransform(element.getAttribute('transform'));
  const det = determinant(m);
  const inverse: Matrix = [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    0,
    0,
  ];
  const at = apply(inverse, m[4], m[5]);
  return [inverse[0], inverse[1], inverse[2], inverse[3], -at.x, -at.y];
}

/** Where a line of runs ends, by measuring it. */
const lineEnd = (line: TextLine) =>
  line.x +
  line.runs.reduce((sum, run) => sum + textWidth(run.text, run.style), 0);

/** Lines that a single text box can hold: aligned, and evenly spaced. */
function textBlocks(lines: TextLine[]): TextLine[][] {
  const blocks: TextLine[][] = [];
  let spacing = 0;
  for (const line of lines) {
    const block = blocks.at(-1);
    const last = block?.at(-1);
    const { size } = line.runs[0].style;
    const drop = last ? line.y - last.y : 0;
    if (
      block &&
      last &&
      line.anchor === last.anchor &&
      Math.abs(line.x - last.x) < 0.05 * size &&
      drop > 0.5 * size &&
      drop < 3 * size &&
      (block.length < 2 || Math.abs(drop - spacing) < 0.05 * size)
    ) {
      block.push(line);
      if (block.length === 2) spacing = drop;
    } else blocks.push([line]);
  }
  return blocks;
}

function fontOf(style: Style, size: number) {
  const family =
    (style['font-family'] ?? 'sans-serif')
      .split(',')[0]
      .trim()
      .replace(/^['"]|['"]$/g, '') || 'sans-serif';
  const weight = style['font-weight'] ?? '400';
  const spacing = style['letter-spacing'];
  return {
    family,
    size: size > 0 ? size : 16,
    weight:
      weight === 'bold' || weight === 'bolder'
        ? 700
        : weight === 'normal' || weight === 'lighter'
          ? 400
          : Math.min(900, Math.max(100, Number(weight) || 400)),
    italic: /italic|oblique/.test(style['font-style'] ?? ''),
    letterSpacing:
      !spacing || spacing === 'normal'
        ? 0
        : /em$/.test(spacing)
          ? parseFloat(spacing) * size
          : svgLength(spacing, 0) || 0,
  };
}

/** Runs are joined into lines by measuring them, so wait for their fonts. */
async function textFontsReady(root: Element): Promise<void> {
  const faces = new Map<string, string>();
  const visit = (element: Element, parent: Style) => {
    const own = styleOf(element, parent);
    if (['text', 'tspan', 'a'].includes(element.localName)) {
      const { family, weight, italic } = fontOf(own, 48);
      const face = `${italic ? 'italic ' : ''}${weight} 48px "${family.replace(/["\\]/g, '')}"`;
      faces.set(face, (faces.get(face) ?? '') + (element.textContent ?? ''));
    }
    for (const child of element.children) visit(child, own);
  };
  visit(root, {});
  if (!faces.size) return;
  await webFontsReady();
  await Promise.all(
    [...faces].map(([face, text]) =>
      document.fonts?.load(face, text).catch(() => []),
    ),
  );
}

/** Where the picture paints, with room for blurs, kept to the page. */
function measure(svg: Element, group: Element, width: number, height: number) {
  const page = { x: 0, y: 0, w: width, h: height };
  if (typeof (group as SVGGElement).getBBox !== 'function') return page;
  const holder = document.createElement('div');
  holder.style.cssText =
    'position:fixed;left:-99999px;top:0;width:0;height:0;overflow:hidden;visibility:hidden';
  const copy = document.importNode(svg, true) as SVGSVGElement;
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  holder.append(copy);
  document.body.append(holder);
  try {
    // The wrapper puts the transformed group into page coordinates.
    const outer = document.createElementNS(SVG_NS, 'g');
    const inner = copy.lastElementChild as SVGGElement;
    copy.append(outer);
    outer.append(inner);
    const box = outer.getBBox();
    if (!(box.width > 0 || box.height > 0)) return null;
    const strokes = [...copy.querySelectorAll('[stroke-width]')].map((el) =>
      svgLength(el.getAttribute('stroke-width'), 0),
    );
    const blurs = [...copy.querySelectorAll('[stdDeviation]')].map((el) =>
      parseFloat(el.getAttribute('stdDeviation') ?? '0'),
    );
    const shifts = [...copy.querySelectorAll('[dx],[dy]')].flatMap((el) => [
      Math.abs(parseFloat(el.getAttribute('dx') ?? '0')) || 0,
      Math.abs(parseFloat(el.getAttribute('dy') ?? '0')) || 0,
    ]);
    const most = (values: number[]) =>
      Math.max(0, ...values.filter(Number.isFinite));
    const m = inner.transform.baseVal.consolidate()?.matrix;
    const scale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
    const pad =
      1 + scale * (most(strokes) * 2 + most(blurs) * 3 + most(shifts));
    const x = Math.max(0, Math.floor(box.x - pad));
    const y = Math.max(0, Math.floor(box.y - pad));
    const w = Math.min(width, Math.ceil(box.x + box.width + pad)) - x;
    const h = Math.min(height, Math.ceil(box.y + box.height + pad)) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  } finally {
    holder.remove();
  }
}

export async function openSvg(
  text: string,
  fileName: string,
): Promise<DesignSource> {
  const doc = await prepare(text);
  const name = fileName.replace(/\.svgz?$/i, '') || 'SVG';
  /** The whole file, clean and self-contained. */
  const whole = async () => {
    const copy = doc.root.cloneNode(true) as Element;
    for (const image of copy.querySelectorAll('image')) {
      const index = Number(/(\d+)$/.exec(hrefOf(image))?.[1]);
      const blob = doc.pictures[index]?.blob;
      if (blob) image.setAttribute('href', await dataUrl(blob));
      else image.remove();
    }
    const { viewBox } = readSvgViewport(copy);
    if (!viewBox)
      copy.setAttribute('viewBox', `0 0 ${doc.width} ${doc.height}`);
    copy.setAttribute('width', String(doc.width));
    copy.setAttribute('height', String(doc.height));
    return new Blob([new XMLSerializer().serializeToString(copy)], {
      type: SVG_MIME,
    });
  };
  const missing = () =>
    doc.pictures
      .filter((picture) => !picture.blob)
      .map((picture): DesignNote => ({
        code: 'missingImage',
        outcome: 'skipped',
        detail: picture.link,
      }));
  return {
    format: 'svg',
    name,
    points: false,
    colors: ['sRGB'],
    pages: [{ name, width: doc.width, height: doc.height }],
    async read(_page, { appearance, signal }): Promise<DesignPage> {
      signal.throwIfAborted();
      const page = { name, width: doc.width, height: doc.height };
      if (!appearance) {
        await textFontsReady(doc.root);
        signal.throwIfAborted();
        return { ...page, nodes: new Reader(doc).page(), notes: doc.notes };
      }
      return {
        ...page,
        notes: [...doc.notes, ...missing()],
        nodes: [
          {
            kind: 'picture',
            name,
            notes: [{ code: 'appearance', outcome: 'rasterized' }],
            async load() {
              const blob = await whole();
              const { width, height } = doc;
              const box = { x: 0, y: 0, w: width, h: height };
              if (blob.size <= MAX_SVG_MARKUP_LENGTH)
                return { blob, width, height, box };
              const scale = Math.min(2, 4096 / Math.max(width, height));
              return {
                ...(await drawToBlob(blob, width * scale, height * scale)),
                box,
              };
            },
          },
        ],
      };
    },
    async thumbnail(_page, edge, signal) {
      signal.throwIfAborted();
      const scale = edge / Math.max(doc.width, doc.height);
      const { blob } = await drawToBlob(
        await whole(),
        doc.width * scale,
        doc.height * scale,
      );
      return blob;
    },
    close() {},
  };
}
