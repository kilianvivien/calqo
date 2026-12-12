import type { TextEffects, TextLayer, TextShape } from '@/lib/schema';
import type { LayerPatch } from '@/editor/utils/layers';
import {
  layoutShapedText,
  shapedText,
  textFont,
  type GlyphMeasurer,
} from '@/editor/typography/textWarp';

/** One-click text looks (1.0 B7). Each combines typography, text effects and,
 * for glows and letter shadows, the B2 effects stack. */
export const TEXT_EFFECT_PRESET_IDS = [
  'caption',
  'captionLight',
  'gradientPop',
  'outlineStack',
  'neon',
  'retroShadow',
  'arcBadge',
  'circleSeal',
  'wave',
  'plain',
] as const;
export type TextEffectPresetId = (typeof TEXT_EFFECT_PRESET_IDS)[number];

type Target = Pick<TextLayer, 'w' | 'h' | 'textEffects'>;

/** Keep only the parts a preset does not replace. */
function keep(layer: Target, ...parts: (keyof TextEffects)[]): TextEffects {
  const out: TextEffects = {};
  for (const part of parts) {
    const value = layer.textEffects?.[part];
    if (value !== undefined) Object.assign(out, { [part]: value });
  }
  return out;
}

export function textEffectPreset(
  id: TextEffectPresetId,
  layer: Target,
): LayerPatch {
  switch (id) {
    case 'caption':
      return {
        style: { color: '#FFFFFF' },
        textEffects: {
          ...keep(layer, 'shape'),
          highlight: { color: '#111827', padding: 14, radius: 10, opacity: 1 },
        },
      };
    case 'captionLight':
      return {
        style: { color: '#111827' },
        textEffects: {
          ...keep(layer, 'shape'),
          highlight: {
            color: '#FFFFFF',
            padding: 16,
            radius: 18,
            opacity: 0.92,
          },
        },
      };
    case 'gradientPop':
      return {
        textEffects: {
          ...keep(layer, 'shape', 'highlight'),
          fill: {
            type: 'linear',
            angle: 0,
            stops: [
              { offset: 0, color: '#FF5F6D' },
              { offset: 1, color: '#FFC371' },
            ],
          },
          outlines: [{ color: '#FFFFFF', width: 6 }],
        },
      };
    case 'outlineStack':
      return {
        style: { color: '#FFD60A' },
        textEffects: {
          ...keep(layer, 'shape', 'highlight'),
          outlines: [
            { color: '#111827', width: 6 },
            { color: '#FFFFFF', width: 6 },
          ],
        },
      };
    case 'neon':
      return {
        style: { color: '#FFFFFF' },
        effects: {
          stack: [
            { type: 'outerGlow', color: '#FF3EA5', opacity: 0.9, blur: 24 },
          ],
        },
      };
    case 'retroShadow':
      return {
        effects: {
          stack: [
            {
              type: 'dropShadow',
              color: '#FF006E',
              opacity: 1,
              blur: 0,
              offsetX: 6,
              offsetY: 6,
            },
          ],
        },
      };
    case 'arcBadge':
      return {
        textEffects: {
          ...keep(layer, 'fill', 'outlines'),
          shape: {
            kind: 'arc',
            radius: Math.round(Math.max(80, layer.w * 0.6)),
            direction: 'up',
          },
        },
      };
    case 'circleSeal':
      return {
        textEffects: {
          ...keep(layer, 'fill', 'outlines'),
          shape: {
            kind: 'circle',
            radius: Math.round(
              Math.max(24, (Math.min(layer.w, layer.h) / 2) * 0.8),
            ),
            direction: 'clockwise',
            startAngle: 0,
          },
        },
      };
    case 'wave':
      return {
        textEffects: {
          ...keep(layer, 'fill', 'outlines'),
          shape: { kind: 'warp', preset: 'wave', bend: 0.5 },
        },
      };
    case 'plain':
      return { textEffects: null, effects: null };
  }
}

/** Readable text colour on a background colour. */
export function contrastColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#FFFFFF';
  const n = parseInt(m[1], 16);
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum =
    0.2126 * channel(n >> 16) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255);
  return lum > 0.4 ? '#111827' : '#FFFFFF';
}

