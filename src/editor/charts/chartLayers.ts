import type {
  CalqoArtboard,
  CalqoLayer,
  ChartLayer,
  GroupLayer,
  PathSegment,
  TextStyle,
} from '@/lib/schema';
import { decimalsOf, formatValue } from './format';

/**
 * Draws a chart as a group of ordinary shapes and texts. The canvas, video and
 * every export already know how to show those, so a chart looks the same
 * everywhere and stays sharp and editable in SVG, PDF, Photoshop and Figma.
 */

/** A chart part of the way through its growth. Never saved. */
type Growing = ChartLayer & { grow?: number };

/** How far a chart has grown when nothing animates it. A countdown is still at
 * its start. */
export const restingGrowth = (layer: ChartLayer): number =>
  layer.chart === 'countdown' ? 0 : 1;

export const chartAt = (layer: ChartLayer, grow: number): ChartLayer =>
  ({ ...layer, grow }) as Growing;

export function localized(
  text: Record<string, string>,
  locale: string,
): string {
  return text[locale] ?? Object.values(text)[0] ?? '';
}

/** Average width of a character, as a share of the font size. */
const EM = 0.58;
const widthOf = (text: string, size: number) => text.length * size * EM;
const TRACK_OPACITY = 0.14;
/** Later parts start later, by this share of the time each part takes. */
const LAG = 0.5;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

class Parts {
  readonly children: CalqoLayer[] = [];
  constructor(private readonly layer: ChartLayer) {}

  private base(name: string, box: Box) {
    return {
      id: `${this.layer.id}-${this.children.length}`,
      name,
      ...box,
      w: Math.max(0.01, box.w),
      h: Math.max(0.01, box.h),
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
    };
  }

  text(
    value: string,
    box: Box,
    size: number,
    align: TextStyle['align'] = 'center',
    verticalAlign: TextStyle['verticalAlign'] = 'middle',
  ) {
    if (!value) return;
    this.children.push({
      ...this.base(value, box),
      type: 'text',
      text: { en: value },
      style: {
        ...this.layer.style,
        fontSize: Math.max(1, size),
        letterSpacing:
          this.layer.style.letterSpacing * (size / this.layer.style.fontSize),
        align,
        verticalAlign,
      },
    });
  }

  rect(name: string, box: Box, color: string, radius = 0, opacity = 1) {
    this.children.push({
      ...this.base(name, box),
      opacity,
      type: 'shape',
      shape: 'rect',
      fill: { type: 'solid', color },
      // Half a small bar would be a circle.
      cornerRadius: Math.min(radius, box.w / 2, box.h / 2),
    });
  }

  dot(name: string, x: number, y: number, size: number, color: string) {
    this.children.push({
      ...this.base(name, {
        x: x - size / 2,
        y: y - size / 2,
        w: size,
        h: size,
      }),
      type: 'shape',
      shape: 'ellipse',
      fill: { type: 'solid', color },
    });
  }

  /** `nodes` are in px from the corner of the box. */
  path(
    name: string,
    { x, y, w, h }: Box,
    nodes: PathSegment[],
    paint: { fill: string } | { stroke: string; width: number },
  ) {
    const box = { x, y, w: Math.max(1, w), h: Math.max(1, h) };
    // A path is stored in shares of its box.
    const pathSegments = nodes.map((node) => {
      const own = { ...node };
      for (const key of ['x', 'inX', 'outX'] as const)
        if (own[key] !== undefined) own[key] = own[key]! / box.w;
      for (const key of ['y', 'inY', 'outY'] as const)
        if (own[key] !== undefined) own[key] = own[key]! / box.h;
      return own;
    });
    this.children.push({
      ...this.base(name, box),
      type: 'shape',
      shape: 'path',
      pathSegments,
      fillRule: 'nonzero',
      fill: {
        type: 'solid',
        color: 'fill' in paint ? paint.fill : 'transparent',
      },
      ...('stroke' in paint
        ? {
            stroke: {
              color: paint.stroke,
              width: paint.width,
              cap: 'round' as const,
              join: 'round' as const,
            },
          }
        : {}),
    });
  }
}

