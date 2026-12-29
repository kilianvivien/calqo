import { carouselView } from '@/editor/carousel';
import { resolveMasks } from '@/editor/canvas/layerMask';
import { memo, useMemo, useRef } from 'react';
import { Layer, Stage } from 'react-konva';
import { useSettled } from '@/lib/utils/interaction';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import type { NodeRegistry } from './LayerRenderer';
import { editingRenderer } from '@/editor/rendering/editingRenderer';
import { useCanvasFontsReady } from './canvasFonts';
import { PreviewScaleContext } from './useAssetImage';

interface ArtboardThumbnailProps {
  project: CalqoProject;
  artboard: CalqoArtboard;
  /** Box the preview must fit within (CSS pixels). */
  maxWidth: number;
  maxHeight: number;
}

const noop = () => {};

/** Static, non-interactive miniature of an artboard — its background plus every
 * layer rendered through the shared artwork renderer so the preview matches
 * the live canvas exactly. Scaled to fit the given box; pointer events are left
 * to the surrounding tile (this Stage doesn't listen). Used by the artboard
 * overview grid. It waits for a drag or typing to finish before it updates. */
export function ArtboardThumbnail({ project, artboard, ...box }: ArtboardThumbnailProps) {
  const live = useMemo(() => ({ project, artboard }), [project, artboard]);
  const settled = useSettled(live);
  // Only edits wait. A different artboard shows straight away.
  const shown =
    settled.project.id === project.id && settled.artboard.id === artboard.id
      ? settled
      : live;
  return <Thumbnail {...shown} {...box} />;
}

const Thumbnail = memo(function Thumbnail({
  project,
  artboard,
  maxWidth,
  maxHeight,
}: ArtboardThumbnailProps) {
  const view = carouselView(project, artboard);
  const fontsReady = useCanvasFontsReady(artboard);
  // Local registry so LayerRenderer's node-ref callbacks have somewhere to go;
  // nothing reads it back for a static preview.
  const nodeRefs = useRef<NodeRegistry>(new Map());

  const scale = Math.min(
    maxWidth / artboard.width,
    maxHeight / artboard.height,
  );
  const width = Math.max(1, Math.round(artboard.width * scale));
  const height = Math.max(1, Math.round(artboard.height * scale));

  if (!fontsReady) {
    return <span aria-hidden style={{ width, height, display: 'block' }} />;
  }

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
          <editingRenderer.Background background={view.background} width={artboard.width} height={artboard.height} />
          {resolveMasks(view.layers).map((layer) => (
            <editingRenderer.Artwork
              key={layer.id}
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
          ))}
        </PreviewScaleContext.Provider>
      </Layer>
    </Stage>
  );
});