export interface BrandTextPreset {
  id: 'brandCaption' | 'brandGradient' | 'brandOutline';
  patch: LayerPatch;
}

/** Looks built from a Brand Lite profile: its palette and heading font. */
export function brandTextPresets(
  brand: { palette: string[]; headingFont?: string },
  layer: Target,
): BrandTextPreset[] {
  const colors = brand.palette.filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  if (!colors.length) return [];
  const [primary, secondary = primary] = colors;
  const font = brand.headingFont ? { fontFamily: brand.headingFont } : {};
  return [
    {
      id: 'brandCaption',
      patch: {
        style: { ...font, color: contrastColor(primary) },
        textEffects: {
          ...keep(layer, 'shape'),
          highlight: { color: primary, padding: 14, radius: 10, opacity: 1 },
        },
      },
    },
    {
      id: 'brandGradient',
      patch: {
        style: font,
        textEffects: {
          ...keep(layer, 'shape', 'highlight'),
          fill: {
            type: 'linear',
            angle: 0,
            stops: [
              { offset: 0, color: primary },
              { offset: 1, color: secondary },
            ],
          },
        },
      },
    },
    {
      id: 'brandOutline',
      patch: {
        style: { ...font, color: primary },
        textEffects: {
          ...keep(layer, 'shape', 'highlight'),
          outlines: [{ color: contrastColor(primary), width: 6 }],
        },
      },
    },
  ];
}

/** Headroom kept on a fitted curve, so small edits do not shrink the type. */
const FIT_HEADROOM = 0.95;

/**
 * Size an arc or circle for every content locale, so a one-click curve reads
 * without manual repositioning: the radius grows until the longest string fits
 * at full size, then the box grows about its centre to hold the glyphs. Other
 * shapes, or a missing measurer, return the shape unchanged.
 */
export function fitShapedBox(
  layer: TextLayer,
  shape: TextShape,
  locales: string[],
  measure: GlyphMeasurer | null,
): LayerPatch {
  if (!measure || (shape.kind !== 'arc' && shape.kind !== 'circle'))
    return { textEffects: { ...layer.textEffects, shape } };
  const style = layer.style;
  const font = textFont(style);
  const values = (locales.length ? locales : Object.keys(layer.text)).map(
    (locale) =>
      shapedText(layer.text[locale] ?? Object.values(layer.text)[0] ?? ''),
  );
  const natural = Math.max(
    0,
    ...values.map(
      (v) => measure(v, font) + Array.from(v).length * style.letterSpacing,
    ),
  );
  const span = shape.kind === 'arc' ? Math.PI : 2 * Math.PI * 0.96;
  const radius = Math.min(
    20000,
    Math.max(shape.radius, Math.ceil(natural / (span * FIT_HEADROOM))),
  );
  const fitted: TextShape = { ...shape, radius };
  const textEffects = { ...layer.textEffects, shape: fitted };
  // Arcs and circles hang off the box centre, so a symmetric grow keeps every
  // glyph where it was drawn.
  const cx = layer.w / 2;
  const cy = layer.h / 2;
  let hx = cx;
  let hy = cy;
  const pad = style.fontSize * 0.1;
  for (const value of values) {
    const layout = layoutShapedText({ ...layer, textEffects }, value, measure);
    const b = layout?.bounds;
    if (!b || !b.width) continue;
    hx = Math.max(hx, cx - b.x + pad, b.x + b.width - cx + pad);
    hy = Math.max(hy, cy - b.y + pad, b.y + b.height - cy + pad);
  }
  const w = Math.ceil(hx * 2);
  const h = Math.ceil(hy * 2);
  if (w === layer.w && h === layer.h) return { textEffects };
  const dx = (w - layer.w) / 2;
  const dy = (h - layer.h) / 2;
  const rad = (layer.rotation * Math.PI) / 180;
  return {
    textEffects,
    x: layer.x - (dx * Math.cos(rad) - dy * Math.sin(rad)),
    y: layer.y - (dx * Math.sin(rad) + dy * Math.cos(rad)),
    w,
    h,
  };
}
