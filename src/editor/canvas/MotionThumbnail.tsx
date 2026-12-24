import { useEffect, useRef } from 'react';
import { Group, Layer, Stage } from 'react-konva';
import type Konva from 'konva';
import { carouselView } from '@/editor/carousel';
import { compileClipCached } from '@/editor/animation/compiler';
import { evaluateClipInto } from '@/editor/animation/evaluator';
import type { WrapperOverride } from '@/editor/animation/types';
import {
  applyWrapperOverride,
  type LayerBox,
} from '@/editor/animation/wrapperNode';
import type { CalqoArtboard, CalqoLayer, CalqoProject } from '@/lib/schema';
import { ArtboardBackground } from './ArtboardBackground';
import { useCanvasFontsReady } from './canvasFonts';
import { resolveMasks } from './layerMask';
import { LayerRenderer, type NodeRegistry } from './LayerRenderer';
import { PreviewScaleContext } from './useAssetImage';

const noop = () => {};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** An artboard's animation playing in a loop, for choosing a template or an
 * animation theme. Text that reveals word by word shows whole. With reduced
 * motion it stays on the finished scene. */
export function MotionThumbnail({
  project,
  artboard,
  maxWidth,
  maxHeight,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  maxWidth: number;
  maxHeight: number;
}) {
  const view = carouselView(project, artboard);
  const ready = useCanvasFontsReady(artboard);
  const nodeRefs = useRef<NodeRegistry>(new Map());
  const wrappers = useRef(new Map<string, Konva.Group>());
  const scale = Math.min(
    maxWidth / artboard.width,
    maxHeight / artboard.height,
  );
  const width = Math.max(1, Math.round(artboard.width * scale));
  const height = Math.max(1, Math.round(artboard.height * scale));

  useEffect(() => {
    if (!ready || prefersReducedMotion()) return;
    const boxes = new Map<string, LayerBox>();
    const collect = (layers: readonly CalqoLayer[]) => {
      for (const layer of layers) {
        boxes.set(layer.id, { x: layer.x, y: layer.y, w: layer.w, h: layer.h });
        if (layer.type === 'group') collect(layer.children);
      }
    };
    collect(artboard.layers);
    const { clip } = compileClipCached({
      projectId: project.id,
      artboard,
      locale: project.activeContentLocale,
      fps: 30,
    });
    const length = artboard.timing?.duration ?? 5000;
    const overrides = new Map<string, WrapperOverride>();
    const start = performance.now();
    let frame = 0;
    const tick = () => {
      const values = evaluateClipInto(
        clip,
        (performance.now() - start) % length,
        overrides,
      );
      let stage: Konva.Layer | null = null;
      for (const { layerId } of clip.layers) {
        const node = wrappers.current.get(layerId);
        const box = boxes.get(layerId);
        const value = values.get(layerId);
        if (!node || !box || !value) continue;
        applyWrapperOverride(node, value, box);
        stage = node.getLayer();
      }
      stage?.batchDraw();
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [artboard, project.id, project.activeContentLocale, ready]);

  if (!ready)
    return <span aria-hidden style={{ width, height, display: 'block' }} />;
  return (
    <Stage
      width={width}
      height={height}
      listening={false}
      style={{ pointerEvents: 'none' }}
    >
      <Layer
        scaleX={scale}
        scaleY={scale}
        listening={false}
        clipX={0}
        clipY={0}
        clipWidth={artboard.width}
        clipHeight={artboard.height}
      >
        <PreviewScaleContext.Provider value={scale}>
          <ArtboardBackground
            background={view.background}
            width={artboard.width}
            height={artboard.height}
          />
          {resolveMasks(view.layers).map((layer) => (
            <Group
              key={layer.id}
              ref={(node) => {
                if (node) wrappers.current.set(layer.id, node);
                else wrappers.current.delete(layer.id);
              }}
            >
              <LayerRenderer
                layer={layer}
                activeLocale={project.activeContentLocale}
                interactive={false}
                nodeRefs={nodeRefs}
                onSelect={noop}
                onDragStart={noop}
                onDragMove={noop}
                onDragEnd={noop}
                onTransformStart={noop}
                onTransformEnd={noop}
                onTextEdit={noop}
              />
            </Group>
          ))}
        </PreviewScaleContext.Provider>
      </Layer>
    </Stage>
  );
}
