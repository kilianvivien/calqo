import { Group } from 'konva/lib/Group';
import type { Node } from 'konva/lib/Node';
import { Image as Picture } from 'konva/lib/shapes/Image';
import type { CalqoArtboard, CalqoLayer, LocaleCode } from '@/lib/schema';
import {
  renderAssetKey,
  type RenderAssets,
} from '@/editor/assets/renderAssets';
import {
  applyWrapperOverride,
  resetWrapper,
} from '@/editor/animation/wrapperNode';
import type { CompiledClip } from '@/editor/animation/types';
import { setPlane } from '@/editor/canvas/planeNode';
import { PART_WRAPPER } from '@/editor/canvas/contentSurface';
import { resolveMasks } from '@/editor/canvas/layerMask';
import { cacheFilteredNodes, loadImages } from '@/editor/export/rasterExport';
import { AnimatedTree, refreshCachedAncestors } from './animatedTree';
import { loopFadeAt } from '@/editor/animation/loopMotion';
import { createClipFrames, type ClipTarget } from './clipFrames';
import { copyFrame } from './loopFade';
import { createOffscreenScene } from './offscreenScene';

type Nodes = ReadonlyMap<string, Node>;
type Wrappers = ReadonlyMap<string, Group>;

const NO_IMAGES: RenderAssets<HTMLImageElement> = { get: () => undefined };

/** The group playback moves for a layer: around the layer on the artboard, or
 * around a layer inside a group. */
export function layerWrapper(
  id: string,
  wrappers: Wrappers,
  nodes: Nodes,
): Group | null {
  const own = wrappers.get(id);
  if (own) return own;
  const parent = nodes.get(id)?.getParent();
  return parent instanceof Group && parent.name() === PART_WRAPPER
    ? parent
    : null;
}

function layerIds(layer: CalqoLayer): string[] {
  return layer.type === 'group'
    ? [layer.id, ...layer.children.flatMap(layerIds)]
    : [layer.id];
}

/**
 * A drawn copy of one artboard layer, for what its React nodes cannot show:
 * colors that change, or text in pieces. It sits next to the layer's own node.
 * That node stays for clicks, drags and selection; it just does not paint.
 */
class Stand {
  readonly tree: AnimatedTree;
  private readonly holder = new Group({ listening: false });
  private readonly rest;
  private readonly restOpacity: number;

  constructor(
    readonly id: string,
    layer: CalqoLayer,
    private readonly base: Node,
    private readonly parts: Node[],
    wrapper: Group,
    clip: CompiledClip,
    images: RenderAssets<HTMLImageElement>,
    locale: LocaleCode,
  ) {
    this.tree = new AnimatedTree(images, locale, clip.fragments);
    this.rest = base.getTransform().copy().invert();
    this.restOpacity = base.opacity();
    const own = this.tree.place(layer);
    if (own) {
      // The wrapper around both already stands in space.
      setPlane(own, null);
      this.holder.add(own);
    }
    wrapper.add(this.holder);
    cacheFilteredNodes(this.holder);
    base.drawScene = () => {
      this.follow();
      return base;
    };
    // A layer inside a group is moved by itself: show the real one meanwhile.
    for (const part of parts) {
      part.on('dragstart.stand transformstart.stand', () => this.show(false));
      part.on('dragend.stand transformend.stand', () => this.show(true));
    }
  }

  stillOn(nodes: Nodes): boolean {
    return nodes.get(this.id) === this.base && !!this.holder.getParent();
  }

  private show(shown: boolean) {
    this.holder.visible(shown);
    if (shown)
      this.base.drawScene = () => {
        this.follow();
        return this.base;
      };
    else delete (this.base as Partial<Node>).drawScene;
  }

  /** A drag or a resize moves the layer's own node. Go along with it. */
  private follow() {
    const { x, y, rotation, scaleX, scaleY, skewX, skewY } = this.base
      .getTransform()
      .copy()
      .multiply(this.rest)
      .decompose();
    const near = (value: number) => Math.round(value * 1e6) / 1e6;
    const attrs = {
      x: near(x),
      y: near(y),
      rotation: near(rotation),
      scaleX: near(scaleX),
      scaleY: near(scaleY),
      skewX: near(skewX),
      skewY: near(skewY),
      // Hidden while its text is edited in place.
      visible: this.base.visible(),
      opacity: this.restOpacity > 0 ? this.base.opacity() / this.restOpacity : 1,
    };
    for (const [key, value] of Object.entries(attrs))
      if (this.holder.getAttr(key) !== value) this.holder.setAttr(key, value);
  }

  remove() {
    delete (this.base as Partial<Node>).drawScene;
    for (const part of this.parts) part.off('.stand');
    this.holder.destroy();
  }
}

export interface LiveScene {
  /** The artboard with any previewed animation, as the clip was compiled. */
  artboard: CalqoArtboard;
  clip: CompiledClip;
  locale: LocaleCode;
  wrappers: Wrappers;
  nodes: Nodes;
}

/**
 * Plays a clip on the nodes that React keeps on a stage. Motion only touches the
 * wrappers around layers, so React and playback never write the same attributes.
 */
export class LivePlayer {
  private scene: LiveScene | null = null;
  private frames: ReturnType<typeof createClipFrames> | null = null;
  private stands: Stand[] = [];
  private readonly moved = new Set<Group>();
  private assets = { key: '', images: NO_IMAGES };
  private loading = 0;
  private time = 0;

