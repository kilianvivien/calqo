import type { BlendMode, Layer, LayerEffectsInfo, Psd } from 'ag-psd';
import type { CalqoArtboard, CalqoLayer, TextLayer } from '@/lib/schema';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { artboardForLocale } from '@/editor/layout/autoLayout';
import {
  effectPadding,
  isolatedGroup,
  layerStack,
} from '@/editor/canvas/layerEffects';
import { UNLINED_HALO } from '@/editor/canvas/stickerOutline';
import { resolveMasks } from '@/editor/canvas/layerMask';
import { exportArtboardCanvas, loadMask } from '@/editor/export/rasterExport';
import { resolveLocaleValue } from '@/editor/i18n-content/translationPipeline';
import { contours, pathData } from '@/editor/paths/geometry';
import { combinePaths } from '@/editor/paths/combine';
import { operate } from '@/editor/paths/operations';
import { assetStorage } from '@/lib/adapters';
import { srgbProfile } from './icc';
import {
  apply,
  colorParts,
  DesignReadError,
  IDENTITY,
  multiply,
  normalColor,
  transformPath,
  type Box,
  type DesignNote,
  type Matrix,
} from './model';
import { encodePsd } from './psdCodec';
import { canvasOf, cropToInk } from './raster';
import { middleShift } from './textMetrics';

/**
 * Writes one artboard as a Photoshop file. Every layer keeps its pixels, so the
 * file looks right in any reader. Shapes, masks and styles are added as
 * Photoshop's own where both apps have the same thing.
 */

type Rgb = { r: number; g: number; b: number };
interface Paint {
  color: Rgb;
  alpha: number;
}
function paintOf(color: string | undefined): Paint | null {
  const parts = color && colorParts(normalColor(color) ?? '');
  if (!parts) return null;
  const [r, g, b, alpha] = parts;
  return { color: { r, g, b }, alpha };
}

