import { artboardForLocale } from '@/editor/layout/autoLayout';
import { chartGroup } from '@/editor/charts/chartLayers';
import { layerCornerRadii } from '@/editor/utils/shapeParams';
import { isRichText } from '@/editor/typography/richText';
import { layerTextValue, richLayout } from '@/editor/typography/textEffectsRender';
import { isolatedGroup } from '@/editor/canvas/layerEffects';
import { loadMask } from './rasterExport';
import { resolveMasks } from '../canvas/layerMask';
import { flattenLayers, isGroupLayer } from '@/editor/utils/layers';
import type { RenderAssets } from '@/editor/assets/renderAssets';
import { markerGlyph } from '@/editor/i18n-content/translationPipeline';
import { cutRun } from '@/editor/animation/fragmentNodes';
import {
  paintLayer,
  paintValuesAt,
  type PaintValues,
} from '@/editor/animation/paint';
import { textRows } from '@/editor/animation/textPieces';
import type { RichGlyphRun } from '@/editor/typography/richText';
import { frameCountFor } from './animatedFrameExport';
import { createDataUrlPool, paintMarkup, type PaintFrame } from './paintCss';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  GroupLayer,
  ImageLayer,
  ListLayer,
  PaintTrack,
  TextLayer,
  TextStyle,
} from '@/lib/schema';
import { rasterizeEffects, rasterizePieces } from './effectRaster';
import { exportArtboardRaster } from './rasterExport';
import { loadAssetDataUrls, serializeLayer } from './svgExport';
import {
  blendCss,
  escapeMarkup,
  fillToCss,
  round,
  rotationToCss,
  textStyleToCss,
} from './styleConversions';
import {
  warningIdentity,
  type HtmlExportWarning,
  type HtmlRasterReason,
} from './exportWarnings';
import { embeddedFontCss } from './portableFonts';
import { compileClipCached } from '@/editor/animation/compiler';
import {
  compileAnimationCss,
  compileFragmentCss,
  restCss,
  sanitizeId,
  type AnimationCssBinding,
  type FragmentCssBinding,
} from './animationCssCompiler';
import { restingOverride, type LayerBox } from '@/editor/animation/wrapperNode';
import { isCard, isTilted } from '@/editor/animation/space';
import type {
  CompiledFragmentAnimation,
  WrapperOverride,
} from '@/editor/animation/types';
import { canvasTextMetrics } from '@/editor/typography/richText';

/**
 * Editable HTML/CSS export ("HTML (editable)"): serializes the project
 * document — not the live Konva tree — into a single self-contained HTML file
 * per artboard. Text becomes real, selectable text nodes; shapes become CSS
 * divs or inline SVG; images become `<img>` with data URIs. Layers the web
 * platform can't reproduce fall back to an embedded per-layer PNG with a
 * grouped warning, so fidelity loss is never silent (plan: five-key-features §5).
 */

export interface HtmlLayoutResult {
  html: string;
  warnings: HtmlExportWarning[];
}

export interface HtmlLayoutOptions {
  title?: string;
  /**
   * Render one top-level layer alone to a PNG data URL sized to the full
   * artboard (so position, rotation, and shadows are baked in). Injectable so
   * unit tests can stub the canvas-dependent raster pipeline.
   */
  rasterizeLayer?: (
    layer: CalqoLayer,
    artboard: CalqoArtboard,
    locale: string,
  ) => Promise<string | null>;
  /**
   * Full project — required to compile animation (needs the project id and
   * clip fps for the deterministic compiled-clip cache). When omitted, the
   * export is static regardless of `includeAnimation`.
   */
  project?: CalqoProject;
  /** Emit `@keyframes` and wrapper divs for animated layers (default true when
   * a `project` is supplied). A static project produces identical output either
   * way — the flag only exists so a caller can force a settled static HTML. */
  includeAnimation?: boolean;
  /**
   * `standalone` (default) emits a complete HTML document; `snippet` emits only
   * a scoped `<style>` plus the artboard `<div>`, safe to paste into a host page
   * (keyframe/class names are hash-scoped so they never collide) (AN-3.2).
   */
  mode?: 'standalone' | 'snippet';
}

/** Animation context threaded through {@link layerHtml}: which rendered layers
 * get an animation wrapper, and where downgrade warnings accumulate. */
interface AnimationContext {
  bindings: Map<string, AnimationCssBinding>;
  /** Text-reveal fragment animation + CSS bindings by layer id (AN-3.5). A text
   * layer here is rendered as per-fragment spans instead of one text node. */
  fragments?: Map<string, { anim: CompiledFragmentAnimation; binding: FragmentCssBinding }>;
  /** Layers whose look changes, by id. */
  paint: Map<string, PaintTrack[]>;
  /** Their finished markup. A layer inside a changing group is asked for often. */
  painted: Map<string, Promise<string>>;
  /** Rules for them, by name. */
  paintCss: Map<string, string>;
  pictures: ReturnType<typeof createDataUrlPool>;
  fps: number;
  durationMs: number;
  scopeId: string;
}

/** Short, stable scope for keyframe/class names, unique per artboard+locale so a
 * multi-artboard/multi-locale batch never collides. */
