import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  GroupLayer,
  ListLayer,
  TextLayer,
} from '@/lib/schema';
import { collectAssetUsage } from '@/editor/assets/missingAssets';
import {
  detectListOverflow,
  detectTextOverflow,
} from '@/editor/i18n-content/translationPipeline';
import { artboardForLocale, measureTextContent } from '@/editor/layout/autoLayout';
import type { TextMetricsProvider } from '@/editor/typography/richText';
import { typographyDiff } from '@/editor/typography/typographyStyles';
import { compileClip } from '@/editor/animation/compiler';
import { evaluateLayer } from '@/editor/animation/evaluator';
import { QR_MODULE_PX, QUIET_ZONE, qrModules, qrProblem } from '@/editor/qr/qr';
import { average, blend, contrastRatio, parseColor, toHex, type Rgba } from './color';
import {
  contains,
  intersection,
  intersects,
  platformForArtboard,
  platformGeometry,
  type Rect,
} from './platforms';

/** Local design checks (1.2, Phase 5). Everything here reads the document
 * and measures text; nothing leaves the device. Each issue points at an
 * artboard and usually a layer, and has a stable id so it can be dismissed
 * and stays dismissed across runs. */

export type PreflightKind =
  | 'textOverflow'
  | 'missingTranslation'
  | 'missingAsset'
  | 'resolution'
  | 'collision'
  | 'contrast'
  | 'brandStyle'
  | 'platformZone'
  | 'platformCrop'
  | 'offCanvas'
  | 'qrColors'
  | 'qrCovered'
  | 'qrSmall'
  | 'readingTime'
  | 'sceneReadingTime'
  | 'loopJump';

export type PreflightSeverity = 'error' | 'warning' | 'info';

export interface PreflightIssue {
  id: string;
  kind: PreflightKind;
  severity: PreflightSeverity;
  /** Errors must be fixed; everything else can be dismissed as intended. */
  dismissible: boolean;
  artboardId: string;
  layerId?: string;
  otherLayerId?: string;
  locale?: string;
  params: Record<string, string | number>;
}

const SEVERITY: Record<PreflightKind, PreflightSeverity> = {
  textOverflow: 'error',
  missingTranslation: 'error',
  missingAsset: 'error',
  resolution: 'warning',
  collision: 'warning',
  contrast: 'warning',
  brandStyle: 'warning',
  platformZone: 'warning',
  platformCrop: 'info',
  offCanvas: 'info',
  qrColors: 'warning',
  qrCovered: 'warning',
  qrSmall: 'warning',
  readingTime: 'warning',
  sceneReadingTime: 'warning',
  loopJump: 'info',
};

export interface PreflightOptions {
  /** Defaults to every content locale. */
  locales?: string[];
  /** Defaults to every artboard. */
  artboardIds?: string[];
  /** Text measurement; defaults to the canvas. */
  metrics?: TextMetricsProvider;
  /** Asset ids whose bytes are known to be missing. */
  missingAssetIds?: ReadonlySet<string>;
}

/** Upscaling beyond this (artboard px per source px) looks soft. */
export const MAX_UPSCALE = 1.25;
/** Words read per second, and the minimum time any text needs. */
const WORDS_PER_SECOND = 3.3;
const MIN_READ_MS = 1000;

export interface Placed {
  layer: CalqoLayer;
  box: Rect;
  /** Paint order: higher draws on top. */
  order: number;
  ancestors: GroupLayer[];
}

export function place(layers: CalqoLayer[]): Placed[] {
  const out: Placed[] = [];
  const visit = (list: CalqoLayer[], ox: number, oy: number, ancestors: GroupLayer[]) => {
    for (const layer of list) {
      if (!layer.visible || layer.opacity <= 0.01) continue;
      const box = { x: ox + layer.x, y: oy + layer.y, w: layer.w, h: layer.h };
      if (layer.type === 'group') visit(layer.children, box.x, box.y, [...ancestors, layer]);
      else out.push({ layer, box, order: out.length, ancestors });
    }
  };
  visit(layers, 0, 0, []);
  return out;
}