interface Context {
  layer: ChartLayer;
  locale: string;
  grow: number;
  parts: Parts;
  /** Font size of the layer, and the height of a line of it. */
  size: number;
  line: number;
  color(index: number): string;
  /** Growth of one part of `count`. */
  share(index: number, count: number): number;
  show(value: number, share?: number): string;
}

/** The size at which every text fits its width. */
function fitting(texts: string[], width: number, size: number): number {
  const longest = Math.max(1, ...texts.map((text) => text.length));
  return Math.max(size * 0.4, Math.min(size, width / (longest * EM)));
}

function legend(c: Context, names: string[], box: Box): void {
  const cell = box.w / names.length;
  const size = fitting(names, cell - c.size * 1.1, c.size * 0.8);
  names.forEach((name, i) => {
    const x = box.x + cell * i;
    const mark = size * 0.7;
    c.parts.rect(
      `${name} ●`,
      { x, y: box.y + (box.h - mark) / 2, w: mark, h: mark },
      c.color(i),
      mark * 0.25,
    );
    c.parts.text(
      name,
      { x: x + size, y: box.y, w: cell - size, h: box.h },
      size,
      'left',
    );
  });
}

/** Room left for the plot, below the names of the columns. */
function belowLegend(c: Context): Box {
  const { layer, line } = c;
  const { w, h } = layer;
  const names = layer.data.columns.map((own) => localized(own.name, c.locale));
  if (names.length < 2 || layer.showLegend === false)
    return { x: 0, y: 0, w, h };
  legend(c, names, { x: 0, y: 0, w, h: line });
  const top = line * 1.4;
  return { x: 0, y: top, w, h: Math.max(1, h - top) };
}

function scaleOf(layer: ChartLayer): { min: number; max: number } {
  const all = layer.data.rows.flatMap((row) =>
    row.values.filter((value): value is number => value !== null),
  );
  const min = Math.min(0, ...all);
  const max = layer.max ?? Math.max(0, ...all);
  return max - min > 0 ? { min, max } : { min: 0, max: 1 };
}

const within = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function columns(c: Context): void {
  const { layer, parts, size, line } = c;
  const area = belowLegend(c);
  const { rows } = layer.data;
  const { min, max } = scaleOf(layer);
  const labels = layer.showLabels === false ? 0 : line * 1.2;
  // Values stand above the dots of a line.
  const values =
    layer.showValues === false
      ? 0
      : line + (layer.chart === 'line' ? Math.max(2, size * 0.14) * 1.4 : 0);
  const plot = {
    top: area.y + values,
    h: Math.max(1, area.h - values - labels - (min < 0 && values ? values : 0)),
  };
  const y = (value: number) =>
    plot.top + ((max - value) / (max - min)) * plot.h;
  const cell = area.w / rows.length;
  const series = layer.data.columns.length;
  const bar = (cell * 0.72) / series;
  const texts = rows.flatMap((row) =>
    row.values.map((value) => (value === null ? '' : c.show(value))),
  );
  const valueSize = fitting(texts, (cell * 0.96) / series, size);
  const line_ = layer.chart === 'line';
  if (line_) {
    lines(c, { cell, y, valueSize });
  } else {
    rows.forEach((row, i) =>
      row.values.forEach((value, s) => {
        if (value === null) return;
        const share = c.share(i * series + s, rows.length * series);
        const shown = within(value, min, max) * share;
        const x = cell * i + cell * 0.14 + bar * s;
        const top = Math.min(y(shown), y(0));
        parts.rect(
          `${localized(row.label, c.locale)} ${s + 1}`,
          {
            x: x + bar * 0.04,
            y: top,
            w: bar * 0.92,
            h: Math.abs(y(shown) - y(0)),
          },
          c.color(series > 1 ? s : 0),
          Math.min(bar * 0.14, size * 0.35),
        );
        if (values)
          parts.text(
            c.show(value, share),
            {
              x: x - bar * 0.1,
              y: value < 0 ? y(shown) : y(shown) - line,
              w: bar * 1.2,
              h: line,
            },
            valueSize,
          );
      }),
    );
  }
  parts.rect(
    'Axis',
    { x: 0, y: y(0), w: area.w, h: Math.max(1, size * 0.05) },
    layer.style.color,
    0,
    0.3,
  );
  if (!labels) return;
  const names = rows.map((row) => localized(row.label, c.locale));
  const labelSize = fitting(names, cell * 0.96, size);
  names.forEach((name, i) =>
    parts.text(
      name,
      { x: cell * i, y: area.y + area.h - line, w: cell, h: line },
      labelSize,
    ),
  );
}