function animationScope(artboardId: string, locale: string): string {
  let h = 5381;
  const input = `${artboardId}:${locale}`;
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Pre-pass mirroring {@link layerHtml}'s render decisions to collect the boxes
 * of layers that will render as their own DOM element AND carry animation, plus
 * `animationDowngrade` warnings for any animated layer baked into a rasterized
 * ancestor (its motion is lost — the ancestor animates only as one unit).
 * `boxes` are in each layer's own (containing-block-local) coordinates, which is
 * exactly what the wrapper's `inset:0` + centre `transform-origin` expects.
 */
function collectAnimation(
  layer: CalqoLayer,
  boxes: Map<string, LayerBox>,
  warnings: HtmlExportWarning[],
  rasterizedAncestor: boolean,
  topLevel: boolean,
  camera: boolean,
): void {
  if (!layer.visible) return;
  if (layer.space?.surface)
    warnings.push({ tier: 'approximated', code: 'animationDowngrade', layerName: layer.name });
  const moves = !!layer.animation || isTilted(layer.space) || camera;
  const box: LayerBox = { x: layer.x, y: layer.y, w: layer.w, h: layer.h };

  if (rasterizedAncestor) {
    // Baked into an ancestor raster: this layer's own animation cannot survive.
    if (layer.animation) {
      warnings.push({ tier: 'approximated', code: 'animationDowngrade', layerName: layer.name });
    }
    if (isGroupLayer(layer)) {
      layer.children.forEach((c) => collectAnimation(c, boxes, warnings, true, false, false));
    }
    return;
  }

  const reason = rasterReasonForLayer(layer);
  if (reason) {
    // Rasterizes to a single image. Only positionable (and thus animatable as a
    // unit) at the top level; nested raster-needing layers are not rendered.
    if (!topLevel && reason !== 'effects') return;
    if (moves) boxes.set(layer.id, box);
    if (isGroupLayer(layer)) {
      layer.children.forEach((c) => collectAnimation(c, boxes, warnings, true, false, false));
    }
    return;
  }

  if (moves) boxes.set(layer.id, box);
  if (isGroupLayer(layer)) {
    layer.children.forEach((c) => collectAnimation(c, boxes, warnings, false, false, false));
  }
}

/** Wrap a rendered layer's markup in its animation wrapper `<div>` when the
 * layer has a compiled binding; otherwise return the markup untouched. The
 * wrapper spans its containing block (`inset:0`) so the inner element keeps its
 * document geometry and only the wrapper is animated (§4.2 / AN-3.2). */
function wrapAnimated(
  layer: CalqoLayer,
  markup: string,
  anim: AnimationContext | undefined,
): string {
  if (!markup) return markup;
  const binding = anim?.bindings.get(layer.id);
  const css = blendCss(layer);
  if (!binding) {
    const rest = restingOverride(layer);
    if (!rest) return markup;
    const x = round(layer.x + layer.w / 2);
    const y = round(layer.y + layer.h / 2);
    return `<div style="position:absolute;inset:0;pointer-events:none;transform-origin:${x}px ${y}px;${restCss(rest, layer)}${css}">${markup}</div>`;
  }
  // Blend on the animated wrapper so the transformed element can still
  // sample its backdrop. The inner layer has already been rendered normally.
  const shine = binding.shineClass
    ? `<div class="${binding.shineClass}" aria-hidden="true" inert>${markup}</div>`
    : '';
  return `<div class="${binding.wrapperClass}" data-calqo-layer-id="${escapeMarkup(layer.id)}"${css ? ` style="${css}"` : ''}>${markup}${shine}</div>`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(blob);
  });
}

/** Default per-layer rasterizer: the existing raster pipeline scoped to a
 * single layer on a transparent artboard-sized canvas. */
async function defaultRasterizeLayer(
  layer: CalqoLayer,
  artboard: CalqoArtboard,
  locale: string,
): Promise<string | null> {
  try {
    const blob = await exportArtboardRaster({
      artboard: { ...artboard, layers: [layer] },
      locale,
      format: 'png',
      pixelRatio: 2,
      transparent: true,
    });
    return await blobToDataUrl(blob);
  } catch {
    return null;
  }
}

function warnIsolation(
  layer: CalqoLayer,
  reason: HtmlRasterReason | null,
  warnings: HtmlExportWarning[],
) {
  if (
    isGroupLayer(layer) &&
    !isolatedGroup(layer) &&
    (reason === 'group' ||
      layer.rotation ||
      layer.opacity !== 1 ||
      layer.animation)
  ) {
    warnings.push({
      tier: 'approximated',
      code: 'blendIsolation',
      layerName: layer.name,
    });
  }
}

/** Why a layer needs the rasterized fallback, or null when it exports natively. */
export function rasterReasonForLayer(
  layer: CalqoLayer,
): HtmlRasterReason | null {
  if (
    layer.space?.surface ||
    layer.effects?.stack?.length ||
    layer.effects?.shadow ||
    (layer.type !== 'image' && layer.effects?.blur)
  )
    return 'effects';
  if (isGroupLayer(layer)) {
    return layer.children.some((child) => {
      const reason = rasterReasonForLayer(child);
      return reason !== null && reason !== 'effects';
    })
      ? 'group'
      : null;
  }
  if (layer.sticker) return 'sticker';
  if (layer.type === 'image') {
    if (layer.crop) return 'crop';
    if (layer.frame) return 'frame';
    if (layer.filters) return 'filters';
    if (layer.backgroundRemoval) return 'backgroundRemoval';
    if (
      layer.mask &&
      layer.mask.shape !== 'rounded' &&
      layer.mask.shape !== 'circle' &&
      layer.mask.shape !== 'ellipse'
    ) {
      return 'mask';
    }
    return null;
  }
  if (layer.type === 'shape') {
    if (layer.shape === 'freehand') return 'freehand';
    if (layer.fill.type === 'pattern') return 'patternFill';
    if (layer.fill.type === 'image') return 'imageFill';
    return null;
  }
  if (layer.type === 'list' && layer.marker.kind === 'asset') {
    return 'markerAsset';
  }
  if (layer.type === 'text' && layer.textEffects && !textEffectsCssNative(layer))
    return 'textEffects';
  // Typographic text is laid out run by run; a clipped gradient cannot span
  // positioned runs, so that combination rasterizes.
  if (
    layer.type === 'text' &&
    isRichText(layer) &&
    layer.textEffects?.fill &&
    layer.textEffects.fill.type !== 'solid'
  )
    return 'textEffects';
  return null;
}

