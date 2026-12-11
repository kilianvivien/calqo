# Spike: text warp rendering

**Status:** Decided 2026-12-11, target-device checks open · **Feeds:** B7

## Question

Should the warp presets (arch, bulge, wave, flag, rise) render as text on a
path or as a distortion of the rendered text?

## Candidates

1. Text on a path: every glyph sits on a baseline curve, rotated to its
   tangent. SVG has `<textPath>` for it.
2. Raster distortion: render straight text, then remap pixels through a mesh.
   This matches desktop publishing warps, but text becomes pixels everywhere,
   including the editor canvas.
3. Glyph layout with per-glyph transforms: one layout engine places each glyph
   on a baseline and may also scale it.

## Decision

Option 3, shared by every renderer
(`src/editor/typography/textWarp.ts`):

- Arc, circle and path-layer baselines, plus the arch, wave and rise warps,
  are text on a path.
- Bulge keeps a straight baseline and scales glyphs vertically, tallest at the
  centre. Negative bend pinches.
- Flag follows a 1.5-period sine and keeps glyphs upright.

The canvas, raster, video and outline tracing draw the layout through one
Konva shape (`src/editor/canvas/warpText.ts`). It keeps gradient and pattern
fills in layer space, so a gradient runs across the word.

SVG writes arc, circle and path text as native `<textPath>`. Warps are
written as one vector `<text>` element per glyph, because `<textPath>` cannot
scale or hold glyphs upright. Nothing is rasterized for its shape. Only image
and pattern fills become a PNG in SVG.

Arc, circle and path text is one line. Newlines become spaces. Warps wrap like
straight text, and each line gets its own bent baseline. A run longer than its
path shrinks to fit instead of being cut off, so a longer translation still
reads. An arc keeps to its upper or lower half, so no glyph turns upside
down. The text-fit check reports a locale that has to shrink below 85%, whose
warped lines outgrow the box, or whose glyphs leave the box by more than half
a line.

Arcs and circles hang off the box centre. Choosing one in the inspector
grows the radius until the longest content locale fits at full size, then
grows the box symmetrically to hold the glyphs. The box keeps its centre, so
the glyphs do not move, but half of the added height is empty and the
selection area grows with it. AI and MCP edits get a written sizing rule
instead. Underlines on warped text are drawn per glyph in the fill paint and
run across spaces.

## Results

In Chrome, the French arc text from the PNG export and the rasterized SVG
`<textPath>` export were compared. Each image had at least 97% of its ink
within 2 px of ink in the other ([test](../../e2e/textEffects.spec.ts)).
Glyph advances come from canvas measurement of text prefixes, so they keep
kerning.

## Open

- Safari and the packaged desktop app: check `<textPath>` placement and canvas
  measurement.
- Right-to-left scripts on curves. Glyphs are laid out in logical order with no
  bidi or shaping.
