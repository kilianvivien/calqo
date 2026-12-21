import {
  TYPOGRAPHY_STYLE_KEYS,
  type CalqoLayer,
  type CalqoProject,
  type TextLayer,
  type TextStyle,
  type TypographyStyle,
} from '@/lib/schema';
import { flattenLayers } from '@/editor/utils/layers';

/** Linked typography styles (1.2).
 *
 * A linked text layer keeps a resolved copy of the style in `style`, so the
 * renderers never look the style up. Updating a style rewrites the linked
 * copies in one step. A layer whose copy differs (a local tweak, or a font
 * size scaled by Magic Resize) is "modified" and can be reset or pushed back
 * into the style. */

export type TypographyValues = TypographyStyle['style'];
export type TypographyKey = (typeof TYPOGRAPHY_STYLE_KEYS)[number];

export function pickTypography(style: TextStyle): TypographyValues {
  const out: TypographyValues = {
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
  };
  if (style.textDecoration !== 'none') out.textDecoration = style.textDecoration;
  if (style.paragraphSpacing) out.paragraphSpacing = style.paragraphSpacing;
  if (style.textWrap === 'balance') out.textWrap = 'balance';
  return out;
}

const DEFAULTS: Partial<Record<TypographyKey, unknown>> = {
  textDecoration: 'none',
  paragraphSpacing: 0,
  textWrap: 'wrap',
};

function valueOf(source: Partial<TypographyValues> | TextStyle, key: TypographyKey): unknown {
  return (source as Record<string, unknown>)[key] ?? DEFAULTS[key];
}

const near = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.01 : String(a) === String(b);

/** Keys where a layer's style differs from the typography style. */
export function typographyDiff(style: TextStyle, values: TypographyValues): TypographyKey[] {
  return TYPOGRAPHY_STYLE_KEYS.filter((key) => !near(valueOf(style, key), valueOf(values, key)));
}

/** Text-style patch that applies typography values to a layer. */
export function typographyPatch(values: TypographyValues): Partial<TextStyle> {
  return {
    fontFamily: values.fontFamily,
    fontSize: values.fontSize,
    fontWeight: values.fontWeight,
    fontStyle: values.fontStyle,
    lineHeight: values.lineHeight,
    letterSpacing: values.letterSpacing,
    textDecoration: values.textDecoration ?? 'none',
    paragraphSpacing: values.paragraphSpacing,
    textWrap: values.textWrap,
  };
}

/** Patch for a linked layer when its style changes from `before` to `after`.
 * Only changed values move. A size that already differed from the style (a
 * resized copy) scales by the same ratio instead of snapping to it. */
export function linkedUpdatePatch(
  style: TextStyle,
  before: TypographyValues,
  after: TypographyValues,
): Partial<TextStyle> {
  const patch: Record<string, unknown> = {};
  for (const key of TYPOGRAPHY_STYLE_KEYS) {
    const from = valueOf(before, key);
    const to = valueOf(after, key);
    if (near(from, to)) continue;
    const current = valueOf(style, key);
    if (
      (key === 'fontSize' || key === 'paragraphSpacing') &&
      typeof current === 'number' &&
      typeof from === 'number' &&
      typeof to === 'number' &&
      from > 0 &&
      !near(current, from)
    ) {
      patch[key] = (current * to) / from;
    } else patch[key] = to;
  }
  return patch as Partial<TextStyle>;
}

export function linkedLayers(layers: readonly CalqoLayer[], styleId: string): TextLayer[] {
  return flattenLayers(layers as CalqoLayer[]).filter(
    (layer): layer is TextLayer => layer.type === 'text' && layer.typographyStyleId === styleId,
  );
}

export function linkedLayerIds(layers: readonly CalqoLayer[], styleId: string): string[] {
  return linkedLayers(layers, styleId).map((layer) => layer.id);
}

export interface TypographyImpact {
  artboardId: string;
  artboardName: string;
  layerId: string;
  layerName: string;
  changes: TypographyKey[];
}

/** Layers an update would change, across every artboard. */
export function typographyImpact(
  project: CalqoProject,
  styleId: string,
  next: TypographyValues,
): TypographyImpact[] {
  const def = project.typographyStyles?.find((s) => s.id === styleId);
  if (!def) return [];
  const out: TypographyImpact[] = [];
  for (const board of project.artboards) {
    for (const layer of linkedLayers(board.layers, styleId)) {
      const patch = linkedUpdatePatch(layer.style, def.style, next);
      const changes = (Object.keys(patch) as TypographyKey[]).filter(
        (key) => !near(valueOf(layer.style, key), (patch as Record<string, unknown>)[key]),
      );
      if (changes.length)
        out.push({
          artboardId: board.id,
          artboardName: board.name,
          layerId: layer.id,
          layerName: layer.name,
          changes,
        });
    }
  }
  return out;
}

export interface TypographyPreview {
  styleId: string;
  before: TypographyValues;
  after: TypographyValues;
}

/** Layers as they would look after a style update, for the canvas preview. */
export function previewTypography(
  layers: CalqoLayer[],
  preview: TypographyPreview | null,
): CalqoLayer[] {
  if (!preview) return layers;
  const visit = (layer: CalqoLayer): CalqoLayer => {
    if (layer.type === 'group') {
      const children = layer.children.map(visit);
      return children.some((child, i) => child !== layer.children[i])
        ? { ...layer, children }
        : layer;
    }
    if (layer.type !== 'text' || layer.typographyStyleId !== preview.styleId) return layer;
    return {
      ...layer,
      style: { ...layer.style, ...linkedUpdatePatch(layer.style, preview.before, preview.after) },
    };
  };
  return layers.map(visit);
}