/** Gradient fills and caption highlights have CSS forms. Each stays native
 * alone; together, or with shapes, outlines or other fills, they rasterize. */
function textEffectsCssNative(layer: TextLayer): boolean {
  const fx = layer.textEffects ?? {};
  const fill = fx.fill;
  const gradient = fill?.type === 'linear' || fill?.type === 'radial';
  if (fx.extrusion || fx.shape || fx.outlines?.length) return false;
  if (fill && fill.type !== 'solid' && !gradient) return false;
  // Clipped gradient text draws text-shadow over the glyphs.
  if (gradient && (fx.highlight || layer.style.shadow)) return false;
  return true;
}

function boxCss(layer: CalqoLayer): string {
  return `position:absolute;left:${round(layer.x)}px;top:${round(layer.y)}px;width:${round(layer.w)}px;height:${round(layer.h)}px;`;
}

function commonEffectsCss(layer: CalqoLayer): string {
  let css = rotationToCss(layer);
  if (layer.opacity !== 1) css += `opacity:${round(layer.opacity)};`;
  css += blendCss(layer);
  return css;
}

/** Wrap the markup of each piece of a text reveal. The wrapper covers the layer,
 * so the piece keeps its place in it. */
function piecesHtml(
  { anim, binding }: { anim: CompiledFragmentAnimation; binding: FragmentCssBinding },
  piece: (index: number) => string,
): string {
  return anim.fragments
    .map((_, i) => {
      const cls = binding.classes[i];
      return `<span${cls ? ` class="${cls}"` : ''} style="position:absolute;inset:0;display:block">${piece(i)}</span>`;
    })
    .join('');
}

/**
 * Render a text/list layer whose enter slot is a text-reveal preset in pieces,
 * each carrying its own animation class (AN-3.5). The pieces are the runs that
 * still text is made of, cut where the reveal needs it, so they keep emphasis and
 * kerning. Reduced-motion viewers see every piece at rest: the settled text.
 */
function fragmentTextHtml(
  layer: TextLayer | ListLayer,
  reveal: { anim: CompiledFragmentAnimation; binding: FragmentCssBinding },
  locale: string,
): string {
  const rows = textRows(layer, locale).map((row) => ({
    ...row,
    layout: richLayout(row.layer, locale),
  }));
  const solid =
    layer.type === 'text' && layer.textEffects?.fill?.type === 'solid'
      ? `color:${layer.textEffects.fill.color};`
      : '';
  const css =
    boxCss(layer) +
    commonEffectsCss(layer) +
    textStyleToCss(layer.style) +
    solid +
    'white-space:pre;overflow:visible;margin:0;';
  const content = piecesHtml(reveal, (i) => {
    const { part } = reveal.anim.fragments[i];
    if (part.kind === 'marker') {
      if (layer.type !== 'list') return '';
      const row = rows[part.row];
      const size = layer.marker.size ?? layer.style.fontSize;
      return `<span style="position:absolute;left:0;top:${round(row.y)}px;color:${layer.marker.color};font-size:${round(size)}px">${escapeMarkup(markerGlyph(layer.marker))}</span>`;
    }
    if (part.kind === 'highlight') {
      const layout = rows[0].layout;
      return layout && layer.type === 'text'
        ? highlightHtml(layer, layout, part.line)
        : '';
    }
    const { layout, layer: text, x, y } = rows[part.row];
    if (!layout) return '';
    const runs = part.ranges
      .flatMap((range) =>
        layout.runs[range.run]
          ? [runHtml(text.style, layout, cutRun(layout.runs[range.run], range))]
          : [],
      )
      .join('');
    return x || y
      ? `<span style="position:absolute;left:${round(x)}px;top:${round(y)}px">${runs}</span>`
      : runs;
  });
  return `<div data-layer="${escapeMarkup(layer.name)}" data-calqo-fragments="${reveal.anim.unit}" style="${css}">${content}</div>`;
}

/** More pictures than this for one text would make the file huge. */
const MAX_PIECE_IMAGES = 200;

/** The same for text that CSS cannot draw: a picture per piece. Null when it does
 * not work out. */
async function fragmentImagesHtml(
  layer: CalqoLayer,
  reveal: { anim: CompiledFragmentAnimation; binding: FragmentCssBinding },
  locale: string,
): Promise<string | null> {
  if (reveal.anim.fragments.length > MAX_PIECE_IMAGES) return null;
  const pieces = await rasterizePieces(layer, reveal.anim, locale).catch(
    () => null,
  );
  if (!pieces?.some(Boolean)) return null;
  const css =
    boxCss(layer) +
    rotationToCss(layer) +
    blendCss(layer) +
    `opacity:${layer.opacity};`;
  const content = piecesHtml(reveal, (i) => {
    const piece = pieces[i];
    return piece
      ? `<img alt="" src="${piece.dataUrl}" style="position:absolute;left:${piece.x}px;top:${piece.y}px;width:${piece.width}px;height:${piece.height}px" />`
      : '';
  });
  const label =
    layer.type === 'text' || layer.type === 'list'
      ? textRows(layer, locale)
          .map((row) => layerTextValue(row.layer, locale))
          .join('\n')
      : '';
  return `<div data-layer="${escapeMarkup(layer.name)}" data-rasterized="pieces" role="img" aria-label="${escapeMarkup(label || layer.name)}" style="${css}">${content}</div>`;
}

