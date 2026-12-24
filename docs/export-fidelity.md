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
| Layout, fills, strokes, text                                    | Exact            | Exact                                                                           | Exact (it embeds a PNG) | Exact (real text/CSS nodes)                                                     |
| Gradient / pattern / image fills                                | Exact            | Gradients exact; pattern and image fills embedded as a layer PNG (warned)       | Exact                   | Gradients exact (CSS); patterns rasterized per layer                            |
| Image filters / background removal                              | Baked in         | Adjusted PNG or removal result                                                                     | Baked in                | Rasterized per layer (warned)                                                   |
| Image masks (rounded, circle, ellipse, triangle, star, hexagon) | Exact            | Not applied (full image shown)                                                  | Exact                   | Rounded/circle/ellipse exact (CSS); others rasterized (warned)                  |
| Layer blur, shadows, glow, overlays and duotone                  | Baked in         | Embedded layer PNG (warned)                                                     | Baked in                | Embedded layer PNG (warned)                                                    |
| All 16 blend modes                                              | Exact            | CSS `mix-blend-mode` in compatible viewers                                       | Exact                   | CSS `mix-blend-mode` in compatible viewers                                      |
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
- **Approximated (warn)** — a rotated, animated, translucent or flattened
  pass-through group can create a CSS stacking context that isolates its children.
- **Rasterized fallback (warn)** — masks the CSS clip-path can't express
  (star, hexagon, triangle), layer effects, manual crops, decorative frames, image filters,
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

## Export for editing

**File → Export for editing** writes SVG or PDF meant for another design app, and
lists beforehand what will change. See [Design files](interchange.md).

## Blend modes and layer effects

The artboard background and content share one canvas. A normal group lets its
children blend directly with that backdrop. Explicit isolation, a group blend
mode or a group effect composites the children first. SVG and editable HTML
use CSS `mix-blend-mode` and `isolation:isolate`. Viewers that ignore these
properties can display a different result. Use PNG for those viewers.

SVG embeds non-solid backgrounds as pixels to preserve the backdrop. Both
editable formats bake an affected layer or group into a transparent PNG in
local coordinates with room for shadows and glows. Placement, opacity and
blending remain outside the PNG. The export warning names the layer. Other
layers stay editable. A baked text layer loses per-character animation in
editable HTML. The raster animation renderer refreshes its text effects
after the fragment transforms change.

## Smart cutout

**Remove background** saves a transparent PNG derivative. The first
`rasterEdits` entry keeps the original asset, output, model revision or API
provider, alpha mask, refinement strokes, feather and edge color correction.
Reopening, exporting, refining and resetting require neither the model nor a
key. Reset restores the image as it was before the cutout, including any
previous manual color-key result.

**Select subject** keeps the displayed image asset and adds a brush layer
mask. The mask follows crop, fit and focal-point changes. PNG, animation,
SVG and editable HTML use the existing mask paths below. The stored alpha
remains portable. A portable project contains the original
photo, including hidden areas. Share a flattened export to omit those pixels.

## Layer masks and clipping (1.0)

The optional schema v3 `layerMask` works independently of the older image
frame mask. Existing projects need no conversion. A clip uses the alpha of
a sibling in the current locale. The source remains in the layer list and
is omitted from the artwork while the clip is active. Disabling or deleting
the mask reveals the source. If the source is removed or moved outside the
sibling list, the target renders unclipped. Clips cannot be chained.

The inspector edits top-level layers, including groups. Brush operations
store normalized points, pixel size, hardness, opacity and erase or restore
mode. Each gesture adds one undo step. The limit is 2,000 strokes per mask
and 4,096 points per stroke, subject to the project budget. Mask view and
brush settings are temporary. **Apply mask** replaces the target with a
transparent PNG for the active locale and hides an unused clipping source.
Undo restores the editable layers. Leave masks live for translated exports.

Canvas and raster output share the same alpha calculation before stacked
effects. SVG uses clip paths for shape presets and alpha masks for gradients,
plain text and solid shapes. Painted, feathered, inverted and complex source
masks embed an alpha PNG. Editable HTML uses a CSS `mask-image` with the
exported locale's alpha PNG. A layer that requires baking for its effects
includes the mask in that raster so shadows and glows can extend beyond the
mask. Changing the source in Calqo requires a fresh export.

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

The legacy `effects.shadow` field still works. Container shadows use the
same silhouette as the new stack. Inner effects and overlays tint the face
in order. Drop shadows and outer glows sit behind the original silhouette,
nearest first. Each uses the source alpha so one shadow never casts another.
Duotone maps image luminance between two colors. The gradient overlay uses
two stops and an angle in degrees.

