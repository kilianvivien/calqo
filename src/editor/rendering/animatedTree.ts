import { Group } from 'konva/lib/Group';
import type { Node } from 'konva/lib/Node';
import type { Shape } from 'konva/lib/Shape';
import type { CalqoLayer, LocaleCode } from '@/lib/schema';
import type { RenderAssets } from '@/editor/assets/renderAssets';
import { isTilted } from '@/editor/animation/space';
import {
  buildFlatNode,
  buildNode,
  cacheFilteredNodes,
  type BuildChild,
} from '@/editor/export/rasterExport';
import { cacheBlurredNode } from '@/editor/canvas/layerBlur';
import {
  applyFragmentOverrides,
  buildFragmentContainer,
  resetFragments,
  type FragmentNodeHandles,
} from '@/editor/animation/fragmentNodes';
import {
  paintLayer,
  samePaint,
  type PaintValues,
} from '@/editor/animation/paint';
import {
  applyWrapperOverride,
  resetWrapper,
  restWrapper,
  type LayerBox,
} from '@/editor/animation/wrapperNode';
import type {
  CompiledFragmentAnimation,
  WrapperOverride,
} from '@/editor/animation/types';

/** Redraw the cached groups around some nodes, innermost first. */
export function refreshCachedAncestors(nodes: Iterable<Node>): void {
  const cached = new Map<Node, number>();
  for (const node of nodes)
    for (let parent = node.getParent(); parent; parent = parent.getParent())
      if (parent.isCached()) cached.set(parent, parent.getDepth());
  for (const [node] of [...cached].sort((a, b) => b[1] - a[1]))
    cacheBlurredNode(node);
}

/**
 * Layers drawn for animation, on the canvas and in every export. Each layer, also
 * inside groups, sits in a wrapper that motion moves. A layer whose colors, masks
 * or outline animate is built again when their values change. Text that is
 * revealed is built in pieces.
 */
export class AnimatedTree {
  /** Wrappers of top-level layers, and of animated layers inside groups. */
  readonly wrappers = new Map<string, Group>();
  readonly boxes = new Map<string, LayerBox>();
  readonly fragments = new Map<string, FragmentNodeHandles>();
  private readonly layers = new Map<string, CalqoLayer>();
  private readonly painted = new Map<string, PaintValues>();
  private readonly reveals: Map<string, CompiledFragmentAnimation>;

  constructor(
    private readonly images: RenderAssets<HTMLImageElement>,
    private readonly locale: LocaleCode,
    fragments: readonly CompiledFragmentAnimation[] = [],
  ) {
    this.reveals = new Map(fragments.map((f) => [f.layerId, f]));
  }

  private readonly child: BuildChild = (layer, images, locale) =>
    layer.animation || isTilted(layer.space)
      ? this.place(layer)
      : buildNode(layer, images, locale, this.child);

  /** Build a layer in its wrapper, or null when it draws nothing. Bake the
   * filters with `cacheFilteredNodes` once the tree is on its stage. */
  place(layer: CalqoLayer): Group | null {
    const node = this.build(layer);
    if (!node) return null;
    const wrapper = new Group();
    wrapper.add(node);
    this.wrappers.set(layer.id, wrapper);
    this.boxes.set(layer.id, layer);
    this.layers.set(layer.id, layer);
    this.painted.delete(layer.id);
    restWrapper(wrapper, layer);
    return wrapper;
  }

  private build(layer: CalqoLayer): Group | Shape | null {
    this.fragments.delete(layer.id);
    const reveal = this.reveals.get(layer.id);
    if (reveal && layer.visible) {
      const handles = buildFragmentContainer(
        layer,
        reveal,
        this.images,
        this.locale,
      );
      if (handles) {
        this.fragments.set(layer.id, handles);
        return handles.container;
      }
    }
    // The wrapper has the place in space.
    return buildFlatNode(layer, this.images, this.locale, this.child);
  }

  /** Draw layers with these values. Call before the overrides of the frame:
   * building a group again also resets what is inside it. */
  applyPaint(values: ReadonlyMap<string, PaintValues>): void {
    const changed: Node[] = [];
    for (const [id, value] of values) {
      const wrapper = this.wrappers.get(id);
      const layer = this.layers.get(id);
      if (!wrapper || !layer || samePaint(this.painted.get(id), value)) continue;
      wrapper.destroyChildren();
      const node = this.build(paintLayer(layer, value));
      if (node) {
        wrapper.add(node);
        cacheFilteredNodes(node);
      }
      this.painted.set(id, value);
      changed.push(wrapper);
    }
    refreshCachedAncestors(changed);
  }

  /** Move layers. Ids without a wrapper are ignored, and so is `except`. */
  applyOverrides(
    overrides: ReadonlyMap<string, WrapperOverride>,
    except?: string,
  ): void {
    const moved: Node[] = [];
    for (const [id, override] of overrides) {
      if (id === except) continue;
      const wrapper = this.wrappers.get(id);
      const box = this.boxes.get(id);
      if (!wrapper || !box) continue;
      applyWrapperOverride(wrapper, override, box);
      moved.push(wrapper);
    }
    refreshCachedAncestors(moved);
  }

  applyFragments(
    overrides: ReadonlyMap<string, readonly WrapperOverride[]>,
  ): void {
    const moved: Node[] = [];
    for (const [id, own] of overrides) {
      const handles = this.fragments.get(id);
      if (!handles) continue;
      applyFragmentOverrides(handles, own);
      moved.push(handles.container);
    }
    refreshCachedAncestors(moved);
  }

  /** Back to the still design. */
  reset(): void {
    for (const id of [...this.painted.keys()]) {
      const wrapper = this.wrappers.get(id);
      const layer = this.layers.get(id);
      if (!wrapper || !layer || !this.painted.has(id)) continue;
      wrapper.destroyChildren();
      const node = this.build(layer);
      if (node) {
        wrapper.add(node);
        cacheFilteredNodes(node);
      }
      this.painted.delete(id);
    }
    for (const wrapper of this.wrappers.values()) resetWrapper(wrapper);
    for (const handles of this.fragments.values()) resetFragments(handles);
    refreshCachedAncestors([
      ...this.wrappers.values(),
      ...[...this.fragments.values()].map((f) => f.container),
    ]);
  }
}