function lines(
  c: Context,
  {
    cell,
    y,
    valueSize,
  }: { cell: number; y(v: number): number; valueSize: number },
): void {
  const { layer, parts, size, line, grow } = c;
  const { rows } = layer.data;
  const width = Math.max(2, size * 0.14);
  const crowded = (i: number, own: number, at: number) =>
    at + line + width * 1.4 <= y(0) &&
    rows[i].values.some(
      (other) =>
        other !== null && other > own && at - y(other) < line * 2 + width * 2.8,
    );
  // The line runs from the first point to the last at one speed.
  const reach = grow * Math.max(1, rows.length - 1);
  layer.data.columns.forEach((column, s) => {
    const points = rows.flatMap((row, i) => {
      const value = row.values[s];
      return value === null
        ? []
        : [{ i, value, x: cell * (i + 0.5), y: y(value) }];
    });
    const drawn: { x: number; y: number }[] = [];
    points.forEach((point, at) => {
      if (point.i <= reach + 1e-9) drawn.push(point);
      else {
        const last = points[at - 1];
        if (!last || last.i > reach) return;
        const share = (reach - last.i) / (point.i - last.i);
        if (share > 0)
          drawn.push({
            x: last.x + (point.x - last.x) * share,
            y: last.y + (point.y - last.y) * share,
          });
      }
    });
    if (drawn.length > 1) {
      const left = Math.min(...drawn.map((p) => p.x));
      const top = Math.min(...drawn.map((p) => p.y));
      parts.path(
        localized(column.name, c.locale) || 'Line',
        {
          x: left,
          y: top,
          w: Math.max(...drawn.map((p) => p.x)) - left,
          h: Math.max(...drawn.map((p) => p.y)) - top,
        },
        drawn.map((p) => ({ x: p.x - left, y: p.y - top })),
        { stroke: c.color(s), width },
      );
    }
    for (const { i, value, x, y: at } of points) {
      const seen =
        i === 0 ? within(grow * 8, 0, 1) : within((reach - i) * 4 + 1, 0, 1);
      if (grow <= 0 || seen <= 0) continue;
      parts.dot(`${i + 1}`, x, at, width * 2.6 * seen, c.color(s));
      if (layer.showValues !== false && seen >= 1)
        parts.text(
          c.show(value),
          {
            x: x - cell / 2,
            // Below the point when another line runs just above it.
            y: crowded(i, value, at)
              ? at + width * 1.4
              : at - line - width * 1.4,
            w: cell,
            h: line,
          },
          valueSize,
        );
    }
  });
}