type TextLayout = NonNullable<ReturnType<typeof richLayout>>;

function highlightHtml(layer: TextLayer, layout: TextLayout, index: number): string {
  const highlight = layer.textEffects?.highlight;
  const line = layout.lines[index];
  if (!highlight || !line?.text.trim() || line.width <= 0) return '';
  const color =
    highlight.opacity < 1
      ? `color-mix(in srgb, ${highlight.color} ${round(highlight.opacity * 100)}%, transparent)`
      : highlight.color;
  return `<span aria-hidden="true" style="position:absolute;left:${round(line.x - highlight.padding)}px;top:${round(line.y)}px;width:${round(line.width + highlight.padding * 2)}px;height:${round(layout.lineHeightPx)}px;background:${color};border-radius:${round(highlight.radius)}px"></span>`;
}

function runHtml(base: TextStyle, layout: TextLayout, run: RichGlyphRun): string {
  const lh = layout.lineHeightPx;
  const s = run.style;
  let css = `position:absolute;top:${round(run.y - lh / 2)}px;line-height:${round(lh)}px;height:${round(lh)}px;`;
  if (s.fontFamily !== base.fontFamily)
    css += `font-family:'${s.fontFamily.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}', system-ui, sans-serif;`;
  if (String(s.fontWeight) !== String(base.fontWeight)) css += `font-weight:${s.fontWeight};`;
  if (s.fontStyle !== base.fontStyle) css += `font-style:${s.fontStyle};`;
  if (s.textDecoration !== base.textDecoration) css += `text-decoration:${s.textDecoration};`;
  if (s.letterSpacing !== base.letterSpacing) css += `letter-spacing:${round(s.letterSpacing)}px;`;
  if (run.color) css += `color:${run.color};`;
  if (run.charX && (base.kerningPairs?.length || base.align === 'justify'))
    return Array.from(run.text)
      .map(
        (ch, k) =>
          `<span style="${css}left:${round(run.x + run.charX![k])}px">${escapeMarkup(ch)}</span>`,
      )
      .join('');
  return `<span style="${css}left:${round(run.x)}px">${escapeMarkup(run.text)}</span>`;
}

/** Typographic text (1.2) as positioned runs: the same line breaks and
 * emphasis as the canvas, still real, selectable text. */
function richTextHtml(layer: TextLayer, locale: string): string {
  const layout = richLayout(layer, locale);
  if (!layout) return '';
  const fx = layer.textEffects;
  const base = layer.style;
  const solid = fx?.fill?.type === 'solid' ? fx.fill.color : undefined;
  const css =
    boxCss(layer) +
    commonEffectsCss(layer) +
    textStyleToCss(base) +
    (solid ? `color:${solid};` : '') +
    'white-space:pre;overflow:visible;margin:0;';
  const content = [
    ...layout.lines.map((_, i) => highlightHtml(layer, layout, i)),
    ...layout.runs.map((run) => runHtml(base, layout, run)),
  ].join('');
  return `<p data-layer="${escapeMarkup(layer.name)}" style="${css}">${content}</p>`;
}

function textLayerHtml(layer: TextLayer, locale: string): string {
  if (isRichText(layer)) return richTextHtml(layer, locale);
  const value = layer.text[locale] ?? Object.values(layer.text)[0] ?? '';
  const vAlign = layer.style.verticalAlign ?? 'top';
  const align =
    vAlign === 'middle' ? 'center' : vAlign === 'bottom' ? 'flex-end' : 'flex-start';
  const fx = layer.textEffects;
  const fill = fx?.fill;
  let fillCss = '';
  if (fill?.type === 'solid') fillCss = `color:${fill.color};`;
  else if (fill && (fill.type === 'linear' || fill.type === 'radial'))
    fillCss = `background:${fillToCss(fill, layer.w, layer.h)};-webkit-background-clip:text;background-clip:text;color:transparent;`;
  const css =
    boxCss(layer) +
    commonEffectsCss(layer) +
    textStyleToCss(layer.style) +
    fillCss +
    `display:flex;flex-direction:column;justify-content:${align};white-space:pre-wrap;overflow-wrap:break-word;overflow:hidden;`;
  let content = escapeMarkup(value);
  const highlight = fx?.highlight;
  if (highlight) {
    const color =
      highlight.opacity < 1
        ? `color-mix(in srgb, ${highlight.color} ${round(highlight.opacity * 100)}%, transparent)`
        : highlight.color;
    // A block child of the flex column keeps the inline box wrapping per line.
    content = `<span style="display:block"><span style="background:${color};padding:0 ${round(highlight.padding)}px;border-radius:${round(highlight.radius)}px;-webkit-box-decoration-break:clone;box-decoration-break:clone">${content}</span></span>`;
  }
  return `<p data-layer="${escapeMarkup(layer.name)}" style="${css}">${content}</p>`;
}

function listLayerHtml(layer: ListLayer, locale: string): string {
  const vAlign = layer.style.verticalAlign ?? 'top';
  const align =
    vAlign === 'middle' ? 'center' : vAlign === 'bottom' ? 'flex-end' : 'flex-start';
  const css =
    boxCss(layer) +
    commonEffectsCss(layer) +
    textStyleToCss(layer.style) +
    `display:flex;flex-direction:column;justify-content:${align};overflow:hidden;margin:0;padding:0;list-style:none;`;
  const glyph = layer.marker.kind === 'none' ? '' : markerGlyph(layer.marker);
  const markerSize = layer.marker.size ?? layer.style.fontSize;
  const rows = layer.items
    .map((row) => {
      const value = row.text[locale] ?? Object.values(row.text)[0] ?? '';
      const marker = glyph
        ? `<span style="color:${layer.marker.color};font-size:${round(markerSize)}px;margin-right:${round(layer.markerGap)}px;flex:none">${escapeMarkup(glyph)}</span>`
        : '';
      return `<li style="display:flex;align-items:baseline">${marker}<span style="white-space:pre-wrap;overflow-wrap:break-word">${escapeMarkup(value)}</span></li>`;
    })
    .join('');
  return `<ul data-layer="${escapeMarkup(layer.name)}" style="${css}">${rows}</ul>`;
}