export const textOf = (layer: TextLayer | ListLayer, locale: string): string =>
  layer.type === 'text'
    ? (layer.text[locale] ?? '')
    : layer.items.map((item) => item.text[locale] ?? '').join('\n');

function textLocales(layer: TextLayer | ListLayer): Record<string, string> {
  if (layer.type === 'text') return layer.text;
  const out: Record<string, string> = {};
  for (const item of layer.items)
    for (const [locale, value] of Object.entries(item.text))
      out[locale] = out[locale] ? `${out[locale]}\n${value}` : value;
  return out;
}

/** Where the words of a text layer actually sit, in artboard pixels. */
export function inkBox(placed: Placed, locale: string, metrics?: TextMetricsProvider): Rect {
  const { layer, box } = placed;
  if (layer.type !== 'text' || !textOf(layer, locale).trim()) return box;
  try {
    const ctx = { locale, metrics };
    const natural = measureTextContent(layer, ctx, undefined).w;
    const h = Math.min(measureTextContent(layer, ctx, layer.w).h, Math.max(box.h, 1));
    const w = Math.min(natural, layer.w);
    const align = layer.style.align;
    const valign = layer.style.verticalAlign ?? 'top';
    const x = box.x + (align === 'center' ? (box.w - w) / 2 : align === 'right' ? box.w - w : 0);
    const y = box.y + (valign === 'middle' ? (box.h - h) / 2 : valign === 'bottom' ? box.h - h : 0);
    return { x, y, w: Math.max(1, w), h: Math.max(1, h) };
  } catch {
    return box;
  }
}

function backgroundColor(board: CalqoArtboard): Rgba | null {
  const bg = board.background;
  if (bg.type === 'solid') return parseColor(bg.color);
  if ('stops' in bg) {
    const colors = bg.stops.map((stop) => parseColor(stop.color)).filter((c): c is Rgba => Boolean(c));
    return average(colors);
  }
  return null;
}

/** Whether a path or polygon has its fill at a point, by its anchors. Open
 * strokes never do. */
function coversPoint({ layer, box }: Placed, x: number, y: number): boolean {
  if (layer.type !== 'shape' || (layer.shape !== 'path' && !layer.points)) return true;
  const contours: { x: number; y: number }[][] = [];
  if (layer.pathSegments) {
    if (!layer.pathSegments.some((node) => node.close)) return false;
    for (const node of layer.pathSegments) {
      if (node.move || !contours.length) contours.push([]);
      contours[contours.length - 1].push({
        x: box.x + node.x * box.w,
        y: box.y + node.y * box.h,
      });
    }
  } else {
    if (layer.shape !== 'polygon') return false;
    const points = layer.points ?? [];
    contours.push([]);
    for (let i = 0; i + 1 < points.length; i += 2)
      contours[0].push({ x: box.x + points[i], y: box.y + points[i + 1] });
  }
  let inside = false;
  for (const contour of contours)
    contour.forEach((a, i) => {
      const b = contour[(i || contour.length) - 1];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x)
        inside = !inside;
    });
  return inside;
}

/** The colour behind a point, from solid shapes below it, or null when a
 * photo or an unknown fill is in the way. */
export function colorBehind(board: CalqoArtboard, placed: Placed[], target: Placed, box: Rect): Rgba | null {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const below = placed
    .filter((p) => p.order < target.order && p.box.x <= cx && cx <= p.box.x + p.box.w && p.box.y <= cy && cy <= p.box.y + p.box.h)
    .sort((a, b) => b.order - a.order);
  const layers: Rgba[] = [];
  for (const p of below) {
    const layer = p.layer;
    if (layer.type === 'image') return null;
    if (layer.type !== 'shape') continue;
    if (layer.shape === 'line' || layer.shape === 'arrow' || !coversPoint(p, cx, cy)) continue;
    const fill = layer.fill;
    let color: Rgba | null;
    if (fill.type === 'solid') color = parseColor(fill.color);
    else if ('stops' in fill)
      color = average(fill.stops.map((s) => parseColor(s.color)).filter((c): c is Rgba => Boolean(c)));
    else return null;
    if (!color) return null;
    const alpha = color.a * layer.opacity * p.ancestors.reduce((a, g) => a * g.opacity, 1);
    if (alpha <= 0.02) continue;
    layers.push({ ...color, a: alpha });
    if (alpha >= 0.98) break;
  }
  let base = backgroundColor(board);
  if (!base) {
    if (!layers.length || layers[layers.length - 1].a < 0.98) return null;
    base = { r: 255, g: 255, b: 255, a: 1 };
  }
  // Composite from the bottom up.
  return layers.reverse().reduce((acc, color) => blend(color, acc), { ...base, a: 1 });
}