const px = (value: number) => ({ units: 'Pixels' as const, value });
const toTurn = (m: Matrix) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;
const matrixOf = (layer: Pick<CalqoLayer, 'x' | 'y' | 'rotation'>): Matrix => {
  const angle = (layer.rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [cos, sin, -sin, cos, layer.x, layer.y];
};

function coverOf(m: Matrix, w: number, h: number, pad: number): Box {
  const points = [
    apply(m, -pad, -pad),
    apply(m, w + pad, -pad),
    apply(m, -pad, h + pad),
    apply(m, w + pad, h + pad),
  ];
  const x = Math.floor(Math.min(...points.map((p) => p.x)));
  const y = Math.floor(Math.min(...points.map((p) => p.y)));
  return {
    x,
    y,
    w: Math.max(1, Math.ceil(Math.max(...points.map((p) => p.x))) - x),
    h: Math.max(1, Math.ceil(Math.max(...points.map((p) => p.y))) - y),
  };
}

/** How far a layer can paint outside its box. */
function reachOf(layer: CalqoLayer): number {
  let reach = effectPadding(layerStack(layer)) + 2 * (layer.effects?.blur ?? 0);
  if (layer.sticker)
    reach +=
      layer.sticker.width +
      (layer.sticker.shadow
        ? layer.sticker.shadow.blur +
          Math.max(
            Math.abs(layer.sticker.shadow.offsetX),
            Math.abs(layer.sticker.shadow.offsetY),
          )
        : 0);
  // Sharp corners and arrowheads reach past half the line's width.
  if (layer.type === 'shape') {
    reach += (layer.stroke?.width ?? 0) * 3;
    const { arrow } = layer;
    if (arrow) reach += Math.max(arrow.pointerLength, arrow.pointerWidth);
    const shadow = layer.effects?.shadow;
    if (shadow)
      reach +=
        shadow.blur +
        Math.max(Math.abs(shadow.offsetX), Math.abs(shadow.offsetY));
  }
  if (layer.type === 'text' || layer.type === 'list')
    reach +=
      layer.style.fontSize +
      (layer.style.stroke?.width ?? 0) +
      (layer.style.shadow
        ? layer.style.shadow.blur +
          Math.max(
            Math.abs(layer.style.shadow.offsetX),
            Math.abs(layer.style.shadow.offsetY),
          )
        : 0);
  if (layer.type === 'group')
    reach += Math.max(
      0,
      ...layer.children.map((child) => {
        const box = coverOf(
          matrixOf(child),
          child.w,
          child.h,
          child.visible ? reachOf(child) : 0,
        );
        return Math.max(
          -box.x,
          -box.y,
          box.x + box.w - layer.w,
          box.y + box.h - layer.h,
        );
      }),
    );
  return Math.ceil(reach) + 2;
}

/** A group that is drawn on its own and then faded, masked or blended. */
const drawnAlone = (layer: CalqoLayer) =>
  isolatedGroup(layer) || (!!layer.layerMask && !layer.layerMask.disabled);

/** Where the layers that a group fades one by one are painted. */
function painted(layers: CalqoLayer[], above: Matrix): Box[] {
  return layers.flatMap((layer) => {
    if (!layer.visible) return [];
    const m = multiply(above, matrixOf(layer));
    return layer.type === 'group' && !drawnAlone(layer)
      ? painted(layer.children, m)
      : [coverOf(m, layer.w, layer.h, reachOf(layer))];
  });
}
const overlap = (boxes: Box[]) =>
  boxes.length > 300 ||
  boxes.some((a, i) =>
    boxes
      .slice(i + 1)
      .some(
        (b) =>
          a.x < b.x + b.w &&
          b.x < a.x + a.w &&
          a.y < b.y + b.h &&
          b.y < a.y + a.h,
      ),
  );

/** Effects as Photoshop layer styles. Null when it cannot stack them so. */
function stylesOf(layer: CalqoLayer): LayerEffectsInfo | null | undefined {
  const { effects, sticker } = layer;
  if (effects?.blur) return null;
  const stack = layerStack(layer);
  const shadow = effects?.shadow;
  const out: LayerEffectsInfo = {};
  const base = { present: true, showInDialog: true, enabled: true };
  const single = new Set<string>();
  const dropped = [...stack];
  // Plain shapes and artwork draw this one themselves.
  if (shadow && (layer.type === 'shape' || layer.type === 'svg') && !sticker) {
    const paint = paintOf(shadow.color);
    if (!paint) return null;
    dropped.push({
      type: 'dropShadow',
      color: normalColor(shadow.color)!.slice(0, 7),
      opacity: (shadow.opacity ?? 1) * paint.alpha,
      blur: shadow.blur,
      offsetX: shadow.offsetX,
      offsetY: shadow.offsetY,
    });
  }
  for (const fx of dropped) {
    const paint = paintOf(fx.color);
    if (!paint) return null;
    const { color } = paint;
    const shared = { ...base, color, opacity: fx.opacity };
    switch (fx.type) {
      case 'dropShadow':
      case 'innerShadow': {
        const angle = (Math.atan2(fx.offsetY, -fx.offsetX) * 180) / Math.PI;
        (out[fx.type] ??= []).push({
          ...shared,
          size: px(fx.blur),
          angle: Math.round(angle * 1000) / 1000,
          distance: px(Math.hypot(fx.offsetX, fx.offsetY)),
          choke: px(0),
          blendMode: 'normal',
          useGlobalLight: false,
          antialiased: false,
          ...(fx.type === 'dropShadow' ? { layerConceals: true } : {}),
        });
        break;
      }
      case 'outerGlow':
      case 'innerGlow':
        if (single.has(fx.type)) return null;
        single.add(fx.type);
        out[fx.type] = {
          ...shared,
          size: px(fx.blur),
          choke: px(0),
          blendMode: 'normal',
          technique: 'softer',
          range: 0.5,
          noise: 0,
          jitter: 0,
          ...(fx.type === 'innerGlow' ? { source: 'edge' as const } : {}),
        };
        break;
      case 'colorOverlay':
        (out.solidFill ??= []).push({ ...shared, blendMode: 'normal' });
        break;
      case 'gradientOverlay': {
        const end = paintOf(fx.endColor);
        if (!end) return null;
        (out.gradientOverlay ??= []).push({
          ...base,
          opacity: fx.opacity,
          blendMode: 'normal',
          align: true,
          scale: 1,
          dither: false,
          reverse: false,
          type: 'linear',
          offset: { x: 0, y: 0 },
          angle: turn(-fx.angle),
          gradient: gradientOf([
            { offset: 0, paint: paint },
            { offset: 1, paint: end },
          ]),
        });
        break;
      }
      default:
        return null;
    }
  }
  if (sticker) {
    const paint = paintOf(sticker.color);
    const own = layer.type === 'text' ? layer.style.stroke : undefined;
    const line = layer.type === 'shape' ? layer.stroke : own;
    if (
      !paint ||
      sticker.shadow ||
      line?.width ||
      (layer.type !== 'text' && layer.type !== 'shape')
    )
      return null;
    out.stroke = [
      {
        ...base,
        size: px(sticker.width + (layer.type === 'shape' ? UNLINED_HALO : 0)),
        position: 'outside',
        fillType: 'color',
        blendMode: 'normal',
        opacity: paint.alpha,
        color: paint.color,
      },
    ];
  }
  return Object.keys(out).length ? out : undefined;
}
const turn = (angle: number) => {
  const value = ((angle % 360) + 360) % 360;
  return value > 180 ? value - 360 : value;
};
const gradientOf = (stops: { offset: number; paint: Paint }[]) => ({
  name: 'Calqo',
  type: 'solid' as const,
  smoothness: 1,
  colorStops: stops.map(({ offset, paint }) => ({
    color: paint.color,
    location: offset,
    midpoint: 0.5,
  })),
  opacityStops: stops.map(({ offset, paint }) => ({
    opacity: paint.alpha,
    location: offset,
    midpoint: 0.5,
  })),
});

/** A shape as a Photoshop shape layer. Null when only pixels can show it. */
async function shapeOf(
  layer: Extract<CalqoLayer, { type: 'shape' }>,
  above: Matrix,
  locale: string,
): Promise<Pick<Layer, 'vectorFill' | 'vectorMask' | 'vectorStroke'> | null> {
  if (
    !['rect', 'ellipse', 'polygon', 'path'].includes(layer.shape) ||
    layer.stroke?.look ||
    layer.sticker?.shadow
  )
    return null;
  const { nodes, fill, stroke, fillRule } = await operate(
    [layer],
    'convert',
    locale,
  );
  let path = transformPath(nodes, above);
  // Photoshop decides per outline what it adds or cuts, so untangle first.
  if (fillRule !== 'evenodd' && contours(path).length > 1)
    path = combinePaths({
      action: 'unite',
      parts: [
        { d: pathData(path), fillRule: 'nonzero' },
        { d: pathData(path), fillRule: 'nonzero' },
      ],
    });
  const outlines = contours(path).filter((nodes) => nodes.length > 1);
  if (!outlines.length || outlines.some((nodes) => !nodes.at(-1)!.close))
    return null;
  let vectorFill: Layer['vectorFill'];
  if (fill.type === 'solid') {
    const paint = paintOf(fill.color);
    if (!paint || (paint.alpha < 1 && !(paint.alpha === 0 && stroke)))
      return null;
    vectorFill = { type: 'color', color: paint.color };
  } else if (fill.type === 'linear') {
    const stops = fill.stops.map(({ offset, color }) => ({
      offset,
      paint: paintOf(color)!,
    }));
    if (stops.some(({ paint }) => !paint) || toTurn(above) || layer.rotation)
      return null;
    // Photoshop ends the line where it leaves the box. Calqo goes to the corners.
    const angle = (fill.angle * Math.PI) / 180;
    const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
    const own = (cos * layer.w + sin * layer.h) / 2;
    const theirs = Math.min(
      layer.w / 2 / Math.max(1e-6, cos),
      layer.h / 2 / Math.max(1e-6, sin),
    );
    const scale = own / theirs;
    if (scale > 1.5 || scale < 0.1) return null;
    vectorFill = {
      ...gradientOf(stops),
      style: 'linear',
      scale,
      angle: turn(-fill.angle),
      dither: false,
      reverse: false,
      align: true,
      offset: { x: 0, y: 0 },
    };
  } else return null;
  const line = stroke?.width ? paintOf(stroke.color) : null;
  if (stroke?.width && !line) return null;
  const empty = fill.type === 'solid' && paintOf(fill.color)!.alpha === 0;
  const dash =
    stroke?.style === 'dashed' || stroke?.style === 'dotted' || stroke?.dash;
  if (dash) return null;
  return {
    vectorFill,
    vectorMask: {
      invert: false,
      notLink: false,
      disable: false,
      paths: outlines.map((outline, i) => ({
        open: false,
        operation: i ? ('exclude' as const) : ('combine' as const),
        fillRule: 'even-odd' as const,
        knots: outline.map((n) => ({
          linked: !!n.smooth,
          points: [
            n.x + (n.inX ?? 0),
            n.y + (n.inY ?? 0),
            n.x,
            n.y,
            n.x + (n.outX ?? 0),
            n.y + (n.outY ?? 0),
          ],
        })),
      })),
    },
    ...(line || empty
      ? {
          vectorStroke: {
            strokeEnabled: !!line,
            fillEnabled: !empty,
            lineWidth: px(stroke?.width ?? 0),
            lineDashOffset: px(0),
            lineDashSet: [],
            miterLimit: 100,
            lineCapType: stroke?.cap ?? 'butt',
            lineJoinType: stroke?.join ?? 'miter',
            lineAlignment: 'center' as const,
            scaleLock: false,
            strokeAdjust: false,
            blendMode: 'normal' as const,
            opacity: line?.alpha ?? 1,
            content: {
              type: 'color' as const,
              color: line?.color ?? { r: 0, g: 0, b: 0 },
            },
            resolution: 72,
          },
        }
      : {}),
  };
}

const WEIGHTS: Record<number, string> = {
  100: 'Thin',
  200: 'ExtraLight',
  300: 'Light',
  400: 'Regular',
  500: 'Medium',
  600: 'SemiBold',
  700: 'Bold',
  800: 'ExtraBold',
  900: 'Black',
};
/** The name most fonts give themselves. Photoshop looks fonts up by it. */
function postScriptName(family: string, weight: number, italic: boolean) {
  const style = WEIGHTS[Math.round(weight / 100) * 100] ?? 'Regular';
  return `${family.replace(/\s/g, '')}-${italic ? `${style === 'Regular' ? '' : style}Italic` : style}`;
}
/** Text that Photoshop can edit. Null when it would lose its look. */
function textOf(
  layer: TextLayer,
  above: Matrix,
  locale: string,
): Layer['text'] | null {
  const { style } = layer;
  const value = resolveLocaleValue(layer.text, locale);
  if (
    !value.trim() ||
    layer.textEffects ||
    layer.sticker?.shadow ||
    style.stroke?.width ||
    style.shadow ||
    style.paragraphSpacing ||
    style.kerningPairs?.length ||
    style.textWrap === 'balance' ||
    style.opticalAlign ||
    (style.verticalAlign && style.verticalAlign !== 'top') ||
    toTurn(above) % 360
  )
    return null;
  const look = (
    own: typeof style,
    size = own.fontSize,
  ): NonNullable<NonNullable<Layer['text']>['style']> | null => {
    const paint = paintOf(own.color);
    if (!paint || paint.alpha < 1) return null;
    return {
      font: {
        name: postScriptName(
          own.fontFamily,
          Number(own.fontWeight) || 400,
          own.fontStyle === 'italic',
        ),
      },
      fontSize: size,
      autoLeading: false,
      leading: own.fontSize * own.lineHeight,
      tracking: Math.round((own.letterSpacing / size) * 1000),
      underline: own.textDecoration === 'underline',
      fillColor: paint.color,
    };
  };
  const base = look(style);
  if (!base) return null;
  const runs = layer.runs?.[locale] ?? [];
  const cuts = [
    ...new Set([0, value.length, ...runs.flatMap((r) => [r.start, r.end])]),
  ]
    .filter((at) => at >= 0 && at <= value.length)
    .sort((a, b) => a - b);
  const styleRuns = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const own = { ...style };
    for (const run of runs)
      if (run.start <= cuts[i] && run.end > cuts[i])
        for (const [key, set] of Object.entries(run))
          if (key !== 'start' && key !== 'end' && set !== undefined)
            Object.assign(own, { [key]: set });
    const next = look(own);
    if (!next) return null;
    styleRuns.push({ length: cuts[i + 1] - cuts[i], style: next });
  }
  const m = multiply(above, matrixOf(layer));
  const lineHeight = style.fontSize * style.lineHeight;
  // The first line's tall letters touch the top of Photoshop's frame.
  const face = {
    family: style.fontFamily,
    size: style.fontSize,
    weight: Number(style.fontWeight) || 400,
    italic: style.fontStyle === 'italic',
  };
  const top = lineHeight / 2 + middleShift(face) - style.fontSize * 0.73;
  const at = apply(m, 0, top);
  return {
    text: value,
    transform: [m[0], m[1], m[2], m[3], at.x, at.y],
    antiAlias: 'smooth',
    orientation: 'horizontal',
    shapeType: 'box',
    boxBounds: [0, 0, layer.w, Math.max(layer.h, lineHeight)],
    style: base,
    styleRuns,
    paragraphStyle: {
      justification:
        style.align === 'justify' ? 'justify-left' : (style.align ?? 'left'),
    },
  };
}