function imageLayerHtml(
  layer: ImageLayer,
  assets: RenderAssets<string>,
  warnings: HtmlExportWarning[],
): string {
  const dataUrl = assets.get(layer.assetId);
  if (!dataUrl) {
    warnings.push({ tier: 'error', code: 'missingAsset', layerName: layer.name });
    return '';
  }
  const fit =
    layer.fit === 'contain' ? 'contain' : layer.fit === 'stretch' ? 'fill' : 'cover';
  let css =
    boxCss(layer) +
    commonEffectsCss(layer) +
    `object-fit:${fit};display:block;`;
  if (layer.focalPoint) {
    css += `object-position:${round(layer.focalPoint.x * 100)}% ${round(layer.focalPoint.y * 100)}%;`;
  }
  if (layer.mask?.shape === 'rounded') {
    css += `border-radius:${round(layer.mask.radius ?? 0)}px;`;
  } else if (layer.mask?.shape === 'ellipse') {
    css += 'border-radius:50%;';
  } else if (layer.mask?.shape === 'circle') {
    css += `clip-path:circle(${round(Math.min(layer.w, layer.h) / 2)}px at 50% 50%);`;
  }
  return `<img data-layer="${escapeMarkup(layer.name)}" alt="${escapeMarkup(layer.name)}" src="${dataUrl}" style="${css}" />`;
}

/** Shapes and SVG layers keep their exact geometry by embedding the shared SVG
 * serializer's markup inside a positioned inline `<svg>`. The wrapper spans the
 * container so the layer's own translate/rotate transform stays untouched. */
function inlineSvgLayerHtml(
  layer: CalqoLayer,
  containerW: number,
  containerH: number,
  assets: RenderAssets<string>,
  locale: string,
  warnings: HtmlExportWarning[],
): string {
  const svgWarnings: string[] = [];
  const markup = serializeLayer({ ...layer, blendMode: 'normal' }, assets, locale, svgWarnings);
  if (svgWarnings.length > 0) {
    warnings.push({ tier: 'approximated', code: 'vectorApproximation', layerName: layer.name });
  }
  if (!markup) return '';
  return `<svg data-layer="${escapeMarkup(layer.name)}" xmlns="http://www.w3.org/2000/svg" width="${round(containerW)}" height="${round(containerH)}" viewBox="0 0 ${round(containerW)} ${round(containerH)}" style="position:absolute;left:0;top:0;overflow:visible;pointer-events:none;${blendCss(layer)}">${markup}</svg>`;
}

/** Whether a shape layer converts to a plain CSS div (solid/gradient rect or
 * ellipse without a stroke); anything else vector-shaped goes to inline SVG. */
function shapeIsCssNative(layer: CalqoLayer): boolean {
  if (layer.type !== 'shape') return false;
  if (layer.shape !== 'rect' && layer.shape !== 'ellipse') return false;
  if (layer.stroke && layer.stroke.width > 0) return false;
  return fillToCss(layer.fill, layer.w, layer.h) !== null;
}

function shapeDivHtml(
  layer: Extract<CalqoLayer, { type: 'shape' }>,
): string {
  const background = fillToCss(layer.fill, layer.w, layer.h) ?? 'transparent';
  let css =
    boxCss(layer) + commonEffectsCss(layer) + `background:${background};`;
  if (layer.shape === 'ellipse') css += 'border-radius:50%;';
  else if (layer.cornerRadius || layer.cornerRadii) {
    const radii = layerCornerRadii(layer);
    css += `border-radius:${radii.map((r) => `${round(r)}px`).join(' ')};`;
  }
  return `<div data-layer="${escapeMarkup(layer.name)}" style="${css}"></div>`;
}

interface LayerContext {
  artboard: CalqoArtboard;
  assets: RenderAssets<string>;
  locale: string;
  warnings: HtmlExportWarning[];
  rasterizeLayer: NonNullable<HtmlLayoutOptions['rasterizeLayer']>;
  containerW: number;
  containerH: number;
  topLevel: boolean;
  anim?: AnimationContext;
}

/** A layer in the page, with the changes to its look. */
function layerHtml(layer: CalqoLayer, context: LayerContext): Promise<string> {
  const { anim } = context;
  const tracks = anim?.paint.get(layer.id);
  if (!anim || !tracks) return stillHtml(layer, context);
  let done = anim.painted.get(layer.id);
  if (!done) {
    done = paintedHtml(layer, tracks, anim, context);
    anim.painted.set(layer.id, done);
  }
  return done;
}

/** Looks that need a new picture each. */
const MAX_LOOK_IMAGES = 48;
/** Markup and rules for one layer, without its pictures. */
const MAX_LOOK_CHARS = 6_000_000;

