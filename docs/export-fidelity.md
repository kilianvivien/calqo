# Export fidelity notes

Calqo renders the live editor with Konva (Canvas 2D). PNG/JPG/WebP exports
rebuild that scene offscreen from the same project document, with the same Konva
primitives and the same geometry helpers, so **raster exports are the highest-
fidelity output** — what you see on the canvas is what you get. SVG and HTML
exports are reconstructed from the project schema and intentionally trade some
fidelity for editability and small file size.

The raster builder (`rasterExport.ts` `buildNode`) is a _parallel_
implementation of the live renderer (`LayerRenderer.tsx`), not a reuse of the
live node tree — the editor's tree is bound to React, selection, and the visible
viewport. Anything the canvas renders therefore has to be mirrored in both
places, and a gap is invisible until an export is compared against the canvas.
`src/tests/unit/rasterFidelity.test.ts` pins the effects that are easiest to
drop (layer blur, image adjustments, blend modes, list shadow). Add a case there
when you add a rendered property.

Use this table when an export looks different from the canvas.

| Feature                                                         | PNG / JPG / WebP | SVG                                                                             | HTML (image wrapper)    | HTML (editable)                                                                 |
| --------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------- |
| Layout, fills, strokes, text                                    | Exact            | Exact (flat fills)                                                              | Exact (it embeds a PNG) | Exact (real text/CSS nodes)                                                     |
| Gradient / pattern / image fills                                | Exact            | Flattened to a solid colour                                                     | Exact                   | Gradients exact (CSS); patterns rasterized per layer                            |
| Image filters / background removal                              | Baked in         | Adjusted PNG or removal result                                                                     | Baked in                | Rasterized per layer (warned)                                                   |
| Image masks (rounded, circle, ellipse, triangle, star, hexagon) | Exact            | Not applied (full image shown)                                                  | Exact                   | Rounded/circle/ellipse exact (CSS); others rasterized (warned)                  |
| Layer blur                                                      | Exact            | Omitted                                                                         | Exact                   | Approximated via CSS `filter: blur()` (warned)                                  |
| Drop shadow                                                     | Exact            | Omitted                                                                         | Exact                   | Approximated via CSS `filter: drop-shadow()` (warned)                           |
| Blend modes (multiply, screen, overlay, …)                      | Exact            | Omitted (normal compositing)                                                    | Exact                   | Exact (`mix-blend-mode` — same keywords)                                        |
| Text stroke / text shadow                                       | Exact            | May differ                                                                      | Exact                   | Exact (`-webkit-text-stroke` / `text-shadow`)                                   |
| Image frames                                                    | Exact            | Approximated                                                                    | Exact                   | Rasterized per layer (warned)                                                   |
| Sticker outline                                                 | Exact            | Approximated                                                                    | Exact                   | Rasterized per layer (warned)                                                   |
| Freehand brush strokes                                          | Exact            | Approximated                                                                    | Exact                   | Rasterized per layer (warned)                                                   |
| Pressure-sensitive strokes (per-point widths)                   | Exact            | Exact (filled ribbon polygon)                                                   | Exact                   | Rasterized per layer (warned)                                                   |
| Fonts                                                           | Exact (baked in) | Used Google Font faces embedded when available; system fonts fall back (warned) | Exact (baked in)        | Used Google Font faces embedded when available; system fonts fall back (warned) |
| Editable after export                                           | No (flat pixels) | Yes (vector shapes/text)                                                        | No (embedded PNG)       | Yes (real text nodes; rasterized-fallback layers stay images)                   |

## Editable HTML fidelity tiers

"HTML (editable)" exports a single self-contained `.html` file per artboard
from the **project document**, not the live Konva tree — the same
source-of-truth choice the SVG serializer makes. Every layer falls into one of
three tiers, and the export dialog always names which tier a layer landed in:

- **Faithful** — real `<p>`/`<img>`/`<div>`/inline-`<svg>` nodes: text (family,
  size, weight, style, decoration, colour, alignment, line height, letter
  spacing, shadow, stroke), images (position, size, rotation, opacity, rounded/
  circle/ellipse mask), solid and linear/radial gradient fills, rect/ellipse/
  line/polygon/arrow shapes, and blend modes.
- **Approximated (warn)** — blur and drop-shadow via CSS `filter`, which is
  visually close but not pixel-identical to the canvas renderer.
- **Rasterized fallback (warn)** — masks the CSS clip-path can't express
  (star, hexagon, triangle), manual crops, decorative frames, image filters,
  background-removal results, sticker outlines, freehand strokes, pattern/image fills, and icon list
  markers render as an embedded PNG of just that layer. The rest of the
  document — and every faithful-tier layer — stays real, editable markup.

