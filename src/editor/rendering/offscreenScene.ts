import { artboardForLocale } from '@/editor/layout/autoLayout';
import { resolveMasks } from '@/editor/canvas/layerMask';
import { assertRasterBudget } from '@/lib/schema/budgets';
// Import from Konva's browser-safe modules (matches rasterExport.ts), which
// avoids pulling the Node `canvas` build that breaks jsdom/tests.
import { Stage } from 'konva/lib/Stage';
import { Layer } from 'konva/lib/Layer';
import { Group } from 'konva/lib/Group';
import type { Node as KonvaNode } from 'konva/lib/Node';
import type { Rect } from 'konva/lib/shapes/Rect';
import type { CalqoArtboard, CalqoLayer, LocaleCode } from '@/lib/schema';
import {
  buildBackgroundNodes,
  buildNode,
  cacheFilteredNodes,
  loadImages,
  renderMask,
} from '@/editor/export/rasterExport';
import {
  applyWrapperOverride,
  resetWrapper,
  type LayerBox,
} from '@/editor/animation/wrapperNode';
import {
  buildFragmentContainer,
  refreshFragmentEffects,
  type FragmentNodeHandles,
} from '@/editor/animation/fragmentNodes';
import type {
  CompiledFragmentAnimation,
  WrapperOverride,
} from '@/editor/animation/types';

/**
 * Reusable offscreen scene (plan §6.3 / AN-0.5.2, delivered in AN-2). It fixes
 * the per-frame render lifecycle the export pipeline depends on:
 *
 *   create → (applyOverrides → render → capture)* → dispose
 *
 * Rules honoured (§4.2 / §6.3):
 * - Base node geometry is identical to static rendering (it reuses the exact
 *   `buildNode`/background builders from `rasterExport.ts`); animation lives only
 *   on a transient wrapper `Group` per **top-level** layer, registered by layer
 *   id — the same set the live `CalqoStage` wraps, so live and offscreen output
 *   stay aligned (§16 renderer-drift risk).
 * - Assets/fonts load once; every object URL is revoked exactly once on dispose.
 *   Stale/deleted layer ids in an override map are ignored.
 * - `resetToIdentity()` returns every wrapper to identity in one pass, so a
 *   captured frame reproduces the static export pixel result.
 */

/** A drawable frame surface. The concrete capture handoff (`toCanvas` /
 * `transferToImageBitmap` / `VideoFrame(canvas)`) is a consumer concern, so
 * callers treat the source as opaque. */
export type FrameSource = HTMLCanvasElement | OffscreenCanvas;

export interface CapturedFrame {
  readonly width: number;
  readonly height: number;
  readonly source: FrameSource;
}

export interface OffscreenSceneInput {
  artboard: CalqoArtboard;
  locale: LocaleCode;
  /**
   * Output pixel dimensions. Defaults to the artboard's native size. The export
   * orchestrator passes even numbers here so H.264 (which requires even
   * dimensions) never has to pad at encode time.
   */
  outputWidth?: number;
  outputHeight?: number;
  /** Paint the artboard background. Video export is opaque (default true); a
   * transparent surface (GIF with alpha) can pass false. */
  opaqueBackground?: boolean;
  /**
   * Text-reveal fragment animation for top-level layers (AN-3.5). When a layer id
   * appears here, the scene renders it as per-fragment nodes instead of one text
   * node, so `applyFragmentOverrides` can animate each glyph/word.
   */
  fragments?: CompiledFragmentAnimation[];
}

/**
 * The renderer interface. Konva draws every scene today. A second renderer has
 * to give the same answers for frames, layer moves, blends, masks, effects and
 * clicks. Text, paths, masks and effects always come from `buildNode`, so line
 * breaks and outlines cannot drift between renderers.
 */
export interface OffscreenScene {
  readonly width: number;
  readonly height: number;
  /** Apply per-layer wrapper overrides for the current frame. Ids not present in
   * the scene (nested children, deleted layers) are ignored. */
  applyOverrides(overrides: ReadonlyMap<string, WrapperOverride>): void;
  /** Apply per-fragment overrides for text-reveal layers. The value is the
   * fragment overrides in fragment order; ids without fragment nodes are ignored. */
  applyFragmentOverrides(
    overrides: ReadonlyMap<string, readonly WrapperOverride[]>,
  ): void;
  /** Reset every wrapper (and fragment sub-wrapper) to identity in one pass. */
  resetToIdentity(): void;
  /** Draw the current state to the offscreen surface. Wait for a returned promise
   * before capturing: a GPU can fail halfway, and the frame is then drawn again. */
  render(): void | Promise<void>;
  /** The top-level layer drawn at a point of the board, if any. */
  hitTest(x: number, y: number): string | null;
  /** Capture the currently-rendered surface as a frame (stable canvas ref). */
  capture(): CapturedFrame;
  /** Tear down nodes, listeners, and revoke every object URL exactly once. */
  dispose(): void;
}

export type CreateOffscreenScene = (
  input: OffscreenSceneInput,
) => Promise<OffscreenScene>;

