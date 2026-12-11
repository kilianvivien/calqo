# Spike: PDF library

**Status:** Open · **Feeds:** B9 · **Roadmap:** §9-3 (screen-grade RGB in 1.0)

## Question

Which library produces multi-page PDFs with embedded fonts, vector shapes and
selectable text, with raster fallback for effects, in both the browser and the
desktop app?

## Candidates (to verify: licence, size, maintenance)

1. pdf-lib — vector drawing + font embedding/subsetting in JS.
2. jsPDF — mature, raster-friendly; check font subsetting quality.
3. Raster pages only (each artboard as a JPEG/PNG page): simplest, but fails the
   B9 "selectable text" bar, so it is only a fallback.

## How to measure

Export a 10-page LinkedIn carousel in EN and FR, then record:

- bundle size added (lazy-loaded chunk);
- export time;
- file size;
- text is selectable and searchable;
- fonts embedded and subset;
- LinkedIn accepts the upload;
- the output matches the PNG export visually.

Remember the PWA precache limit on the main chunk: the library must load
lazily.

## Results

_To measure._

## Decision

_Pending._
