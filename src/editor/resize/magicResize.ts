import { scaleBoardMotion } from '@/editor/animation/formatMotion';
import {
  cloneLayersWithNewIds,
  flattenLayers,
  scaleAutoLayout,
  scaleTextEffects,
  scaleTypography,
} from '@/editor/utils/layers';
import { applyAutoLayoutTree, childSizing } from '@/editor/layout/autoLayout';
import {
  detectTextOverflow,
  detectListOverflow,
  measureText,
  measureListHeight,
  resolveLocaleValue,
} from '@/editor/i18n-content/translationPipeline';
import type {
  AutoLayout,
  CalqoArtboard,
  CalqoLayer,
  ResizeHints,
  ArtboardPreset,
  TextLayer,
  ListLayer,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';

type Size = Pick<CalqoArtboard, 'width' | 'height'>;
type Anchor = ResizeHints['horizontal'];

function infer(position: number, length: number, span: number): Anchor {
  if (length >= span * 0.9) return 'scale';
  const center = (position + length / 2) / span;
  if (Math.abs(center - 0.5) < 0.05) return 'center';
  if (position <= span * 0.1) return 'start';
  if (position + length >= span * 0.9) return 'end';
  return 'scale';
}

export function inferHints(layer: CalqoLayer, parent: Size): ResizeHints {
  return {
    horizontal: infer(layer.x, layer.w, parent.width),
    vertical: infer(layer.y, layer.h, parent.height),
    keepAspect: !(
      (layer.type === 'image' && layer.fit === 'cover') ||
      (layer.type === 'shape' && layer.shape === 'rect')
    ),
  };
}

function anchor(
  mode: Anchor,
  pos: number,
  length: number,
  span: number,
  next: number,
  size: number,
  scale: number,
) {
  switch (mode) {
    case 'start':
      return pos * scale;
    case 'end':
      return next - size - (span - pos - length) * scale;
    case 'center':
      return (next - size) / 2;
    case 'scale':
      return ((pos + length / 2) * next) / span - size / 2;
  }
}

// Use the most restrictive locale so switching languages never changes layout
// and all export formats consume exactly the same typography.
// Text that hugs its height inside an auto-layout group grows instead of
// shrinking, so only its width constrains the font size.
function fit(layer: TextLayer | ListLayer, locales: string[], growsTall = false) {
  delete layer.overflow;
  if (layer.type === 'list') for (const row of layer.items) delete row.overflow;
  const fits = () =>
    locales.every((locale) => {
      if (layer.type === 'list') {
        const height = measureListHeight(layer, locale);
        return height === null || height <= layer.h;
      }
      const value = resolveLocaleValue(layer.text, locale);
      if (!value.trim()) return true;
      if (layer.textEffects?.shape)
        return !detectTextOverflow(
          { ...layer, text: { [locale]: value } },
          locale,
        );
      const box = measureText(layer, value);
      return !box || ((growsTall || box.height <= layer.h) && box.width <= layer.w + 0.5);
    });
  if (fits()) return;
  let low = 1,
    high = layer.style.fontSize;
  for (let i = 0; i < 12 && high - low > 0.01; i++) {
    layer.style.fontSize = (low + high) / 2;
    if (fits()) low = layer.style.fontSize;
    else high = layer.style.fontSize;
  }
  layer.style.fontSize = low;
  if (!fits()) {
    for (const locale of locales) {
      const warning =
        layer.type === 'list'
          ? detectListOverflow(layer, locale)
          : detectTextOverflow(layer, locale);
      if (warning) {
        layer.overflow = warning;
        break;
      }
    }
  }
}

/** Shrink some text layers until every language fits its box, as a resize
 * does, but at the size the design already has. */
export function fitLayers(
  layers: CalqoLayer[],
  locales: string[],
  only: ReadonlySet<string>,
  parent?: AutoLayout,
): void {
  for (const layer of layers) {
    if (layer.type === 'group')
      fitLayers(layer.children, locales, only, layer.layout);
    else if (
      only.has(layer.id) &&
      (layer.type === 'text' || layer.type === 'list')
    )
      fit(
        layer,
        locales,
        Boolean(
          parent &&
          !layer.layoutItem?.absolute &&
          childSizing(layer, parent, 'h') === 'hug',
        ),
      );
  }
}

function reflow(
  layer: CalqoLayer,
  from: Size,
  to: Size,
  locales: string[],
  suggestion?: ResizeHints,
  parent?: AutoLayout,
) {
  const hints = layer.resizeHints ?? suggestion ?? inferHints(layer, from);
  const sx = to.width / from.width,
    sy = to.height / from.height,
    scale = Math.min(sx, sy);
  const { w, h } = layer;
  const width = Math.max(1, w),
    height = Math.max(1, h);
  const angle = (layer.rotation * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const scaledW =
    width * (hints.keepAspect || hints.horizontal !== 'scale' ? scale : sx);
  const scaledH =
    height * (hints.keepAspect || hints.vertical !== 'scale' ? scale : sy);
  // Konva rotates around the local origin. Contain both the rotated ink box
  // and the unrotated selection bounds, even for intentional source bleed.
  const dx = [0, scaledW, c * scaledW, -s * scaledH, c * scaledW - s * scaledH];
  const dy = [0, scaledH, s * scaledW, c * scaledH, s * scaledW + c * scaledH];
  const shrink = Math.min(
    1,
    to.width / (Math.max(...dx) - Math.min(...dx)),
    to.height / (Math.max(...dy) - Math.min(...dy)),
  );
  layer.w = scaledW * shrink;
  layer.h = scaledH * shrink;
  const place = (offsets: number[], span: number, pos: number) =>
    Math.max(
      -Math.min(...offsets) * shrink,
      Math.min(span - Math.max(...offsets) * shrink, pos),
    );
  layer.x = place(
    dx,
    to.width,
    anchor(hints.horizontal, layer.x, w, from.width, to.width, layer.w, scale),
  );
  layer.y = place(
    dy,
    to.height,
    anchor(hints.vertical, layer.y, h, from.height, to.height, layer.h, scale),
  );
  const ax = layer.w / width,
    ay = layer.h / height,
    k = Math.min(ax, ay);
  if (layer.type === 'group') {
    scaleAutoLayout(layer, k);
    for (const child of layer.children)
      reflow(
        child,
        { width, height },
        { width: layer.w, height: layer.h },
        locales,
        undefined,
        layer.layout,
      );
  } else if (layer.type === 'chart') {
    layer.style.fontSize = Math.max(1, layer.style.fontSize * k);
    layer.style.letterSpacing *= k;
  } else if (layer.type === 'text' || layer.type === 'list') {
    layer.style.fontSize = Math.max(1, layer.style.fontSize * k);
    layer.style.letterSpacing *= k;
    if (layer.type === 'text' && layer.textEffects)
      scaleTextEffects(layer.textEffects, k);
    if (layer.type === 'text') scaleTypography(layer, k);
    if (layer.type === 'list') {
      layer.markerGap *= k;
      if (layer.marker.size) layer.marker.size *= k;
    }
    fit(
      layer,
      locales,
      Boolean(parent && !layer.layoutItem?.absolute && childSizing(layer, parent, 'h') === 'hug'),
    );
  } else if (layer.type === 'image' && layer.fit === 'cover') {
    delete layer.crop;
  } else if (layer.type === 'shape') {
    if (layer.points)
      layer.points = layer.points.map((n, i) => n * (i % 2 ? ay : ax));
    if (layer.pointWidths)
      layer.pointWidths = layer.pointWidths.map((n) => n * k);
    for (const p of layer.pathSegments ?? []) {
      p.x *= ax;
      p.y *= ay;
      if (p.inX) p.inX *= ax;
      if (p.outX) p.outX *= ax;
      if (p.inY) p.inY *= ay;
      if (p.outY) p.outY *= ay;
    }
  }
}

export function resizeCopy(
  source: CalqoArtboard,
  target: ArtboardPreset,
  locales: string[],
  suggestions?: ResizeHints[],
): CalqoArtboard {
  const copy = {
    ...structuredClone(source),
    id: createId('ab'),
    name: source.name + ' → ' + target.name,
    preset: target.id,
    width: target.width,
    height: target.height,
    layers: cloneLayersWithNewIds(source.layers),
  };
  delete copy.carousel;
  // Only the original follows its frame in Figma.
  delete copy.transfer;
  delete copy.campaign;
  copy.layers.forEach((layer, i) =>
    reflow(layer, source, copy, locales, suggestions?.[i]),
  );
  scaleBoardMotion(source, copy);
  // Auto-layout groups re-place their children at the new size. The active
  // locale reflows again after the edit, and every locale reflows when it
  // renders, so a longer translation never overlaps the next child.
  if (locales.length) applyAutoLayoutTree(copy.layers, { locale: locales[0] });
  for (const guide of copy.guides ?? [])
    guide.position *=
      guide.axis === 'x'
        ? copy.width / source.width
        : copy.height / source.height;
  return copy;
}

export function resizeWarnings(board: CalqoArtboard, locales: string[]) {
  return flattenLayers(board.layers).filter((layer) => {
    if (layer.type !== 'text' && layer.type !== 'list') return false;
    return (
      layer.style.fontSize < 8 ||
      locales.some((locale) =>
        layer.type === 'text'
          ? detectTextOverflow(layer, locale)
          : detectListOverflow(layer, locale),
      )
    );
  });
}
