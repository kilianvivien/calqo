import type { Node } from 'konva/lib/Node';
import { Group } from 'konva/lib/Group';
import { Rect } from 'konva/lib/shapes/Rect';
import type { CalqoLayer, LocaleCode, TextLayer } from '@/lib/schema';
import {
  applyLayerBlurAttrs,
  cacheBlurredNode,
} from '@/editor/canvas/layerBlur';
import { RichText, type RichTextConfig } from '@/editor/canvas/richTextNode';
import { WarpText, type WarpTextConfig } from '@/editor/canvas/warpText';
import { textNodeSpecs } from '@/editor/typography/textEffectsRender';
import type { RichGlyphRun } from '@/editor/typography/richText';
import { buildNode, renderMask } from '@/editor/export/rasterExport';
import type { RenderAssets } from '@/editor/assets/renderAssets';
import { textRows } from './textPieces';
import { applyWrapperOverride, resetWrapper, type LayerBox } from './wrapperNode';
import type {
  CompiledFragment,
  CompiledFragmentAnimation,
  GlyphRange,
  WrapperOverride,
} from './types';

/**
 * Text-reveal rendering (AN-3.5). The layer is drawn with the same stack as when
 * it is still: highlight, sticker, outlines, glyphs. Each part of that stack is
 * cut into the reveal's pieces, and every piece sits in a wrapper group that the
 * playback or export loop moves. The settled state is the finished text.
 *
 * Fills keep the layer's own space, so a gradient runs across the whole text and
 * not across every letter.
 */
export interface FragmentNodeHandles {
  /** Takes the place of the layer's own node. */
  container: Group;
  /** The wrappers of each fragment, by fragment index. A fragment has one in
   * every part of the stack it is drawn in. */
  wrappers: Group[][];
  /** Fragment boxes relative to the layer. */
  boxes: LayerBox[];
}

/** The characters `from` up to `to` of a laid-out run. */
export function cutRun(
  run: RichGlyphRun,
  { from, to }: Pick<GlyphRange, 'from' | 'to'>,
): RichGlyphRun {
  const chars = Array.from(run.text);
  const offsets = run.offsets ?? run.charX ?? [];
  const start = offsets[from] ?? 0;
  const end = to < chars.length ? (offsets[to] ?? run.width) : run.width;
  const { charX, offsets: _offsets, ...rest } = run;
  return {
    ...rest,
    text: chars.slice(from, to).join(''),
    x: run.x + start,
    width: end - start,
    ...(charX ? { charX: charX.slice(from, to).map((x) => x - start) } : {}),
  };
}

function glyphNode(
  kind: 'rich' | 'warp',
  config: RichTextConfig | WarpTextConfig,
  ranges: GlyphRange[],
): Node {
  if (kind === 'warp') {
    const { glyphs, ...rest } = config as WarpTextConfig;
    return new WarpText({
      ...rest,
      glyphs: ranges.flatMap(({ from, to }) => glyphs.slice(from, to)),
    });
  }
  const { runs, ...rest } = config as RichTextConfig;
  return new RichText({
    ...rest,
    lines: [],
    runs: ranges.flatMap((range) =>
      runs[range.run] ? [cutRun(runs[range.run], range)] : [],
    ),
  });
}

/** Add one text block, back to front, each piece in its own wrapper. */
function addText(
  parent: Group,
  layer: TextLayer,
  locale: LocaleCode,
  images: RenderAssets<HTMLImageElement>,
  fragments: readonly CompiledFragment[],
  row: number,
  wrap: (index: number, node: Node, parent: Group) => void,
) {
  const fill = layer.textEffects?.fill;
  const image = fill?.type === 'image' ? images.get(fill.assetId) : null;
  for (const spec of textNodeSpecs(layer, locale, image)) {
    if (spec.kind === 'rect') {
      const index = fragments.findIndex(
        ({ part }) =>
          part.kind === 'highlight' && spec.key === `hl${part.line}`,
      );
      const node = new Rect(spec.config);
      if (index < 0) parent.add(node);
      else wrap(index, node, parent);
      continue;
    }
    if (spec.kind === 'text') continue;
    fragments.forEach(({ part }, index) => {
      if (part.kind === 'glyphs' && part.row === row)
        wrap(index, glyphNode(spec.kind, spec.config, part.ranges), parent);
    });
  }
}

/** Build the pieces of a text or list layer whose text is revealed. Returns null
 * for any other layer. */
export function buildFragmentContainer(
  layer: CalqoLayer,
  { fragments }: CompiledFragmentAnimation,
  images: RenderAssets<HTMLImageElement>,
  locale: LocaleCode,
): FragmentNodeHandles | null {
  const wrappers: Group[][] = fragments.map(() => []);
  const wrap = (index: number, node: Node, parent: Group) => {
    const wrapper = new Group();
    wrapper.add(node as Rect);
    parent.add(wrapper);
    wrappers[index].push(wrapper);
  };
  let container: Group;
  if (layer.type === 'list') {
    // The list draws itself. Its rows make way for their pieces.
    const list = buildNode(layer, images, locale);
    if (!(list instanceof Group)) return null;
    container = list;
    textRows(layer, locale).forEach(({ layer: text, x, y }, row) => {
      list.findOne(`.row-${row}`)?.destroy();
      const marker = list.findOne(`.marker-${row}`);
      const index = fragments.findIndex(
        ({ part }) => part.kind === 'marker' && part.row === row,
      );
      if (marker && index >= 0) {
        marker.remove();
        wrap(index, marker, list);
      }
      const block = new Group({ x, y });
      list.add(block);
      addText(block, text, locale, images, fragments, row, wrap);
    });
  } else if (layer.type === 'text') {
    container = new Group({
      x: layer.x,
      y: layer.y,
      rotation: layer.rotation,
      opacity: layer.opacity,
    });
    if (layer.blendMode && layer.blendMode !== 'normal')
      container.globalCompositeOperation(layer.blendMode);
    const [text] = textRows(layer, locale);
    addText(container, text.layer, locale, images, fragments, 0, wrap);
    applyLayerBlurAttrs(container, layer, renderMask(layer, images, locale));
  } else return null;
  return {
    container,
    wrappers,
    // A list row's pieces hang in a group at the row, so their boxes do too.
    boxes: fragments.map(({ x, y, w, h, part }) => {
      const block = part.kind === 'glyphs' && layer.type === 'list'
        ? wrappers[fragments.findIndex((f) => f.part === part)][0]?.getParent()
        : null;
      return { x: x - (block?.x() ?? 0), y: y - (block?.y() ?? 0), w, h };
    }),
  };
}

export function applyFragmentOverrides(
  handles: FragmentNodeHandles,
  overrides: readonly WrapperOverride[],
): void {
  handles.wrappers.forEach((wrappers, i) => {
    const override = overrides[i];
    if (override)
      for (const wrapper of wrappers)
        applyWrapperOverride(wrapper, override, handles.boxes[i]);
  });
  refreshEffects(handles);
}

export function resetFragments(handles: FragmentNodeHandles): void {
  for (const wrapper of handles.wrappers.flat()) resetWrapper(wrapper);
  refreshEffects(handles);
}

/** Pieces move inside the text's own effects and mask, so those are redone. */
function refreshEffects({ container }: FragmentNodeHandles) {
  if (container.filters()?.length) cacheBlurredNode(container);
}
