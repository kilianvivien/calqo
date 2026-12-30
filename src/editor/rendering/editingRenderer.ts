import type Konva from 'konva';
import { ArtboardBackground } from '@/editor/canvas/ArtboardBackground';
import { Artwork } from '@/editor/canvas/LayerRenderer';
import {
  installContentSurface,
  type ContentSurface,
} from '@/editor/canvas/contentSurface';

type Point = { x: number; y: number };

/** The live counterpart to OffscreenScene. The editor owns handles and guides.
 * Artwork owns the full layer tree, including text, masks, blends and effects.
 * Keep Konva node handles available to the transformer and live player. */
interface EditingRenderer {
  Background: typeof ArtboardBackground;
  Artwork: typeof Artwork;
  attach(layer: Konva.Layer): ContentSurface;
  hitTest(stage: Konva.Stage, point: Point): Konva.Shape | null;
  intersections(stage: Konva.Stage, point: Point): Konva.Shape[];
  capture(
    stage: Konva.Stage,
    region: Point & {
      width: number;
      height: number;
      pixelRatio: number;
    },
  ): HTMLCanvasElement;
}

export const editingRenderer: EditingRenderer = {
  Background: ArtboardBackground,
  Artwork,
  attach: installContentSurface,
  hitTest: (stage, point) => stage.getIntersection(point),
  intersections: (stage, point) => stage.getAllIntersections(point),
  capture: (stage, region) => stage.toCanvas(region),
};
