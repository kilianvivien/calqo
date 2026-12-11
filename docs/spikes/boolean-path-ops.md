# Spike: boolean path ops library

**Status:** Open · **Feeds:** B6

## Question

Which library performs union / subtract / intersect / exclude on cubic Bézier
paths robustly, so the result stays an editable `path` layer?

## Candidates (to verify: licence, size, maintenance, curve support)

1. paper.js path booleans (heavy if not tree-shaken).
2. Polygon clipping (e.g. Clipper2 / polygon-clipping) on flattened curves,
   then curve refitting. Robust, but loses exact curves.
3. A dedicated Bézier boolean library operating on curves directly.

## How to measure

Use 20 fixture pairs: overlapping circles, a letter-shaped compound path with
holes, near-tangent edges, coincident edges, self-intersections. Record:

- correctness (visual diff against a reference);
- node count of the result;
- time per op;
- bundle size;
- SVG round-trip (B6 "done when").

## Results

_To measure._

## Decision

_Pending._