/** What the letters touch: their own highlight box, or a wide outline or
 * sticker edge, over what is behind the layer. */
export function textBacking(layer: TextLayer | ListLayer, behind: Rgba): Rgba {
  let ground = behind;
  const over = (value: string | undefined, opacity = 1) => {
    const color = parseColor(value);
    if (color) ground = blend({ ...color, a: color.a * opacity }, ground);
  };
  const wide = layer.style.fontSize * 0.04;
  if (layer.sticker && layer.sticker.width >= wide) over(layer.sticker.color);
  if (layer.type === 'text') {
    const { highlight, outlines } = layer.textEffects ?? {};
    if (highlight) over(highlight.color, highlight.opacity);
    if (outlines?.[0] && outlines[0].width >= wide) over(outlines[0].color);
  }
  return ground;
}

export function textColor(layer: TextLayer | ListLayer): Rgba | null {
  if (layer.type === 'text') {
    const fill = layer.textEffects?.fill;
    if (fill && fill.type !== 'solid') return null;
    return parseColor(fill?.type === 'solid' ? fill.color : layer.style.color);
  }
  return parseColor(layer.style.color);
}

export function readingMs(text: string): number {
  const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const words = text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(MIN_READ_MS, 500 + ((words + cjk / 2.5) / WORDS_PER_SECOND) * 1000);
}

export function issueId(
  kind: PreflightKind,
  artboardId: string,
  layerId = '',
  otherLayerId = '',
  locale = '',
): string {
  return [kind, artboardId, layerId, otherLayerId, locale].join(':');
}