async function paintedHtml(
  layer: CalqoLayer,
  tracks: PaintTrack[],
  anim: AnimationContext,
  context: LayerContext,
): Promise<string> {
  const { pictures, durationMs, fps } = anim;
  const own = new Map(anim.paint);
  own.delete(layer.id);
  const still = { ...context, anim: { ...anim, paint: own } };
  const draw = async (at: CalqoLayer, warnings = context.warnings) =>
    pictures.take(await stillHtml(at, { ...still, warnings }));
  const rest = await draw(layer);
  if (!rest) return rest;

  const count = frameCountFor(durationMs, fps);
  const values: PaintValues[] = [];
  const frames: PaintFrame[] = [];
  const known = new Map<string, number>();
  for (let i = 0; i <= count; i++) {
    const tMs = Math.min((i / fps) * 1000, durationMs);
    const value = paintValuesAt(tracks, tMs / durationMs);
    const key = JSON.stringify(value);
    let look = known.get(key);
    if (look === undefined) {
      look = values.push(value) - 1;
      known.set(key, look);
    }
    frames.push({
      percent: Math.round((tMs / durationMs) * 1e8) / 1e6,
      look,
    });
  }

  const looks: string[] = [];
  const failed: HtmlExportWarning[] = [];
  const before = pictures.count();
  // The first and the last look tell whether this layer needs pictures.
  const drawn = new Map<number, string>();
  for (const at of new Set([0, Math.floor(values.length / 2), values.length - 1]))
    drawn.set(at, await draw(paintLayer(layer, values[at]), failed));
  let shown = frames;
  if (pictures.count() > before && values.length > MAX_LOOK_IMAGES) {
    const every = Math.ceil(frames.length / MAX_LOOK_IMAGES);
    shown = frames.filter((_, i) => i % every === 0 || i === frames.length - 1);
  }
  const renumbered = new Map<number, number>();
  let size = 0;
  for (const { look } of shown) {
    if (renumbered.has(look)) continue;
    const markup =
      drawn.get(look) ?? (await draw(paintLayer(layer, values[look]), failed));
    renumbered.set(look, looks.push(markup) - 1);
    size += markup.length;
    if (size > MAX_LOOK_CHARS || !markup) break;
  }
  if (size > MAX_LOOK_CHARS || looks.some((markup) => !markup)) {
    context.warnings.push({
      tier: 'approximated',
      code: 'animationDowngrade',
      layerName: layer.name,
    });
    return pictures.put(rest);
  }
  const { html, css } = paintMarkup(
    rest,
    looks,
    shown.map(({ percent, look }) => ({ percent, look: renumbered.get(look)! })),
    `calqo-p${anim.scopeId}-${sanitizeId(layer.id)}`,
    durationMs,
  );
  anim.paintCss.set(layer.id, pictures.put(css));
  return pictures.put(html);
}

async function stillHtml(
  layer: CalqoLayer,
  context: LayerContext,
): Promise<string> {
  if (!layer.visible) return '';
  if (layer.type === 'chart') layer = chartGroup(layer, context.locale);
  const { artboard, assets, locale, warnings } = context;
  if (
    context.anim?.bindings.has(layer.id) &&
    layer.blendMode &&
    layer.blendMode !== 'normal'
  ) {
    layer = { ...layer, blendMode: 'normal' };
  }

  const reason = rasterReasonForLayer(layer);
  if (layer.layerMask && !layer.layerMask.disabled && reason !== 'effects') {
    const mask = await loadMask(layer, locale);
    if (mask) {
      const local: CalqoLayer = {
        ...layer,
        x: 0,
        y: 0,
        rotation: 0,
        opacity: 1,
        blendMode: 'normal',
        layerMask: undefined,
      };
      const css =
        boxCss(layer) +
        commonEffectsCss(layer) +
        'mask-image:url(' +
        mask.toDataURL() +
        ');mask-size:100% 100%;mask-repeat:no-repeat;';
      const content = await layerHtml(local, {
        ...context,
        artboard: {
          ...artboard,
          width: Math.ceil(layer.w),
          height: Math.ceil(layer.h),
        },
        containerW: layer.w,
        containerH: layer.h,
        topLevel: true,
      });
      return `<div style="${css}">${content}</div>`;
    }
  }
  warnIsolation(layer, reason, warnings);
  const reveal = context.anim?.fragments?.get(layer.id);
  if (reveal && reason) {
    const pieces = await fragmentImagesHtml(layer, reveal, locale);
    if (pieces) {
      warnings.push({
        tier: 'rasterized',
        code: 'rasterized',
        layerName: layer.name,
        reason,
      });
      return pieces;
    }
  }
  if (reason === 'effects') {
    if (reveal)
      warnings.push({
        tier: 'approximated',
        code: 'animationDowngrade',
        layerName: layer.name,
      });
    const raster = await rasterizeEffects(layer, artboard, locale);
    if (!raster) {
      warnings.push({
        tier: 'error',
        code: 'renderFailed',
        layerName: layer.name,
        reason,
      });
      return '';
    }
    const { dataUrl, x, y, width, height } = raster;
    warnings.push({
      tier: 'rasterized',
      code: 'rasterized',
      layerName: layer.name,
      reason,
    });
    const css =
      boxCss(layer) +
      rotationToCss(layer) +
      blendCss(layer) +
      `opacity:${layer.opacity};`;
    return `<div data-layer="${escapeMarkup(layer.name)}" data-rasterized="effects" style="${css}"><img alt="${escapeMarkup(layer.name)}" src="${dataUrl}" style="position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px" /></div>`;
  }
  if (reason) {
    // Rasterized fallback is only positionable at the top level (nested layers
    // are group-relative); groups with raster-needing children rasterize whole.
    if (!context.topLevel) return '';
    if (reveal)
      warnings.push({
        tier: 'approximated',
        code: 'animationDowngrade',
        layerName: layer.name,
      });
    const source: CalqoLayer =
      (layer.blendMode && layer.blendMode !== 'normal') || layer.space
        ? // The element around the picture stands in space.
          { ...layer, blendMode: 'normal', space: undefined }
        : layer;
    const card = source.type === 'group' && isCard(source) ? source : null;
    const sides = card
      ? [false, true].map((back) => ({
          ...card,
          children: card.children
            .filter((child) => !!child.back === back)
            .map((child) => ({ ...child, back: undefined })),
        }))
      : [source];
    const pictures: string[] = [];
    for (const side of sides) {
      const dataUrl = await context.rasterizeLayer(side, artboard, locale);
      if (dataUrl) pictures.push(dataUrl);
    }
    if (pictures.length < sides.length) {
      warnings.push({
        tier: 'error',
        code: 'renderFailed',
        layerName: layer.name,
        reason,
      });
      return '';
    }
    warnings.push({
      tier: 'rasterized',
      code: 'rasterized',
      layerName: layer.name,
      reason,
    });
    const images = pictures.map(
      (dataUrl) =>
        `<img data-layer="${escapeMarkup(layer.name)}" data-rasterized="${escapeMarkup(reason)}" alt="${escapeMarkup(layer.name)}" src="${dataUrl}" style="position:absolute;left:0;top:0;width:${round(artboard.width)}px;height:${round(artboard.height)}px;display:block;${blendCss(layer)}" />`,
    );
    return layer.type === 'group' && card
      ? cardHtml(layer, { front: images[0], back: images[1] }, context.anim, true)
      : images[0];
  }

  if (isGroupLayer(layer)) {
    const children = await Promise.all(
      layer.children.map(async (child) =>
        wrapAnimated(
          child,
          await layerHtml(child, {
            ...context,
            containerW: layer.w,
            containerH: layer.h,
            topLevel: false,
          }),
          context.anim,
        ),
      ),
    );
    const css = boxCss(layer) + commonEffectsCss(layer);
    return `<div data-layer="${escapeMarkup(layer.name)}" style="${css}">${
      isCard(layer)
        ? cardHtml(
            layer,
            {
              front: children.filter((_, i) => !layer.children[i].back).join(''),
              back: children.filter((_, i) => layer.children[i].back).join(''),
            },
            context.anim,
          )
        : children.join('')
    }</div>`;
  }

  if (reveal && (layer.type === 'text' || layer.type === 'list')) {
    return fragmentTextHtml(layer, reveal, locale);
  }
  if (layer.type === 'text') return textLayerHtml(layer, locale);
  if (layer.type === 'list') return listLayerHtml(layer, locale);
  if (layer.type === 'image') return imageLayerHtml(layer, assets, warnings);
  if (layer.type === 'shape' && shapeIsCssNative(layer)) {
    return shapeDivHtml(layer);
  }
  // Remaining vector content (lines, polygons, arrows, stroked rects/ellipses,
  // svg layers) keeps exact geometry as inline SVG.
  return inlineSvgLayerHtml(
    layer,
    context.containerW,
    context.containerH,
    assets,
    locale,
    warnings,
  );
}