export interface PsdOptions {
  locale: string;
  /** Write text as text. Off until a person has checked it in Photoshop. */
  liveText: boolean;
  signal: AbortSignal;
  note(layer: CalqoLayer, note: DesignNote): void;
  /** Every layer that is written, in order. */
  visit(layer: CalqoLayer): void;
}

export async function boardPsd(
  source: CalqoArtboard,
  { locale, liveText, signal, note, visit }: PsdOptions,
): Promise<Blob> {
  const board = artboardForLocale(source, locale);
  const { width, height } = board;
  const buffers: ArrayBuffer[] = [];
  let total = 0;
  const read = (canvas: HTMLCanvasElement) => {
    const { width: w, height: h } = canvas;
    total += w * h;
    if (total > LIMITS.totalPixels) throw new DesignReadError('tooLarge');
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, w, h);
    canvas.width = canvas.height = 0;
    buffers.push(data.buffer as ArrayBuffer);
    return { data, width: w, height: h };
  };

  /** One layer drawn alone, wherever it sits, also past the board's edge. */
  const draw = async (layer: CalqoLayer, above: Matrix) => {
    const m = multiply(above, matrixOf(layer));
    const box = coverOf(m, layer.w, layer.h, reachOf(layer));
    if (box.w * box.h > LIMITS.imagePixels)
      throw new DesignReadError('tooLarge');
    const canvas = await exportArtboardCanvas({
      artboard: {
        ...board,
        width: box.w,
        height: box.h,
        layers: [
          {
            ...layer,
            x: m[4] - box.x,
            y: m[5] - box.y,
            rotation: toTurn(m),
            opacity: 1,
            visible: true,
            blendMode: undefined,
            layerMask: undefined,
          },
        ],
      },
      locale,
      transparent: true,
    });
    const found = cropToInk(canvas);
    if (!found) return null;
    return {
      left: box.x + found.box.x,
      top: box.y + found.box.y,
      right: box.x + found.box.x + found.box.w,
      bottom: box.y + found.box.y + found.box.h,
      imageData: read(found.canvas),
    };
  };

  const maskOf = async (
    layer: CalqoLayer,
    above: Matrix,
  ): Promise<Layer['mask']> => {
    const mask = await loadMask(layer, locale);
    if (!mask) return undefined;
    const m = multiply(above, matrixOf(layer));
    const box = coverOf(m, layer.w, layer.h, 0);
    const canvas = canvasOf(box.w, box.h);
    const context = canvas.getContext('2d')!;
    context.setTransform(m[0], m[1], m[2], m[3], m[4] - box.x, m[5] - box.y);
    context.drawImage(mask, 0, 0);
    const imageData = read(canvas);
    const { data } = imageData;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = data[i + 1] = data[i + 2] = data[i + 3];
      data[i + 3] = 255;
    }
    return {
      left: box.x,
      top: box.y,
      right: box.x + box.w,
      bottom: box.y + box.h,
      defaultColor: 0,
      imageData,
    };
  };

  const convert = async (
    layers: CalqoLayer[],
    above: Matrix,
    fade = 1,
  ): Promise<Layer[]> => {
    const hidden = new Set(layers.filter((l) => !l.visible).map((l) => l.id));
    const out: Layer[] = [];
    // Hidden layers keep their masks too, but a layer that only masks hidden
    // ones shows itself.
    const byId = (list: CalqoLayer[]) => new Map(list.map((l) => [l.id, l]));
    const all = byId(
      resolveMasks(
        layers.map((l) => (l.visible ? l : { ...l, visible: true })),
      ),
    );
    const shown = byId(resolveMasks(layers));
    for (const { id, visible } of layers) {
      const layer = all.get(id) ?? (visible ? shown.get(id) : undefined);
      if (!layer) continue;
      signal.throwIfAborted();
      visit(layer);
      const blendMode = (layer.blendMode ?? 'normal').replace(
        '-',
        ' ',
      ) as BlendMode;
      const shared: Layer = {
        name: layer.name,
        opacity: layer.opacity * fade,
        hidden: hidden.has(layer.id),
        blendMode,
      };
      const mask =
        layer.layerMask && !layer.layerMask.disabled
          ? await maskOf(layer, above)
          : undefined;
      if (mask) shared.mask = mask;
      const effects = stylesOf(layer);

      if (layer.type === 'group' && effects !== null && !layer.sticker) {
        const m = multiply(above, matrixOf(layer));
        const alone = drawnAlone(layer);
        // Photoshop fades groups as a whole. Calqo can let the layers inside
        // shine through each other, which needs the opacity on each.
        const each =
          !alone && layer.opacity < 1 && overlap(painted(layer.children, m));
        const children = await convert(
          layer.children,
          m,
          each ? layer.opacity * fade : 1,
        );
        out.push({
          ...shared,
          ...(effects ? { effects } : {}),
          ...(each ? { opacity: 1 } : {}),
          blendMode: alone ? blendMode : 'pass through',
          opened: true,
          children,
        });
        continue;
      }
      // Styles that Photoshop lacks are drawn into the pixels instead.
      const plain =
        effects === null
          ? layer
          : { ...layer, effects: undefined, sticker: undefined };
      const pixels = await draw(plain, above);
      if (!pixels) continue;
      const result: Layer = { ...shared, ...pixels };
      if (effects) result.effects = effects;
      let live = layer.type === 'image' || layer.type === 'svg';
      if (layer.type === 'shape' && effects !== null) {
        const shape = await shapeOf(layer, above, locale);
        if (shape) Object.assign(result, shape);
        live = !!shape;
      }
      if (layer.type === 'text' && effects !== null && liveText) {
        const text = textOf(layer, above, locale);
        if (text) result.text = text;
        live = !!text;
        if (text)
          note(layer, {
            code: 'exportFont',
            outcome: 'converted',
            detail: layer.style.fontFamily,
          });
      }
      if (
        (layer.type === 'image' || layer.type === 'svg') &&
        !(await assetStorage.getAssetBlob(layer.assetId))
      )
        note(layer, {
          code: 'missingImage',
          outcome: 'skipped',
          detail: layer.name,
        });
      else if (!live || effects === null || layer.type === 'svg')
        note(layer, {
          code: layer.type === 'text' ? 'exportTextPixels' : 'exportPixels',
          outcome: 'rasterized',
        });
      out.push(result);
    }
    return out;
  };

  const children = await convert(board.layers, IDENTITY);
  const paper =
    board.background.type === 'solid' ? paintOf(board.background.color) : null;
  if (!paper || paper.alpha > 0)
    children.unshift({
      name: 'Background',
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      imageData: read(
        await exportArtboardCanvas({
          artboard: { ...board, layers: [] },
          locale,
          transparent: false,
        }),
      ),
    });
  const merged = await exportArtboardCanvas({
    artboard: board,
    locale,
    transparent: false,
  });
  const scale = Math.min(1, 160 / Math.max(width, height));
  const small = canvasOf(width * scale, height * scale);
  const context = small.getContext('2d')!;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, small.width, small.height);
  context.drawImage(merged, 0, 0, small.width, small.height);
  const jpeg = await new Promise<Blob | null>((resolve) =>
    small.toBlob(resolve, 'image/jpeg', 0.8),
  );
  signal.throwIfAborted();
  const psd: Psd = {
    width,
    height,
    children,
    imageData: read(merged),
    imageResources: {
      resolutionInfo: {
        horizontalResolution: 72,
        horizontalResolutionUnit: 'PPI',
        widthUnit: 'Inches',
        verticalResolution: 72,
        verticalResolutionUnit: 'PPI',
        heightUnit: 'Inches',
      },
      iccProfile: srgbProfile(),
      versionInfo: {
        hasRealMergedData: true,
        writerName: 'Calqo',
        readerName: 'Calqo',
        fileVersion: 1,
      },
      ...(jpeg
        ? {
            thumbnailRaw: {
              width: small.width,
              height: small.height,
              data: new Uint8Array(await jpeg.arrayBuffer()),
            },
          }
        : {}),
    },
  };
  return new Blob([await encodePsd(psd, buffers, signal)], {
    type: 'image/vnd.adobe.photoshop',
  });
}
