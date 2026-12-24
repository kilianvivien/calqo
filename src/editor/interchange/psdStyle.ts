import type { Color } from 'ag-psd';
import type { BlendMode, Fill, StackEffect, StrokeStyle } from '@/lib/schema';
import { readProfile, toSrgb } from './icc';
import type { PsdLayer } from './psdDecode';
import {
  linearFill,
  radialFill,
  IDENTITY,
  type DesignNote,
  type TextLine,
  type TextStyle,
} from './model';
import { fontFace } from './fonts';

/** Photoshop's colors, blend modes, styles and text, in Calqo's terms. */

type Box = { x: number; y: number; w: number; h: number };
const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v || 0)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

export type ColorReader = (color: Color | undefined) => string;
/** Colors of an RGB document, moved to sRGB with the document's profile. */
export function colorReader(icc?: Uint8Array): ColorReader {
  const profile = icc && readProfile(icc);
  const rgb = (r: number, g: number, b: number) => {
    if (!profile || profile.srgb || !profile.curves) return hex(r, g, b);
    const deep = Uint16Array.from([r, g, b, 255], (v) => v * 257);
    const [red, green, blue] = toSrgb(profile, deep);
    return hex(red, green, blue);
  };
  return (color) => {
    if (!color) return '#000000';
    if ('r' in color) return rgb(color.r, color.g, color.b);
    if ('fr' in color)
      return rgb(color.fr * 255, color.fg * 255, color.fb * 255);
    if ('c' in color) {
      const ink = (v: number) => (255 - v) * (1 - color.k / 255);
      return hex(ink(color.c), ink(color.m), ink(color.y));
    }
    if ('h' in color) {
      const f = (n: number) => {
        const k = (n + color.h / 60) % 6;
        return (
          color.b * (1 - color.s * Math.max(0, Math.min(k, 4 - k, 1))) * 255
        );
      };
      return rgb(f(5), f(3), f(1));
    }
    if ('l' in color) {
      const fy = (color.l * 100 + 16) / 116;
      const cube = (t: number) =>
        t > 6 / 29 ? t ** 3 : (t - 16 / 116) * 3 * (6 / 29) ** 2;
      const x = 0.9642 * cube(fy + (color.a * 128) / 500);
      const y = cube(fy);
      const z = 0.8249 * cube(fy - (color.b * 128) / 200);
      const level = (v: number) =>
        255 *
        (v <= 0.0031308
          ? v * 12.92
          : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
      return hex(
        level(3.1338561 * x - 1.6168667 * y - 0.4906146 * z),
        level(-0.9787684 * x + 1.9161415 * y + 0.033454 * z),
        level(0.0719453 * x - 0.2289914 * y + 1.4052427 * z),
      );
    }
    return rgb(255 - color.k, 255 - color.k, 255 - color.k);
  };
}

/** Modes Calqo lacks, and the closest one it has. */
const CLOSEST: Record<string, BlendMode> = {
  dissolve: 'normal',
  'linear burn': 'multiply',
  'darker color': 'darken',
  'linear dodge': 'screen',
  'lighter color': 'lighten',
  'vivid light': 'hard-light',
  'linear light': 'hard-light',
  'pin light': 'hard-light',
  'hard mix': 'hard-light',
  subtract: 'difference',
  divide: 'color-dodge',
};
export function blendOf(mode: string | undefined): {
  blend?: Exclude<BlendMode, 'normal'>;
  notes: DesignNote[];
} {
  if (!mode || mode === 'normal' || mode === 'pass through')
    return { notes: [] };
  const closest = CLOSEST[mode];
  const blend = closest ?? (mode.replace(' ', '-') as BlendMode);
  return {
    ...(blend === 'normal' ? {} : { blend }),
    notes: closest
      ? [{ code: 'blendMode', outcome: 'converted', detail: mode }]
      : [],
  };
}

type Stops = { offset: number; color: string }[];
interface Gradient {
  type: string;
  colorStops?: { color: Color; location: number }[];
  opacityStops?: { opacity: number; location: number }[];
  reverse?: boolean;
}
function gradientStops(
  gradient: Gradient,
  color: ColorReader,
  opacity = 1,
): Stops | null {
  const { colorStops, opacityStops } = gradient;
  if (gradient.type !== 'solid' || !colorStops?.length) return null;
  const alphaAt = (t: number) => {
    const list = [...(opacityStops ?? [])].sort(
      (a, b) => a.location - b.location,
    );
    if (!list.length) return 1;
    const next = list.findIndex((stop) => stop.location >= t);
    if (next === 0) return list[0].opacity;
    if (next < 0) return list.at(-1)!.opacity;
    const [a, b] = [list[next - 1], list[next]];
    const k = (t - a.location) / Math.max(1e-6, b.location - a.location);
    return a.opacity + (b.opacity - a.opacity) * k;
  };
  const stops = colorStops
    .map((stop) => {
      const alpha = alphaAt(stop.location) * opacity;
      const solid = color(stop.color);
      return {
        offset: stop.location,
        color: alpha > 0.998 ? solid : fade(solid, alpha),
      };
    })
    .sort((a, b) => a.offset - b.offset);
  return gradient.reverse
    ? stops.map((s) => ({ ...s, offset: 1 - s.offset })).reverse()
    : stops;
}
function fade(solid: string, alpha: number) {
  if (alpha > 0.998) return solid;
  const n = parseInt(solid.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Number(Math.max(0, alpha).toFixed(3))})`;
}

export type SolidFill = Exclude<Fill, { type: 'image' | 'pattern' }>;
/** A fill layer's content. Null when only its pixels can show it. */
export function fillOf(
  content: NonNullable<PsdLayer['vectorFill']>,
  box: Box,
  color: ColorReader,
  opacity: number,
): { fill: SolidFill; notes: DesignNote[] } | null {
  if (content.type === 'color')
    return {
      fill: { type: 'solid', color: fade(color(content.color), opacity) },
      notes: [],
    };
  if (content.type !== 'solid') return null;
  const stops = gradientStops(content, color, opacity);
  if (!stops) return null;
  const { scale = 1, offset } = content;
  const center = {
    x: box.x + box.w * (0.5 + (offset?.x ?? 0)),
    y: box.y + box.h * (0.5 + (offset?.y ?? 0)),
  };
  const angle = ((content.angle ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), -Math.sin(angle)];
  if (content.style === 'linear' || content.style === 'reflected') {
    // The line runs from edge to edge of the box along the angle.
    const reach =
      (Math.min(
        box.w / 2 / Math.max(1e-6, Math.abs(cos)),
        box.h / 2 / Math.max(1e-6, Math.abs(sin)),
      ) || 1) * scale;
    const mirrored =
      content.style === 'reflected'
        ? [
            ...stops
              .map((s) => ({ ...s, offset: (1 - s.offset) / 2 }))
              .reverse(),
            ...stops.map((s) => ({ ...s, offset: 0.5 + s.offset / 2 })),
          ]
        : stops;
    const fill = linearFill(
      { x: center.x - cos * reach, y: center.y - sin * reach },
      { x: center.x + cos * reach, y: center.y + sin * reach },
      IDENTITY,
      mirrored,
      box,
    );
    return fill ? { fill: fill as SolidFill, notes: [] } : null;
  }
  if (content.style !== 'radial') return null;
  const reach =
    Math.min(
      box.w / 2 / Math.max(1e-6, Math.abs(cos)),
      box.h / 2 / Math.max(1e-6, Math.abs(sin)),
    ) * scale;
  const radial = radialFill(center, reach, 0, IDENTITY, stops, box);
  return radial
    ? {
        fill: radial.fill as SolidFill,
        notes: radial.exact ? [] : [{ code: 'gradient', outcome: 'converted' }],
      }
    : null;
}

export function strokeOf(
  layer: PsdLayer,
  color: ColorReader,
): { stroke?: StrokeStyle; notes: DesignNote[] } {
  const line = layer.vectorStroke;
  const width = line?.lineWidth?.value ?? 1;
  if (!line?.strokeEnabled || !(width > 0)) return { notes: [] };
  const notes: DesignNote[] = [];
  const { content } = line;
  let paint = '#000000';
  if (content?.type === 'color') paint = color(content.color);
  else {
    const first =
      content && 'colorStops' in content ? content.colorStops[0] : undefined;
    if (first) paint = color(first.color);
    notes.push({ code: 'strokePaint', outcome: 'converted' });
  }
  if (line.lineAlignment && line.lineAlignment !== 'center')
    notes.push({ code: 'strokePosition', outcome: 'converted' });
  // Dashes are multiples of the line's width.
  const dash = line.lineDashSet?.map((step) => step.value * width) ?? [];
  return {
    notes,
    stroke: {
      color: fade(paint, line.opacity ?? 1),
      width,
      ...(line.lineCapType ? { cap: line.lineCapType } : {}),
      ...(line.lineJoinType ? { join: line.lineJoinType } : {}),
      ...(dash.length && dash.some((n) => n > 0)
        ? { dash, style: 'dashed' as const }
        : {}),
    },
  };
}

export interface LayerStyle {
  stack: StackEffect[];
  outline?: {
    color: string;
    opacity: number;
    width: number;
    position: 'inside' | 'center' | 'outside';
  };
  notes: DesignNote[];
}
const on = <T extends { enabled?: boolean; present?: boolean }>(
  effects: T | T[] | undefined,
): T[] =>
  (Array.isArray(effects) ? effects : effects ? [effects] : []).filter(
    (effect) => effect.enabled !== false && effect.present !== false,
  );

/** Layer styles that Calqo has too. The rest is named in a note. */
export function styleOf(layer: PsdLayer, color: ColorReader): LayerStyle {
  const { effects } = layer;
  const stack: StackEffect[] = [];
  const notes: DesignNote[] = [];
  if (!effects || effects.disabled) return { stack, notes };
  const missing: string[] = [];
  const unit = (v: number | undefined, fallback: number) =>
    Math.min(1, Math.max(0, v ?? fallback));
  const blur = (size?: { value: number }) =>
    Math.min(100, Math.max(0, size?.value ?? 0));

  // Bottom to top, as Photoshop paints them.
  for (const fx of on(effects.gradientOverlay)) {
    const stops =
      fx.gradient &&
      gradientStops({ ...fx.gradient, reverse: fx.reverse }, color);
    if (!stops) {
      missing.push('Gradient Overlay');
      continue;
    }
    stack.push({
      type: 'gradientOverlay',
      color: solid(stops[0].color),
      endColor: solid(stops.at(-1)!.color),
      opacity: unit(fx.opacity, 1),
      angle: (((-(fx.angle ?? 90) % 360) + 360) % 360) as number,
    });
    if (stops.length > 2 || (fx.type && fx.type !== 'linear'))
      notes.push({ code: 'gradient', outcome: 'converted' });
  }
  for (const fx of on(effects.solidFill)) {
    stack.push({
      type: 'colorOverlay',
      color: color(fx.color),
      opacity: unit(fx.opacity, 1),
    });
    if (fx.blendMode && fx.blendMode !== 'normal')
      notes.push(...blendNote(fx.blendMode));
  }
  for (const [fx, type] of [
    ...on(effects.innerGlow).map((fx) => [fx, 'innerGlow'] as const),
    ...on(effects.outerGlow).map((fx) => [fx, 'outerGlow'] as const),
  ]) {
    const first =
      fx.gradient && 'colorStops' in fx.gradient
        ? fx.gradient.colorStops[0]?.color
        : undefined;
    stack.push({
      type,
      color: color(fx.color ?? first),
      opacity: unit(fx.opacity, 0.75),
      blur: blur(fx.size),
    });
  }
  for (const [fx, type] of [
    ...on(effects.innerShadow).map((fx) => [fx, 'innerShadow'] as const),
    ...on(effects.dropShadow).map((fx) => [fx, 'dropShadow'] as const),
  ]) {
    // The angle points at the light, so the shadow falls the other way.
    const angle = ((fx.angle ?? 120) * Math.PI) / 180;
    const distance = fx.distance?.value ?? 0;
    const reach = (v: number) =>
      Number(Math.min(200, Math.max(-200, v)).toFixed(3));
    stack.push({
      type,
      color: color(fx.color),
      opacity: unit(fx.opacity, 0.75),
      blur: blur(fx.size),
      offsetX: reach(-Math.cos(angle) * distance),
      offsetY: reach(Math.sin(angle) * distance),
    });
  }
  const [line, ...more] = on(effects.stroke);
  let outline: LayerStyle['outline'];
  if (line) {
    if (line.fillType && line.fillType !== 'color')
      notes.push({ code: 'strokePaint', outcome: 'converted' });
    const first =
      line.gradient && 'colorStops' in line.gradient
        ? line.gradient.colorStops[0]?.color
        : undefined;
    outline = {
      color: color(line.color ?? first),
      opacity: unit(line.opacity, 1),
      width: Math.max(0, line.size?.value ?? 1),
      position: line.position ?? 'outside',
    };
  }
  if (more.length) missing.push('Stroke');
  if (on(effects.bevel).length) missing.push('Bevel & Emboss');
  if (on(effects.satin).length) missing.push('Satin');
  if (on(effects.patternOverlay).length) missing.push('Pattern Overlay');
  if (missing.length)
    notes.push({
      code: 'layerStyle',
      outcome: 'skipped',
      detail: missing.join(', '),
    });
  return { stack: stack.slice(0, 16), outline, notes };
}
const blendNote = (mode: string): DesignNote[] => [
  { code: 'blendMode', outcome: 'converted', detail: mode },
];
function solid(color: string) {
  const parts = /^rgba\((\d+), (\d+), (\d+)/.exec(color);
  return parts ? hex(+parts[1], +parts[2], +parts[3]) : color;
}
export { fade };

type Text = NonNullable<PsdLayer['text']>;
type RunStyle = NonNullable<Text['style']>;
export interface ReadText {
  lines: TextLine[];
  /** Area text: its frame, before the transform. */
  frame?: { x: number; y: number; w: number; h: number; leading: number };
  justify: boolean;
  notes: DesignNote[];
}
/** Text with its styles. Null when only the pixels can show it. */
export function readText(
  text: Text,
  color: ColorReader,
  opacity: number,
): ReadText | null {
  if (text.orientation === 'vertical' || text.textOnPath) return null;
  const { warp } = text;
  if (warp?.style && warp.style !== 'none') return null;
  let lost = false;
  const style = (own: RunStyle): TextStyle & { leading: number } => {
    const face = fontFace(own.font?.name ?? 'Myriad Pro');
    const wide = own.horizontalScale ?? 1;
    const tall = own.verticalScale ?? 1;
    if (
      own.strikethrough ||
      own.baselineShift ||
      own.fontBaseline ||
      own.fontCaps === 1 ||
      Math.abs(wide - tall) > 0.01
    )
      lost = true;
    const size = Math.max(0.1, (own.fontSize ?? 12) * tall);
    return {
      family: face.family,
      weight: own.fauxBold ? Math.max(700, face.weight) : face.weight,
      italic: face.italic || !!own.fauxItalic,
      underline: !!own.underline,
      size,
      color:
        own.fillFlag === false
          ? 'transparent'
          : fade(color(own.fillColor), opacity),
      letterSpacing: ((own.tracking ?? 0) / 1000) * size,
      leading:
        own.autoLeading === false && own.leading
          ? own.leading
          : size * (text.paragraphStyle?.autoLeading ?? 1.2),
    };
  };
  const base = text.style ?? {};
  const runs = text.styleRuns?.length
    ? text.styleRuns
    : [{ length: text.text.length, style: {} }];
  const justification =
    text.paragraphStyleRuns?.[0]?.style.justification ??
    text.paragraphStyle?.justification ??
    'left';
  const anchor =
    justification === 'center' || justification === 'justify-center'
      ? 'middle'
      : justification === 'right' || justification === 'justify-right'
        ? 'end'
        : 'start';
  const lines: { runs: TextLine['runs']; leading: number }[] = [
    { runs: [], leading: 0 },
  ];
  let at = 0;
  runs.forEach((run, i) => {
    const own = { ...base, ...run.style };
    const { leading, ...look } = style(own);
    const end = i === runs.length - 1 ? text.text.length : at + run.length;
    // A soft line break is stored as an end-of-text character.
    const parts = text.text
      .slice(at, end)
      .replaceAll('\u0003', '\n')
      .split(/\r\n|[\n\r]/);
    at = end;
    parts.forEach((part, n) => {
      if (n) lines.push({ runs: [], leading: 0 });
      const line = lines.at(-1)!;
      line.leading = Math.max(line.leading, leading);
      if (!part && line.runs.length) return;
      const value = own.fontCaps === 2 ? part.toLocaleUpperCase() : part;
      const last = line.runs.at(-1);
      // Kerning alone splits runs in the file. Join what looks the same.
      if (last && JSON.stringify(last.style) === JSON.stringify(look))
        last.text += value;
      else line.runs.push({ text: value, style: look });
    });
  });
  while (lines.length > 1 && !lines.at(-1)!.runs.some((run) => run.text))
    lines.pop();
  if (!lines.some((line) => line.runs.some((run) => run.text.trim())))
    return null;
  const paragraph = text.paragraphStyle;
  if (
    paragraph?.firstLineIndent ||
    paragraph?.spaceBefore ||
    paragraph?.spaceAfter ||
    text.paragraphStyleRuns?.some(
      (run) =>
        run.style.justification && run.style.justification !== justification,
    )
  )
    lost = true;
  const [left, top, right, bottom] = text.boxBounds ?? [];
  const area = text.shapeType === 'box' && right > left && bottom > top;
  let y = 0;
  return {
    lines: lines.map((line, i) => {
      if (i) y += line.leading;
      return { x: 0, y, anchor, runs: line.runs };
    }),
    ...(area
      ? {
          frame: {
            x: left,
            y: top,
            w: right - left,
            h: bottom - top,
            leading: Math.max(...lines.map((line) => line.leading)),
          },
        }
      : {}),
    justify: area && justification.startsWith('justify'),
    notes: lost ? [{ code: 'textStyle', outcome: 'converted' }] : [],
  };
}