/** A card has one element for each side. The turned layer around them shows its
 * back mirrored, so the back is mirrored once more. */
function cardHtml(
  layer: GroupLayer,
  content: { front: string; back: string },
  anim: AnimationContext | undefined,
  /** The content lies on the whole board, not in the box of the card. */
  onBoard = false,
): string {
  const rest = restingOverride(layer);
  const sides = anim?.bindings.get(layer.id)?.sides;
  const over = sides?.upsideDown ?? rest?.upsideDown;
  const middle = onBoard
    ? `transform-origin:${round(layer.x)}px ${round(layer.y)}px;`
    : '';
  const mirror = `scale${over ? 'Y' : 'X'}(-1)`;
  const shift = `translate(${over ? 0 : round(layer.w)}px, ${over ? round(layer.h) : 0}px)`;
  const turn = round(layer.rotation);
  const flipped = onBoard
    ? `rotate(${turn}deg) ${shift} ${mirror} rotate(${-turn}deg)`
    : mirror;
  const side = (back: boolean) =>
    `<div${sides ? ` class="${back ? sides.back : sides.front}"` : ''} style="position:absolute;inset:0;${
      !!rest?.back === back ? '' : 'visibility:hidden;'
    }${back ? `${middle}transform:${flipped};` : ''}">${back ? content.back : content.front}</div>`;
  return side(false) + side(true);
}

function backgroundHtml(
  { background, width, height }: CalqoArtboard,
  assets: RenderAssets<string>,
): { css: string; node: string } {
  if (background.type === 'image') {
    const dataUrl = assets.get(background.assetId);
    const fit =
      background.fit === 'contain'
        ? 'contain'
        : background.fit === 'stretch'
          ? 'fill'
          : 'cover';
    const node = dataUrl
      ? `<img alt="" src="${dataUrl}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};display:block" />`
      : '';
    return { css: 'background:#FFFFFF;', node };
  }
  return {
    css: `background:${fillToCss(background, width, height) ?? '#FFFFFF'};`,
    node: '',
  };
}

export function analyzeHtmlFidelity(artboards: CalqoArtboard[]): HtmlExportWarning[] {
  const warnings: HtmlExportWarning[] = [{ tier: 'caveat', code: 'fontFallback' }];
  const visit = (layer: CalqoLayer) => {
    if (!layer.visible) return;
    const reason = rasterReasonForLayer(layer);
    warnIsolation(layer,reason,warnings);
    if (reason) {
      warnings.push({ tier: 'rasterized', code: 'rasterized', layerName: layer.name, reason });
      return;
    }
    if (isGroupLayer(layer)) layer.children.forEach(visit);
  };
  artboards.forEach((artboard) => artboard.layers.forEach(visit));
  return [...new Map(warnings.map((warning) => [warningIdentity(warning), warning])).values()];
}