function bars(c: Context): void {
  const { layer, parts, size, line } = c;
  const area = belowLegend(c);
  const { rows } = layer.data;
  const { min, max } = scaleOf(layer);
  const names = rows.map((row) => localized(row.label, c.locale));
  const texts = rows.flatMap((row) =>
    row.values.map((value) => (value === null ? '' : c.show(value))),
  );
  const series = layer.data.columns.length;
  const cell = area.h / rows.length;
  const bar = (cell * 0.72) / series;
  const type = Math.min(size, (cell * 0.9) / layer.style.lineHeight);
  const widest = (list: string[]) =>
    Math.max(0, ...list.map((text) => widthOf(text, type)));
  const label =
    layer.showLabels === false
      ? 0
      : Math.min(area.w * 0.36, widest(names) + size * 0.5);
  const valueType = Math.min(type, (bar * 1.1) / layer.style.lineHeight);
  const value =
    layer.showValues === false
      ? 0
      : Math.min(area.w * 0.3, widest(texts) + size * 0.4);
  const start = label + (min < 0 ? value : 0);
  const room = Math.max(1, area.w - start - value);
  const x = (own: number) => start + ((own - min) / (max - min)) * room;
  rows.forEach((row, i) => {
    const y = area.y + cell * i;
    if (label)
      parts.text(
        names[i],
        { x: 0, y, w: label - size * 0.4, h: cell },
        fitting([names[i]], label - size * 0.4, type),
        'left',
      );
    row.values.forEach((own, s) => {
      if (own === null) return;
      const share = c.share(i * series + s, rows.length * series);
      const shown = within(own, min, max) * share;
      const at = y + cell * 0.14 + bar * s;
      const left = Math.min(x(0), x(shown));
      parts.rect(
        `${names[i]} ${s + 1}`,
        {
          x: left,
          y: at + bar * 0.04,
          w: Math.abs(x(shown) - x(0)),
          h: bar * 0.92,
        },
        c.color(series > 1 ? s : 0),
        Math.min(bar * 0.14, size * 0.35),
      );
      if (value)
        parts.text(
          c.show(own, share),
          {
            x: own < 0 ? x(shown) - value : x(shown) + size * 0.3,
            y: at + (bar - line) / 2,
            w: own < 0 ? value : Math.max(1, value - size * 0.3),
            h: line,
          },
          valueType,
          own < 0 ? 'right' : 'left',
        );
    });
  });
}

/** A slice from angle `a` to `b`, in radians, inside a box of `side`. */
export function slicePath(
  side: number,
  a: number,
  b: number,
  hole: number,
): PathSegment[] {
  const r = side / 2;
  const pieces = Math.max(1, Math.ceil((b - a) / (Math.PI / 2) - 1e-9));
  const step = (b - a) / pieces;
  const arc = (radius: number, from: number, by: number): PathSegment[] =>
    Array.from({ length: pieces + 1 }, (_, i) => {
      const angle = from + by * i;
      const k = (4 / 3) * Math.tan(by / 4) * radius;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      return {
        x: r + radius * cos,
        y: r + radius * sin,
        ...(i > 0 ? { inX: k * sin, inY: -k * cos } : {}),
        ...(i < pieces ? { outX: -k * sin, outY: k * cos } : {}),
      };
    });
  const outer = arc(r, a, step);
  const path = hole
    ? [...outer, ...arc(r * hole, b, -step)]
    : [...outer, { x: r, y: r }];
  path[path.length - 1] = { ...path[path.length - 1], close: true };
  return path;
}

function pie(c: Context): void {
  const { layer, parts, size, line, grow } = c;
  const { w, h } = layer;
  const rows = layer.data.rows.map((row) => ({
    name: localized(row.label, c.locale),
    value: Math.max(0, row.values[0] ?? 0),
  }));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const listed = layer.showLabels !== false || layer.showValues !== false;
  const beside = w >= h * 1.25;
  const lines = Math.min(rows.length * line * 1.3, beside ? h : h * 0.45);
  const side = Math.max(
    1,
    listed
      ? beside
        ? Math.min(h, w * 0.6)
        : Math.min(w, h - lines - line * 0.6)
      : Math.min(w, h),
  );
  const x = listed && beside ? 0 : (w - side) / 2;
  const y = listed && !beside ? 0 : (h - side) / 2;
  let turned = -Math.PI / 2;
  const full = Math.PI * 2 * grow;
  rows.forEach((row, i) => {
    const angle = total ? (row.value / total) * full : 0;
    if (angle > 1e-4)
      parts.path(
        row.name || String(i + 1),
        { x, y, w: side, h: side },
        // A whole turn would close on itself.
        slicePath(
          side,
          turned,
          turned + Math.min(angle, Math.PI * 2 - 1e-4),
          layer.chart === 'donut' ? 0.6 : 0,
        ),
        { fill: c.color(i) },
      );
    turned += angle;
  });
  if (!listed) return;
  const box = beside
    ? { x: side + size, y: (h - lines) / 2, w: w - side - size, h: lines }
    : { x: 0, y: h - lines, w, h: lines };
  const row = box.h / rows.length;
  const texts = rows.map((own) =>
    layer.showValues === false ? '' : c.show(own.value),
  );
  const value =
    Math.max(0, ...texts.map((text) => widthOf(text, size))) + size * 0.2;
  const type = Math.min(size, row / layer.style.lineHeight);
  rows.forEach((own, i) => {
    const at = box.y + row * i;
    const mark = type * 0.7;
    parts.rect(
      `${own.name} ●`,
      { x: box.x, y: at + (row - mark) / 2, w: mark, h: mark },
      c.color(i),
      mark * 0.25,
    );
    const room = Math.max(1, box.w - type - (texts[i] ? value : 0));
    if (layer.showLabels !== false)
      parts.text(
        own.name,
        { x: box.x + type * 1.1, y: at, w: room, h: row },
        fitting([own.name], room, type),
        'left',
      );
    if (texts[i])
      parts.text(
        c.show(own.value, grow),
        { x: box.x + box.w - value, y: at, w: value, h: row },
        type,
        'right',
      );
  });
}

