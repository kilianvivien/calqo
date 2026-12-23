import paper from 'paper/dist/paper-core';
import type { PathSegment } from '@/lib/schema';
import { flatten } from './geometry';

/** Boolean path work, free of the DOM so it also runs in the compute worker. */

paper.setup(new paper.Size(1, 1));
paper.settings.insertItems = false;

export interface CombineInput {
  action: 'unite' | 'subtract' | 'intersect' | 'exclude';
  parts: { d: string; fillRule: 'nonzero' | 'evenodd' }[];
}

export function anchors(item: paper.PathItem) {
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

export function combinePaths({ action, parts }: CombineInput): PathSegment[] {
  const [base, ...rest] = parts.map(({ d, fillRule }) => {
    const item = paper.PathItem.create(d);
    item.fillRule = fillRule;
    return item;
  });
  return anchors(
    rest.reduce<paper.PathItem>(
      (a, b) => a[action](b, { insert: false }),
      base,
    ),
  );
}