export function runPreflight(project: CalqoProject, options: PreflightOptions = {}): PreflightIssue[] {
  const locales = options.locales?.length ? options.locales : project.contentLocales;
  const boards = project.artboards.filter(
    (board) => !options.artboardIds || options.artboardIds.includes(board.id),
  );
  const issues: PreflightIssue[] = [];
  const seen = new Set<string>();
  const add = (
    kind: PreflightKind,
    board: CalqoArtboard,
    params: Record<string, string | number>,
    extra: { layerId?: string; otherLayerId?: string; locale?: string } = {},
  ) => {
    const id = issueId(kind, board.id, extra.layerId, extra.otherLayerId, extra.locale);
    if (seen.has(id)) return;
    seen.add(id);
    const severity = SEVERITY[kind];
    issues.push({
      id,
      kind,
      severity,
      dismissible: severity !== 'error',
      artboardId: board.id,
      ...extra,
      params: { artboard: board.name, ...params },
    });
  };
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));

  // Missing assets, by artboard.
  for (const [assetId, refs] of collectAssetUsage(project)) {
    if (assets.has(assetId) && !options.missingAssetIds?.has(assetId)) continue;
    for (const ref of refs) {
      const board = boards.find((b) => b.id === ref.artboardId);
      if (board)
        add('missingAsset', board, { layer: ref.layerName ?? board.name }, { layerId: ref.layerId });
    }
  }

  for (const board of boards) {
    const platform = platformForArtboard(board);
    const geometry = platform && platformGeometry(board, platform);
    const shortSide = Math.min(board.width, board.height);
    const collisions = new Map<string, { a: Placed; b: Placed; locales: string[] }>();

    for (const locale of locales) {
      const resolved = artboardForLocale(board, locale, options.metrics);
      const placed = place(resolved.layers);
      const textual = placed.filter(
        (p): p is Placed & { layer: TextLayer | ListLayer } =>
          p.layer.type === 'text' || p.layer.type === 'list',
      );
      const ink = new Map(textual.map((p) => [p.layer.id, inkBox(p, locale, options.metrics)]));

      // Offset copies of the same lettering act as a shadow or outline.
      const shadows = new Set<Placed>(textual.filter(({ layer, order, box }) =>
        layer.type === 'text' && textual.some((front) =>
          front.order > order && front.layer.type === 'text' &&
          front.layer.style.fontSize === layer.style.fontSize &&
          front.layer.style.align === layer.style.align &&
          textOf(front.layer, locale) === textOf(layer, locale) &&
          Math.abs(front.box.w - box.w) <= 2 &&
          Math.hypot(front.box.x - box.x, front.box.y - box.y) <= layer.style.fontSize * 0.2,
        ),
      ));

      for (const p of textual) {
        const layer = p.layer;
        const name = { layer: layer.name, locale };
        // Text that does not fit its box.
        const overflow =
          layer.type === 'text' ? detectTextOverflow(layer, locale) : detectListOverflow(layer, locale);
        if (overflow?.hasOverflow) add('textOverflow', board, name, { layerId: layer.id, locale });

        // Missing translations.
        const values = textLocales(layer);
        const hasSource = Object.values(values).some((v) => v.trim());
        if (hasSource && !(values[locale] ?? '').trim())
          add('missingTranslation', board, name, { layerId: layer.id, locale });

        const box = ink.get(layer.id)!;
        if (!textOf(layer, locale).trim()) continue;
        // Contrast against what is behind the words.
        const fg = shadows.has(p) ? null : textColor(layer);
        const behind = fg && colorBehind(board, placed, p, box);
        const bg = behind && textBacking(layer, behind);
        if (fg && bg) {
          const opacity = layer.opacity * p.ancestors.reduce((a, g) => a * g.opacity, 1);
          const ratio = contrastRatio(blend({ ...fg, a: fg.a * opacity }, bg), bg);
          const large = layer.style.fontSize >= shortSide * 0.045;
          if (ratio < (large ? 3 : 4.5))
            add(
              'contrast',
              board,
              {
                layer: layer.name,
                ratio: ratio.toFixed(1),
                needed: large ? 3 : 4.5,
                color: toHex(fg),
                background: toHex(bg),
              },
              { layerId: layer.id },
            );
        }
        // Platform interface and crops.
        if (geometry) {
          for (const zone of geometry.zones)
            if (intersects(box, zone, 2))
              add('platformZone', board, { layer: layer.name, zone: zone.key, platform: platform!.id }, { layerId: layer.id, otherLayerId: zone.key });
          if (geometry.crop && !contains(geometry.crop, box, 2))
            add('platformCrop', board, { layer: layer.name, crop: platform!.cropKey ?? 'feed' }, { layerId: layer.id });
        }
      }

      // The words of a chart: names in every language, and readable colors.
      for (const p of placed) {
        const chart = p.layer;
        if (chart.type !== 'chart') continue;
        const named = [...chart.data.columns, ...chart.data.rows].map((part) =>
          'name' in part ? part.name : part.label,
        );
        if (
          named.some(
            (values) =>
              Object.values(values).some((v) => v.trim()) &&
              !(values[locale] ?? '').trim(),
          )
        )
          add('missingTranslation', board, { layer: chart.name, locale }, { layerId: chart.id, locale });
        const fg = parseColor(chart.style.color);
        const bg = fg && colorBehind(board, placed, p, p.box);
        if (!fg || !bg) continue;
        const opacity = chart.opacity * p.ancestors.reduce((a, g) => a * g.opacity, 1);
        const ratio = contrastRatio(blend({ ...fg, a: fg.a * opacity }, bg), bg);
        const needed = chart.style.fontSize >= shortSide * 0.045 ? 3 : 4.5;
        if (ratio < needed)
          add(
            'contrast',
            board,
            { layer: chart.name, ratio: ratio.toFixed(1), needed, color: toHex(fg), background: toHex(bg) },
            { layerId: chart.id },
          );
      }

      // Possible collisions: words overlapping something that is not their
      // own backdrop.
      for (const p of textual) {
        const box = ink.get(p.layer.id)!;
        if (shadows.has(p) || !textOf(p.layer, locale).trim()) continue;
        for (const q of placed) {
          if (q === p) continue;
          const other = q.layer;
          const otherText = other.type === 'text' || other.type === 'list';
          if (otherText && (q.order < p.order || shadows.has(q) || !textOf(other, locale).trim())) continue;
          // A vector's frame can include mostly empty space. Only use
          // solid primitives and photos painted over the words.
          if (!otherText && (q.order < p.order ||
            (other.type !== 'image' && !(other.type === 'shape' &&
              (other.shape === 'rect' || other.shape === 'ellipse'))))) continue;
          const otherBox = otherText ? (ink.get(other.id) ?? q.box) : q.box;
          const area = intersection(box, otherBox);
          if (area <= 4) continue;
          // Line boxes include leading. Ignore shallow edge intersections.
          if (area < Math.min(box.w * box.h, otherBox.w * otherBox.h) * 0.12) continue;
          if (!otherText && area < box.w * box.h * 0.1) continue;
          const [a, b] = [p, q].sort((x, y) => x.layer.id.localeCompare(y.layer.id));
          const key = `${a.layer.id}|${b.layer.id}`;
          const entry = collisions.get(key) ?? { a, b, locales: [] };
          if (!entry.locales.includes(locale)) entry.locales.push(locale);
          collisions.set(key, entry);
        }
      }
    }
    for (const { a, b, locales: where } of collisions.values()) {
      const everywhere = where.length === locales.length;
      for (const locale of everywhere ? [undefined] : where)
        add(
          'collision',
          board,
          { layer: a.layer.name, other: b.layer.name, ...(locale ? { locale } : {}) },
          { layerId: a.layer.id, otherLayerId: b.layer.id, locale },
        );
    }

    // Per-layer checks that do not depend on the locale.
    const placed = place(board.layers);
    for (const p of placed) {
      const layer = p.layer;
      if (layer.type === 'image') {
        const asset = assets.get(layer.assetId);
        if (asset?.width && asset.height) {
          const sw = layer.crop?.w ?? asset.width;
          const sh = layer.crop?.h ?? asset.height;
          const fx = layer.w / sw;
          const fy = layer.h / sh;
          const scale =
            layer.crop || layer.fit === 'stretch'
              ? Math.max(fx, fy)
              : layer.fit === 'contain'
                ? Math.min(fx, fy)
                : Math.max(fx, fy);
          if (scale > MAX_UPSCALE)
            add(
              'resolution',
              board,
              {
                layer: layer.name,
                scale: scale.toFixed(1),
                source: `${Math.round(sw)}×${Math.round(sh)}`,
                needed: `${Math.ceil(sw * scale)}×${Math.ceil(sh * scale)}`,
              },
              { layerId: layer.id },
            );
        }
      }
      if (layer.type === 'svg' && layer.qr) {
        const ids = { layerId: layer.id };
        const name = { layer: layer.name };
        const problem = qrProblem(layer.qr);
        if (problem === 'contrast' || problem === 'inverted')
          add('qrColors', board, name, ids);
        const modules = qrModules(layer.qr)?.length;
        const side = Math.min(p.box.w, p.box.h);
        if (modules && side / (modules + 2 * QUIET_ZONE) < QR_MODULE_PX)
          add(
            'qrSmall',
            board,
            { ...name, needed: Math.ceil(QR_MODULE_PX * (modules + 2 * QUIET_ZONE)) },
            ids,
          );
        const cover = placed.find(
          (q) =>
            q.order > p.order &&
            intersection(
              q.layer.type === 'text' ? inkBox(q, locales[0], options.metrics) : q.box,
              p.box,
            ) > 4,
        );
        if (cover) add('qrCovered', board, { ...name, other: cover.layer.name }, ids);
      }
      if (layer.type === 'text' && layer.typographyStyleId) {
        const style = project.typographyStyles?.find((s) => s.id === layer.typographyStyleId);
        const diff = style ? typographyDiff(layer.style, style.style) : [];
        if (style && diff.length)
          add('brandStyle', board, { layer: layer.name, style: style.name, keys: diff.join(', ') }, { layerId: layer.id });
      }
    }
    for (const layer of board.layers) {
      if (!layer.visible) continue;
      const out =
        layer.x < -0.5 ||
        layer.y < -0.5 ||
        layer.x + layer.w > board.width + 0.5 ||
        layer.y + layer.h > board.height + 0.5;
      if (out && (layer.type === 'text' || layer.type === 'list' || layer.type === 'chart' || layer.type === 'group'))
        add('offCanvas', board, { layer: layer.name }, { layerId: layer.id });
    }

    timingChecks(project, board, locales, add);
  }
  const rank = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Reading time and loop boundaries for animated artboards. */