function progress(c: Context): void {
  const { layer, parts, size } = c;
  const { rows } = layer.data;
  const max = layer.max ?? 100;
  const cell = layer.h / rows.length;
  const words = layer.showLabels !== false || layer.showValues !== false;
  const type = Math.min(size, (cell * 0.5) / layer.style.lineHeight);
  const text = words ? type * layer.style.lineHeight : 0;
  const gap = rows.length > 1 ? cell * 0.16 : 0;
  // A tall box spreads the bars out. It does not turn them into blobs.
  const bar = Math.max(1, Math.min(cell - gap - text * 1.15, layer.w * 0.12));
  const spare = cell - gap - text * 1.15 - bar;
  rows.forEach((row, i) => {
    const y = cell * i + Math.max(0, spare) / 2;
    const value = row.values[0] ?? 0;
    const share = c.share(i, rows.length);
    const name = localized(row.label, c.locale);
    const box = { x: 0, y, w: layer.w, h: text };
    if (layer.showLabels !== false)
      parts.text(
        name,
        { ...box, w: layer.w * 0.68 },
        fitting([name], layer.w * 0.68, type),
        'left',
      );
    if (layer.showValues !== false)
      parts.text(
        c.show(value, share),
        { ...box, x: layer.w * 0.68, w: layer.w * 0.32 },
        type,
        'right',
      );
    const track = { x: 0, y: y + text * 1.15, w: layer.w, h: bar };
    parts.rect(`${name} ○`, track, layer.style.color, bar / 2, TRACK_OPACITY);
    const filled = within(value / max, 0, 1) * share;
    if (filled > 0)
      parts.rect(
        name || `${i + 1}`,
        // Never thinner than its round end.
        { ...track, w: Math.max(Math.min(bar, layer.w), layer.w * filled) },
        c.color(rows.length > 1 && layer.colors.length > 1 ? i : 0),
        bar / 2,
      );
  });
}

function number(c: Context): void {
  const { layer, parts, size, line, grow } = c;
  const [row] = layer.data.rows;
  const value = row.values[0] ?? 0;
  const from = layer.chart === 'countdown' ? value : (layer.from ?? 0);
  const to = layer.chart === 'countdown' ? 0 : value;
  const name = layer.showLabels === false ? '' : localized(row.label, c.locale);
  const small = size * 0.34;
  const under = name ? small * layer.style.lineHeight * 1.2 : 0;
  const top =
    layer.style.verticalAlign === 'top'
      ? 0
      : layer.style.verticalAlign === 'bottom'
        ? layer.h - line - under
        : (layer.h - line - under) / 2;
  const { align } = layer.style;
  const decimals = Math.max(decimalsOf(from), decimalsOf(to));
  const show = (own: number) =>
    formatValue(own, layer.format, c.locale, decimals);
  parts.text(
    show(from + (to - from) * grow),
    { x: 0, y: top, w: layer.w, h: line },
    // One size for the whole count, so that a number never breaks or jumps.
    // Wide figures are 0.65 of the size.
    fitting([show(from), show(to)], layer.w * 0.88, size),
    align,
  );
  if (name)
    parts.text(
      name,
      { x: 0, y: top + line, w: layer.w, h: under },
      fitting([name], layer.w, small),
      align,
    );
}