export async function exportArtboardHtmlLayout(
  source: CalqoArtboard,
  locale: string,
  options: HtmlLayoutOptions = {},
): Promise<HtmlLayoutResult> {
  const artboard = artboardForLocale(source, locale);
  const warnings: HtmlExportWarning[] = [{ tier: 'caveat', code: 'fontFallback' }];
  const [assets, fontCss] = await Promise.all([
    loadAssetDataUrls(artboard, true),
    embeddedFontCss(artboard),
  ]);
  const resolved = resolveMasks(artboard.layers);
  const rasterizeLayer = options.rasterizeLayer ?? defaultRasterizeLayer;

  // Compile animation (AN-3.1/3.2). Only layers rendered as their own DOM
  // element and carrying animation get a wrapper; children lost to a rasterized
  // ancestor emit an `animationDowngrade` warning instead.
  const includeAnimation = options.includeAnimation ?? true;
  let anim: AnimationContext | undefined;
  let animCss = '';
  if (options.project && includeAnimation) {
    const boxes = new Map<string, LayerBox>();
    for (const layer of resolved) {
      collectAnimation(layer, boxes, warnings, false, true, !!artboard.camera);
    }
    if (boxes.size > 0) {
      const fps = options.project.clipSettings?.fps ?? 30;
      const sceneDurationMs = artboard.timing?.duration ?? 5000;
      const scopeId = animationScope(artboard.id, locale);
      const rests = new Map<string, WrapperOverride>();
      for (const layer of flattenLayers(resolved)) {
        const rest = restingOverride(layer);
        if (rest) rests.set(layer.id, rest);
      }
      const { clip } = compileClipCached({
        projectId: options.project.id,
        artboard,
        locale,
        fps,
        textMetrics: canvasTextMetrics(),
      });
      const compiled = compileAnimationCss({
        clip,
        boxes,
        rests,
        sceneDurationMs,
        scopeId,
      });
      animCss = compiled.css;
      anim = {
        bindings: compiled.bindings,
        paint: new Map(
          (clip.paint ?? [])
            .filter(({ layerId }) => boxes.has(layerId))
            .map(({ layerId, tracks }) => [layerId, tracks]),
        ),
        painted: new Map(),
        paintCss: new Map(),
        pictures: createDataUrlPool(),
        fps,
        durationMs: sceneDurationMs,
        scopeId,
      };

      // Text-reveal fragments (AN-3.5): one @keyframes per fragment plus a
      // per-fragment binding used to render spans. Present only when a text
      // layer carries an enabled reveal preset.
      const fragmentCss = compileFragmentCss(clip.fragments, fps, sceneDurationMs, scopeId);
      if (fragmentCss.bindings.size > 0 && clip.fragments) {
        animCss = [animCss, fragmentCss.css].filter(Boolean).join('\n');
        const fragMap = new Map<
          string,
          { anim: CompiledFragmentAnimation; binding: FragmentCssBinding }
        >();
        for (const fa of clip.fragments) {
          const binding = fragmentCss.bindings.get(fa.layerId);
          if (binding) fragMap.set(fa.layerId, { anim: fa, binding });
        }
        anim.fragments = fragMap;
      }
    }
  }

  const nodes: string[] = [];
  for (const layer of resolved) {
    nodes.push(
      wrapAnimated(
        layer,
        await layerHtml(layer, {
          artboard,
          assets,
          locale,
          warnings,
          rasterizeLayer,
          containerW: artboard.width,
          containerH: artboard.height,
          topLevel: true,
          anim,
        }),
        anim,
      ),
    );
  }

  if (anim?.paintCss.size)
    animCss = [animCss, ...anim.paintCss.values()].filter(Boolean).join('\n');

  const background = backgroundHtml(artboard, assets);
  const unique = [...new Map(warnings.map((warning) => [warningIdentity(warning), warning])).values()];
  const title = escapeMarkup(options.title ?? artboard.name);
  const notes = unique.map((warning) => `  - ${warning.tier}:${warning.code}${warning.reason ? `:${warning.reason}` : ''}${warning.layerName ? ` (${warning.layerName})` : ''}`).join('\n');
  const fontNote = fontCss
    ? 'Web font files used by this artboard are embedded in this document.'
    : 'Fonts are referenced by family name and must be available on the viewing system.';

  const artboardDiv = `<div class="calqo-artboard" data-calqo-artboard-id="${escapeMarkup(artboard.id)}" style="position:relative;width:${round(artboard.width)}px;height:${round(artboard.height)}px;overflow:hidden;${background.css}">
${background.node}${nodes.filter(Boolean).join('\n')}
    </div>`;

  // Snippet mode: only a scoped <style> plus the artboard div. Keyframe/class
  // names are hash-scoped so pasting into a host page cannot collide (AN-3.2).
  if (options.mode === 'snippet') {
    const styleInner = [fontCss, '.calqo-artboard * { margin: 0; box-sizing: border-box; }', animCss]
      .filter(Boolean)
      .join('\n      ');
    const snippet = `<style>
      ${styleInner}
    </style>
    ${artboardDiv}`;
    return { html: snippet, warnings: unique };
  }

  const html = `<!doctype html>
<html lang="${escapeMarkup(locale || 'en')}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <!--
Exported from Calqo as editable HTML.
${fontNote}
Export notes:
${notes}
    -->
    <style>
      ${fontCss}
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0b0c; }
      .calqo-artboard * { margin: 0; box-sizing: border-box; }
      ${animCss}
    </style>
  </head>
  <body>
    ${artboardDiv}
  </body>
</html>`;

  return { html, warnings: unique };
}