The old "HTML" export mode is renamed **"HTML (image wrapper)"** so it can no
longer be mistaken for editable output; PNG remains the recommended
pixel-faithful path.

Editable-HTML warnings are structured internally by tier, stable reason code,
and affected layer. The dialog localizes and shows predictable warnings before
export; runtime fallback failures are added after rendering. Chromium acceptance
tests compare a faithful fixture against its 1× PNG and require a normalized
pixel difference below 0.18.

When the editor's Google Fonts stylesheet is reachable during export, Calqo
inlines only the font faces used by the artboard as data URLs in SVG and
editable HTML. Those files therefore keep their typography when moved to a
machine without the fonts installed. Export remains local-first and still
works offline; in that case system fonts and unavailable web fonts use the
documented fallback warning.

## Why SVG drops some effects

The SVG exporter emits clean, hand-editable vector markup. Filter primitives,
clip paths, and blend modes are deliberately omitted so the file stays small and
portable across tools that only support a conservative SVG subset. When these
features matter for the final asset, export PNG (or the HTML wrapper, which
embeds a PNG) instead.

## Creative frames and stroke looks (Phase R)

Decorative image **frames**, expressive **stroke looks**, and **sticker
outlines** are non-destructive, schema-backed, and fully editable — they survive
save, `.calqo` import/export, and the desktop ↔ phone round-trip. Raster export
reproduces them exactly. In SVG export:

- Dashed/dotted strokes export precisely as `stroke-dasharray`.
- Frame borders export as `<rect>`/`<ellipse>` outlines; polaroid captions and
  frame shadows may differ.
- Neon, glow, double, offset, outline, marker, and the roughened looks
  (hand-drawn, rough, scribble, sketch, inner), plus sticker outlines, are
  approximated (drawn as a plain stroke / flat halo). The editor flags these in
  the **Export notes** section so the difference is never silent.
- Creative frames built from generated outlines (scalloped, torn-paper) export
  as `<path>`; tape corners and stamp perforations export as rotated/dashed
  rects. Their shadows and fine detail may differ from raster.

The **chalk** and **crayon** freehand brushes are likewise single-node
approximations of textured marks (chalk = soft multiply, crayon = broken
sketch line); PNG export is the most faithful.

For pixel-faithful frames and stroke looks, prefer PNG export.

The editor surfaces the relevant subset of these warnings in two places:

- The **Export notes** section of the inspector, per selected layer.
- The **Before you export** panel in the export dialog, per artboard, alongside
  layout-overflow, missing-asset, large-raster, and large-batch warnings.

## How layer blur is cached

Konva runs a filter over a node's cache canvas, which defaults to the size of the
node itself. A shape whose fill covers its whole box therefore blurred to the
same solid box — the blur had nowhere to fall off, so the effect vanished on
canvas and in every export. Blurred nodes now cache with padding on all sides
(`blurCachePadding`, twice the radius), which is also why a blur spills slightly
past its layer box, as a blur should.

`layerBlur.ts` owns the filter setup and the padded cache for both the live
canvas and raster export, so the two cannot drift apart.

Drop shadow (`effects.shadow`) is a **shape-level** effect: Konva paints shadows
for shapes, not containers. The inspector reflects this — text and list layers
do not offer it, and instead carry their shadow through Typography
(`style.shadow`), which renders per text node in both renderers. A list's
`effects.shadow` (reachable only from an imported file or an agent) stays inert
in both, so exports still match the canvas.

## Performance notes

- Only the **active artboard** mounts a Konva stage; inactive artboards are not
  rendered, so projects with many artboards stay responsive.
- Very large raster assets (> ~16 MP, e.g. 4000×4000) are flagged before export
  because they slow both editing and rasterization. Down-scaling the source
  image before import is the simplest fix.
- Exporting **all** artboards at once is sequential and throttled; large batches
  are flagged so the wait is expected, not surprising.

## Photo adjustments (1.0 Labs)

The canvas and raster exports use the same Konva filter chain. The four
legacy channels keep their values. New adjustments run after the legacy
color channels and before blur. WebGL 2 and the CPU fallback sample a
33 × 33 × 33 color table. Grain uses deterministic pixel coordinates.
SVG embeds each adjusted image as a local PNG inside its transform.
The layer box clips any decoration outside it. Editable HTML uses its
existing raster fallback for filtered layers or their enclosing group.
The original and all settings stay editable in the Calqo project.

Import accepts 3D `.cube` files up to 16 MiB, with 2–65 samples per axis
and the standard 0–1 domain. Values are clamped and quantized to 8-bit RGB
in a lossless PNG lookup table stored as a project asset. The original
text file is not retained. Saved presets include their own copy of this
table so they work across projects and after backup restore.