function draw(layer: Growing, locale: string): CalqoLayer[] {
  const grow = layer.grow ?? restingGrowth(layer);
  const parts = new Parts(layer);
  const size = layer.style.fontSize;
  const context: Context = {
    layer,
    locale,
    grow,
    parts,
    size,
    line: size * layer.style.lineHeight,
    color: (index) => layer.colors[index % layer.colors.length],
    share: (index, count) =>
      count < 2
        ? grow
        : within(grow * (1 + LAG) - (LAG * index) / (count - 1), 0, 1),
    show: (value, share = 1) =>
      formatValue(value * share, layer.format, locale, decimalsOf(value)),
  };
  switch (layer.chart) {
    case 'column':
    case 'line':
      columns(context);
      break;
    case 'bar':
      bars(context);
      break;
    case 'pie':
    case 'donut':
      pie(context);
      break;
    case 'progress':
      progress(context);
      break;
    default:
      number(context);
  }
  return parts.children;
}

const drawn = new WeakMap<ChartLayer, Map<string, GroupLayer>>();

/** The chart as a group, in one content language. */
export function chartGroup(layer: ChartLayer, locale: string): GroupLayer {
  let known = drawn.get(layer);
  if (!known) drawn.set(layer, (known = new Map()));
  let group = known.get(locale);
  if (!group) {
    // Everything but the content is common to all layers.
    const {
      chart: _chart,
      data: _data,
      format: _format,
      style: _style,
      colors: _colors,
      max: _max,
      from: _from,
      showValues: _values,
      showLabels: _labels,
      showLegend: _legend,
      grow: _grow,
      ...common
    } = layer as Growing;
    group = { ...common, type: 'group', children: draw(layer, locale) };
    known.set(locale, group);
  }
  return group;
}

/** Layers with every chart drawn, for a renderer without charts of its own. */
export function withoutCharts(
  layers: readonly CalqoLayer[],
  locale: string,
): CalqoLayer[] {
  let changed = false;
  const out = layers.map((layer) => {
    if (layer.type === 'chart') {
      changed = true;
      return chartGroup(layer, locale);
    }
    if (layer.type !== 'group') return layer;
    const children = withoutCharts(layer.children, locale);
    if (children === layer.children) return layer;
    changed = true;
    return { ...layer, children };
  });
  return changed ? out : (layers as CalqoLayer[]);
}

export function boardWithoutCharts(
  board: CalqoArtboard,
  locale: string,
): CalqoArtboard {
  const layers = withoutCharts(board.layers, locale);
  return layers === board.layers ? board : { ...board, layers };
}

/** Every text of a chart that has one value per language, with a stable id. */
export function chartTexts(
  layer: ChartLayer,
): { id: string; text: Record<string, string> }[] {
  const { columns, rows } = layer.data;
  return [
    // One column has no legend, so nobody sees its name.
    ...(columns.length > 1
      ? columns.map(({ id, name }) => ({ id, text: name }))
      : []),
    ...(layer.chart === 'counter' || layer.chart === 'countdown'
      ? rows.slice(0, 1)
      : rows
    ).map(({ id, label }) => ({ id, text: label })),
  ];
}

/** The table behind a chart, as a spreadsheet pastes it. */
export function chartTable(layer: ChartLayer, locale: string): string {
  const { columns, rows } = layer.data;
  const clean = (text: string) => text.replace(/[\t\r\n]+/g, ' ');
  const lines = rows.map((row) => [
    clean(localized(row.label, locale)),
    ...row.values.map((value) => (value === null ? '' : String(value))),
  ]);
  if (columns.length > 1)
    lines.unshift([
      '',
      ...columns.map((own) => clean(localized(own.name, locale))),
    ]);
  return lines.map((cells) => cells.join('\t')).join('\n');
}
