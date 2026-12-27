import { useEffect, useRef } from 'react';
import { Group, Layer, Stage } from 'react-konva';
import type Konva from 'konva';
import { carouselView } from '@/editor/carousel';
import { compileClipCached } from '@/editor/animation/compiler';
import { LivePlayer } from '@/editor/rendering/livePlayer';
import { canvasTextMetrics } from '@/editor/typography/richText';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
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
 * animation theme. With reduced motion it stays on the finished scene. */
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
    const layer = () => [...wrappers.current.values()][0]?.getLayer();
    const player = new LivePlayer(() => layer()?.batchDraw());
    player.load({
      artboard,
      clip: compileClipCached({
        projectId: project.id,
        artboard,
        locale: project.activeContentLocale,
        fps: 30,
        textMetrics: canvasTextMetrics(),
      }).clip,
      locale: project.activeContentLocale,
      wrappers: wrappers.current,
      nodes: nodeRefs.current,
    });
    const length = artboard.timing?.duration ?? 5000;
    const start = performance.now();
    let frame = 0;
    const tick = () => {
      player.draw((performance.now() - start) % length);
      layer()?.batchDraw();
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      player.reset();
    };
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
