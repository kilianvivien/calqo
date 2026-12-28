import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import { Group, Layer, Stage } from 'react-konva';
import type Konva from 'konva';
import { carouselView } from '@/editor/carousel';
import { compileClipCached } from '@/editor/animation/compiler';
import { LivePlayer } from '@/editor/rendering/livePlayer';
import { canvasTextMetrics } from '@/editor/typography/richText';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { useReducedMotion } from '@/lib/utils/reducedMotion';
import { ArtboardBackground } from './ArtboardBackground';
import { useCanvasFontsReady } from './canvasFonts';
import { resolveMasks } from './layerMask';
import { LayerRenderer, type NodeRegistry } from './LayerRenderer';
import { PreviewScaleContext } from './useAssetImage';

const noop = () => {};

/** An artboard's animation playing in a loop, for choosing a template or an
 * animation theme. With Reduce Motion it stays on the finished scene, and
 * `playable` adds a button that plays it once. */
export function MotionThumbnail({
  project,
  artboard,
  maxWidth,
  maxHeight,
  playable = false,
  clock,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  maxWidth: number;
  maxHeight: number;
  playable?: boolean;
  /** Shows this time instead of its own loop. */
  clock?: () => number;
}) {
  const { t } = useTranslation('editor');
  const reduced = useReducedMotion();
  const [asked, setAsked] = useState(false);
  const playing = !reduced || asked || !!clock;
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
    if (!ready || !playing) return;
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
    player.fadeIntoStart(project.clipSettings?.loopFade);
    const length = artboard.timing?.duration ?? 5000;
    const start = performance.now();
    let frame = 0;
    let shown = -1;
    const tick = () => {
      if (clock) {
        const at = clock();
        if (at !== shown) {
          player.draw(at);
          layer()?.batchDraw();
        }
        shown = at;
        frame = requestAnimationFrame(tick);
        return;
      }
      const time = performance.now() - start;
      if (reduced && time >= length) {
        setAsked(false);
        return;
      }
      player.draw(time % length);
      layer()?.batchDraw();
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      player.reset();
    };
  }, [
    artboard,
    project.id,
    project.activeContentLocale,
    project.clipSettings?.loopFade,
    clock,
    ready,
    playing,
    reduced,
  ]);

  if (!ready)
    return <span aria-hidden style={{ width, height, display: 'block' }} />;
  const stage = (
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
  if (!playable) return stage;
  return (
    <div className="grid justify-items-center gap-2">
      {stage}
      {reduced && (
        <GlassButton disabled={asked} onClick={() => setAsked(true)}>
          <Play size={12} />
          {t('themes.playOnce')}
        </GlassButton>
      )}
    </div>
  );
}