## Performance notes

- Only the **active artboard** mounts a Konva stage; inactive artboards are not
  rendered, so projects with many artboards stay responsive.
- Very large raster assets (> ~16 MP, e.g. 4000×4000) are flagged before export
  because they slow both editing and rasterization. Down-scaling the source
  image before import is the simplest fix.
- Exporting **all** artboards at once is sequential and throttled; large batches
  are flagged so the wait is expected, not surprising.

## Photo adjustments

The canvas and raster exports use the same Konva filter chain. The four
legacy channels keep their values. New adjustments run after the legacy
color channels and before blur. WebGL 2 and the CPU fallback sample a
33 × 33 × 33 color table. Grain uses deterministic pixel coordinates.
SVG embeds each adjusted image as a local PNG inside its transform.
The raster includes the visible effect padding. Editable HTML uses its
existing raster fallback for filtered layers or their enclosing group.
The original and all settings stay editable in the Calqo project.

Import accepts 3D `.cube` files up to 16 MiB, with 2–65 samples per axis
and the standard 0–1 domain. Values are clamped and quantized to 8-bit RGB
in a lossless PNG lookup table stored as a project asset. The original
text file is not retained. Saved presets include their own copy of this
table so they work across projects and after backup restore.

## Retouch and erase

Heal, clone, object erase and generative fill bake a full-size PNG before
crop, filters and masks. Canvas, phone playback and exports use that same
image. JPEG and lossy WebP can introduce compression
differences. Flat exports contain the visible result. Portable projects
retain the source, operations and generated patches, so opening, replaying
and exporting require neither an API key nor installed weights. Reset image
restores the original raster, including removal of earlier cutouts and
colour-key passes. Layer crop, filters and separate masks stay in place.

## Bézier paths (1.0)

The editor, phone renderer and raster exports use the same normalized
anchors and cubic handles. Plain paths export as native SVG path elements
with their fill rule. Editable HTML embeds the SVG. Existing limitations
for complex fills, stroke looks, masks and effects still apply.

With Pen & paths enabled, desktop and tablet SVG import recognizes simple
path data, solid paint, strokes, compound contours, translations, rotations
and uniform scaling. Unsupported styling, references and transforms keep
the existing SVG asset representation. Use a portable project to retain
hidden operands, editable text and all locales.

Text outlines trace the active locale at up to 4× resolution and fit curves
to the rendered contours. Thin strokes and small counters can change. The
original text is hidden and remains translatable. The new shape is static.

## Text effects

The editor, phone renderer, raster, GIF and video exports share one glyph
layout. Arc, circle and path text is one line. Warped text keeps its line
breaks. Either shrinks to fit its curve.

- SVG writes arc, circle and path text as native `<textPath>`. Linear and
  radial fills become SVG gradients. Highlights become rectangles and outlines
  become stroked copies behind the glyphs.
- Warps are written as one vector `<text>` element per glyph.
- Image and pattern fills are embedded as a PNG. A mask source or editable
  HTML cannot embed that PNG, so there the glyphs use the text colour.
- Editable HTML keeps a gradient fill (CSS `background-clip:text`) or a
  highlight (`box-decoration-break:clone`) as live text.
- Editable HTML rasterizes curved text and outlines, and also a gradient
  combined with a highlight or a text shadow.
- Text with effects reveals as one layer. A word or letter reveal fades the
  whole layer in.
- Converting text with a curve to outlines traces the curved glyphs.
- SVG export readiness warns when an image or pattern fill will be embedded
  as a PNG.

## Portable files and recovery in 1.0

The envelope stays at format version 1. The document inside uses schema v3.
Valid v1 and v2 projects migrate on open. The optional v1 export is available
only when the project can be represented without dropping edits.

Opening a file, restoring a backup or using a saved starter assigns fresh
asset IDs. If a derived PNG is missing, unreadable or has the wrong dimensions,
Calqo tries to rebuild it from the original and the recorded edits in order.
Saved subject masks and provider patches are inputs. Replay runs offline and
never submits a new request. Keep the original and those inputs. Missing
inputs can prevent recovery or reset even when a cached result still displays.
An image that decodes at the expected size can still contain incorrect pixels.

## Export memory limits

Phone raster exports allow 8.5 million pixels per surface and 10 million
pixels of cumulative effect caches per scene. PDF allows 24 million raster
pixels per document and page archives allow 48 MiB of encoded entries.
Desktop limits are 32 million, 48 million, 96 million and 192 MiB respectively.
These are allocation guards, not guarantees of available memory. Select fewer
pages or languages, reduce dimensions, or use a smaller scale. A page with
blends or clipping may need a full-page raster even when most text is simple.
