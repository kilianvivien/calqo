import {
  layerCornerRadii,
  roundedRectPath,
  uniformRadius,
} from '@/editor/utils/shapeParams';
import { COLLECTION_LIMITS, DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import paper from 'paper/dist/paper-core';
import type { ShapeLayer, PathSegment, TextLayer } from '@/lib/schema';
import { pressureOutlinePoints } from '../canvas/freehandGeometry';
import { strokePathData } from '../export/svgExport';
import {
  contours,
  flatten,
  joinPaths,
  pathData,
  transformNodes,
  worldNodes,
} from './geometry';
import { outlineText } from './outline';

export type PathAction =
  | 'convert'
  | 'simplify'
  | 'union'
  | 'subtract'
  | 'intersect'
  | 'exclude'
  | 'join';
export type Source = ShapeLayer | TextLayer;
paper.setup(new paper.Size(1, 1));
paper.settings.insertItems = false;

function anchors(item: paper.PathItem) {
  const paths = item instanceof paper.CompoundPath ? item.children : [item];
  return flatten(
    paths.flatMap((path) => {
      if (!(path instanceof paper.Path) || path.segments.length < 2) return [];
      return [
        path.segments.map(({ point, handleIn, handleOut }, i) => ({
          x: point.x,
          y: point.y,
          inX: handleIn.x,
          inY: handleIn.y,
          outX: handleOut.x,
          outY: handleOut.y,
          smooth:
            !handleIn.isZero() &&
            !handleOut.isZero() &&
            handleIn.isCollinear(handleOut),
          close: path.closed && i === path.segments.length - 1,
        })),
      ];
    }),
  );
}
export function parsePath(d: string) {
  if (
    !d.trim().match(/^[Mm]/) ||
    d.length > DOCUMENT_LIMITS.stringLength ||
    (d.match(/[MmLlHhVvCcSsQqTtAa]/g)?.length ?? 0) >
      COLLECTION_LIMITS.pathSegments ||
    (d.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.length ?? 0) >
      7 * COLLECTION_LIMITS.pathSegments ||
    /[^MmLlHhVvCcSsQqTtAaZzEe0-9.,+\s-]/.test(d)
  )
    throw Error('Invalid path');
  return anchors(paper.PathItem.create(d));
}
function poly(points: number[], closed: boolean) {
  const nodes: PathSegment[] = [];
  for (let i = 0; i < points.length; i += 2)
    nodes.push({
      x: points[i],
      y: points[i + 1],
      close: closed && i === points.length - 2,
    });
  return nodes;
}
function simplify(nodes: PathSegment[], tolerance: number) {
  return contours(nodes).flatMap((path) => {
    if (path.length <= 4) return [path];
    const line = new paper.Path(pathData(path));
    line.simplify(tolerance);
    return line.segments.length > 1 ? [anchors(line)] : [path];
  });
}
async function convert(layer: Source, locale: string) {
  const { w, h, x, y, rotation } = layer;
  let nodes: PathSegment[];
  let fill =
    layer.type === 'text'
      ? { type: 'solid' as const, color: layer.style.color }
      : layer.fill;
  let stroke = layer.type === 'text' ? layer.style.stroke : layer.stroke;
  if (layer.type === 'text') {
    nodes = flatten(
      (await outlineText(layer, locale)).flatMap((p) => simplify(p, 0.32)),
    );
  } else if (layer.shape === 'path')
    return { nodes: worldNodes(layer), fill, stroke };
  else if (layer.shape === 'ellipse')
    nodes = anchors(new paper.Path.Ellipse(new paper.Rectangle(0, 0, w, h)));
  else if (layer.shape === 'rect') {
    const radii = layerCornerRadii({ ...layer, w, h });
    const r = uniformRadius(radii);
    nodes = anchors(
      r === null
        ? new paper.Path(roundedRectPath(w, h, radii))
        : new paper.Path.Rectangle(
            new paper.Rectangle(0, 0, w, h),
            new paper.Size(r, r),
          ),
    );
  } else {
    const points = layer.points ?? [0, 0, w, h];
    const outline =
      layer.shape === 'freehand' && layer.pointWidths
        ? pressureOutlinePoints(points, layer.pointWidths)
        : null;
    if (outline?.length) {
      nodes = poly(outline, true);
      fill = { type: 'solid', color: stroke?.color ?? '#111827' };
      stroke = undefined;
    } else if (layer.shape === 'polygon') nodes = poly(points, true);
    else {
      nodes = parsePath(
        strokePathData(
          points,
          layer.tension ?? (layer.shape === 'freehand' ? 0.4 : 0),
        ),
      );
      stroke ??= { color: '#111827', width: 4 };
      fill = { type: 'solid', color: 'transparent' };
    }
  }
  return { nodes: transformNodes(nodes, 1, 1, x, y, rotation), fill, stroke };
}
export async function operate(
  layers: Source[],
  action: PathAction,
  locale: string,
) {
  const parts = await Promise.all(layers.map((l) => convert(l, locale)));
  const { fill, stroke } = parts[0];
  let nodes: PathSegment[] = parts[0].nodes;
  const first = layers[0];
  let fillRule =
    first.type === 'text'
      ? ('evenodd' as const)
      : (first.fillRule ?? 'nonzero');
  if (action === 'simplify') nodes = flatten(simplify(nodes, 1.5));
  else if (action === 'join') {
    if (
      parts.length !== 2 ||
      parts.some((p) => contours(p.nodes).length !== 1 || p.nodes.at(-1)?.close)
    )
      throw Error('Select two open curves');
    nodes = joinPaths(nodes, parts[1].nodes);
  } else if (action !== 'convert') {
    const items = parts.map((p, i) => {
      const item = paper.PathItem.create(pathData(p.nodes));
      const source = layers[i];
      item.fillRule =
        source.type === 'shape' ? (source.fillRule ?? 'nonzero') : 'evenodd';
      return item;
    });
    const [base, ...rest] = items;
    const result = rest.reduce<paper.PathItem>(
      (a, b) => a[action === 'union' ? 'unite' : action](b, { insert: false }),
      base,
    );
    nodes = anchors(result);
    fillRule = 'nonzero';
  }
  return { nodes, fill, stroke, fillRule };
}