function timingChecks(
  project: CalqoProject,
  board: CalqoArtboard,
  locales: string[],
  add: (
    kind: PreflightKind,
    board: CalqoArtboard,
    params: Record<string, string | number>,
    extra?: { layerId?: string; locale?: string },
  ) => void,
) {
  const animated = (layers: CalqoLayer[]): boolean =>
    layers.some((l) => l.animation || (l.type === 'group' && animated(l.children)));
  if (!board.timing && !animated(board.layers)) return;
  const duration = board.timing?.duration ?? 5000;
  let clip;
  try {
    clip = compileClip({ projectId: project.id, artboard: board, locale: locales[0], fps: 30 }).clip;
  } catch {
    return;
  }
  const step = 50;
  const chains: { layer: CalqoLayer; chain: CalqoLayer[] }[] = [];
  const walk = (layers: CalqoLayer[], ancestors: CalqoLayer[]) => {
    for (const layer of layers) {
      if (!layer.visible) continue;
      chains.push({ layer, chain: [...ancestors, layer] });
      if (layer.type === 'group') walk(layer.children, [...ancestors, layer]);
    }
  };
  walk(board.layers, []);
  const state = (chain: CalqoLayer[], t: number) => {
    let opacity = 1;
    let reveal = 1;
    let dx = 0;
    let dy = 0;
    for (const layer of chain) {
      const o = evaluateLayer(clip, layer.id, t);
      opacity *= o.opacity;
      reveal = Math.min(reveal, o.wipeProgress);
      dx += o.dx;
      dy += o.dy;
    }
    return { opacity, reveal, dx, dy };
  };

  let totalRead = 0;
  for (const { layer, chain } of chains) {
    if (layer.type !== 'text' && layer.type !== 'list') {
      if (layer.animation) loopCheck(layer, chain);
      continue;
    }
    const longest = Math.max(...locales.map((locale) => readingMs(textOf(layer, locale))));
    totalRead += longest;
    if (chain.some((l) => l.animation)) {
      let readable = 0;
      for (let t = 0; t <= duration; t += step) {
        const s = state(chain, t);
        if (s.opacity >= 0.9 && s.reveal >= 0.99) readable += step;
      }
      if (readable < longest)
        add(
          'readingTime',
          board,
          {
            layer: layer.name,
            seconds: (readable / 1000).toFixed(1),
            needed: (longest / 1000).toFixed(1),
          },
          { layerId: layer.id },
        );
      if (layer.animation) loopCheck(layer, chain);
    }
  }
  if (board.timing && totalRead > duration)
    add('sceneReadingTime', board, {
      seconds: (duration / 1000).toFixed(1),
      needed: (totalRead / 1000).toFixed(1),
    });

  function loopCheck(layer: CalqoLayer, chain: CalqoLayer[]) {
    const start = state(chain, 0);
    const end = state(chain, Math.max(0, duration - 1));
    const jump =
      Math.abs(start.opacity - end.opacity) > 0.5 ||
      Math.abs(start.reveal - end.reveal) > 0.5 ||
      Math.hypot(start.dx - end.dx, start.dy - end.dy) > 8;
    if (jump) add('loopJump', board, { layer: layer.name }, { layerId: layer.id });
  }
}

/** Issues still open after dismissals. */
export function openIssues(project: CalqoProject, issues: PreflightIssue[]): PreflightIssue[] {
  const dismissed = new Set(project.preflight?.dismissed ?? []);
  return issues.filter((issue) => !issue.dismissible || !dismissed.has(issue.id));
}
