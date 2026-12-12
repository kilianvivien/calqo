import type { CalqoLayer, LayerMask } from '@/lib/schema';

/** Compact, model-facing view of the optional layer features (blend modes,
 * masks, effects, adjustments, paths, text effects), shared by MCP summaries
 * and Edit Design. Long point lists become counts, and nothing here reveals a
 * prompt, a mask bitmap or image bytes. */

/** Paths above this many anchors are reported by size only. */
const MAX_INLINE_SEGMENTS = 64;

const round = (value: number) => Math.round(value * 1000) / 1000;

function describeMask(mask: LayerMask): Record<string, unknown> {
  if (mask.kind !== 'brush') return { ...mask };
  const { subject, maskStrokes, ...options } = mask;
  return {
    ...options,
    strokeCount: maskStrokes.length,
    ...(subject ? { subject: true } : {}),
  };
}

export function describeLayerFeatures(
  layer: CalqoLayer,
  /** MCP agents can reuse project asset ids. Edit Design may not, so it gets
   * placeholders that are swapped back when the answer is applied. */
  assetIds: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (layer.blendMode && layer.blendMode !== 'normal')
    out.blendMode = layer.blendMode;
  if (layer.layerMask) out.layerMask = describeMask(layer.layerMask);
  if (layer.effects) out.effects = layer.effects;
  if (layer.sticker) out.sticker = layer.sticker;
  if (layer.resizeHints) out.resizeHints = layer.resizeHints;

  if (layer.type === 'group' && layer.isolated) out.isolated = true;
  if (layer.type === 'text' && layer.textEffects) {
    const { fill, shape, ...rest } = layer.textEffects;
    out.textEffects = {
      ...rest,
      ...(fill
        ? {
            fill: fill.type === 'image' && !assetIds ? { type: 'image' } : fill,
          }
        : {}),
      ...(shape
        ? {
            shape:
              shape.kind === 'path' &&
              shape.segments.length > MAX_INLINE_SEGMENTS
                ? { kind: 'path', segmentCount: shape.segments.length }
                : shape,
          }
        : {}),
    };
  }
  if (layer.type === 'shape' && layer.pathSegments) {
    if (layer.pathSegments.length <= MAX_INLINE_SEGMENTS)
      out.pathSegments = layer.pathSegments.map((segment) =>
        Object.fromEntries(
          Object.entries(segment).map(([key, value]) => [
            key,
            typeof value === 'number' ? round(value) : value,
          ]),
        ),
      );
    else out.pathSegmentCount = layer.pathSegments.length;
    if (layer.fillRule) out.fillRule = layer.fillRule;
  }
  if (layer.type === 'image') {
    if (layer.filters) {
      const { lut, ...filters } = layer.filters;
      out.filters = {
        ...filters,
        ...(lut ? { lut: assetIds ? lut : true } : {}),
      };
    }
    const edits = [
      ...(layer.backgroundRemoval ? ['backgroundRemoval'] : []),
      ...(layer.rasterEdits ?? []).map((edit) => edit.kind),
    ];
    if (edits.length) out.imageEdits = edits;
  }
  return out;
}