/** Round up to the nearest even integer (H.264 requires even dimensions). */
function toEven(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

/** Top-level layer boxes in artboard coordinates (wrapper transform math). */
function topLevelBoxes(layers: CalqoLayer[]): Map<string, LayerBox> {
  const boxes = new Map<string, LayerBox>();
  for (const layer of layers) {
    boxes.set(layer.id, { x: layer.x, y: layer.y, w: layer.w, h: layer.h });
  }
  return boxes;
}

/** The Konva side of a scene, which a GPU renderer also takes its shapes from. */
export interface KonvaSceneParts {
  scene: OffscreenScene;
  layer: Layer;
  /** The document after auto layout, in the scene's locale. */
  artboard: CalqoArtboard;
  background: (Rect | Group)[];
  wrappers: ReadonlyMap<string, Group>;
  boxes: ReadonlyMap<string, LayerBox>;
  fragments: ReadonlyMap<string, FragmentNodeHandles>;
}

/**
 * Build a reusable Konva scene for one artboard/locale. The stage is created
 * once; the frame loop drives it many times through {@link OffscreenScene}.
 */
export const createOffscreenScene: CreateOffscreenScene = async (input) =>
  (await buildKonvaScene(input)).scene;

export async function buildKonvaScene(
  input: OffscreenSceneInput,
): Promise<KonvaSceneParts> {
  const { locale } = input;
  const artboard = artboardForLocale(input.artboard, locale);
  const width = toEven(input.outputWidth ?? artboard.width);
  const height = toEven(input.outputHeight ?? artboard.height);
  const opaque = input.opaqueBackground ?? true;
  assertRasterBudget(width, height, 1);

  const { images, revoke } = await loadImages(artboard);

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-100000px';
  container.style.top = '0';
  document.body.appendChild(container);

  const stage = new Stage({ container, width, height });
  const layer = new Layer({ listening: false });
  stage.add(layer);
  // `capture()` hands the raw layer canvas to encoders that trust `width`/`height`
  // as its pixel dimensions. Konva sizes a layer's backing store by
  // `window.devicePixelRatio`, so on a Retina display the canvas would be 2W×2H
  // and every consumer would encode only the top-left quadrant, upscaled. Pin it
  // to 1: `width`/`height` already carry the requested output resolution.
  layer.getCanvas().setPixelRatio(1);

  const background = buildBackgroundNodes(artboard, images, opaque);
  background.forEach((node) => layer.add(node));

  // Content clipped to the artboard bounds so nothing spills past the frame.
  const content = new Group({
    clipX: 0,
    clipY: 0,
    clipWidth: artboard.width,
    clipHeight: artboard.height,
  });
  layer.add(content);

  // One transient wrapper group per top-level layer (identity at rest), matching
  // the live `CalqoStage` wrapper contract so overrides compose identically.
  const wrappers = new Map<string, Group>();
  const boxes = topLevelBoxes(artboard.layers);
  const fragmentsByLayer = new Map<string, CompiledFragmentAnimation>(
    (input.fragments ?? []).map((f) => [f.layerId, f]),
  );
  const fragmentHandles = new Map<string, FragmentNodeHandles>();
  for (const l of resolveMasks(artboard.layers)) {
    const fragmentAnim = fragmentsByLayer.get(l.id);
    let node: ReturnType<typeof buildNode> = null;
    if (fragmentAnim && l.visible) {
      const handles = buildFragmentContainer(l, fragmentAnim, renderMask(l, images, locale));
      if (handles) {
        // Position the fragment container where the base text node would sit.
        handles.container.setAttrs({ x: l.x, y: l.y, rotation: l.rotation, opacity: l.opacity, listening: true });
        fragmentHandles.set(l.id, handles);
        node = handles.container;
      }
    }
    if (!node) node = buildNode(l, images, locale);
    if (!node) continue;
    const wrapper = new Group();
    wrapper.add(node);
    wrappers.set(l.id, wrapper);
    content.add(wrapper);
  }

  // Bake layer blur / image adjustments now that the tree is attached. Per-frame
  // overrides only touch transform attrs, so these caches stay valid.
  cacheFilteredNodes(content);

  let disposed = false;

  const scene: OffscreenScene = {
    width,
    height,
    applyOverrides(overrides) {
      for (const [id, override] of overrides) {
        const wrapper = wrappers.get(id);
        const box = boxes.get(id);
        if (!wrapper || !box) continue; // nested/deleted ids are harmless
        applyWrapperOverride(wrapper, override, box);
      }
    },
    applyFragmentOverrides(overrides) {
      for (const [id, fragmentOverrides] of overrides) {
        const handles = fragmentHandles.get(id);
        if (!handles) continue;
        for (let i = 0; i < handles.wrappers.length; i++) {
          const override = fragmentOverrides[i];
          if (override) applyWrapperOverride(handles.wrappers[i], override, handles.boxes[i]);
        }
        refreshFragmentEffects(handles);
      }
    },
    resetToIdentity() {
      for (const wrapper of wrappers.values()) resetWrapper(wrapper);
      for (const handles of fragmentHandles.values()) {
        for (const wrapper of handles.wrappers) resetWrapper(wrapper);
        refreshFragmentEffects(handles);
      }
    },
    render() {
      layer.draw();
    },
    hitTest(x, y) {
      // Exports never need the hit graph, so draw it only for a question.
      layer.listening(true);
      layer.drawHit();
      let node: KonvaNode | null = layer.getIntersection({ x, y });
      layer.listening(false);
      while (node && node.getParent() !== content) node = node.getParent();
      for (const [id, wrapper] of wrappers) if (wrapper === node) return id;
      return null;
    },
    capture() {
      return { width, height, source: layer.getNativeCanvasElement() };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stage.destroy();
      container.remove();
      revoke();
    },
  };
  return { scene, layer, artboard, background, wrappers, boxes, fragments: fragmentHandles };
}
