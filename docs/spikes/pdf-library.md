# Spike: PDF library

**Status:** Selected, platform verification open · **Feeds:** B9 · **Roadmap:** §9-3 (screen-grade RGB in 1.0)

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

2026-12-12, Chrome on macOS, `e2e/carousel.spec.ts`. Ten 1080 × 1080
pages with a continuous gradient, rounded accent and numbered Inter text
produced about 806 kB per locale. The first PDF took about one second
in a local desktop run. The lazy PDF chunk is 1.13 MB (506 kB gzip) plus
62 kB for two WOFF files. Both fonts are in the PWA precache.

PyMuPDF extracted the English and French labels and page numbers on all
20 pages. The two embedded TrueType subsets have Unicode maps. On pages
1 and 10 in both locales, text bounds differed from the PNG slices by at
most one pixel. This fixture does not establish parity for arbitrary fonts
or effects. LinkedIn upload and packaged desktop checks remain open.

## Decision

Use pdf-lib 1.17.1 and @pdf-lib/fontkit 1.1.1 with bundled Latin Inter
regular and bold. Keep simple text and shapes vector and use Calqo's
existing raster renderer for complex runs. The export UI discloses when
text may become an image. No external conversion service is needed.
