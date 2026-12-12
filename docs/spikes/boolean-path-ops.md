# Spike: boolean path ops library

**Status:** Decided 2026-12-11, profiling open · **Feeds:** B6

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

The [Chrome tests](../../e2e/paths.spec.ts) compare the filled regions
of all four results with point membership in the original paths using
Canvas Path2D. Twenty fixture pairs cover circles, rounded rectangles,
compound holes, self-intersections, near tangencies and coincident edges.
All 80 comparisons passed with a tolerance of three boundary samples
per 1,250 points. A separate export test samples raster results, re-imports
an excluded shape from SVG and reopens its portable project.

The production build puts Paper.js Core and conversion code in an on-demand
chunk of about 74 kB gzipped. Rendering existing documents uses the shared
path serializer without loading the boolean library. Per-operation timings,
node growth and large-path profiling on release hardware remain open.

## Decision

Use Paper.js Core 0.12.18 (MIT) for cubic booleans, curve simplification and
path-data parsing. The package licence is in the third-party notices.
Calqo owns the normalized anchors, fill rule and editing operations.
The SVG importer passes only sanitized geometry through the parser.