  /** Called when pictures arrive after the first frame was shown. */
  constructor(private readonly redraw: () => void) {}

  /** Get ready for a clip. Doing it again for the same clip costs nothing. */
  load(scene: LiveScene): void {
    const last = this.scene;
    if (
      last?.artboard === scene.artboard &&
      last.clip === scene.clip &&
      last.locale === scene.locale &&
      // React may have replaced a node since.
      this.stands.every((stand) => stand.stillOn(scene.nodes))
    )
      return;
    this.reset();
    this.scene = scene;
    this.frames = createClipFrames(scene.clip);
    const redrawn = new Set(
      [...(scene.clip.paint ?? []), ...(scene.clip.fragments ?? [])].map(
        ({ layerId }) => layerId,
      ),
    );
    if (redrawn.size === 0) return;
    const layers = resolveMasks(scene.artboard.layers).filter((layer) =>
      layerIds(layer).some((id) => redrawn.has(id)),
    );
    const key = renderAssetKey(layers);
    if (!key || key === this.assets.key) {
      this.build(layers, key ? this.assets.images : NO_IMAGES);
      return;
    }
    const turn = ++this.loading;
    void loadImages({
      layers,
      background: { type: 'solid', color: '#ffffff' },
    })
      .then(({ images, revoke }) => {
        // Decoded pictures outlive their addresses.
        revoke();
        if (turn !== this.loading) return;
        this.assets = { key, images };
        this.build(layers, images);
        this.draw(this.time);
        this.redraw();
      })
      // The still layer stays in place. Its own renderer reports the asset.
      .catch(() => {});
  }

  private fade: number | undefined;
  /** The first frame, over the board while the clip fades into its start. */
  private start: Picture | null = null;
  private startOf: LiveScene | null = null;

  /** Fade the last moments of the loaded clip into its first frame. */
  fadeIntoStart(fadeMs: number | undefined): void {
    this.fade = fadeMs;
    const { scene } = this;
    if (!fadeMs || !scene || this.startOf === scene) return;
    this.startOf = scene;
    void this.drawStart(scene).catch(() => {});
  }

  private async drawStart(scene: LiveScene) {
    const { artboard, locale, clip } = scene;
    const picture = await createOffscreenScene({
      artboard,
      locale,
      fragments: clip.fragments,
    });
    try {
      createClipFrames(clip).apply(picture, 0);
      await picture.render();
      const parent = [...scene.wrappers.values()][0]?.getParent();
      if (this.scene !== scene || !parent) return;
      this.start?.destroy();
      this.start = new Picture({
        image: copyFrame(
          picture.capture().source,
          picture.width,
          picture.height,
        ),
        width: artboard.width,
        height: artboard.height,
        listening: false,
        visible: false,
      });
      parent.add(this.start);
    } finally {
      picture.dispose();
    }
    this.draw(this.time);
    this.redraw();
  }

  private build(layers: CalqoLayer[], images: RenderAssets<HTMLImageElement>) {
    const { wrappers, nodes, clip, locale } = this.scene!;
    for (const layer of layers) {
      const wrapper = wrappers.get(layer.id);
      const base = nodes.get(layer.id);
      if (!wrapper || !base) continue;
      const parts = layerIds(layer)
        .slice(1)
        .flatMap((id) => nodes.get(id) ?? []);
      try {
        this.stands.push(
          new Stand(layer.id, layer, base, parts, wrapper, clip, images, locale),
        );
      } catch {
        // For example a mask whose picture is gone: the still layer shows.
      }
    }
  }

  draw(tMs: number): void {
    this.time = tMs;
    if (!this.scene || !this.frames) return;
    const { wrappers, nodes } = this.scene;
    const target: ClipTarget = {
      applyPaint: (values) => {
        for (const { tree } of this.stands) tree.applyPaint(values);
      },
      applyOverrides: (overrides) => {
        for (const { tree, id } of this.stands)
          tree.applyOverrides(overrides, id);
        const moved: Group[] = [];
        for (const [id, override] of overrides) {
          const wrapper = layerWrapper(id, wrappers, nodes);
          const box = this.box(id);
          if (!wrapper || !box) continue;
          applyWrapperOverride(wrapper, override, box);
          this.moved.add(wrapper);
          moved.push(wrapper);
        }
        refreshCachedAncestors(moved);
      },
      applyFragmentOverrides: (overrides) => {
        for (const { tree } of this.stands) tree.applyFragments(overrides);
      },
    };
    this.frames.apply(target, tMs);
    const alpha = loopFadeAt(tMs, this.scene.clip.sceneDuration, this.fade);
    this.start?.visible(alpha > 0).opacity(alpha);
  }

  private boxes: Map<string, CalqoLayer> | null = null;
  private box(id: string) {
    if (!this.boxes) {
      this.boxes = new Map();
      const add = (layers: CalqoLayer[]) => {
        for (const layer of layers) {
          this.boxes!.set(layer.id, layer);
          if (layer.type === 'group') add(layer.children);
        }
      };
      add(this.scene!.artboard.layers);
    }
    return this.boxes.get(id);
  }

  /** Show the still design again. */
  reset(): void {
    this.loading += 1;
    for (const stand of this.stands) stand.remove();
    this.stands = [];
    for (const wrapper of this.moved) resetWrapper(wrapper);
    refreshCachedAncestors(this.moved);
    this.moved.clear();
    this.start?.destroy();
    this.start = null;
    this.startOf = null;
    this.scene = null;
    this.frames = null;
    this.boxes = null;
  }
}
